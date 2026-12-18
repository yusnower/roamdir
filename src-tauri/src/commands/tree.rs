//! Commands that browse and change the file system.

use crate::app_state::AppState;
use crate::error::{AppError, AppResult};
use crate::files;
use crate::git::{display_path, now_ms};
use crate::git_view;
use crate::models::{
    DirEntry, EditorInfo, FilePreview, ImagePreview, OpenWithApp, OperationRecord, PdfPreview,
};
use crate::platform::path_for_comparison;
use crate::scan;
use crate::scope::{self, Access};
mod entry_ops;
mod move_identity;
mod worktree_entries;

use entry_ops::{copy_to_new_entry, move_entry, remove_entry, rename_entry};
use move_identity::{verify_move_identity, MovedEntry};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State, Window};
use worktree_entries::inspect_worktrees;

use super::join_error;

fn list_dir_impl(state: &AppState, path: &str) -> AppResult<Vec<DirEntry>> {
    // The scope check follows the shared policy, so a worktree outside the
    // registered roots can be browsed as well.
    let canonical_path = state.ensure_in_scope(path)?;
    let prefs = state.prefs.read().unwrap().clone();
    let cache = state
        .owner_root(&canonical_path)
        .and_then(|root| state.scans.read().unwrap().get(&root.id).cloned());
    scan::list_dir(&canonical_path, &prefs, cache.as_deref())
}

#[tauri::command]
pub async fn list_dir(app: AppHandle, path: String) -> AppResult<Vec<DirEntry>> {
    tauri::async_runtime::spawn_blocking(move || list_dir_impl(&app.state::<AppState>(), &path))
        .await
        .map_err(join_error)?
}

#[tauri::command]
pub async fn refresh_path(app: AppHandle, path: String) -> AppResult<Vec<DirEntry>> {
    list_dir(app, path).await
}

#[tauri::command]
pub fn create_directory(
    state: State<'_, AppState>,
    parent: String,
    name: String,
) -> AppResult<String> {
    // Creating an entry is a write, so the parent has to be writable.
    let parent = scope::resolve(&state, &parent, Access::Write)?;
    if !parent.is_dir() {
        return Err(AppError::invalid_argument("The parent is not a directory"));
    }
    let name = validate_entry_name(&name)?;
    let target = parent.join(name);
    require_writable_child(&state, &target)?;
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(AppError::invalid_argument(
            "A file or directory with that name already exists",
        ));
    }
    std::fs::create_dir(&target).map_err(AppError::from)?;
    Ok(display_path(&target))
}

#[tauri::command]
pub async fn rename_path(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> AppResult<String> {
    let source = scope::resolve_entry(&state, &path, Access::Write)?;
    block_registered_root(&state, &source)?;
    let parent = source
        .parent()
        .ok_or_else(|| AppError::invalid_argument("Cannot rename this path"))?;
    let name = validate_entry_name(&new_name)?;
    let target = parent.join(name);
    require_writable_child(&state, &target)?;
    if source == target {
        return Ok(display_path(&source));
    }
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(AppError::invalid_argument(
            "A file or directory with that name already exists",
        ));
    }
    let target_for_rename = target.clone();
    tauri::async_runtime::spawn_blocking(move || {
        inspect_worktrees(&source, true)?;
        rename_entry(&source, &target_for_rename)
    })
    .await
    .map_err(join_error)??;
    state.status_cache.clear();
    Ok(display_path(&target))
}

#[tauri::command]
pub async fn move_path(
    state: State<'_, AppState>,
    path: String,
    destination: String,
    expected_id: Option<String>,
) -> AppResult<MovedEntry> {
    move_path_impl(&state, &path, &destination, expected_id).await
}

async fn move_path_impl(
    state: &AppState,
    path: &str,
    destination: &str,
    expected_id: Option<String>,
) -> AppResult<MovedEntry> {
    let source = scope::resolve_entry(state, path, Access::Write).map_err(|error| {
        if error.code == "path_not_found" && expected_id.is_some() {
            AppError::new("stale_move", "The moved item was removed or replaced")
        } else {
            error
        }
    })?;
    verify_move_identity(&source, expected_id.as_deref())?;
    block_registered_root(state, &source)?;
    let destination = scope::resolve(state, destination, Access::Write)?;
    if !destination.is_dir() {
        return Err(AppError::invalid_argument(
            "The destination is not a directory",
        ));
    }
    if path_for_comparison(&destination).starts_with(path_for_comparison(&source).as_ref()) {
        return Err(AppError::invalid_argument(
            "A directory cannot be moved into itself or one of its descendants",
        ));
    }
    if source.parent() == Some(destination.as_path()) {
        return Ok(MovedEntry::at(&source));
    }
    let name = source
        .file_name()
        .ok_or_else(|| AppError::invalid_argument("Cannot move this path"))?;
    let target = destination.join(name);
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(AppError::invalid_argument(
            "A file or directory with that name already exists",
        ));
    }
    require_writable_child(state, &target)?;
    let entry = tauri::async_runtime::spawn_blocking(move || {
        inspect_worktrees(&source, true)?;
        move_entry(&source, &target, expected_id.as_deref())
    })
    .await
    .map_err(join_error)??;
    state.status_cache.clear();
    Ok(entry)
}

/// The DOM viewport's top-left corner in Wry's macOS drag coordinates.
#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn file_drag_viewport_origin(webview: tauri::Webview) -> AppResult<[f64; 2]> {
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    webview
        .with_webview(move |native| {
            // Tauri provides the live WKWebView on the AppKit main thread.
            let view = unsafe { &*native.inner().cast::<objc2_web_kit::WKWebView>() };
            let bounds = view.bounds();
            let mut corner = bounds.origin;
            let (left, top) = if objc2::available!(macos = 26.0) {
                let insets = unsafe { view.obscuredContentInsets() };
                (insets.left, insets.top)
            } else if view
                .window()
                .is_some_and(|w| !w.titlebarAppearsTransparent())
            {
                // Older WebKit also insets content below an opaque title bar.
                let insets = view.safeAreaInsets();
                (insets.left, insets.top)
            } else {
                (0.0, 0.0)
            };
            corner.x += left;
            corner.y += if view.isFlipped() {
                top
            } else {
                bounds.size.height - top
            };
            let origin = view.convertPoint_toView(corner, None);
            // Wry 0.58 reports (windowX, webviewFrameHeight - windowY) in points.
            let _ = sender.try_send([origin.x, view.frame().size.height - origin.y]);
        })
        .map_err(|error| AppError::new("drag_failed", error.to_string()))?;
    receiver
        .recv()
        .await
        .ok_or_else(|| AppError::new("drag_failed", "Drag window is unavailable"))
}

/// WebView2's native message channel does not depend on Tauri's queued drag
/// events, which are held until the OLE modal loop returns. Feedback is
/// optional and can never prevent or change the actual native drag operation.
#[cfg(windows)]
fn windows_drag_feedback(
    native: tauri::webview::PlatformWebview,
    session_id: u64,
) -> Option<Box<dyn Fn(drag::CursorPosition)>> {
    use std::cell::Cell;
    use webview2_com::CoTaskMemPWSTR;
    use windows_sys::Win32::{Foundation::POINT, Graphics::Gdi::ScreenToClient};
    let controller = native.controller();
    let core = unsafe { controller.CoreWebView2().ok()? };
    let mut parent = Default::default();
    let mut bounds = Default::default();
    unsafe {
        controller.ParentWindow(&mut parent).ok()?;
        controller.Bounds(&mut bounds).ok()?;
    }
    if parent.0.is_null() {
        return None;
    }
    let last = Cell::new(None);
    Some(Box::new(move |position| {
        let mut point = POINT {
            x: position.x,
            y: position.y,
        };
        // The native drag image can itself be a transient overlapping
        // window, so use the WebView client rectangle rather than a HWND hit.
        // This checks only visual feedback; Tauri still validates actual drops.
        let coords = if unsafe { ScreenToClient(parent.0, &mut point) } != 0 {
            let x = point.x - bounds.left;
            let y = point.y - bounds.top;
            (x >= 0 && y >= 0 && x < bounds.right - bounds.left && y < bounds.bottom - bounds.top)
                .then_some((x, y))
        } else {
            None
        };
        if last.replace(coords) == coords {
            return;
        }
        let message = serde_json::json!({
            "roamdirDragFeedback": session_id,
            "position": coords.map(|(x, y)| serde_json::json!({ "x": x, "y": y })),
        });
        let json = CoTaskMemPWSTR::from(message.to_string().as_str());
        let _ = unsafe { core.PostWebMessageAsJson(*json.as_ref().as_pcwstr()) };
    }))
}

/// Start a real OS file drag. The raw drag crate is called behind RoamDir's
/// path scope check, so the webview cannot drag arbitrary filesystem paths.
#[tauri::command]
pub async fn start_file_drag(
    state: State<'_, AppState>,
    app: AppHandle,
    window: Window,
    _webview: tauri::Webview,
    path: String,
    preview: String,
    session_id: u64,
) -> AppResult<()> {
    use base64::Engine;

    let source = scope::resolve_entry(&state, &path, Access::Read)?;
    let invalid_preview = || AppError::invalid_argument("Invalid drag preview");
    if preview.len() > 512 * 1024 {
        return Err(invalid_preview());
    }
    let png = base64::engine::general_purpose::STANDARD
        .decode(preview)
        .map_err(|_| invalid_preview())?;
    let (width, height) =
        image::ImageReader::with_format(std::io::Cursor::new(&png), image::ImageFormat::Png)
            .into_dimensions()
            .map_err(|_| invalid_preview())?;
    if width == 0 || height == 0 || width > 1024 || height > 128 {
        return Err(invalid_preview());
    }
    let preview = drag::Image::Raw(png);
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let callback_app = app.clone();
    let label = window.label().to_owned();
    // Keep native OLE drag initialization on the original UI thread. Moving
    // DoDragDrop to a separate STA breaks button capture and can strand drags.
    #[cfg(windows)]
    _webview
        .with_webview(move |native| {
            let feedback = windows_drag_feedback(native, session_id);
            let ended = move |_, _| {
                let _ = callback_app.emit_to(label.as_str(), "dirdeck:file-drag-ended", session_id);
            };
            let result = drag::start_drag_with_feedback(
                &window,
                drag::DragItem::Files(vec![source]),
                preview,
                ended,
                drag::Options::default(),
                feedback,
            )
            .map_err(|error| error.to_string());
            let _ = sender.try_send(result);
        })
        .map_err(|error| AppError::new("drag_failed", error.to_string()))?;
    #[cfg(not(windows))]
    app.run_on_main_thread(move || {
        let ended = move |_, _| {
            let _ = callback_app.emit_to(label.as_str(), "dirdeck:file-drag-ended", session_id);
        };
        #[cfg(target_os = "linux")]
        let result = window
            .gtk_window()
            .map_err(|error| error.to_string())
            .and_then(|native| {
                drag::start_drag(
                    &native,
                    drag::DragItem::Files(vec![source]),
                    preview,
                    ended,
                    drag::Options::default(),
                )
                .map_err(|error| error.to_string())
            });
        #[cfg(not(target_os = "linux"))]
        let result = drag::start_drag(
            &window,
            drag::DragItem::Files(vec![source]),
            preview,
            ended,
            drag::Options::default(),
        )
        .map_err(|error| error.to_string());
        let _ = sender.try_send(result);
    })
    .map_err(|error| AppError::new("drag_failed", error.to_string()))?;
    receiver
        .recv()
        .await
        .ok_or_else(|| AppError::new("drag_failed", "Drag window is unavailable"))?
        .map_err(|error| AppError::new("drag_failed", error))
}

#[tauri::command]
pub async fn duplicate_path(
    state: State<'_, AppState>,
    path: String,
    new_name: String,
) -> AppResult<String> {
    let source = scope::resolve_entry(&state, &path, Access::Write)?;
    block_registered_root(&state, &source)?;
    let parent = source
        .parent()
        .ok_or_else(|| AppError::invalid_argument("Cannot copy this path"))?
        .to_path_buf();
    let name = if new_name.trim().is_empty() {
        let stem = source
            .file_stem()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_else(|| "copy".into());
        let extension = source
            .extension()
            .map(|value| format!(".{}", value.to_string_lossy()))
            .unwrap_or_default();
        format!("{stem} copy{extension}")
    } else {
        validate_entry_name(&new_name)?
    };
    let target = parent.join(name);
    require_writable_child(&state, &target)?;
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(AppError::invalid_argument(
            "A file or directory with that name already exists",
        ));
    }
    let source_for_copy = source.clone();
    let target_for_copy = target.clone();
    tauri::async_runtime::spawn_blocking(move || {
        copy_to_new_entry(&source_for_copy, &target_for_copy)
    })
    .await
    .map_err(join_error)??;
    state.status_cache.clear();
    Ok(display_path(&target))
}

#[tauri::command]
pub async fn force_delete_path(state: State<'_, AppState>, path: String) -> AppResult<()> {
    let target = scope::resolve_entry(&state, &path, Access::Write)?;
    block_registered_root(&state, &target)?;
    let target_for_remove = target.clone();
    tauri::async_runtime::spawn_blocking(move || -> AppResult<()> {
        let linked_worktrees = inspect_worktrees(&target_for_remove, false)?;
        remove_entry(&target_for_remove)?;
        for entry in linked_worktrees {
            entry.clean_after_delete();
        }
        Ok(())
    })
    .await
    .map_err(join_error)??;

    state.status_cache.clear();
    let record = OperationRecord {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "force_delete".into(),
        target_path: Some(display_path(&target)),
        status: "ok".into(),
        detail: Some("Force deleted without Trash".into()),
        created_at: now_ms(),
    };
    {
        let db = state.db.lock().unwrap();
        let _ = crate::store::record_operation(&db, &record);
    }
    Ok(())
}

#[tauri::command]
pub async fn trash_path(state: State<'_, AppState>, path: String) -> AppResult<&'static str> {
    let target = scope::resolve_entry(&state, &path, Access::Write)?;
    block_registered_root(&state, &target)?;

    let git_bin = state.git_bin();
    let target_for_trash = target.clone();
    let (disposition, detail, worktree_count) = tauri::async_runtime::spawn_blocking(move || {
        let descendants = inspect_worktrees(&target_for_trash, false)?;
        let mut blockers = Vec::new();
        for entry in &descendants {
            match git_view::preflight_worktree(&git_bin, &entry.path) {
                Ok(check) if check.safe_to_remove => {}
                Ok(check) => blockers.push(format!(
                    "{}: {}",
                    display_path(&entry.path),
                    check.blockers_message()
                )),
                Err(error) => {
                    blockers.push(format!("{}: {}", display_path(&entry.path), error.message))
                }
            }
        }
        if !blockers.is_empty() {
            return Err(AppError::new(
                "worktree_has_uncommitted_changes",
                format!(
                    "Refusing to delete a worktree that could not be removed safely:\n{}",
                    blockers.join("\n")
                ),
            ));
        }
        let (disposition, detail) = delete_to_trash_or_direct(&target_for_trash, system_trash)?;
        if disposition == "deleted" {
            for entry in &descendants {
                entry.clean_after_delete();
            }
        }
        Ok((disposition, detail, descendants.len()))
    })
    .await
    .map_err(join_error)??;

    state.status_cache.clear();
    let record = OperationRecord {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "trash_path".into(),
        target_path: Some(display_path(&target)),
        status: "ok".into(),
        detail: Some(if worktree_count == 0 {
            detail
        } else if disposition == "trashed" {
            format!(
                "{detail}; {} linked worktree(s) can be restored to their original paths",
                worktree_count
            )
        } else {
            format!("{detail}; cleaned up {} linked worktree(s)", worktree_count)
        }),
        created_at: now_ms(),
    };
    {
        let db = state.db.lock().unwrap();
        let _ = crate::store::record_operation(&db, &record);
    }
    Ok(disposition)
}

#[tauri::command]
pub fn read_file_preview(state: State<'_, AppState>, path: String) -> AppResult<FilePreview> {
    let target = scope::resolve(&state, &path, Access::Read)?;
    files::read_preview(&target)
}

/// Read an image for inline display in the webview.
///
/// The path goes through the same authorisation as every other file
/// operation, so an image can only be previewed from a registered root or a
/// known worktree.
#[tauri::command]
pub fn read_image_preview(state: State<'_, AppState>, path: String) -> AppResult<ImagePreview> {
    let target = scope::resolve(&state, &path, Access::Read)?;
    crate::images::read_image(&target)
}

/// Read a PDF for inline display in the webview.
///
/// The document is inlined as base64 and rendered by PDF.js on the frontend;
/// the backend only checks the header and the size cap.
#[tauri::command]
pub fn read_pdf_preview(state: State<'_, AppState>, path: String) -> AppResult<PdfPreview> {
    let target = scope::resolve(&state, &path, Access::Read)?;
    crate::pdf::read_pdf(&target)
}

#[tauri::command]
pub fn open_file(state: State<'_, AppState>, path: String) -> AppResult<()> {
    let target = scope::resolve(&state, &path, Access::Read)?;
    if !target.is_file() {
        return Err(AppError::invalid_argument(
            "The selected path is not a file",
        ));
    }
    crate::platform::open_file(&target)
}

/// Open an http(s) or mailto link in the system browser.
///
/// This is deliberately narrower than `open_file`: a rendered Markdown or
/// HTML document must never be able to launch an arbitrary scheme.
#[tauri::command]
pub fn open_url(url: String) -> AppResult<()> {
    crate::platform::open_url(&url)
}

#[tauri::command]
pub fn list_editors() -> Vec<EditorInfo> {
    crate::editors::list()
}

#[tauri::command]
pub fn open_in_editor(
    state: State<'_, AppState>,
    path: String,
    editor_id: String,
) -> AppResult<()> {
    let target = scope::resolve(&state, &path, Access::Read)?;
    crate::editors::open(&editor_id, &target)
}

#[tauri::command]
pub fn open_in_terminal(state: State<'_, AppState>, path: String) -> AppResult<()> {
    let canonical_path = scope::resolve(&state, &path, Access::Read)?;
    crate::platform::open_terminal(&canonical_path)
}

#[tauri::command]
pub fn reveal_path(state: State<'_, AppState>, path: String) -> AppResult<()> {
    let canonical_path = scope::resolve(&state, &path, Access::Read)?;
    crate::platform::reveal(&canonical_path)
}

/// The programs that can open a path, each with the icon of the program.
#[tauri::command]
pub fn list_open_with_apps(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<Vec<OpenWithApp>> {
    let canonical_path = scope::resolve(&state, &path, Access::Read)?;
    let prefs = state.prefs.read().unwrap().clone();
    Ok(crate::open_with::list(
        &canonical_path,
        prefs.open_with_apps.as_deref().unwrap_or_default(),
    ))
}

#[tauri::command]
pub fn prepare_open_with_icon(path: String) -> AppResult<String> {
    crate::open_with::prepare_icon(Path::new(&path))
}

#[tauri::command]
pub async fn file_manager_icon() -> AppResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(crate::open_with::file_manager_icon)
        .await
        .map_err(join_error)
}

/// Prepare the application chosen in the Settings file picker.
#[tauri::command]
pub fn prepare_open_with_application(path: String) -> AppResult<OpenWithApp> {
    crate::open_with::prepare_application(Path::new(&path))
}

/// Open a path with one of the saved programs.
#[tauri::command]
pub fn open_with_app(state: State<'_, AppState>, path: String, app_id: String) -> AppResult<()> {
    let canonical_path = scope::resolve(&state, &path, Access::Read)?;
    let prefs = state.prefs.read().unwrap().clone();
    crate::open_with::open(
        &canonical_path,
        &app_id,
        prefs.open_with_apps.as_deref().unwrap_or_default(),
    )
}

enum TrashFailure {
    Unavailable(String),
    Other(String),
}

fn system_trash(path: &Path) -> Result<(), TrashFailure> {
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{
            NSCocoaErrorDomain, NSFeatureUnsupportedError, NSFileManager, NSSearchPathDirectory,
            NSSearchPathDomainMask, NSURL,
        };
        // Finder supports Put Back but exposes only the osascript exit status on failure.
        // Check volume support separately so an Apple Events denial or cancellation stays an error.
        if let Some(url) = path.parent().and_then(NSURL::from_directory_path) {
            if let Err(error) = NSFileManager::defaultManager()
                .URLForDirectory_inDomain_appropriateForURL_create_error(
                    NSSearchPathDirectory::TrashDirectory,
                    NSSearchPathDomainMask::UserDomainMask,
                    Some(&url),
                    false,
                )
            {
                if error.code() == NSFeatureUnsupportedError
                    && &*error.domain() == unsafe { NSCocoaErrorDomain }
                {
                    return Err(TrashFailure::Unavailable(error.to_string()));
                }
            }
        }
    }
    trash::delete(path).map_err(|error| {
        #[cfg(windows)]
        if let trash::Error::Os { code, .. } = &error {
            use windows_sys::Win32::UI::Shell::{
                COPYENGINE_E_RECYCLE_BIN_NOT_FOUND, COPYENGINE_E_RECYCLE_FORCE_NUKE,
            };
            if matches!(
                *code,
                COPYENGINE_E_RECYCLE_BIN_NOT_FOUND | COPYENGINE_E_RECYCLE_FORCE_NUKE
            ) {
                return TrashFailure::Unavailable(error.to_string());
            }
        }
        #[cfg(target_os = "linux")]
        if let trash::Error::FileSystem { source, .. } = &error {
            if source.kind() == std::io::ErrorKind::Unsupported {
                return TrashFailure::Unavailable(error.to_string());
            }
        }
        TrashFailure::Other(error.to_string())
    })
}

fn delete_to_trash_or_direct(
    target: &Path,
    trash_operation: impl FnOnce(&Path) -> Result<(), TrashFailure>,
) -> AppResult<(&'static str, String)> {
    match trash_operation(target) {
        Ok(()) => Ok(("trashed", "Moved to system Trash".into())),
        Err(TrashFailure::Other(error)) => Err(AppError::new(
            "io_error",
            format!("Could not move {} to Trash: {error}", display_path(target)),
        )),
        Err(TrashFailure::Unavailable(reason)) => {
            remove_entry(target)?;
            Ok((
                "deleted",
                format!("Trash unavailable ({reason}); deleted permanently"),
            ))
        }
    }
}

fn validate_entry_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." {
        return Err(AppError::invalid_argument("A file name is required"));
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') || name.len() > 255 {
        return Err(AppError::invalid_argument(
            "The name cannot contain path separators or exceed 255 bytes",
        ));
    }
    if cfg!(windows) && name.contains(':') {
        return Err(AppError::invalid_argument(
            "A Windows file name cannot contain a colon",
        ));
    }
    Ok(name.to_string())
}

fn require_writable_child(state: &AppState, target: &Path) -> AppResult<()> {
    if !scope::Scope::classify(state, target).allows_write() {
        return Err(AppError::path_out_of_scope(&display_path(target)));
    }
    Ok(())
}

fn block_registered_root(state: &AppState, target: &Path) -> AppResult<()> {
    let is_dir = std::fs::symlink_metadata(target)?.is_dir();
    let roots: Vec<_> = state
        .roots
        .read()
        .unwrap()
        .iter()
        .map(|root| PathBuf::from(&root.path))
        .collect();
    let key = path_for_comparison(target);
    for root in &roots {
        for ancestor in root.ancestors() {
            // APFS and Windows can open an existing directory under another spelling.
            if path_for_comparison(ancestor) == key
                || (is_dir && scope::same_entry(ancestor, target))
            {
                return Err(AppError::invalid_argument(if ancestor == root {
                    "A registered root cannot be changed from the tree"
                } else {
                    "This directory contains a registered root and cannot be changed"
                }));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod move_tests {
    use super::*;
    use crate::models::{Preferences, Root};

    fn state_with_root(path: &Path) -> AppState {
        let root = Root {
            id: "root".into(),
            name: "Root".into(),
            path: display_path(&path.canonicalize().unwrap()),
            created_at: 0,
            last_opened_at: None,
            sort_order: 0,
        };
        AppState::new(
            rusqlite::Connection::open_in_memory().unwrap(),
            vec![root],
            Preferences::default(),
            std::env::temp_dir(),
            None,
        )
    }

    #[test]
    fn moves_a_file_and_rejects_an_existing_name() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("root");
        let destination = root.join("destination");
        std::fs::create_dir_all(&destination).unwrap();
        let source = root.join("item.txt");
        std::fs::write(&source, "original").unwrap();
        let state = state_with_root(&root);

        let moved = tauri::async_runtime::block_on(move_path_impl(
            &state,
            &display_path(&source),
            &display_path(&destination),
            None,
        ))
        .unwrap();
        assert_eq!(
            moved.path,
            display_path(&destination.canonicalize().unwrap().join("item.txt"))
        );
        assert!(!source.exists());
        assert_eq!(std::fs::read_to_string(&moved.path).unwrap(), "original");

        std::fs::write(&source, "new").unwrap();
        let error = tauri::async_runtime::block_on(move_path_impl(
            &state,
            &display_path(&source),
            &display_path(&destination),
            None,
        ))
        .unwrap_err();
        assert_eq!(error.code, "invalid_argument");
        assert_eq!(std::fs::read_to_string(&source).unwrap(), "new");
        assert_eq!(std::fs::read_to_string(&moved.path).unwrap(), "original");
    }

    #[test]
    fn undo_restores_an_edited_item_and_preserves_an_unrelated_replacement() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let dest = root.join("dest");
        std::fs::create_dir(&dest).unwrap();
        let source = root.join("item");
        let state = state_with_root(&root);
        let apply = |source: &Path, dest: &Path, id: Option<String>| {
            tauri::async_runtime::block_on(move_path_impl(
                &state,
                &display_path(source),
                &display_path(dest),
                id,
            ))
        };

        std::fs::write(&source, "initial").unwrap();
        let moved = apply(&source, &dest, None).unwrap();
        let at_dest = Path::new(&moved.path);
        std::fs::write(at_dest, "edited").unwrap();
        apply(at_dest, &root, Some(moved.id.unwrap())).unwrap();
        assert_eq!(std::fs::read_to_string(&source).unwrap(), "edited");

        let moved = apply(&source, &dest, None).unwrap();
        std::fs::remove_file(at_dest).unwrap();
        std::fs::write(at_dest, "replacement").unwrap();
        let error = apply(at_dest, &root, Some(moved.id.unwrap())).unwrap_err();
        assert_eq!(error.code, "stale_move");
        assert!(!source.exists());
        assert_eq!(std::fs::read_to_string(at_dest).unwrap(), "replacement");
    }

    #[test]
    fn undo_will_not_move_a_replacement_with_the_same_name() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let destination = root.join("destination");
        std::fs::create_dir(&destination).unwrap();
        let source = root.join("entry");
        std::fs::write(&source, "original").unwrap();
        let state = state_with_root(root);
        let moved = tauri::async_runtime::block_on(move_path_impl(
            &state,
            &display_path(&source),
            &display_path(&destination),
            None,
        ))
        .unwrap();
        let Some(id) = moved.id else { return }; // Some volumes cannot identify entries for undo.
        std::fs::rename(&moved.path, destination.join("other")).unwrap();
        std::fs::write(&moved.path, "replacement").unwrap();
        let error = tauri::async_runtime::block_on(move_path_impl(
            &state,
            &moved.path,
            &display_path(root),
            Some(id),
        ))
        .unwrap_err();
        assert_eq!(error.code, "stale_move");
        assert_eq!(std::fs::read_to_string(&moved.path).unwrap(), "replacement");
        assert!(!source.exists());
    }

    #[test]
    fn protects_an_ancestor_of_a_registered_root_including_case_aliases() {
        let temp = tempfile::tempdir().unwrap();
        let parent = temp.path().canonicalize().unwrap().join("Workspace");
        let nested = parent.join("nested");
        std::fs::create_dir_all(&nested).unwrap();
        let state = state_with_root(&nested);
        assert!(block_registered_root(&state, &parent).is_err());
        assert!(block_registered_root(&state, &nested).is_err());
        let alias = parent.with_file_name("WORKSPACE");
        if alias.exists() {
            assert!(block_registered_root(&state, &alias).is_err());
        }
    }

    #[test]
    fn refuses_a_directory_moved_into_itself_or_a_descendant() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("root");
        let child = root.join("folder/child");
        std::fs::create_dir_all(&child).unwrap();
        let state = state_with_root(&root);

        for destination in [&root.join("folder"), &child] {
            let error = tauri::async_runtime::block_on(move_path_impl(
                &state,
                &display_path(&root.join("folder")),
                &display_path(destination),
                None,
            ))
            .unwrap_err();
            assert_eq!(error.code, "invalid_argument");
        }
        assert!(child.exists());
    }
}

#[cfg(test)]
mod deletion_tests {
    use super::*;

    #[test]
    fn falls_back_to_permanent_deletion_only_when_trash_is_unsupported() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("item.txt");
        std::fs::write(&file, "data").unwrap();

        let (disposition, _) = delete_to_trash_or_direct(&file, |_| {
            Err(TrashFailure::Unavailable("Trash unavailable".into()))
        })
        .unwrap();
        assert_eq!(disposition, "deleted");
        assert!(!file.exists());

        std::fs::write(&file, "data").unwrap();
        assert!(
            delete_to_trash_or_direct(&file, |_| Err(TrashFailure::Other(
                "Permission denied".into()
            )))
            .is_err()
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "data");
        let (disposition, _) = delete_to_trash_or_direct(&file, |_| Ok(())).unwrap();
        assert_eq!(disposition, "trashed");
        assert!(
            file.exists(),
            "direct deletion must not run after Trash succeeds"
        );
    }
}

#[cfg(all(test, windows))]
mod windows_tree_scope_tests {
    use super::*;
    use crate::models::{Preferences, Root};

    fn state_with_root(path: String) -> AppState {
        let root = Root {
            id: "root".into(),
            name: "Root".into(),
            path,
            created_at: 0,
            last_opened_at: None,
            sort_order: 0,
        };
        AppState::new(
            rusqlite::Connection::open_in_memory().unwrap(),
            vec![root],
            Preferences::default(),
            std::env::temp_dir(),
            None,
        )
    }

    #[test]
    fn lists_a_saved_drive_root() {
        let temp = tempfile::tempdir().unwrap();
        let canonical = temp.path().canonicalize().unwrap();
        let drive = canonical.ancestors().last().unwrap();
        let saved = display_path(drive);
        assert!(saved.ends_with(":/"), "{saved}");
        assert_ne!(Path::new(&saved), drive);
        let state = state_with_root(saved.clone());

        list_dir_impl(&state, &saved).unwrap();
        list_dir_impl(&state, &saved.to_ascii_lowercase()).unwrap();
        assert_eq!(state.owner_root(&canonical).unwrap().id, "root");
    }

    #[test]
    fn lists_a_saved_subdirectory_and_preserves_scope() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Workspace");
        let child = root.join("Child");
        let sibling = temp.path().join("Workspace-other");
        let git_dir = root.join(".GIT");
        for dir in [&child, &sibling, &git_dir] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let canonical = root.canonicalize().unwrap();
        let saved = display_path(&canonical);
        let state = state_with_root(saved.clone());

        let entries = list_dir_impl(&state, &saved).unwrap();
        let listed_child = entries.iter().find(|entry| entry.name == "Child").unwrap();
        list_dir_impl(&state, &listed_child.path).unwrap();
        assert_eq!(state.owner_root(&canonical).unwrap().id, "root");
        for denied in [sibling, git_dir] {
            let error = list_dir_impl(&state, &display_path(&denied)).unwrap_err();
            assert_eq!(error.code, "path_out_of_scope");
        }
        let error = block_registered_root(&state, &canonical).unwrap_err();
        assert_eq!(error.code, "invalid_argument");
        assert!(validate_entry_name("name:stream").is_err());
    }

    #[test]
    fn compares_windows_drive_and_network_path_prefixes() {
        let drive_root = path_for_comparison(Path::new("D:/"));
        assert!(Path::new(r"\\?\D:\app").starts_with(drive_root.as_ref()));

        let canonical_share = Path::new(r"\\?\UNC\server\share\Workspace");
        let stored = display_path(canonical_share);
        assert_eq!(stored, "//server/share/Workspace");
        assert_eq!(
            path_for_comparison(Path::new(&stored)).as_ref(),
            canonical_share
        );
    }
}

mod app_state;
mod commands;
mod editors;
mod error;
mod files;
mod git;
mod git_exec;
mod git_ops;
mod git_status_cache;
mod git_view;
mod images;
mod models;
mod open_with;
mod pdf;
mod platform;
mod scan;
mod scope;
mod store;
mod terminal;
mod watch;

use app_state::AppState;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

/// Development helper: scan a directory and return the JSON summary without
/// starting Tauri. Used by `dirdeck --scan <path>` and by the fixture checks.
pub fn debug_scan_json(path: &str) -> Result<String, String> {
    let prefs = models::Preferences {
        scan_depth: 16,
        ..models::Preferences::default()
    };
    let outcome = scan::scan_root(std::path::Path::new(path), "debug", "debug", &prefs, false);
    serde_json::to_string_pretty(&outcome.summary).map_err(|err| err.to_string())
}

/// Development helper: scan a directory and dump the lazy directory listings
/// alongside the summary. Used by the headless UI harness.
pub fn debug_tree_json(path: &str) -> Result<String, String> {
    use std::collections::HashMap;

    let prefs = models::Preferences {
        scan_depth: 16,
        ..models::Preferences::default()
    };
    let outcome = scan::scan_root(std::path::Path::new(path), "debug", "debug", &prefs, false);
    let root = git::canonical(std::path::Path::new(path));
    let mut dirs: HashMap<String, Vec<models::DirEntry>> = HashMap::new();
    let mut queue = vec![root];
    let mut visited = 0usize;
    while let Some(dir) = queue.pop() {
        let entries =
            scan::list_dir(&dir, &prefs, Some(&outcome.cache)).map_err(|err| err.message)?;
        for entry in &entries {
            if entry.has_children && !entry.is_symlink {
                queue.push(std::path::PathBuf::from(&entry.path));
            }
        }
        dirs.insert(git::display_path(&dir), entries);
        visited += 1;
        if visited >= 600 {
            break;
        }
    }
    let payload = serde_json::json!({
        "summary": outcome.summary,
        "dirs": dirs,
    });
    serde_json::to_string_pretty(&payload).map_err(|err| err.to_string())
}

/// Development helper: dump Git viewer data (changes, refs, log, stashes,
/// commit details and a few diffs) as JSON for the UI harness.
pub fn debug_git_json(path: &str) -> Result<String, String> {
    use std::collections::HashMap;

    let prefs = models::Preferences::default();
    let git_bin = git::git_bin(prefs.git_path.as_deref());
    let repo = git::canonical(std::path::Path::new(path));
    let changes = git_view::changes(&git_bin, &repo).map_err(|err| err.message)?;
    let refs = git_view::refs(&git_bin, &repo).map_err(|err| err.message)?;
    let log = git_view::log(&git_bin, &repo, 300, 0, true).map_err(|err| err.message)?;
    let stashes = git_view::stashes(&git_bin, &repo).map_err(|err| err.message)?;

    let mut commit_details: HashMap<String, models::CommitDetail> = HashMap::new();
    let mut diffs: HashMap<String, models::DiffResult> = HashMap::new();
    for commit in log.iter().take(10) {
        if let Ok(detail) = git_view::commit_detail(&git_bin, &repo, &commit.hash) {
            diffs.insert(
                format!("commit|{}|", commit.hash),
                git_view::diff(&git_bin, &repo, "commit", Some(&commit.hash), None)
                    .map_err(|err| err.message)?,
            );
            for file in detail.files.iter().take(6) {
                if let Ok(diff) = git_view::diff(
                    &git_bin,
                    &repo,
                    "commit",
                    Some(&commit.hash),
                    Some(&file.path),
                ) {
                    diffs.insert(format!("commit|{}|{}", commit.hash, file.path), diff);
                }
            }
            commit_details.insert(commit.hash.clone(), detail);
        }
    }
    for file in changes.files.iter().take(20) {
        if file.untracked {
            if let Ok(diff) = git_view::diff(&git_bin, &repo, "untracked", None, Some(&file.path)) {
                diffs.insert(format!("untracked||{}", file.path), diff);
            }
        } else {
            if let Ok(diff) = git_view::diff(&git_bin, &repo, "working", None, Some(&file.path)) {
                diffs.insert(format!("working||{}", file.path), diff);
            }
            if let Ok(diff) = git_view::diff(&git_bin, &repo, "staged", None, Some(&file.path)) {
                diffs.insert(format!("staged||{}", file.path), diff);
            }
        }
    }

    let payload = serde_json::json!({
        "repo": git::display_path(&repo),
        "changes": changes,
        "refs": refs,
        "log": log,
        "stashes": stashes,
        "commitDetails": commit_details,
        "diffs": diffs,
    });
    serde_json::to_string_pretty(&payload).map_err(|err| err.to_string())
}

/// Development helper: print a file preview without starting the GUI.
pub fn debug_preview_json(path: &str) -> Result<String, String> {
    let preview = files::read_preview(std::path::Path::new(path)).map_err(|err| err.message)?;
    serde_json::to_string_pretty(&preview).map_err(|err| err.to_string())
}

/// Development helper: list detected editors without starting the GUI.
pub fn debug_editors_json() -> Result<String, String> {
    serde_json::to_string_pretty(&editors::list()).map_err(|err| err.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with_root(None)
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

struct TrayMenuItems {
    show: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

#[tauri::command]
fn set_tray_labels(app: tauri::AppHandle, show: String, quit: String) -> Result<(), String> {
    if let Some(items) = app.try_state::<TrayMenuItems>() {
        items.show.set_text(show).map_err(|err| err.to_string())?;
        items.quit.set_text(quit).map_err(|err| err.to_string())?;
    }
    Ok(())
}

fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray_show", "Show RoamDir", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "tray_quit", "Quit RoamDir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &separator, &quit])?;

    #[cfg(target_os = "macos")]
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png")).ok();
    #[cfg(not(target_os = "macos"))]
    let icon = app
        .default_window_icon()
        .cloned()
        .or_else(|| tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png")).ok());
    let Some(icon) = icon else {
        eprintln!("[dirdeck] no icon available for the tray");
        return Ok(());
    };

    #[cfg(target_os = "macos")]
    let builder = TrayIconBuilder::new().icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = TrayIconBuilder::new().icon(icon);

    builder
        .tooltip("RoamDir")
        .menu(&menu)
        // A left click brings the window back; the menu stays on the right
        // click. macOS can push the menu bar item out of view, so the Dock
        // icon and a second launch are the paths that must not fail.
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_show" => show_main_window(app),
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    app.manage(TrayMenuItems { show, quit });
    eprintln!("[dirdeck] tray ready");

    Ok(())
}

/// Launch the app, optionally registering and focusing a root directory.
pub fn run_with_root(startup_root: Option<String>) {
    let startup_root = startup_root.or_else(|| {
        std::env::var("ROAMDIR_STARTUP_ROOT")
            .or_else(|_| std::env::var("DIRDECK_STARTUP_ROOT"))
            .ok()
    });
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // Visibility is owned by the tray/window lifecycle: restoring a
                // "hidden" state would start the app with no window at all.
                // The plugin does not keep the minimized state, so the app
                // never starts with a window that is only in the Dock.
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    // Minimize to the taskbar instead of hiding the window.
                    // A tray item can be pushed out of view — on macOS the
                    // camera indicator does that — and then the app would be
                    // unreachable. The taskbar icon is always there.
                    let _ = window.minimize();
                }
            }
        })
        .setup(move |app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db = store::open(&data_dir.join("data.db"))?;
            let mut roots = store::load_roots(&db)?;
            let mut prefs = store::load_preferences(&db)?;
            if open_with::initialize(&mut prefs) {
                store::save_preferences(&db, &prefs)?;
            }

            // A Git path that was stored before the validation existed, or
            // that was edited in the database, must never reach
            // `Command::new`. Fall back to the Git from `PATH` when the
            // stored value is not a usable Git executable.
            match commands::validate_git_path(prefs.git_path.clone()) {
                Ok(validated) => prefs.git_path = validated,
                Err(err) => {
                    eprintln!(
                        "[dirdeck] ignoring the stored Git path ({}): {}",
                        prefs.git_path.clone().unwrap_or_default(),
                        err.message
                    );
                    prefs.git_path = None;
                }
            }

            if let Some(target) = startup_root.as_deref() {
                let path = git::canonical(std::path::Path::new(target));
                if path.is_dir() {
                    let path_string = git::display_path(&path);
                    let now = git::now_ms();
                    if let Some(existing) = roots.iter_mut().find(|root| root.path == path_string) {
                        existing.last_opened_at = Some(now);
                        store::touch_root(&db, &existing.id, now)?;
                    } else {
                        let sort_order =
                            roots.iter().map(|root| root.sort_order).max().unwrap_or(-1) + 1;
                        let root = models::Root {
                            id: uuid::Uuid::new_v4().to_string(),
                            path: path_string,
                            name: path
                                .file_name()
                                .map(|name| name.to_string_lossy().into_owned())
                                .unwrap_or_else(|| target.to_string()),
                            created_at: now,
                            last_opened_at: Some(now),
                            sort_order,
                        };
                        store::insert_root(&db, &root)?;
                        roots.push(root);
                    }
                } else {
                    eprintln!("[dirdeck] --root is not a directory: {target}");
                }
            }

            let git_version = git::git_version(&git::git_bin(prefs.git_path.as_deref()));
            #[cfg(debug_assertions)]
            eprintln!(
                "[dirdeck] data={} roots={} git={:?}",
                data_dir.display(),
                roots.len(),
                git_version
            );
            app.manage(AppState::new(
                db,
                roots,
                prefs,
                data_dir.clone(),
                git_version,
            ));
            // The themes of the user may appear in the themes directory at
            // any time, so the directory is watched.
            let _ = commands::start_watcher(app.handle().clone(), data_dir);
            setup_tray(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_tray_labels,
            commands::list_roots,
            commands::add_root,
            commands::remove_root,
            commands::rename_root,
            commands::touch_root,
            commands::scan_root,
            commands::list_dir,
            commands::refresh_path,
            commands::get_git_statuses,
            commands::get_git_status,
            commands::get_repo_detail,
            commands::get_repo_family,
            commands::watch_root,
            commands::unwatch_root,
            commands::get_preferences,
            commands::set_preferences,
            commands::list_themes,
            commands::read_theme_file,
            commands::read_theme_asset,
            commands::read_theme_source,
            commands::themes_directory,
            commands::import_theme,
            commands::remove_theme,
            commands::get_runtime_info,
            commands::reveal_path,
            commands::open_in_terminal,
            commands::get_git_changes,
            commands::get_git_log,
            commands::get_git_commit,
            commands::get_git_diff,
            commands::get_git_refs,
            commands::get_git_file_history,
            commands::get_git_stashes,
            commands::preflight_worktree_remove,
            commands::run_git_operation,
            commands::list_operations,
            commands::open_file,
            commands::open_url,
            commands::trash_path,
            commands::read_file_preview,
            commands::read_image_preview,
            commands::read_pdf_preview,
            commands::list_editors,
            commands::open_in_editor,
            commands::list_open_with_apps,
            commands::prepare_open_with_icon,
            commands::file_manager_icon,
            commands::prepare_open_with_application,
            commands::open_with_app,
            commands::create_directory,
            commands::rename_path,
            commands::move_path,
            #[cfg(target_os = "macos")]
            commands::file_drag_viewport_origin,
            commands::start_file_drag,
            commands::duplicate_path,
            commands::force_delete_path,
            commands::terminal_open,
            commands::terminal_write,
            commands::terminal_resize,
            commands::terminal_close,
            commands::terminal_ack,
            commands::terminal_diagnostics_set,
            commands::terminal_diagnostics_snapshot,
            commands::terminal_diagnostics_clear,
        ])
        .build(tauri::generate_context!())
        .expect("error while building RoamDir")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } => {
                if !has_visible_windows {
                    show_main_window(app);
                }
            }
            tauri::RunEvent::Exit => {
                if let Some(state) = app.try_state::<AppState>() {
                    terminal::close_all(state.inner());
                }
            }
            _ => {}
        });
}

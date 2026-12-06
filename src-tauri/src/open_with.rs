//! The programs that can open a path.
//!
//! The context menu of the tree offers the programs that are installed on the
//! machine and lets users configure other applications for files and folders.

#[cfg(windows)]
mod windows;

use crate::error::{AppError, AppResult};
use crate::models::{CustomOpenWithApp, OpenWithApp, OpenWithCommandOverride, Preferences};
use base64::Engine;
#[cfg(target_os = "macos")]
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
#[cfg(target_os = "macos")]
use std::sync::Mutex;
use std::sync::OnceLock;

/// The default application of the system: the one that opens a path when no
/// program is named.
pub const DEFAULT_ID: &str = "default";
#[cfg(target_os = "macos")]
pub const DEFAULT_APP_COMMAND: &str = "open \"{path}\"";

#[cfg(windows)]
pub const DEFAULT_APP_COMMAND: &str = "\"{path}\"";
#[cfg(not(any(target_os = "macos", windows)))]
pub const DEFAULT_APP_COMMAND: &str = "xdg-open \"{path}\"";

/// The terminals that are looked for, by the name of their bundle.
#[cfg(target_os = "macos")]
const TERMINALS: [&str; 9] = [
    "Terminal",
    "iTerm",
    "Ghostty",
    "Warp",
    "WezTerm",
    "Alacritty",
    "kitty",
    "Rio",
    "Hyper",
];

/// The browsers that are looked for, by the name of their bundle.
#[cfg(target_os = "macos")]
const BROWSERS: [&str; 2] = ["Google Chrome", "Safari"];

/// The extensions a preview can open.
#[cfg(target_os = "macos")]
const PREVIEW_EXTENSIONS: [&str; 14] = [
    "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "svg", "pdf", "mp4",
    "mov",
];

/// The extensions a browser can open.
#[cfg(any(target_os = "macos", windows))]
const BROWSER_EXTENSIONS: [&str; 2] = ["html", "htm"];

/// A program that can open a path.
struct Candidate {
    /// The name the program is known by in the menu.
    id: String,
    /// The name of the program, as it is shown.
    name: String,
    /// The application bundle or executable. The default handler has no path.
    application: Option<PathBuf>,
    /// What the program is, so the menu can group them.
    kind: &'static str,
    /// Which of the programs come first; the smaller the sooner.
    priority: u8,
    supports_files: bool,
    supports_folders: bool,
    /// File extensions without a leading dot. Empty means every file type.
    extensions: Vec<String>,
    command: String,
}

impl Candidate {
    fn from_saved(app: &OpenWithApp) -> Self {
        Self {
            id: app.id.clone(),
            name: app.name.clone(),
            application: app.path.as_ref().map(PathBuf::from),
            kind: "saved",
            priority: 0,
            supports_files: app.supports_files,
            supports_folders: app.supports_folders,
            extensions: vec![],
            command: app.command.clone(),
        }
    }

    fn supports(&self, path: Option<&Path>) -> bool {
        let Some(path) = path else {
            return true;
        };
        if path.is_dir() {
            return self.supports_folders;
        }
        self.supports_files && (self.extensions.is_empty() || has_extension(path, &self.extensions))
    }

    fn into_app(self) -> OpenWithApp {
        let icon = self.application.as_deref().and_then(application_icon);
        let path = self.application.as_deref().map(crate::git::display_path);
        OpenWithApp {
            id: self.id,
            name: self.name,
            kind: self.kind.to_string(),
            icon,
            path,
            supports_files: self.supports_files,
            supports_folders: self.supports_folders,
            extensions: self.extensions,
            command: self.command,
        }
    }
}

/// Discover applications once, preserving the choices from older preferences.
pub fn initialize(prefs: &mut Preferences) -> bool {
    if prefs.open_with_apps.is_some() {
        return false;
    }
    let legacy = std::mem::take(&mut prefs.custom_open_with_apps);
    let hidden = std::mem::take(&mut prefs.hidden_open_with_apps);
    let overrides = std::mem::take(&mut prefs.open_with_command_overrides);
    let mut apps: Vec<_> = candidates(None, &[], &hidden, &overrides)
        .into_iter()
        .filter(|app| {
            let Some(path) = &app.application else {
                return true;
            };
            !legacy.iter().any(|saved| {
                crate::git::canonical(Path::new(&saved.path)) == crate::git::canonical(path)
            })
        })
        .map(Candidate::into_app)
        .collect();
    apps.extend(legacy.into_iter().map(|app| {
        let path = Path::new(&app.path);
        OpenWithApp {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "custom".into(),
            icon: application_icon(path),
            name: app.name,
            path: Some(app.path),
            command: app.command,
            supports_files: app.supports_files,
            supports_folders: app.supports_folders,
            extensions: app.extensions,
        }
    }));
    prefs.open_with_apps = Some(apps);
    true
}

fn supports_target(app: &OpenWithApp, path: &Path) -> bool {
    if path.is_dir() {
        return app.supports_folders;
    }
    app.supports_files && (app.extensions.is_empty() || has_extension(path, &app.extensions))
}

pub fn list(path: &Path, apps: &[OpenWithApp]) -> Vec<OpenWithApp> {
    apps.iter()
        .filter(|app| supports_target(app, path))
        .cloned()
        .collect()
}

#[cfg(all(test, windows))]
fn list_builtins() -> Vec<OpenWithApp> {
    candidates(None, &[], &[], &[])
        .into_iter()
        .map(Candidate::into_app)
        .collect()
}

pub fn open(path: &Path, app_id: &str, apps: &[OpenWithApp]) -> AppResult<()> {
    let app = apps
        .iter()
        .find(|app| app.id == app_id && supports_target(app, path))
        .ok_or_else(|| AppError::new("app_not_found", "This Open With shortcut is unavailable"))?;
    let application = app.path.as_ref().map(PathBuf::from);
    if (app.command.contains("{executable}") || app.command.contains("{app}"))
        && application
            .as_deref()
            .is_some_and(|program| !is_application(program))
    {
        return Err(AppError::new(
            "app_unavailable",
            format!("Cannot find {}", app.path.as_deref().unwrap_or_default()),
        ));
    }
    execute_candidate(&Candidate::from_saved(app), path)
        .map_err(|error| AppError::new("app_launch_failed", error.message))
}

/// The programs that can open a path.
fn candidates(
    path: Option<&Path>,
    custom_apps: &[CustomOpenWithApp],
    hidden_apps: &[String],
    command_overrides: &[OpenWithCommandOverride],
) -> Vec<Candidate> {
    let mut out = vec![Candidate {
        id: DEFAULT_ID.to_string(),
        name: "Default app".to_string(),
        application: None,
        kind: "default",
        priority: 0,
        supports_files: true,
        supports_folders: true,
        extensions: vec![],
        command: DEFAULT_APP_COMMAND.to_string(),
    }];

    // The editors come first, in the order they were detected: the editor
    // that is used the most is the one that was found first.
    #[cfg(not(windows))]
    for (index, editor) in crate::editors::list().into_iter().enumerate() {
        let Some(detail) = editor.detail else {
            continue;
        };
        let executable = crate::git::canonical(Path::new(&detail));
        if !is_application(&executable) {
            continue;
        }
        out.push(Candidate {
            id: format!("editor:{}", editor.id),
            name: editor.name,
            application: Some(executable),
            kind: "editor",
            priority: (10 + index as u8).min(29),
            supports_files: true,
            supports_folders: true,
            extensions: vec![],
            command: crate::models::default_open_with_command(),
        });
    }

    #[cfg(target_os = "macos")]
    {
        for (index, (name, bundle)) in installed(&TERMINALS).into_iter().enumerate() {
            out.push(Candidate {
                id: format!("terminal:{}", slug(&name)),
                name,
                application: Some(bundle),
                kind: "terminal",
                priority: 30 + index as u8,
                supports_files: false,
                supports_folders: true,
                extensions: vec![],
                command: crate::models::default_open_with_command(),
            });
        }
    }

    for (index, app) in custom_apps.iter().enumerate() {
        let application = crate::git::canonical(Path::new(app.path.trim()));
        if !is_application(&application)
            || out
                .iter()
                .any(|candidate| candidate.application.as_deref() == Some(application.as_path()))
        {
            continue;
        }
        let name = if app.name.trim().is_empty() {
            application_name(&application)
        } else {
            app.name.trim().to_string()
        };
        out.push(Candidate {
            id: format!("custom:{}", application.to_string_lossy()),
            name,
            application: Some(application),
            kind: "custom",
            priority: 40 + index.min(9) as u8,
            supports_files: app.supports_files,
            supports_folders: app.supports_folders,
            extensions: app.extensions.clone(),
            command: app.command.clone(),
        });
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(bundle) = bundle_named("Finder").or_else(|| {
            let finder = PathBuf::from("/System/Library/CoreServices/Finder.app");
            finder.is_dir().then_some(finder)
        }) {
            out.push(Candidate {
                id: "finder".to_string(),
                name: "Finder".to_string(),
                application: Some(bundle),
                kind: "finder",
                priority: 50,
                supports_files: false,
                supports_folders: true,
                extensions: vec![],
                command: crate::models::default_open_with_command(),
            });
        }

        if let Some(bundle) = bundle_named("Preview") {
            out.push(Candidate {
                id: "viewer:preview".to_string(),
                name: "Preview".to_string(),
                application: Some(bundle),
                kind: "viewer",
                priority: 60,
                supports_files: true,
                supports_folders: false,
                extensions: PREVIEW_EXTENSIONS
                    .iter()
                    .map(|extension| extension.to_string())
                    .collect(),
                command: crate::models::default_open_with_command(),
            });
        }

        for (index, (name, bundle)) in installed(&BROWSERS).into_iter().enumerate() {
            out.push(Candidate {
                id: format!("browser:{}", slug(&name)),
                name,
                application: Some(bundle),
                kind: "browser",
                priority: 70 + index as u8,
                supports_files: true,
                supports_folders: false,
                extensions: BROWSER_EXTENSIONS
                    .iter()
                    .map(|extension| extension.to_string())
                    .collect(),
                command: crate::models::default_open_with_command(),
            });
        }
    }

    #[cfg(windows)]
    for builtin in windows::candidates() {
        // Keep the user's existing command when an automatically detected
        // program has already been added manually.
        if out.iter().all(|app| app.application != builtin.application) {
            out.push(builtin);
        }
    }

    for candidate in &mut out {
        if let Some(overridden) = command_overrides
            .iter()
            .find(|overridden| overridden.id == candidate.id)
        {
            candidate.command = overridden.command.clone();
        }
    }
    out.retain(|candidate| {
        candidate.supports(path) && !hidden_apps.iter().any(|hidden| hidden == &candidate.id)
    });
    out.sort_by(|a, b| {
        a.priority
            .cmp(&b.priority)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

/// The bundles of the named programs that are installed.
#[cfg(target_os = "macos")]
fn installed(names: &[&str]) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    for name in names {
        if let Some(bundle) = bundle_named(name) {
            out.push(((*name).to_string(), bundle));
        }
    }
    out
}

/// The bundle of a program, when it is installed.
#[cfg(target_os = "macos")]
fn bundle_named(name: &str) -> Option<PathBuf> {
    let file = format!("{name}.app");
    let mut roots = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Applications/Utilities"),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(PathBuf::from(home).join("Applications"));
    }
    for root in roots {
        let bundle = root.join(&file);
        if bundle.is_dir() {
            return Some(bundle);
        }
    }
    None
}

/// Check the form of the path without discarding saved apps that were removed.
pub fn supports_application_path(path: &Path) -> bool {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    path.is_absolute()
        && if cfg!(target_os = "macos") {
            extension.eq_ignore_ascii_case("app")
        } else if cfg!(windows) {
            extension.eq_ignore_ascii_case("exe")
        } else {
            !extension.eq_ignore_ascii_case("desktop")
        }
}

fn is_application(path: &Path) -> bool {
    if !supports_application_path(path) {
        return false;
    }
    #[cfg(target_os = "macos")]
    return path.is_dir();
    #[cfg(windows)]
    return path.is_file();
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
    }
}

pub fn application_name(path: &Path) -> String {
    let name = if cfg!(any(target_os = "macos", windows)) {
        path.file_stem()
    } else {
        path.file_name()
    };
    name.map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Application".into())
}

pub fn prepare_application(path: &Path) -> AppResult<OpenWithApp> {
    let path = crate::scope::canonical_existing(path)?;
    if !is_application(&path) {
        let requirement = if cfg!(target_os = "macos") {
            "Choose a macOS .app bundle"
        } else if cfg!(windows) {
            "Choose a Windows .exe program"
        } else {
            "Choose an executable file, such as an AppImage or a program in /usr/bin"
        };
        return Err(AppError::invalid_argument(requirement));
    }
    Ok(OpenWithApp {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "custom".into(),
        name: application_name(&path),
        icon: application_icon(&path),
        path: Some(crate::git::display_path(&path)),
        supports_files: true,
        supports_folders: true,
        extensions: vec![],
        command: crate::models::default_open_with_command(),
    })
}

/// Whether a path has one of the given extensions.
fn has_extension(path: &Path, extensions: &[String]) -> bool {
    let Some(extension) = path.extension().and_then(|value| value.to_str()) else {
        return false;
    };
    extensions
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(extension))
}

/// A name that can be part of an identifier.
#[cfg(any(target_os = "macos", test))]
fn slug(name: &str) -> String {
    let mut out = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            out.push(character.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').to_string()
}

/// Check a command template before it is saved in the preferences.
pub fn validate_command_template(template: &str) -> AppResult<()> {
    if !template.contains("{path}") {
        return Err(AppError::invalid_argument(
            "The Open With command must contain the {path} placeholder",
        ));
    }
    split_command(template).map(|_| ())
}

/// Split a command into arguments without invoking a shell.
///
/// On Windows, backslashes are path separators and are kept inside and
/// outside quoted arguments.
fn split_command(template: &str) -> AppResult<Vec<String>> {
    #[derive(PartialEq)]
    enum Quote {
        None,
        Single,
        Double,
    }

    let mut args = vec![];
    let mut current = String::new();
    let mut quote = Quote::None;
    let mut escaped = false;
    let mut started = false;
    for character in template.chars() {
        if escaped {
            current.push(character);
            escaped = false;
            started = true;
            continue;
        }
        match quote {
            Quote::Single => {
                if character == '\'' {
                    quote = Quote::None;
                } else {
                    current.push(character);
                }
            }
            Quote::Double => match character {
                '"' => quote = Quote::None,
                '\\' if !cfg!(windows) => escaped = true,
                _ => current.push(character),
            },
            Quote::None => match character {
                character if character.is_whitespace() => {
                    if started {
                        args.push(std::mem::take(&mut current));
                        started = false;
                    }
                }
                '\'' => {
                    quote = Quote::Single;
                    started = true;
                }
                '"' => {
                    quote = Quote::Double;
                    started = true;
                }
                '\\' if !cfg!(windows) => escaped = true,
                _ => {
                    current.push(character);
                    started = true;
                }
            },
        }
    }
    if escaped || quote != Quote::None {
        return Err(AppError::invalid_argument(
            "The Open With command contains an unfinished quote or escape",
        ));
    }
    if started {
        args.push(current);
    }
    if args.is_empty() {
        return Err(AppError::invalid_argument(
            "The Open With command cannot be empty",
        ));
    }
    Ok(args)
}

/// Substitute the path placeholders, retaining the argument boundaries.
fn render_command(candidate: &Candidate, path: &Path) -> AppResult<Vec<String>> {
    let bundle = candidate.application.as_deref();
    if candidate.command.contains("{app}") && bundle.is_none() {
        return Err(AppError::invalid_argument(
            "The {app} placeholder requires a selected application",
        ));
    }
    let executable = if candidate.command.contains("{executable}") {
        let bundle = bundle.ok_or_else(|| {
            AppError::invalid_argument(
                "The {executable} placeholder requires a selected application",
            )
        })?;
        Some(app_executable(bundle)?)
    } else {
        None
    };
    let path = launch_path(path);
    let app = bundle.map(launch_path).unwrap_or_default();
    let args = split_command(&candidate.command)?
        .into_iter()
        .map(|argument| {
            argument
                .replace("{executable}", executable.as_deref().unwrap_or(""))
                .replace("{app}", &app)
                .replace("{path}", &path)
        })
        .collect::<Vec<_>>();
    if args.first().is_none_or(|program| program.is_empty()) {
        return Err(AppError::invalid_argument(
            "The Open With command has no executable",
        ));
    }
    Ok(args)
}

fn launch_path(path: &Path) -> String {
    #[cfg(windows)]
    return crate::platform::windows_launch_path(path);
    #[cfg(not(windows))]
    return path.to_string_lossy().into_owned();
}

/// Open a path with the configured command.
fn execute_candidate(candidate: &Candidate, path: &Path) -> AppResult<()> {
    if candidate.id == DEFAULT_ID && candidate.command == DEFAULT_APP_COMMAND {
        return crate::platform::open_file(path);
    }
    let args = render_command(candidate, path)?;
    #[cfg(windows)]
    if Path::new(&args[0])
        .extension()
        .is_some_and(|ext| !ext.eq_ignore_ascii_case("exe"))
    {
        return Err(AppError::invalid_argument(
            "The Open With command must launch a Windows .exe program",
        ));
    }

    let mut command = Command::new(&args[0]);
    #[cfg(windows)]
    if candidate.id == windows::TERMINAL_ID && candidate.command == windows::TERMINAL_COMMAND {
        windows::terminal_command(&mut command, path);
    } else {
        command.args(&args[1..]);
    }
    #[cfg(not(windows))]
    command.args(&args[1..]);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "macos")]
    if !command.status()?.success() {
        return Err(AppError::new(
            "io_error",
            format!(
                "Could not open {} with the selected application",
                path.display()
            ),
        ));
    }
    #[cfg(windows)]
    command.spawn()?;
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut child = command.spawn()?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn app_executable(application: &Path) -> AppResult<String> {
    Ok(launch_path(application))
}

/// The executable declared by an application bundle.
#[cfg(target_os = "macos")]
fn app_executable(bundle: &Path) -> AppResult<String> {
    let name = bundle_plist_string(bundle, "CFBundleExecutable").ok_or_else(|| {
        AppError::invalid_argument("The application bundle does not declare an executable")
    })?;
    let executable = bundle.join("Contents/MacOS").join(name);
    if !executable.is_file() {
        return Err(AppError::path_not_found(&crate::git::display_path(
            &executable,
        )));
    }
    Ok(crate::git::display_path(&executable))
}

/// Read a string value from the property list of an application bundle.
#[cfg(target_os = "macos")]
fn bundle_plist_string(bundle: &Path, key: &str) -> Option<String> {
    let info = fs::read_to_string(bundle.join("Contents/Info.plist")).ok()?;
    let key = format!("<key>{key}</key>");
    let start = info.find(&key)? + key.len();
    let rest = &info[start..];
    let open = rest.find("<string>")? + "<string>".len();
    let close = rest[open..].find("</string>")?;
    Some(rest[open..open + close].trim().to_string())
}

/// Decode user-selected icons locally and store a small PNG rather than a path.
pub fn prepare_icon(path: &Path) -> AppResult<String> {
    const MAX_ICON_FILE: u64 = 8 * 1024 * 1024;
    let mut file = fs::File::open(path)?.take(MAX_ICON_FILE + 1);
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_ICON_FILE {
        return Err(AppError::invalid_argument("Choose a PNG under 8 MB"));
    }
    decode_icon_png(&bytes)
}

fn decode_icon_png(bytes: &[u8]) -> AppResult<String> {
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| AppError::invalid_argument("Choose a valid PNG icon"))?;
    icon_data(image.resize(64, 64, image::imageops::FilterType::Lanczos3))
        .ok_or_else(|| AppError::invalid_argument("Could not prepare this icon"))
}

fn icon_data(image: image::DynamicImage) -> Option<String> {
    let mut bytes = Cursor::new(Vec::new());
    image.write_to(&mut bytes, image::ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())
    ))
}

fn application_icon(path: &Path) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        app_icon(path)
    }
    #[cfg(windows)]
    {
        windows::application_icon(path)
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = path;
        None
    }
}

/// Read the icon installed with this computer's file manager. The image is
/// obtained at runtime, so no operating-system artwork is bundled with RoamDir.
pub fn file_manager_icon() -> Option<String> {
    static ICON: OnceLock<Option<String>> = OnceLock::new();
    ICON.get_or_init(load_file_manager_icon).clone()
}

fn load_file_manager_icon() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        return app_icon(Path::new("/System/Library/CoreServices/Finder.app"));
    }
    #[cfg(windows)]
    {
        let system_root = std::env::var_os("SystemRoot")?;
        return windows::application_icon(&PathBuf::from(system_root).join("explorer.exe"));
    }
    #[cfg(target_os = "linux")]
    {
        return linux_file_manager_icon();
    }
    #[allow(unreachable_code)]
    None
}

#[cfg(target_os = "linux")]
fn linux_file_manager_icon() -> Option<String> {
    // The default directory handler is a desktop-entry ID, not necessarily a
    // fixed program such as Nautilus. Follow that entry's Icon key so KDE,
    // GNOME, and other desktops can each supply their own installed artwork.
    let output = Command::new("xdg-mime")
        .args(["query", "default", "inode/directory"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let desktop_id = std::str::from_utf8(&output.stdout).ok()?.trim();
    if !desktop_id.ends_with(".desktop") || desktop_id.contains('/') || desktop_id.contains('\\') {
        return None;
    }

    let home = std::env::var_os("HOME").map(PathBuf::from);
    let data_home = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home.as_ref().map(|home| home.join(".local/share")));
    let data_dirs: Vec<PathBuf> = std::env::var_os("XDG_DATA_DIRS")
        .map(|dirs| std::env::split_paths(&dirs).collect())
        .unwrap_or_else(|| vec!["/usr/local/share".into(), "/usr/share".into()]);
    let mut app_dirs = Vec::new();
    if let Some(data_home) = &data_home {
        app_dirs.push(data_home.clone());
    }
    app_dirs.extend(data_dirs.iter().cloned());
    let icon = app_dirs.iter().find_map(|dir| {
        let desktop = dir.join("applications").join(desktop_id);
        if !desktop.is_file() {
            return None;
        }
        let mut file = fs::File::open(desktop).ok()?.take(256 * 1024 + 1);
        let mut contents = String::new();
        file.read_to_string(&mut contents).ok()?;
        if contents.len() > 256 * 1024 {
            return None;
        }
        desktop_entry_icon(&contents)
    })?;
    let icon_path = Path::new(&icon);
    if icon_path.is_absolute() {
        return linux_icon_image(icon_path);
    }

    let mut icon_dirs = Vec::new();
    if let Some(home) = &home {
        icon_dirs.push(home.join(".icons"));
    }
    if let Some(data_home) = &data_home {
        icon_dirs.push(data_home.join("icons"));
    }
    icon_dirs.extend(data_dirs.iter().map(|dir| dir.join("icons")));
    let mut themes = Vec::new();
    if let Ok(theme) = std::env::var("XDG_ICON_THEME") {
        if !theme.is_empty() && !theme.contains('/') && !theme.contains('\\') {
            themes.push(theme);
        }
    }
    themes.push("hicolor".into());
    if icon.contains('/') || icon.contains('\\') {
        return None;
    }
    let stem = icon.trim_end_matches(".png").trim_end_matches(".svg");
    let filename = format!("{stem}.png");
    for theme in &themes {
        for root in &icon_dirs {
            for subdir in [
                "32x32/apps",
                "48x48/apps",
                "64x64/apps",
                "scalable/apps",
                "128x128/apps",
                "16x16/apps",
            ] {
                if let Some(image) =
                    linux_icon_image(&root.join(theme).join(subdir).join(&filename))
                {
                    return Some(image);
                }
            }
        }
    }
    for root in &app_dirs {
        if let Some(image) = linux_icon_image(&root.join("pixmaps").join(&filename)) {
            return Some(image);
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn desktop_entry_icon(contents: &str) -> Option<String> {
    let mut desktop_entry = false;
    for line in contents.lines().map(str::trim) {
        if line.starts_with('[') {
            desktop_entry = line == "[Desktop Entry]";
            continue;
        }
        if desktop_entry {
            if let Some(value) = line.strip_prefix("Icon=") {
                let value = value.trim();
                if !value.is_empty() {
                    return Some(value.to_string());
                }
            }
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn linux_icon_image(path: &Path) -> Option<String> {
    const MAX_ICON_FILE: u64 = 2 * 1024 * 1024;
    if path.extension()?.to_str()? != "png" || !path.is_file() {
        return None;
    }
    let mut file = fs::File::open(path).ok()?.take(MAX_ICON_FILE + 1);
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_ICON_FILE {
        return None;
    }
    decode_icon_png(&bytes).ok()
}

/// The icon of a program, as a picture the window can show.
#[cfg(target_os = "macos")]
fn app_icon(bundle: &Path) -> Option<String> {
    let mut cache = icon_cache().lock().ok()?;
    if let Some(found) = cache.get(bundle) {
        return found.clone();
    }
    let icon = read_icon(bundle);
    cache.insert(bundle.to_path_buf(), icon.clone());
    icon
}

/// The icons that were read, by the bundle they belong to.
#[cfg(target_os = "macos")]
fn icon_cache() -> &'static Mutex<HashMap<PathBuf, Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The icon of a program, read from its bundle.
///
/// The bundle says in its information which file holds the icon. When it does
/// not, the file that carries the name of the program is taken, and when that
/// is missing too, the biggest icon file of the bundle.
#[cfg(target_os = "macos")]
fn read_icon(bundle: &Path) -> Option<String> {
    let resources = bundle.join("Contents/Resources");
    let mut icons: Vec<(PathBuf, u64)> = Vec::new();
    for entry in fs::read_dir(&resources).ok()? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        let extension = path.extension().and_then(|value| value.to_str());
        if extension == Some("icns") || extension == Some("png") {
            let length = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
            icons.push((path, length));
        }
    }
    if icons.is_empty() {
        return None;
    }

    // The file the bundle names comes first, then the file that carries the
    // name of the program, then the biggest one.
    let bundle_name = stem_of(bundle.file_name());
    let declared =
        bundle_icon_file(bundle).map(|value| stem_of(Some(std::ffi::OsStr::new(&value))));
    let mut ordered: Vec<&(PathBuf, u64)> = Vec::new();
    let mut taken: Vec<&PathBuf> = Vec::new();
    if let Some(declared) = &declared {
        for icon in icons
            .iter()
            .filter(|(path, _)| &stem_of(path.file_name()) == declared)
        {
            ordered.push(icon);
            taken.push(&icon.0);
        }
    }
    let by_name: Vec<&(PathBuf, u64)> = icons
        .iter()
        .filter(|icon| stem_of(icon.0.file_name()) == bundle_name && !taken.contains(&&icon.0))
        .collect();
    for icon in by_name {
        ordered.push(icon);
        taken.push(&icon.0);
    }
    let mut rest: Vec<&(PathBuf, u64)> = icons
        .iter()
        .filter(|icon| !taken.contains(&&icon.0))
        .collect();
    rest.sort_by_key(|(_, length)| std::cmp::Reverse(*length));
    ordered.extend(rest);

    for (path, _) in ordered {
        let bytes = fs::read(path).unwrap_or_default();
        let picture = match path.extension().and_then(|value| value.to_str()) {
            Some("png") => Some(bytes.as_slice()),
            _ => icns_png(&bytes),
        };
        if let Some(icon) = picture.and_then(|png| decode_icon_png(png).ok()) {
            return Some(icon);
        }
    }
    None
}

/// The name of a file, without its extension and in small letters.
#[cfg(any(target_os = "macos", test))]
fn stem_of(name: Option<&std::ffi::OsStr>) -> String {
    name.map(|value| value.to_string_lossy().to_lowercase())
        .map(|value| {
            Path::new(&value)
                .file_stem()
                .map(|stem| stem.to_string_lossy().to_lowercase())
                .unwrap_or(value)
        })
        .unwrap_or_default()
}

/// The name of the icon file of a bundle, as its information says it.
#[cfg(target_os = "macos")]
fn bundle_icon_file(bundle: &Path) -> Option<String> {
    bundle_plist_string(bundle, "CFBundleIconFile")
}
/// The picture of an icon file of macOS.
///
/// The file holds the picture in several sizes, some of them as a PNG. The
/// smallest picture that is still sharp enough for the window is taken, so the
/// icon of a program stays small.
#[cfg(any(target_os = "macos", test))]
fn icns_png(bytes: &[u8]) -> Option<&[u8]> {
    if bytes.len() < 8 {
        return None;
    }
    let mut offset = 8;
    let mut pictures = Vec::new();
    while offset + 8 <= bytes.len() {
        let length = u32::from_be_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]) as usize;
        if length < 8 || offset + length > bytes.len() {
            break;
        }
        let data = &bytes[offset + 8..offset + length];
        if data.starts_with(&[0x89, b'P', b'N', b'G']) && data.len() >= 24 {
            let width = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
            pictures.push((width, data));
        }
        offset += length;
    }

    // The smallest picture that is at least as big as the icon of the window.
    let wanted = 64u32;
    pictures
        .iter()
        .filter(|(width, _)| *width <= wanted)
        .max_by_key(|(width, _)| *width)
        .or_else(|| pictures.iter().min_by_key(|(width, _)| *width))
        .map(|(_, data)| *data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_the_installed_finder_icon() {
        if Path::new("/System/Library/CoreServices/Finder.app").is_dir() {
            let icon = file_manager_icon().expect("Finder has an application icon");
            assert!(icon.starts_with("data:image/png;base64,"));
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn reads_the_icon_only_from_a_desktop_entry_group() {
        assert_eq!(
            desktop_entry_icon("[Other]\nIcon=wrong\n[Desktop Entry]\nIcon=files\n"),
            Some("files".into())
        );
    }

    #[test]
    fn a_missing_saved_application_stays_visible_and_is_not_rediscovered() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("note.txt");
        fs::write(&target, []).unwrap();
        let program = temp.path().join(if cfg!(windows) {
            "Missing.exe"
        } else {
            "Missing.app"
        });
        let mut prefs = Preferences {
            custom_open_with_apps: vec![CustomOpenWithApp {
                name: "My saved editor".into(),
                path: crate::git::display_path(&program),
                ..Default::default()
            }],
            hidden_open_with_apps: vec![DEFAULT_ID.into()],
            ..Default::default()
        };
        assert!(initialize(&mut prefs));
        let saved = prefs.open_with_apps.as_deref().unwrap();
        assert!(!saved.iter().any(|app| app.id == DEFAULT_ID));
        let visible = list(&target, saved);
        let app = visible
            .iter()
            .find(|app| app.name == "My saved editor")
            .unwrap();
        assert_eq!(
            open(&target, &app.id, saved).unwrap_err().code,
            "app_unavailable"
        );

        let db = crate::store::open(&temp.path().join("data.db")).unwrap();
        crate::store::save_preferences(&db, &prefs).unwrap();
        let mut reopened = crate::store::load_preferences(&db).unwrap();
        assert!(!initialize(&mut reopened));
        assert!(reopened
            .open_with_apps
            .unwrap()
            .iter()
            .any(|entry| entry.id == app.id));
        prefs.open_with_apps = Some(vec![]);
        assert!(!initialize(&mut prefs));
        assert!(prefs.open_with_apps.unwrap().is_empty());
    }

    /// A picture, big enough to carry the size of a PNG.
    fn picture(width: u32) -> Vec<u8> {
        let mut data = Vec::new();
        data.extend_from_slice(&[0x89, b'P', b'N', b'G']);
        data.extend_from_slice(&[0, 0, 0, 13]);
        data.extend_from_slice(&[0, 0, 0, 13]);
        data.extend_from_slice(b"IHDR");
        data.extend_from_slice(&width.to_be_bytes());
        data.extend_from_slice(&width.to_be_bytes());
        data
    }

    /// An icon file with two pictures: a small one and a big one.
    fn icon_file() -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(b"icns");
        out.extend_from_slice(&0u32.to_be_bytes());
        for (kind, data) in [(&b"ic13"[..], picture(256)), (&b"ic11"[..], picture(32))] {
            out.extend_from_slice(kind);
            out.extend_from_slice(&((data.len() + 8) as u32).to_be_bytes());
            out.extend_from_slice(&data);
        }
        out
    }

    #[test]
    fn takes_the_smallest_picture_of_an_icon_file() {
        let file = icon_file();
        let png = icns_png(&file).expect("the icon file holds a picture");
        assert_eq!(&png[16..20], &32u32.to_be_bytes());
    }

    #[test]
    fn a_file_that_is_not_an_icon_file_has_no_picture() {
        assert!(icns_png(b"not an icon file").is_none());
        assert!(icns_png(&[0, 1, 2]).is_none());
    }

    #[test]
    fn the_name_of_a_program_becomes_an_identifier() {
        assert_eq!(slug("Google Chrome"), "google-chrome");
        assert_eq!(slug("iTerm"), "iterm");
    }

    #[test]
    fn the_name_of_a_file_loses_its_extension() {
        assert_eq!(stem_of(Some(std::ffi::OsStr::new("Code.icns"))), "code");
        assert_eq!(stem_of(Some(std::ffi::OsStr::new("Zed"))), "zed");
        assert_eq!(stem_of(None), "");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_custom_application_becomes_a_candidate() {
        let temp = tempfile::tempdir().unwrap();
        let bundle = temp.path().join("My Tool.app");
        let target = temp.path().join("note.txt");
        fs::create_dir(&bundle).unwrap();
        fs::write(&target, "note").unwrap();
        let bundle = crate::git::canonical(&bundle);
        let custom = CustomOpenWithApp {
            name: "My Tool".to_string(),
            path: bundle.to_string_lossy().into_owned(),
            ..Default::default()
        };

        let apps = candidates(Some(&target), &[custom], &[], &[]);
        let app = apps.iter().find(|app| app.kind == "custom").unwrap();
        assert_eq!(app.name, "My Tool");
        assert_eq!(app.id, format!("custom:{}", bundle.to_string_lossy()));
        assert_eq!(app.application.as_deref(), Some(bundle.as_path()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_custom_application_must_still_exist_and_be_configured() {
        let temp = tempfile::tempdir().unwrap();
        let bundle = temp.path().join("Missing.app");
        let target = temp.path().join("note.txt");
        fs::write(&target, "note").unwrap();
        let custom = CustomOpenWithApp {
            name: "Missing".to_string(),
            path: bundle.to_string_lossy().into_owned(),
            ..Default::default()
        };

        assert!(candidates(Some(&target), &[custom], &[], &[])
            .iter()
            .all(|app| app.kind != "custom"));
        let error = open(
            &target,
            &format!("custom:{}", bundle.to_string_lossy()),
            &[],
        )
        .unwrap_err();
        assert_eq!(error.code, "app_not_found");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn custom_applications_are_filtered_by_target_and_extension() {
        let temp = tempfile::tempdir().unwrap();
        let bundle = temp.path().join("My Tool.app");
        let folder = temp.path().join("folder");
        let markdown = temp.path().join("note.md");
        let text = temp.path().join("note.txt");
        fs::create_dir(&bundle).unwrap();
        fs::create_dir(&folder).unwrap();
        fs::write(&markdown, "note").unwrap();
        fs::write(&text, "note").unwrap();
        let mut custom = CustomOpenWithApp {
            name: "My Tool".to_string(),
            path: bundle.to_string_lossy().into_owned(),
            supports_files: true,
            supports_folders: false,
            extensions: vec!["md".to_string()],
            command: crate::models::default_open_with_command(),
        };

        assert!(candidates(Some(&markdown), &[custom.clone()], &[], &[])
            .iter()
            .any(|app| app.kind == "custom"));
        assert!(candidates(Some(&text), &[custom.clone()], &[], &[])
            .iter()
            .all(|app| app.kind != "custom"));
        assert!(candidates(Some(&folder), &[custom.clone()], &[], &[])
            .iter()
            .all(|app| app.kind != "custom"));

        custom.supports_files = false;
        custom.supports_folders = true;
        custom.extensions.clear();
        assert!(candidates(Some(&folder), &[custom.clone()], &[], &[])
            .iter()
            .any(|app| app.kind == "custom"));
        assert!(candidates(Some(&markdown), &[custom], &[], &[])
            .iter()
            .all(|app| app.kind != "custom"));
    }

    #[cfg(not(windows))]
    #[test]
    fn command_templates_are_split_and_substituted_without_a_shell() {
        let candidate = Candidate {
            id: "custom:test".to_string(),
            name: "My Tool".to_string(),
            application: Some(PathBuf::from("/Applications/My Tool.app")),
            kind: "custom",
            priority: 40,
            supports_files: true,
            supports_folders: false,
            extensions: vec![],
            command: "\"{app}\" --file=\"{path}\" \"{path}\"".to_string(),
        };

        let args = render_command(&candidate, Path::new("/tmp/a file.md")).unwrap();

        assert_eq!(args[0], "/Applications/My Tool.app");
        assert_eq!(args[1], "--file=/tmp/a file.md");
        assert_eq!(args[2], "/tmp/a file.md");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn command_templates_resolve_the_bundle_executable() {
        let temp = tempfile::tempdir().unwrap();
        let bundle = temp.path().join("My Tool.app");
        let executable_dir = bundle.join("Contents/MacOS");
        fs::create_dir_all(&executable_dir).unwrap();
        fs::write(executable_dir.join("my-tool"), "binary").unwrap();
        fs::write(
            bundle.join("Contents/Info.plist"),
            "<plist><dict><key>CFBundleExecutable</key><string>my-tool</string></dict></plist>",
        )
        .unwrap();
        let candidate = Candidate {
            id: "custom:test".to_string(),
            name: "My Tool".to_string(),
            application: Some(bundle.clone()),
            kind: "custom",
            priority: 40,
            supports_files: true,
            supports_folders: false,
            extensions: vec![],
            command: "\"{executable}\" --file \"{path}\"".to_string(),
        };

        let args = render_command(&candidate, Path::new("/tmp/note.md")).unwrap();

        assert_eq!(
            args[0],
            crate::git::display_path(&executable_dir.join("my-tool"))
        );
        assert_eq!(args[1], "--file");
        assert_eq!(args[2], "/tmp/note.md");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_configured_command_executes_with_the_selected_path() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("created by command.txt");
        let candidate = Candidate {
            id: "custom:test".to_string(),
            name: "Touch".to_string(),
            application: None,
            kind: "custom",
            priority: 40,
            supports_files: true,
            supports_folders: false,
            extensions: vec![],
            command: "/usr/bin/touch \"{path}\"".to_string(),
        };

        execute_candidate(&candidate, &target).unwrap();

        assert!(target.is_file());
    }

    #[test]
    fn command_templates_require_a_path_and_complete_quotes() {
        assert!(validate_command_template("tool --file").is_err());
        assert!(validate_command_template("tool \"{path}").is_err());
        assert!(validate_command_template("tool --file \"{path}\"").is_ok());
    }

    #[test]
    fn a_builtin_command_can_be_overridden() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("note.txt");
        fs::write(&target, "note").unwrap();
        let overrides = vec![OpenWithCommandOverride {
            id: DEFAULT_ID.to_string(),
            command: "tool --file \"{path}\"".to_string(),
        }];

        let apps = candidates(Some(&target), &[], &[], &overrides);

        assert_eq!(apps[0].command, "tool --file \"{path}\"");
    }

    #[test]
    fn a_hidden_builtin_application_is_not_a_candidate() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("note.txt");
        fs::write(&target, "note").unwrap();

        let apps = candidates(Some(&target), &[], &[DEFAULT_ID.to_string()], &[]);

        assert!(apps.iter().all(|app| app.id != DEFAULT_ID));
    }
}

#[cfg(all(test, windows))]
mod windows_open_with_tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn accepts_executables_and_preserves_windows_argument_boundaries() {
        let temp = tempfile::tempdir().unwrap();
        let exe = temp.path().join("My Tool.EXE");
        fs::write(&exe, "").unwrap();
        let app = prepare_application(&exe).unwrap();
        assert_eq!(app.name, "My Tool");
        assert_eq!(app.command, r#""{executable}" "{path}""#);
        let bundle = temp.path().join("My Tool.app");
        fs::create_dir(&bundle).unwrap();
        assert!(prepare_application(&bundle).is_err());

        let mut candidate = Candidate::from_saved(&app);
        candidate.command = r#""C:\Program Files\Editor\editor.exe" --file "{path}""#.to_owned();
        assert_eq!(
            render_command(&candidate, Path::new(r"\\?\D:\中文资料\note & notes.md")).unwrap(),
            [
                r"C:\Program Files\Editor\editor.exe",
                "--file",
                r"D:\中文资料\note & notes.md"
            ]
        );
    }

    #[test]
    fn launches_the_registered_exe_with_the_chosen_folder() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("项目 & 资料");
        let destination = temp.path().join("opened folder");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("note.txt"), "opened by the selected app").unwrap();

        // Robocopy is a real Windows .exe with an observable, non-GUI result.
        let system_root = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        let mut app = prepare_application(&system_root.join("System32/robocopy.exe")).unwrap();
        app.command = format!(
            r#""{{executable}}" "{{path}}" "{}" note.txt /R:0 /W:0"#,
            destination.display()
        );
        let custom_apps = [app];
        let source = crate::git::canonical(&source);
        let selected = list(&source, &custom_apps)
            .into_iter()
            .find(|app| app.kind == "custom")
            .unwrap();
        open(&source, &selected.id, &custom_apps).unwrap();

        let output = destination.join("note.txt");
        let deadline = Instant::now() + Duration::from_secs(6);
        loop {
            if fs::read_to_string(&output).is_ok_and(|text| text == "opened by the selected app") {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "selected program did not open the folder"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_open_with_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, Instant};

    #[test]
    fn launches_an_executable_without_a_filename_extension() {
        let temp = tempfile::tempdir().unwrap();
        let executable = temp.path().join("My Tool");
        fs::write(&executable, "#!/bin/sh\nprintf opened > \"$1.result\"\n").unwrap();
        assert!(prepare_application(&executable).is_err());
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();

        let target = temp.path().join("notes & files.txt");
        fs::write(&target, "").unwrap();
        let apps = [prepare_application(&executable).unwrap()];
        let app = list(&target, &apps)
            .into_iter()
            .find(|app| app.kind == "custom")
            .unwrap();
        open(&target, &app.id, &apps).unwrap();

        let output = temp.path().join("notes & files.txt.result");
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            if fs::read_to_string(&output)
                .as_deref()
                .is_ok_and(|text| text == "opened")
            {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "selected program did not open the file"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

//! Commands for the application preferences and runtime information.

use crate::app_state::AppState;
use crate::error::{AppError, AppResult};
use crate::git::{canonical, display_path};
use crate::models::{
    CustomOpenWithApp, OpenWithApp, OpenWithCommandOverride, Preferences, RuntimeInfo,
};
use std::collections::HashSet;
use std::path::Path;
use tauri::{AppHandle, State};

#[tauri::command]
pub fn get_preferences(state: State<'_, AppState>) -> Preferences {
    state.prefs.read().unwrap().clone()
}

#[tauri::command]
pub fn set_preferences(
    state: State<'_, AppState>,
    preferences: Preferences,
) -> AppResult<Preferences> {
    let previous_git_path = state.prefs.read().unwrap().git_path.clone();
    let mut prefs = preferences;
    prefs.density = normalize_density(&prefs.density);
    prefs.viewer_theme = normalize_viewer_theme(&prefs.viewer_theme);
    prefs.ui_theme = normalize_theme_id(&prefs.ui_theme, crate::models::default_ui_theme());
    prefs.code_theme = normalize_theme_id(&prefs.code_theme, crate::models::default_code_theme());
    prefs.icon_theme = normalize_optional_theme_id(&prefs.icon_theme);
    prefs.ui_font = normalize_ui_font(&prefs.ui_font);
    prefs.mono_font = normalize_mono_font(&prefs.mono_font);
    prefs.ui_font_size = normalize_ui_font_size(prefs.ui_font_size);
    prefs.code_font_size = normalize_code_font_size(prefs.code_font_size);
    prefs.refresh_interval_sec = prefs.refresh_interval_sec.clamp(5, 600);
    prefs.scan_depth = prefs.scan_depth.clamp(0, 32);
    prefs.ignore_names = dedupe_trim(prefs.ignore_names);
    prefs.ignore_system_names = dedupe_trim(prefs.ignore_system_names);
    prefs.ignore_globs = dedupe_trim(prefs.ignore_globs);
    prefs.custom_open_with_apps = normalize_custom_open_with_apps(prefs.custom_open_with_apps)?;
    prefs.hidden_open_with_apps = dedupe_trim(prefs.hidden_open_with_apps);
    prefs.open_with_command_overrides =
        normalize_open_with_command_overrides(prefs.open_with_command_overrides)?;
    crate::open_with::initialize(&mut prefs);
    if let Some(apps) = prefs.open_with_apps.as_mut() {
        normalize_open_with_apps(apps)?;
    }
    // The Git executable is handed to `Command::new` for every Git call, so
    // an unchecked value would turn each Git action into arbitrary program
    // execution (`/bin/sh status …`). Only a real file called `git` is
    // accepted, and the canonical path is stored.
    prefs.git_path = validate_git_path(prefs.git_path)?;
    {
        let db = state.db.lock().unwrap();
        crate::store::save_preferences(&db, &prefs)?;
    }
    *state.prefs.write().unwrap() = prefs.clone();
    if previous_git_path != prefs.git_path {
        *state.git_version.write().unwrap() = None;
        state.status_cache.clear();
    }
    if !prefs.watch_enabled {
        *state.watcher.lock().unwrap() = None;
    }
    Ok(prefs)
}

/// Validate the configured Git executable.
///
/// * An empty or blank value means "use the Git from `PATH`".
/// * The file name has to be `git`, compared case insensitively.
/// * The path has to point at an existing file.
///
/// The canonical absolute path is returned so that the stored value does not
/// depend on the working directory of the app.
pub fn validate_git_path(value: Option<String>) -> AppResult<Option<String>> {
    let Some(raw) = value else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let path = Path::new(trimmed);
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_lowercase());
    if name.as_deref() != Some("git") {
        return Err(AppError::invalid_argument(
            "The Git executable has to be a file named 'git'",
        ));
    }
    if !path.exists() {
        return Err(AppError::path_not_found(trimmed));
    }
    if !path.is_file() {
        return Err(AppError::invalid_argument(
            "The Git executable has to be a file, not a directory",
        ));
    }
    Ok(Some(display_path(&canonical(path))))
}

fn normalize_density(density: &str) -> String {
    match density {
        "compact" | "comfortable" => density.to_string(),
        _ => "compact".to_string(),
    }
}

/// The colour mode of the text surfaces.
///
/// `auto` follows the application theme; an unrecognised value falls back to
/// the default rather than to the application theme, so a corrupted
/// preference cannot leave the code pane unreadable.
fn normalize_viewer_theme(viewer_theme: &str) -> String {
    match viewer_theme {
        "light" | "dark" | "auto" => viewer_theme.to_string(),
        _ => crate::models::default_viewer_theme(),
    }
}

/// The identifier of a theme.
///
/// The user can add any VS Code theme, so the identifier is not checked
/// against a list: a theme that is not there any more falls back to the
/// default in the frontend, which knows the themes that are installed.
fn normalize_theme_id(theme: &str, fallback: String) -> String {
    let trimmed = theme.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return fallback;
    }
    trimmed.to_string()
}

/// The identifier of an icon theme.
///
/// An empty value means the icons of the app are used, so it is kept.
fn normalize_optional_theme_id(theme: &str) -> String {
    let trimmed = theme.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return String::new();
    }
    trimmed.to_string()
}

/// The size of the code, clamped to the range that can be read.
fn normalize_code_font_size(code_font_size: f64) -> f64 {
    if !code_font_size.is_finite() {
        return crate::models::default_code_font_size();
    }
    code_font_size.clamp(10.0, 24.0)
}

/// The interface font. An unknown name falls back to the platform font.
fn normalize_ui_font(ui_font: &str) -> String {
    match ui_font {
        "system" | "helvetica" | "verdana" | "monospace" => ui_font.to_string(),
        _ => crate::models::default_ui_font(),
    }
}

/// The code font. An unknown name falls back to the platform monospace font.
fn normalize_mono_font(mono_font: &str) -> String {
    match mono_font {
        "system" | "menlo" | "consolas" | "courier" => mono_font.to_string(),
        _ => crate::models::default_mono_font(),
    }
}

/// The interface text size, clamped to the range the window can render.
///
/// Below the minimum the interface stops being readable, above the maximum
/// the panels no longer fit.
fn normalize_ui_font_size(ui_font_size: f64) -> f64 {
    if !ui_font_size.is_finite() {
        return crate::models::default_ui_font_size();
    }
    ui_font_size
        .clamp(
            crate::models::min_ui_font_size(),
            crate::models::max_ui_font_size(),
        )
        .round()
}

fn dedupe_trim(values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for value in values {
        let value = value.trim().to_string();
        if !value.is_empty() && seen.insert(value.clone()) {
            out.push(value);
        }
    }
    out
}

fn normalize_custom_open_with_apps(
    apps: Vec<CustomOpenWithApp>,
) -> AppResult<Vec<CustomOpenWithApp>> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for app in apps {
        let path = canonical(Path::new(app.path.trim()));
        if !crate::open_with::supports_application_path(&path) {
            continue;
        }
        let path = display_path(&path);
        if !seen.insert(path.clone()) {
            continue;
        }
        let name = if app.name.trim().is_empty() {
            crate::open_with::application_name(Path::new(&path))
        } else {
            app.name.trim().chars().take(128).collect()
        };
        let (supports_files, supports_folders) = if app.supports_files || app.supports_folders {
            (app.supports_files, app.supports_folders)
        } else {
            (true, true)
        };
        let command = if app.command.trim().is_empty() {
            crate::models::default_open_with_command()
        } else {
            app.command.trim().to_string()
        };
        crate::open_with::validate_command_template(&command)?;
        out.push(CustomOpenWithApp {
            name,
            path,
            supports_files,
            supports_folders,
            extensions: normalize_open_with_extensions(app.extensions),
            command,
        });
    }
    Ok(out)
}

fn normalize_open_with_apps(apps: &mut [OpenWithApp]) -> AppResult<()> {
    let mut ids = HashSet::new();
    for app in apps {
        if app.id.is_empty() || !ids.insert(app.id.clone()) {
            return Err(AppError::invalid_argument(
                "Open With shortcuts must have unique IDs",
            ));
        }
        app.name = app.name.trim().chars().take(128).collect();
        if app.name.is_empty() {
            return Err(AppError::invalid_argument(
                "Enter a name for each Open With shortcut",
            ));
        }
        if let Some(path) = &mut app.path {
            let value = Path::new(path.trim());
            if !crate::open_with::supports_application_path(value) {
                return Err(AppError::invalid_argument(
                    "Choose a valid application path",
                ));
            }
            *path = display_path(&canonical(value));
        }
        if app
            .icon
            .as_ref()
            .is_some_and(|icon| !icon.starts_with("data:image/png;base64,") || icon.len() > 100_000)
        {
            return Err(AppError::invalid_argument("Choose a PNG icon"));
        }
        app.extensions = normalize_open_with_extensions(std::mem::take(&mut app.extensions));
        app.command = app.command.trim().to_owned();
        if app.command.is_empty() {
            app.command = if app.id == crate::open_with::DEFAULT_ID {
                crate::open_with::DEFAULT_APP_COMMAND.into()
            } else {
                crate::models::default_open_with_command()
            };
        }
        crate::open_with::validate_command_template(&app.command)?;
    }
    Ok(())
}

fn normalize_open_with_extensions(values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for value in values {
        let value = value.trim().trim_start_matches('.').to_lowercase();
        if value.is_empty() || value.contains(['/', '\\']) || value.chars().any(char::is_whitespace)
        {
            continue;
        }
        if seen.insert(value.clone()) {
            out.push(value);
        }
    }
    out
}

fn normalize_open_with_command_overrides(
    values: Vec<OpenWithCommandOverride>,
) -> AppResult<Vec<OpenWithCommandOverride>> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for value in values {
        let id = value.id.trim().to_string();
        let command = value.command.trim().to_string();
        if id.is_empty() || command.is_empty() || seen.contains(&id) {
            continue;
        }
        crate::open_with::validate_command_template(&command)?;
        seen.insert(id.clone());
        out.push(OpenWithCommandOverride { id, command });
    }
    Ok(out)
}

#[tauri::command]
pub fn get_runtime_info(app: AppHandle, state: State<'_, AppState>) -> RuntimeInfo {
    #[cfg(debug_assertions)]
    eprintln!("[dirdeck] frontend bootstrap: runtime info requested");
    let configured = state.prefs.read().unwrap().git_path.clone();
    let git_bin = crate::git::git_bin(configured.as_deref());
    let mut version = state.git_version.read().unwrap().clone();
    if version.is_none() {
        version = crate::git::git_version(&git_bin);
        *state.git_version.write().unwrap() = version.clone();
    }
    let watch_active = state.watcher.lock().unwrap().is_some();
    RuntimeInfo {
        app_version: app.package_info().version.to_string(),
        git_version: version,
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        data_dir: state.data_dir_display(),
        watch_active,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_text_surfaces_default_to_dark() {
        assert_eq!(crate::models::default_viewer_theme(), "dark");
        assert_eq!(Preferences::default().viewer_theme, "dark");
    }

    #[test]
    fn viewer_theme_accepts_the_known_values() {
        for value in ["light", "dark", "auto"] {
            assert_eq!(normalize_viewer_theme(value), value);
        }
    }

    #[test]
    fn an_unknown_viewer_theme_falls_back_to_the_default() {
        // Not to the application theme: a bad value must not be able to make
        // the code pane unreadable.
        assert_eq!(normalize_viewer_theme("neon"), "dark");
        assert_eq!(normalize_viewer_theme(""), "dark");
    }

    #[test]
    fn the_themes_default_to_the_dark_ones() {
        assert_eq!(Preferences::default().ui_theme, "dark-modern");
        assert_eq!(Preferences::default().code_theme, "dark-plus");
        assert_eq!(Preferences::default().icon_theme, "material-icon-theme");
    }

    #[test]
    fn a_theme_is_kept() {
        // The user can add any theme, so the identifier is not checked
        // against a list of known ones.
        assert_eq!(normalize_theme_id("monokai", "fallback".into()), "monokai");
        assert_eq!(
            normalize_theme_id("a_theme_of_the_user", "fallback".into()),
            "a_theme_of_the_user"
        );
    }

    #[test]
    fn an_empty_theme_falls_back_to_the_default() {
        assert_eq!(normalize_theme_id("", "fallback".into()), "fallback");
        assert_eq!(normalize_theme_id("   ", "fallback".into()), "fallback");
    }

    #[test]
    fn the_icon_theme_may_be_empty() {
        // An empty value means the icons of the app, so it is kept.
        assert_eq!(normalize_optional_theme_id(""), "");
        assert_eq!(normalize_optional_theme_id("  "), "");
        assert_eq!(normalize_optional_theme_id("monokai"), "monokai");
    }

    #[test]
    fn the_fonts_fall_back_to_the_platform_defaults() {
        assert_eq!(normalize_ui_font("verdana"), "verdana");
        assert_eq!(normalize_ui_font("comic sans"), "system");
        assert_eq!(normalize_mono_font("menlo"), "menlo");
        assert_eq!(normalize_mono_font("comic sans"), "system");
    }

    #[test]
    fn the_code_size_is_clamped() {
        assert_eq!(normalize_code_font_size(13.0), 13.0);
        assert_eq!(normalize_code_font_size(2.0), 10.0);
        assert_eq!(normalize_code_font_size(99.0), 24.0);
        assert_eq!(
            normalize_code_font_size(f64::NAN),
            crate::models::default_code_font_size()
        );
    }

    #[test]
    fn the_interface_size_is_clamped() {
        assert_eq!(normalize_ui_font_size(14.0), 14.0);
        assert_eq!(normalize_ui_font_size(0.1), 11.0);
        assert_eq!(normalize_ui_font_size(400.0), 20.0);
        assert_eq!(normalize_ui_font_size(f64::NAN), 13.0);
    }

    #[test]
    fn the_density_keeps_its_own_defaults() {
        assert_eq!(normalize_density("comfortable"), "comfortable");
        assert_eq!(normalize_density("neon"), "compact");
    }

    #[test]
    fn custom_applications_are_named_canonicalized_and_deduplicated() {
        let temp = tempfile::tempdir().unwrap();
        let bundle = if cfg!(target_os = "macos") {
            let bundle = temp.path().join("My Tool.app");
            std::fs::create_dir(&bundle).unwrap();
            bundle
        } else {
            let executable = temp.path().join(if cfg!(windows) {
                "My Tool.exe"
            } else {
                "My Tool"
            });
            std::fs::write(&executable, "").unwrap();
            executable
        };
        let path = bundle.to_string_lossy().into_owned();
        let apps = normalize_custom_open_with_apps(vec![
            CustomOpenWithApp {
                name: String::new(),
                path: path.clone(),
                extensions: vec![".PNG".to_string(), "png".to_string(), "md".to_string()],
                ..Default::default()
            },
            CustomOpenWithApp {
                name: "Duplicate".to_string(),
                path,
                ..Default::default()
            },
            CustomOpenWithApp {
                name: "Not an app".to_string(),
                path: temp
                    .path()
                    .join("tool.desktop")
                    .to_string_lossy()
                    .into_owned(),
                ..Default::default()
            },
        ])
        .unwrap();

        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0].name, "My Tool");
        assert_eq!(apps[0].path, display_path(&canonical(&bundle)));
        assert_eq!(apps[0].extensions, ["png", "md"]);
        assert_eq!(apps[0].command, crate::models::default_open_with_command());
        assert!(apps[0].supports_files);
        assert!(apps[0].supports_folders);
    }

    #[test]
    fn command_overrides_are_validated_and_deduplicated() {
        let values = vec![
            OpenWithCommandOverride {
                id: "editor:vscode".to_string(),
                command: "\"{executable}\" --file \"{path}\"".to_string(),
            },
            OpenWithCommandOverride {
                id: "editor:vscode".to_string(),
                command: "duplicate \"{path}\"".to_string(),
            },
            OpenWithCommandOverride {
                id: String::new(),
                command: "ignored \"{path}\"".to_string(),
            },
        ];
        let overrides = normalize_open_with_command_overrides(values).unwrap();
        assert_eq!(overrides.len(), 1);
        assert_eq!(overrides[0].command, "\"{executable}\" --file \"{path}\"");
        assert!(
            normalize_open_with_command_overrides(vec![OpenWithCommandOverride {
                id: "editor:vscode".to_string(),
                command: "tool --file".to_string(),
            }])
            .is_err()
        );
    }

    #[test]
    fn older_custom_applications_support_every_file_and_folder() {
        let app: CustomOpenWithApp = serde_json::from_value(serde_json::json!({
            "name": "My Tool",
            "path": "/Applications/My Tool.app"
        }))
        .unwrap();

        assert!(app.supports_files);
        assert!(app.supports_folders);
        assert!(app.extensions.is_empty());
        assert_eq!(app.command, crate::models::default_open_with_command());
    }

    #[test]
    fn older_preferences_have_no_open_with_customizations() {
        let mut value = serde_json::to_value(Preferences::default()).unwrap();
        value.as_object_mut().unwrap().remove("customOpenWithApps");
        value.as_object_mut().unwrap().remove("hiddenOpenWithApps");
        value
            .as_object_mut()
            .unwrap()
            .remove("openWithCommandOverrides");
        let prefs: Preferences = serde_json::from_value(value).unwrap();
        assert!(prefs.custom_open_with_apps.is_empty());
        assert!(prefs.hidden_open_with_apps.is_empty());
        assert!(prefs.open_with_command_overrides.is_empty());
    }
}

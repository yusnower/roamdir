use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The kind of a directory node. A directory can be a repository and still
/// have children; `kind` is a marker, not a tree level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Directory,
    Repository,
    Worktree,
    Submodule,
    Bare,
    Broken,
    File,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSummary {
    pub kind: NodeKind,
    pub common_dir: Option<String>,
    pub git_dir: Option<String>,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub detached: bool,
    pub worktree_count: u32,
    pub locked: bool,
    pub prunable: bool,
    pub broken_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub path: String,
    pub name: String,
    pub kind: NodeKind,
    pub is_symlink: bool,
    pub mtime_ms: i64,
    pub size_bytes: u64,
    pub git: Option<GitSummary>,
    pub repo_count: u32,
    pub worktree_count: u32,
    pub has_children: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub repos: u32,
    pub worktrees: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Root {
    pub id: String,
    pub path: String,
    pub name: String,
    pub created_at: i64,
    pub last_opened_at: Option<i64>,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub git_dir: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub detached: bool,
    pub is_main: bool,
    pub locked: bool,
    pub prunable: bool,
    pub external: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoFamily {
    pub common_dir: String,
    pub main_worktree_path: Option<String>,
    pub bare: bool,
    pub remote_url: Option<String>,
    pub worktrees: Vec<WorktreeInfo>,
    pub last_scanned_at: i64,
}

impl RepoFamily {
    pub fn linked_count(&self) -> u32 {
        self.worktrees.iter().filter(|w| !w.is_main).count() as u32
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub detached: bool,
    pub dirty: bool,
    pub staged: u32,
    pub unstaged: u32,
    pub untracked: u32,
    pub conflicts: u32,
    pub ahead: u32,
    pub behind: u32,
    pub error: Option<String>,
}

impl GitStatus {
    pub fn failed(path: &str, message: impl Into<String>) -> Self {
        Self {
            path: path.to_string(),
            branch: None,
            head: None,
            upstream: None,
            detached: false,
            dirty: false,
            staged: 0,
            unstaged: 0,
            untracked: 0,
            conflicts: 0,
            ahead: 0,
            behind: 0,
            error: Some(message.into()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoDetail {
    pub path: String,
    pub name: String,
    pub kind: NodeKind,
    pub git: Option<GitSummary>,
    pub status: Option<GitStatus>,
    pub family: Option<RepoFamily>,
    pub recent_commits: Vec<CommitInfo>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanIssue {
    pub path: String,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub root_id: String,
    pub root: DirEntry,
    pub scanned: u32,
    pub repos: u32,
    pub worktrees: u32,
    pub submodules: u32,
    pub families: Vec<RepoFamily>,
    pub counts: HashMap<String, Counts>,
    pub issues: Vec<ScanIssue>,
    pub duration_ms: u64,
    pub scanned_at: i64,
    pub watch_active: bool,
}

/// An application the user added to the Open With menu.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomOpenWithApp {
    pub name: String,
    pub path: String,
    #[serde(default = "default_open_with_support")]
    pub supports_files: bool,
    #[serde(default = "default_open_with_support")]
    pub supports_folders: bool,
    /// File extensions without a leading dot. Empty means every file type.
    #[serde(default)]
    pub extensions: Vec<String>,
    /// Command template with {path}, {app} and {executable} placeholders.
    #[serde(default = "default_open_with_command")]
    pub command: String,
}

pub fn default_open_with_command() -> String {
    if cfg!(target_os = "macos") {
        "open -a \"{app}\" \"{path}\"".into()
    } else {
        "\"{executable}\" \"{path}\"".into()
    }
}

/// A command template that replaces the default command of a built-in app.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWithCommandOverride {
    pub id: String,
    pub command: String,
}

fn default_open_with_support() -> bool {
    true
}

impl Default for CustomOpenWithApp {
    fn default() -> Self {
        Self {
            name: String::new(),
            path: String::new(),
            supports_files: true,
            supports_folders: true,
            extensions: vec![],
            command: default_open_with_command(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    /// Colour mode of the text surfaces: the source view, the diff viewer and
    /// the integrated terminal.
    ///
    /// `auto` follows the application theme. The default is dark, because code
    /// reads better on a dark background regardless of how the rest of the
    /// window looks.
    #[serde(default = "default_viewer_theme")]
    pub viewer_theme: String,
    /// The theme of the window chrome, taken from the VS Code themes.
    #[serde(default = "default_ui_theme")]
    pub ui_theme: String,
    /// The theme of the code view, taken from the VS Code themes.
    #[serde(default = "default_code_theme")]
    pub code_theme: String,
    /// The icon theme of the file icons. Empty means the icons of the app.
    #[serde(default = "default_icon_theme")]
    pub icon_theme: String,
    /// The font family of the interface. `system` follows the platform.
    #[serde(default = "default_ui_font")]
    pub ui_font: String,
    /// The font family of the code and path surfaces. `system` follows the
    /// platform.
    #[serde(default = "default_mono_font")]
    pub mono_font: String,
    /// The size of the interface text, in pixels.
    ///
    /// Everything is scaled by the same factor, so the window stays
    /// proportional.
    #[serde(default = "default_ui_font_size")]
    pub ui_font_size: f64,
    /// The size of the code, in pixels.
    ///
    /// The code is read for hours, so it has a size of its own: the
    /// interface scale zooms the window, but this is the size the reader
    /// asks for.
    #[serde(default = "default_code_font_size")]
    pub code_font_size: f64,
    pub density: String,
    pub git_path: Option<String>,
    pub ignore_names: Vec<String>,
    pub ignore_globs: Vec<String>,
    /// Names (and wildcard patterns) of special files and folders. A missing legacy field is
    /// initialized once; an explicitly saved empty list remains empty.
    #[serde(default = "default_system_ignore_names")]
    pub ignore_system_names: Vec<String>,
    pub watch_enabled: bool,
    pub refresh_interval_sec: u64,
    pub show_hidden: bool,
    #[serde(default = "default_scan_depth")]
    pub scan_depth: u32,
    /// None means the initial platform discovery and migration are still pending.
    #[serde(default)]
    pub open_with_apps: Option<Vec<OpenWithApp>>,
    #[serde(default)]
    pub custom_open_with_apps: Vec<CustomOpenWithApp>,
    #[serde(default)]
    pub hidden_open_with_apps: Vec<String>,
    #[serde(default)]
    pub open_with_command_overrides: Vec<OpenWithCommandOverride>,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            viewer_theme: default_viewer_theme(),
            ui_theme: default_ui_theme(),
            code_theme: default_code_theme(),
            icon_theme: default_icon_theme(),
            ui_font: default_ui_font(),
            mono_font: default_mono_font(),
            ui_font_size: default_ui_font_size(),
            code_font_size: default_code_font_size(),
            density: "compact".into(),
            git_path: None,
            ignore_names: default_ignore_names(),
            ignore_globs: vec![],
            ignore_system_names: default_system_ignore_names(),
            watch_enabled: true,
            refresh_interval_sec: 20,
            show_hidden: true,
            scan_depth: default_scan_depth(),
            open_with_apps: None,
            custom_open_with_apps: vec![],
            hidden_open_with_apps: vec![],
            open_with_command_overrides: vec![],
        }
    }
}

pub fn default_scan_depth() -> u32 {
    1
}

/// The text surfaces default to dark, independently of the application theme.
pub fn default_viewer_theme() -> String {
    "dark".into()
}

/// The window follows the Dark Modern theme until another one is picked.
pub fn default_ui_theme() -> String {
    "dark-modern".into()
}

/// The code view follows the Dark+ theme until another one is picked.
pub fn default_code_theme() -> String {
    "dark-plus".into()
}

/// The file icons follow the Material Icon Theme until another one is picked.
pub fn default_icon_theme() -> String {
    "material-icon-theme".into()
}

/// The code is shown at a size that can be read for hours.
pub fn default_code_font_size() -> f64 {
    if cfg!(windows) {
        14.0
    } else {
        13.0
    }
}

/// The interface uses the platform font unless another one is picked.
pub fn default_ui_font() -> String {
    "system".into()
}

/// The code surfaces use the platform monospace font by default.
pub fn default_mono_font() -> String {
    "system".into()
}

/// The interface text is shown at its default size, in pixels.
pub fn default_ui_font_size() -> f64 {
    13.0
}

/// The smallest interface text the window can show.
pub fn min_ui_font_size() -> f64 {
    11.0
}

/// The largest interface text the window can show.
pub fn max_ui_font_size() -> f64 {
    20.0
}

/// Finder metadata can be left on disks shared with other platforms, so
/// retain the previous .DS_Store default everywhere while making it editable.
pub fn default_system_ignore_names() -> Vec<String> {
    default_system_ignore_names_for(std::env::consts::OS)
}

pub(crate) fn default_system_ignore_names_for(platform: &str) -> Vec<String> {
    let platform_names: &[&str] = match platform {
        "windows" => &[
            "$RECYCLE.BIN",
            "$WINDOWS.~TMP",
            "$WINDOWS.~BT",
            "$WINDOWS.~WS",
            "$WinREAgent",
            "Recovery",
            "System Volume Information",
            "DumpStack.log.tmp",
            "DumpStack.log",
            "pagefile.sys",
            "hiberfil.sys",
            "swapfile.sys",
            "desktop.ini",
            "Thumbs.db",
            "Config.Msi",
        ],
        "macos" => &[
            ".Trashes",
            ".Spotlight-V100",
            ".fseventsd",
            ".TemporaryItems",
            ".DocumentRevisions-V100",
            ".VolumeIcon.icns",
            ".AppleDouble",
            "._*",
        ],
        "linux" => &["lost+found", ".directory", ".Trash-*"],
        _ => &[],
    };
    std::iter::once(".DS_Store")
        .chain(platform_names.iter().copied())
        .map(str::to_owned)
        .collect()
}

pub fn default_ignore_names() -> Vec<String> {
    [
        "node_modules",
        ".venv",
        "venv",
        "target",
        "dist",
        "build",
        ".next",
        ".nuxt",
        ".svelte-kit",
        ".turbo",
        ".parcel-cache",
        ".cache",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        ".gradle",
        ".terraform",
        "Pods",
        "DerivedData",
        ".Trash",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub app_version: String,
    pub git_version: Option<String>,
    pub platform: String,
    pub arch: String,
    pub data_dir: String,
    pub watch_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangedEvent {
    pub root_id: String,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct ScanCache {
    pub counts: HashMap<String, Counts>,
    pub families: Vec<RepoFamily>,
    pub linked_counts: HashMap<String, u32>,
}

// ---------------------------------------------------------------------------
// Git viewing and operations
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    pub index_status: String,
    pub worktree_status: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
    pub conflicted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangesSummary {
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<ChangedFile>,
    pub staged: u32,
    pub unstaged: u32,
    pub untracked: u32,
    pub conflicts: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitRef {
    pub name: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub subject: String,
    pub refs: Vec<CommitRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    pub binary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub commit: GitCommit,
    pub body: String,
    pub files: Vec<CommitFile>,
    pub is_merge: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRef {
    pub name: String,
    pub full_name: String,
    pub hash: String,
    pub kind: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub subject: String,
    pub current: bool,
    pub date: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRefs {
    pub local: Vec<GitRef>,
    pub remote: Vec<GitRef>,
    pub tags: Vec<GitRef>,
    pub current: Option<String>,
    pub detached: bool,
    pub head: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffResult {
    pub path: String,
    pub file: Option<String>,
    pub scope: String,
    pub patch: String,
    pub binary: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub index: u32,
    pub name: String,
    pub message: String,
    pub branch: Option<String>,
    pub timestamp: i64,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WorktreeNotice {
    MainWorktree,
    Uncommitted {
        staged: u32,
        unstaged: u32,
        untracked: u32,
        conflicts: u32,
    },
    SubmoduleChanges,
    Locked,
    Unpushed {
        count: u32,
    },
    NoUpstream,
    Detached,
    MissingDirectory,
}

impl std::fmt::Display for WorktreeNotice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::MainWorktree => f.write_str("This is the main worktree and cannot be removed"),
            Self::Uncommitted { staged, unstaged, untracked, conflicts } => write!(
                f, "Uncommitted changes: {staged} staged, {unstaged} unstaged, {untracked} untracked, {conflicts} conflicted"
            ),
            Self::SubmoduleChanges => f.write_str("Submodule working trees have changes"),
            Self::Locked => f.write_str("Worktree is locked; it will be unlocked before removal"),
            Self::Unpushed { count } => write!(f, "{count} unpushed commit(s) will remain in the repository"),
            Self::NoUpstream => f.write_str("No upstream branch is configured"),
            Self::Detached => f.write_str("HEAD is detached"),
            Self::MissingDirectory => f.write_str("Worktree directory is missing; prune the metadata"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreePreflight {
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub is_main: bool,
    pub locked: bool,
    pub prunable: bool,
    pub dirty: bool,
    pub staged: u32,
    pub unstaged: u32,
    pub untracked: u32,
    pub unpushed: u32,
    pub submodule_changes: bool,
    pub blockers: Vec<WorktreeNotice>,
    pub warnings: Vec<WorktreeNotice>,
    pub safe_to_remove: bool,
}

impl WorktreePreflight {
    pub fn blockers_message(&self) -> String {
        self.blockers
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(" · ")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationResult {
    pub ok: bool,
    pub kind: String,
    pub message: String,
    pub stdout: String,
    pub stderr: String,
    pub target: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationRecord {
    pub id: String,
    pub kind: String,
    pub target_path: Option<String>,
    pub status: String,
    pub detail: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    content = "payload",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum GitOperation {
    Stage {
        repo: String,
        paths: Vec<String>,
    },
    Unstage {
        repo: String,
        paths: Vec<String>,
    },
    Discard {
        repo: String,
        paths: Vec<String>,
        untracked: Vec<String>,
    },
    Commit {
        repo: String,
        message: String,
        amend: bool,
    },
    Fetch {
        repo: String,
        all: bool,
        remote: Option<String>,
    },
    Pull {
        repo: String,
        ff_only: bool,
    },
    Push {
        repo: String,
        remote: Option<String>,
        branch: Option<String>,
        set_upstream: bool,
    },
    CreateBranch {
        repo: String,
        name: String,
        start_point: Option<String>,
        checkout: bool,
    },
    SwitchBranch {
        repo: String,
        name: String,
    },
    DeleteBranch {
        repo: String,
        name: String,
        force: bool,
    },
    CreateTag {
        repo: String,
        name: String,
        message: Option<String>,
        target: Option<String>,
    },
    DeleteTag {
        repo: String,
        name: String,
    },
    StashPush {
        repo: String,
        message: Option<String>,
        include_untracked: bool,
    },
    StashApply {
        repo: String,
        index: u32,
        pop: bool,
    },
    StashDrop {
        repo: String,
        index: u32,
    },
    CreateWorktree {
        repo: String,
        path: String,
        branch: String,
        create_branch: bool,
        base: Option<String>,
    },
    RemoveWorktree {
        path: String,
        force: bool,
    },
    LockWorktree {
        path: String,
        reason: Option<String>,
    },
    UnlockWorktree {
        path: String,
    },
    PruneWorktrees {
        repo: String,
    },
    RepairWorktrees {
        path: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub path: String,
    pub content: String,
    pub size_bytes: u64,
    pub truncated: bool,
    pub binary: bool,
}

/// An image prepared for inline display in the webview.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagePreview {
    pub path: String,
    /// The MIME type derived from the file extension.
    pub mime_type: String,
    /// The base64 encoded file contents. Empty when the image is too large.
    pub data: String,
    pub size_bytes: u64,
    /// The image is larger than the inline preview limit.
    pub too_large: bool,
}

/// A PDF prepared for inline display in the webview.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPreview {
    pub path: String,
    /// The base64 encoded file contents. Empty when the document is too large.
    pub data: String,
    pub size_bytes: u64,
    /// The document is larger than the inline preview limit.
    pub too_large: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorInfo {
    pub id: String,
    pub name: String,
    pub family: String,
    pub detail: Option<String>,
}

/// A program that can open a path.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWithApp {
    /// The name the program is known by in the menu.
    pub id: String,
    /// The name of the program, as it is shown.
    pub name: String,
    /// The menu group: default, editor, terminal, custom, finder, viewer or browser.
    pub kind: String,
    /// The icon of the program, as a picture the window can show.
    pub icon: Option<String>,
    /// The application bundle or executable, when the program has one.
    pub path: Option<String>,
    /// Whether the program accepts files.
    pub supports_files: bool,
    /// Whether the program accepts folders.
    pub supports_folders: bool,
    /// Accepted file extensions. Empty means every file type.
    pub extensions: Vec<String>,
    /// Command template used to open the selected path.
    pub command: String,
}

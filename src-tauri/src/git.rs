use crate::error::{AppError, AppResult};
use crate::git_exec;
use crate::models::*;
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Unified handling of `git status --porcelain=v2`.
///
/// The directory tree (the dirty badge) and the Changes panel read the same
/// repository. They used to invoke `git status` with two different argument
/// lists and parse the output with two different parsers, so the badge count
/// and the file list could disagree about one and the same repository state.
/// There is now exactly one argument list ([`STATUS_ARGS`]) and exactly one
/// parser ([`parse`]); both views derive their numbers from
/// [`PorcelainStatus`].
pub mod porcelain {
    /// The one and only `git status` invocation used by RoamDir.
    ///
    /// * `--porcelain=v2` – stable, machine readable output.
    /// * `--branch` – adds the branch, upstream and ahead/beehind headers.
    /// * `-z` – paths are NUL separated and never quoted.
    /// * `--untracked-files=normal` – untracked directories collapse into a
    ///   single entry, which keeps the payload small.
    /// * `--ignore-submodules=none` – submodule changes stay visible in both
    ///   views. Without the flag the behaviour depends on the user's
    ///   `diff.ignoreSubmodules` configuration, which is exactly how the two
    ///   views drifted apart.
    /// * `core.fsmonitor=false` – a file system monitor can lag behind and
    ///   would report a stale "clean" badge. Deterministic beats fast here.
    /// * `core.longpaths=true` – Windows paths longer than 260 characters.
    pub const STATUS_ARGS: [&str; 10] = [
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.longpaths=true",
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--untracked-files=normal",
        "--ignore-submodules=none",
    ];

    /// The kind of a single path in a status report.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum ChangeKind {
        /// A tracked path with an index and/or work tree change (`1`/`2`).
        Tracked,
        /// An unmerged path (`u`).
        Conflicted,
        /// An untracked path (`?`).
        Untracked,
    }

    /// One path of a porcelain-v2 status report.
    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct ChangedPath {
        /// Repository relative path.
        pub path: String,
        /// Previous path of a rename or a copy (`2` records only).
        pub old_path: Option<String>,
        /// Index (staged) status character, `.` when unchanged.
        pub index_status: char,
        /// Work tree status character, `.` when unchanged.
        pub worktree_status: char,
        /// The kind of record this path came from.
        pub kind: ChangeKind,
    }

    impl ChangedPath {
        /// The path carries a staged (index) change.
        pub fn staged(&self) -> bool {
            self.kind == ChangeKind::Tracked && self.index_status != '.' && self.index_status != ' '
        }

        /// The path carries an unstaged (work tree) change.
        pub fn unstaged(&self) -> bool {
            self.kind == ChangeKind::Tracked
                && self.worktree_status != '.'
                && self.worktree_status != ' '
        }

        /// The path is untracked.
        pub fn untracked(&self) -> bool {
            self.kind == ChangeKind::Untracked
        }

        /// The path is unmerged.
        pub fn conflicted(&self) -> bool {
            self.kind == ChangeKind::Conflicted
        }
    }

    /// The parsed result of one `git status --porcelain=v2` run.
    ///
    /// This is the single source of truth for both the tree badge and the
    /// Changes panel, which is what keeps the two views consistent.
    #[derive(Debug, Clone, Default)]
    pub struct PorcelainStatus {
        /// Current branch; `None` for a detached or an unborn HEAD.
        pub branch: Option<String>,
        /// Commit id of HEAD; `None` for an unborn branch.
        pub head: Option<String>,
        /// Name of the upstream branch.
        pub upstream: Option<String>,
        /// HEAD is detached.
        pub detached: bool,
        /// Commits ahead of the upstream.
        pub ahead: u32,
        /// Commits behind the upstream.
        pub behind: u32,
        /// Every changed path of the repository.
        pub entries: Vec<ChangedPath>,
    }

    impl PorcelainStatus {
        /// Number of paths with a staged change.
        pub fn staged(&self) -> u32 {
            self.count(ChangedPath::staged)
        }

        /// Number of paths with an unstaged change.
        pub fn unstaged(&self) -> u32 {
            self.count(ChangedPath::unstaged)
        }

        /// Number of untracked paths.
        pub fn untracked(&self) -> u32 {
            self.count(ChangedPath::untracked)
        }

        /// Number of unmerged paths.
        pub fn conflicts(&self) -> u32 {
            self.count(ChangedPath::conflicted)
        }

        /// Whether the repository has any change at all.
        pub fn dirty(&self) -> bool {
            self.staged() > 0 || self.unstaged() > 0 || self.untracked() > 0 || self.conflicts() > 0
        }

        fn count(&self, predicate: fn(&ChangedPath) -> bool) -> u32 {
            self.entries.iter().filter(|entry| predicate(entry)).count() as u32
        }
    }

    /// Parse the output of `git status --porcelain=v2`.
    ///
    /// The records are NUL separated (`-z`). Renames carry their original
    /// path in the following record, which is why the records are consumed
    /// as a stream instead of being split up front.
    pub fn parse(text: &str) -> PorcelainStatus {
        let mut status = PorcelainStatus::default();
        let mut records = text.split('\0');
        while let Some(raw) = records.next() {
            let record = raw.trim_matches(|c| c == '\n' || c == '\r');
            if record.is_empty() {
                continue;
            }
            if let Some(rest) = record.strip_prefix("# branch.oid ") {
                let oid = rest.trim();
                if !oid.is_empty() && oid != "(initial)" {
                    status.head = Some(oid.to_string());
                }
            } else if let Some(rest) = record.strip_prefix("# branch.head ") {
                let head = rest.trim();
                if head == "(detached)" {
                    status.detached = true;
                } else if !head.is_empty() && head != "(unknown)" {
                    status.branch = Some(head.to_string());
                }
            } else if let Some(rest) = record.strip_prefix("# branch.upstream ") {
                let upstream = rest.trim();
                if !upstream.is_empty() {
                    status.upstream = Some(upstream.to_string());
                }
            } else if let Some(rest) = record.strip_prefix("# branch.ab ") {
                for token in rest.split_whitespace() {
                    if let Some(value) = token.strip_prefix('+') {
                        status.ahead = value.parse().unwrap_or(0);
                    } else if let Some(value) = token.strip_prefix('-') {
                        status.behind = value.parse().unwrap_or(0);
                    }
                }
            } else if record.starts_with("1 ") || record.starts_with("2 ") {
                // `1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>`
                // `2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>`
                let is_rename = record.starts_with("2 ");
                let wanted = if is_rename { 10 } else { 9 };
                let fields: Vec<&str> = record.splitn(wanted, ' ').collect();
                if fields.len() < wanted {
                    continue;
                }
                let (index_status, worktree_status) = parse_xy(fields[1]);
                let path = fields[wanted - 1].to_string();
                // In `-z` mode the original path of a rename follows in its
                // own NUL separated record.
                let old_path = if is_rename {
                    records.next().map(|value| trim(value).to_string())
                } else {
                    None
                };
                status.entries.push(ChangedPath {
                    path,
                    old_path,
                    index_status,
                    worktree_status,
                    kind: ChangeKind::Tracked,
                });
            } else if record.starts_with("u ") {
                // `u <xy> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>`
                let fields: Vec<&str> = record.splitn(11, ' ').collect();
                if fields.len() < 11 {
                    continue;
                }
                let (index_status, worktree_status) = parse_xy(fields[1]);
                status.entries.push(ChangedPath {
                    path: fields[10].to_string(),
                    old_path: None,
                    index_status,
                    worktree_status,
                    kind: ChangeKind::Conflicted,
                });
            } else if let Some(path) = record.strip_prefix("? ") {
                status.entries.push(ChangedPath {
                    path: path.to_string(),
                    old_path: None,
                    index_status: '?',
                    worktree_status: '?',
                    kind: ChangeKind::Untracked,
                });
            }
        }
        status
    }

    fn trim(record: &str) -> &str {
        record.trim_matches(|c| c == '\n' || c == '\r')
    }

    fn parse_xy(xy: &str) -> (char, char) {
        let mut chars = xy.chars();
        (chars.next().unwrap_or('.'), chars.next().unwrap_or('.'))
    }
}

/// What kind of entry a path is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FileKind {
    /// The path does not exist.
    #[default]
    Missing,
    /// A regular file.
    File,
    /// A directory.
    Dir,
    /// Something else (socket, fifo, …).
    Other,
}

/// A cheap fingerprint of a file or directory.
///
/// The fingerprint is used to decide whether a cached result is still valid
/// without reading the content again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FileStamp {
    /// Modification time in nanoseconds since the Unix epoch (0 when absent).
    pub mtime_ns: i64,
    /// Length in bytes (0 when absent).
    pub len: u64,
    /// What kind of entry this is.
    pub kind: FileKind,
}

impl FileStamp {
    /// Whether the path exists.
    pub fn exists(&self) -> bool {
        self.kind != FileKind::Missing
    }

    /// Modification time in milliseconds since the Unix epoch.
    pub fn mtime_ms(&self) -> i64 {
        self.mtime_ns / 1_000_000
    }
}

/// Read the fingerprint of a path.
pub fn file_stamp(path: &Path) -> FileStamp {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return FileStamp::default();
    };
    let kind = if meta.is_dir() {
        FileKind::Dir
    } else if meta.is_file() {
        FileKind::File
    } else {
        FileKind::Other
    };
    FileStamp {
        mtime_ns: meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|delta| delta.as_nanos() as i64)
            .unwrap_or(0),
        len: meta.len(),
        kind,
    }
}

/// The fingerprint of the Git metadata of a directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct GitStamp {
    /// The `.git` entry itself: a directory, a file for linked worktrees, or
    /// missing.
    pub dotgit: FileStamp,
    /// The resolved Git directory.
    pub gitdir: FileStamp,
    /// `HEAD` inside the resolved Git directory.
    pub head: FileStamp,
}

/// Fingerprint the Git metadata of a directory.
///
/// The stamp covers everything [`detect_git`] looks at: the `.git` entry, the
/// resolved Git directory and its `HEAD`. An unchanged stamp means the
/// previous detection is still valid, a changed stamp means it has to be
/// recomputed. That is what makes it safe to memoise `detect_git`.
///
/// Known limitation: the `commondir` file of a linked worktree is not part
/// of the stamp, so repointing a worktree at a different common directory is
/// only picked up when the surrounding metadata changes as well.
pub fn git_stamp(dir: &Path) -> GitStamp {
    let dotgit = dir.join(".git");
    let dotgit_stamp = file_stamp(&dotgit);
    let git_dir = match dotgit_stamp.kind {
        FileKind::Dir => Some(dotgit),
        FileKind::File => parse_gitdir_file(&dotgit),
        _ => None,
    };
    let (gitdir_stamp, head_stamp) = match git_dir.as_deref() {
        Some(git_dir) => (file_stamp(git_dir), file_stamp(&git_dir.join("HEAD"))),
        None => (FileStamp::default(), FileStamp::default()),
    };
    GitStamp {
        dotgit: dotgit_stamp,
        gitdir: gitdir_stamp,
        head: head_stamp,
    }
}

/// Freshness of a cached `git status`, judged from Git metadata only.
///
/// This is the API the command layer uses to decide whether a cached status
/// can be reused instead of spawning `git status` again. It is public API
/// of the crate, so it stays available even while no caller uses it yet.
#[allow(dead_code)]
pub mod freshness {
    use super::{canonical, file_stamp, parse_gitdir_file};
    use std::fs;
    use std::path::{Path, PathBuf};

    /// Tolerance for coarse file system timestamps.
    ///
    /// Some file systems store modification times with a one second
    /// resolution, so the recorded time can be up to one second older than
    /// the real write. The comparison therefore adds one second of slack
    /// before it treats the metadata as unchanged.
    const MTIME_SLACK_MS: i64 = 1_000;

    /// How fresh a cached `git status` is.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum StatusFreshness {
        /// Neither the index nor `HEAD` changed after the status was read, so
        /// the cached status can still be used.
        ///
        /// Caveat: edits inside the work tree are not visible in Git
        /// metadata. Invalidate them through the file watcher
        /// (`fs://changed`) or keep a time to live as a backstop.
        MetadataUnchanged,
        /// The index or `HEAD` changed after the status was read.
        MetadataChanged,
        /// Nothing could be inspected: not a repository, an empty repository
        /// without an index, a bare repository or unreadable metadata.
        Unknown,
    }

    /// Resolve the Git directory of a repository.
    ///
    /// * `<repo>/.git` is a directory -> that directory.
    /// * `<repo>/.git` is a file      -> the `gitdir:` target (linked
    ///   worktree, submodule).
    /// * otherwise                    -> `None` (plain directory or bare
    ///   repository, which has no work tree).
    pub fn resolve_git_dir(repo: &Path) -> Option<PathBuf> {
        let dotgit = repo.join(".git");
        match fs::symlink_metadata(&dotgit) {
            Ok(meta) if meta.is_dir() => Some(canonical(&dotgit)),
            Ok(meta) if meta.is_file() => parse_gitdir_file(&dotgit),
            _ => None,
        }
    }

    /// The modification time of the repository index in milliseconds since
    /// the Unix epoch.
    ///
    /// `None` when the repository has no index yet (an empty repository) or
    /// when the index cannot be read.
    pub fn index_mtime_ms(repo: &Path) -> Option<i64> {
        let git_dir = resolve_git_dir(repo)?;
        let stamp = file_stamp(&git_dir.join("index"));
        if stamp.exists() {
            Some(stamp.mtime_ms())
        } else {
            None
        }
    }

    /// Judge whether the cached status of a repository is still usable.
    ///
    /// `read_at_ms` is the timestamp in milliseconds since the Unix epoch
    /// that was taken *before* `git status` was started for this repository.
    /// Taking it before the call is what makes the comparison safe: an index
    /// write that happens while `git status` runs is then detected as a
    /// change.
    ///
    /// See [`StatusFreshness`] for the exact guarantees.
    pub fn status_freshness(repo: &Path, read_at_ms: i64) -> StatusFreshness {
        let Some(git_dir) = resolve_git_dir(repo) else {
            return StatusFreshness::Unknown;
        };
        let index = file_stamp(&git_dir.join("index"));
        if !index.exists() {
            // An empty repository has no index yet; nothing can be proven.
            return StatusFreshness::Unknown;
        }
        if index.mtime_ms() + MTIME_SLACK_MS > read_at_ms {
            return StatusFreshness::MetadataChanged;
        }
        let head = file_stamp(&git_dir.join("HEAD"));
        if head.exists() && head.mtime_ms() + MTIME_SLACK_MS > read_at_ms {
            return StatusFreshness::MetadataChanged;
        }
        StatusFreshness::MetadataUnchanged
    }

    /// Convenience wrapper around [`status_freshness`]: `true` when the
    /// cached status may be out of date and `git status` should run again.
    pub fn status_is_stale(repo: &Path, read_at_ms: i64) -> bool {
        status_freshness(repo, read_at_ms) != StatusFreshness::MetadataUnchanged
    }
}

pub fn canonical(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

pub fn display_path(path: &Path) -> String {
    let raw = path.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};

        let prefix = path.components().next();
        match prefix {
            Some(Component::Prefix(prefix)) => match prefix.kind() {
                Prefix::VerbatimDisk(_) => raw[4..].replace('\\', "/"),
                Prefix::VerbatimUNC(_, _) => format!("//{}", raw[8..].replace('\\', "/")),
                Prefix::Verbatim(_) | Prefix::DeviceNS(_) => raw,
                _ => raw.replace('\\', "/"),
            },
            _ => raw.replace('\\', "/"),
        }
    }
    #[cfg(not(windows))]
    {
        raw
    }
}

/// Modification time of a path in milliseconds since the Unix epoch.
///
/// Kept for callers that only have a path at hand; prefer [`mtime_ms_of`]
/// when the metadata was already read.
#[allow(dead_code)]
pub fn mtime_ms(path: &Path) -> i64 {
    match fs::symlink_metadata(path) {
        Ok(meta) => mtime_ms_of(&meta),
        Err(_) => 0,
    }
}

/// Convert file system metadata into the millisecond timestamp used by the
/// IPC payloads.
pub fn mtime_ms_of(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone)]
pub struct Detection {
    pub kind: NodeKind,
    pub git_dir: Option<PathBuf>,
    pub common_dir: Option<PathBuf>,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub detached: bool,
    pub locked: bool,
    pub prunable: bool,
    pub broken_reason: Option<String>,
}

impl Detection {
    fn plain(kind: NodeKind) -> Self {
        Self {
            kind,
            git_dir: None,
            common_dir: None,
            branch: None,
            head: None,
            detached: false,
            locked: false,
            prunable: false,
            broken_reason: None,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct HeadInfo {
    pub branch: Option<String>,
    pub head: Option<String>,
    pub detached: bool,
}

pub fn read_head(git_dir: &Path, common_dir: Option<&Path>) -> HeadInfo {
    let Ok(content) = fs::read_to_string(git_dir.join("HEAD")) else {
        return HeadInfo::default();
    };
    let content = content.trim();
    if let Some(reference) = content.strip_prefix("ref:") {
        let reference = reference.trim();
        let branch = reference
            .strip_prefix("refs/heads/")
            .map(|s| s.to_string())
            .or_else(|| Some(reference.to_string()));
        let head = resolve_loose_ref(common_dir.unwrap_or(git_dir), reference)
            .or_else(|| resolve_loose_ref(git_dir, reference));
        return HeadInfo {
            branch,
            head,
            detached: false,
        };
    }
    if !content.is_empty() && content.len() >= 7 {
        return HeadInfo {
            branch: None,
            head: Some(content.to_string()),
            detached: true,
        };
    }
    HeadInfo::default()
}

fn resolve_loose_ref(git_dir: &Path, reference: &str) -> Option<String> {
    fs::read_to_string(git_dir.join(reference))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_gitdir_file(file: &Path) -> Option<PathBuf> {
    let content = fs::read_to_string(file).ok()?;
    for line in content.lines() {
        let line = line.trim_start_matches('\u{feff}').trim();
        if line.is_empty() {
            continue;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.trim().eq_ignore_ascii_case("gitdir") {
                let value = value.trim();
                if value.is_empty() {
                    return None;
                }
                let raw = PathBuf::from(value);
                let resolved = if raw.is_absolute() {
                    raw
                } else {
                    file.parent().unwrap_or_else(|| Path::new(".")).join(raw)
                };
                return Some(canonical(&resolved));
            }
        }
    }
    None
}

fn read_commondir(git_dir: &Path) -> Option<PathBuf> {
    let content = fs::read_to_string(git_dir.join("commondir")).ok()?;
    let value = content.trim();
    if value.is_empty() {
        return None;
    }
    let raw = PathBuf::from(value);
    let resolved = if raw.is_absolute() {
        raw
    } else {
        git_dir.join(raw)
    };
    Some(canonical(&resolved))
}

fn is_submodule_gitdir(git_dir: &Path) -> bool {
    let normalized = display_path(git_dir);
    normalized.contains("/.git/modules/")
}

pub fn parse_git_config_section(path: &Path, section: &str) -> Vec<(String, String)> {
    let Ok(content) = fs::read_to_string(path) else {
        return vec![];
    };
    let mut in_section = false;
    let mut out = vec![];
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') {
            let name = line
                .trim_start_matches('[')
                .trim_end_matches(']')
                .trim()
                .to_lowercase();
            in_section = name == section.to_lowercase();
            continue;
        }
        if in_section {
            if let Some((key, value)) = line.split_once('=') {
                out.push((
                    key.trim().to_lowercase(),
                    value.trim().trim_matches('"').to_string(),
                ));
            }
        }
    }
    out
}

pub fn config_is_bare(dir: &Path) -> bool {
    parse_git_config_section(&dir.join("config"), "core")
        .iter()
        .any(|(key, value)| key == "bare" && value.eq_ignore_ascii_case("true"))
}

pub fn read_remote_url(common_dir: &Path) -> Option<String> {
    let content = fs::read_to_string(common_dir.join("config")).ok()?;
    let mut in_origin = false;
    for line in content.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            let normalized = line.to_lowercase().replace(' ', "");
            in_origin = normalized == "[remote\"origin\"]";
            continue;
        }
        if in_origin {
            if let Some((key, value)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("url") {
                    return Some(remote_url_for_display(value.trim().trim_matches('"')));
                }
            }
        }
    }
    None
}

fn remote_url_for_display(value: &str) -> String {
    let Some((scheme, rest)) = value.split_once("://") else {
        return value.to_string();
    };
    let location = rest.split(['?', '#']).next().unwrap_or(rest);
    let authority_end = location.find('/').unwrap_or(location.len());
    let (authority, path) = location.split_at(authority_end);
    let host = match authority.rsplit_once('@') {
        Some((user, _)) if scheme.eq_ignore_ascii_case("ssh") && !user.contains(':') => authority,
        Some((_, host)) => host,
        None => authority,
    };
    format!("{scheme}://{host}{path}")
}

fn looks_bare(dir: &Path) -> bool {
    dir.join("HEAD").is_file()
        && dir.join("objects").is_dir()
        && dir.join("refs").is_dir()
        && config_is_bare(dir)
}

/// Classify a directory as a Git node using metadata only. Never invokes Git.
pub fn detect_git(dir: &Path) -> Option<Detection> {
    let dotgit = dir.join(".git");
    let symlink_meta = fs::symlink_metadata(&dotgit).ok();

    if let Some(meta) = symlink_meta {
        let resolved_meta = fs::metadata(&dotgit);
        match resolved_meta {
            Ok(m) if m.is_dir() => {
                let common = canonical(&dotgit);
                let head = read_head(&common, Some(&common));
                return Some(Detection {
                    kind: NodeKind::Repository,
                    git_dir: Some(common.clone()),
                    common_dir: Some(common),
                    branch: head.branch,
                    head: head.head,
                    detached: head.detached,
                    locked: false,
                    prunable: false,
                    broken_reason: None,
                });
            }
            Ok(m) if m.is_file() => {
                let target = match parse_gitdir_file(&dotgit) {
                    Some(t) => t,
                    None => {
                        return Some(Detection {
                            kind: NodeKind::Broken,
                            git_dir: None,
                            common_dir: None,
                            branch: None,
                            head: None,
                            detached: false,
                            locked: false,
                            prunable: false,
                            broken_reason: Some(
                                "Cannot parse the `gitdir:` line in the .git file".into(),
                            ),
                        })
                    }
                };
                if !target.exists() {
                    return Some(Detection {
                        kind: NodeKind::Broken,
                        git_dir: Some(target.clone()),
                        common_dir: None,
                        branch: None,
                        head: None,
                        detached: false,
                        locked: false,
                        prunable: false,
                        broken_reason: Some(format!(
                            "gitdir target does not exist: {}",
                            display_path(&target)
                        )),
                    });
                }
                if let Some(common) = read_commondir(&target) {
                    if !common.exists() {
                        return Some(Detection {
                            kind: NodeKind::Broken,
                            git_dir: Some(target),
                            common_dir: Some(common.clone()),
                            branch: None,
                            head: None,
                            detached: false,
                            locked: false,
                            prunable: false,
                            broken_reason: Some(format!(
                                "commondir target does not exist: {}",
                                display_path(&common)
                            )),
                        });
                    }
                    let head = read_head(&target, Some(&common));
                    return Some(Detection {
                        kind: NodeKind::Worktree,
                        git_dir: Some(target.clone()),
                        common_dir: Some(common),
                        branch: head.branch,
                        head: head.head,
                        detached: head.detached,
                        locked: fs::symlink_metadata(target.join("locked")).is_ok(),
                        prunable: false,
                        broken_reason: None,
                    });
                }
                if is_submodule_gitdir(&target) {
                    let head = read_head(&target, Some(&target));
                    return Some(Detection {
                        kind: NodeKind::Submodule,
                        git_dir: Some(target.clone()),
                        common_dir: Some(target),
                        branch: head.branch,
                        head: head.head,
                        detached: head.detached,
                        locked: false,
                        prunable: false,
                        broken_reason: None,
                    });
                }
                if target.join("HEAD").is_file() {
                    let head = read_head(&target, Some(&target));
                    return Some(Detection {
                        kind: NodeKind::Repository,
                        git_dir: Some(target.clone()),
                        common_dir: Some(target),
                        branch: head.branch,
                        head: head.head,
                        detached: head.detached,
                        locked: false,
                        prunable: false,
                        broken_reason: None,
                    });
                }
                return Some(Detection {
                    kind: NodeKind::Broken,
                    git_dir: Some(target.clone()),
                    common_dir: None,
                    branch: None,
                    head: None,
                    detached: false,
                    locked: false,
                    prunable: false,
                    broken_reason: Some(format!(
                        "gitdir target is not a Git directory: {}",
                        display_path(&target)
                    )),
                });
            }
            Err(err) => {
                return Some(Detection {
                    kind: NodeKind::Broken,
                    git_dir: None,
                    common_dir: None,
                    branch: None,
                    head: None,
                    detached: false,
                    locked: false,
                    prunable: false,
                    broken_reason: Some(format!("Cannot resolve .git: {err}")),
                })
            }
            _ => {
                // A dangling symlink or a special file.
                let _ = meta;
                return Some(Detection {
                    kind: NodeKind::Broken,
                    git_dir: None,
                    common_dir: None,
                    branch: None,
                    head: None,
                    detached: false,
                    locked: false,
                    prunable: false,
                    broken_reason: Some("The .git entry cannot be resolved".into()),
                });
            }
        }
    }

    if looks_bare(dir) {
        let common = canonical(dir);
        let head = read_head(&common, Some(&common));
        return Some(Detection {
            kind: NodeKind::Bare,
            git_dir: Some(common.clone()),
            common_dir: Some(common),
            branch: head.branch,
            head: head.head,
            detached: head.detached,
            locked: false,
            prunable: false,
            broken_reason: None,
        });
    }

    let _ = Detection::plain(NodeKind::Directory);
    None
}

pub fn summary_from_detection(det: &Detection, linked_count: u32) -> GitSummary {
    GitSummary {
        kind: det.kind,
        common_dir: det.common_dir.as_deref().map(display_path),
        git_dir: det.git_dir.as_deref().map(display_path),
        branch: det.branch.clone(),
        head: det.head.clone(),
        detached: det.detached,
        worktree_count: linked_count,
        locked: det.locked,
        prunable: det.prunable,
        broken_reason: det.broken_reason.clone(),
    }
}

#[derive(Debug, Clone)]
pub struct ScannedEntry {
    pub path: PathBuf,
    pub detection: Detection,
}

fn path_exists_exact(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok() || path.exists()
}

/// Build a logical repository family (main worktree + linked worktrees) from
/// Git metadata. `scanned` enriches the result with nodes found during a scan.
pub fn family_for_common(
    common_dir: &Path,
    scanned: &[ScannedEntry],
    scanned_at: i64,
) -> RepoFamily {
    let common = canonical(common_dir);
    let common_str = display_path(&common);
    let bare = config_is_bare(&common);
    let remote_url = read_remote_url(&common);

    let mut worktrees: Vec<WorktreeInfo> = vec![];
    let mut seen: HashSet<String> = HashSet::new();

    let main_path: Option<PathBuf> = if bare {
        None
    } else {
        let scanned_main = scanned
            .iter()
            .find(|entry| {
                entry.detection.kind == NodeKind::Repository
                    && entry
                        .detection
                        .common_dir
                        .as_deref()
                        .map(|c| display_path(&canonical(c)) == common_str)
                        .unwrap_or(false)
            })
            .map(|entry| canonical(&entry.path));
        scanned_main.or_else(|| {
            if common.file_name().map(|f| f == ".git").unwrap_or(false) {
                common.parent().map(Path::to_path_buf)
            } else {
                None
            }
        })
    };

    if let Some(main) = &main_path {
        let head = read_head(&common, Some(&common));
        let main_str = display_path(&canonical(main));
        seen.insert(main_str.clone());
        worktrees.push(WorktreeInfo {
            path: main_str,
            git_dir: common_str.clone(),
            branch: head.branch,
            head: head.head,
            detached: head.detached,
            is_main: true,
            locked: false,
            prunable: !path_exists_exact(main),
            external: false,
        });
    }

    if let Ok(entries) = fs::read_dir(common.join("worktrees")) {
        for entry in entries.flatten() {
            let meta = entry.path();
            if !meta.is_dir() {
                continue;
            }
            let gitdir_file = meta.join("gitdir");
            let target = fs::read_to_string(&gitdir_file)
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let (wt_path, prunable) = match target {
                Some(raw) => {
                    let raw_path = PathBuf::from(&raw);
                    let abs = if raw_path.is_absolute() {
                        raw_path
                    } else {
                        meta.join(raw_path)
                    };
                    let wt = if abs.file_name().map(|f| f == ".git").unwrap_or(false) {
                        abs.parent()
                            .map(Path::to_path_buf)
                            .unwrap_or_else(|| abs.clone())
                    } else {
                        abs.clone()
                    };
                    let missing = !abs.exists() || !wt.exists();
                    (wt, missing)
                }
                None => (meta.clone(), true),
            };
            let wt_str = display_path(&canonical(&wt_path));
            if seen.contains(&wt_str) {
                continue;
            }
            seen.insert(wt_str.clone());
            let head = read_head(&meta, Some(&common));
            worktrees.push(WorktreeInfo {
                path: wt_str,
                git_dir: display_path(&meta),
                branch: head.branch,
                head: head.head,
                detached: head.detached,
                is_main: false,
                locked: meta.join("locked").exists(),
                prunable,
                external: false,
            });
        }
    }

    // Include any scanned worktree node whose metadata directory is missing.
    for entry in scanned {
        let Some(entry_common) = entry.detection.common_dir.as_deref() else {
            continue;
        };
        if display_path(&canonical(entry_common)) != common_str {
            continue;
        }
        if entry.detection.kind == NodeKind::Submodule || entry.detection.kind == NodeKind::Bare {
            continue;
        }
        if display_path(&canonical(&entry.path)) == common_str {
            continue;
        }
        let node_path = display_path(&canonical(&entry.path));
        if seen.contains(&node_path) {
            continue;
        }
        seen.insert(node_path.clone());
        worktrees.push(WorktreeInfo {
            path: node_path,
            git_dir: entry
                .detection
                .git_dir
                .as_deref()
                .map(display_path)
                .unwrap_or_default(),
            branch: entry.detection.branch.clone(),
            head: entry.detection.head.clone(),
            detached: entry.detection.detached,
            is_main: false,
            locked: entry.detection.locked,
            prunable: false,
            external: false,
        });
    }

    worktrees.sort_by(|a, b| {
        b.is_main
            .cmp(&a.is_main)
            .then_with(|| a.path.to_lowercase().cmp(&b.path.to_lowercase()))
    });

    RepoFamily {
        common_dir: common_str,
        main_worktree_path: main_path.map(|p| display_path(&canonical(&p))),
        bare,
        remote_url,
        worktrees,
        last_scanned_at: scanned_at,
    }
}

pub fn git_bin(configured: Option<&str>) -> String {
    configured
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "git".to_string())
}

pub fn git_version(git_bin: &str) -> Option<String> {
    let output = git_exec::run_read_str(git_bin, Path::new("."), &["--version"]).ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Some(
        text.strip_prefix("git version ")
            .unwrap_or(&text)
            .to_string(),
    )
}

/// Read the status shared by the tree badge and the Changes panel.
pub fn read_status(git_bin: &str, path: &Path) -> AppResult<porcelain::PorcelainStatus> {
    let output = git_exec::run_read_str(git_bin, path, &porcelain::STATUS_ARGS)?;
    if !output.status.success() {
        return Err(AppError::new(
            "git_error",
            format!("git status failed: {}", git_exec::stderr(&output)),
        ));
    }
    Ok(porcelain::parse(&String::from_utf8_lossy(&output.stdout)))
}

/// Build the status payload of the directory tree from a parsed status.
///
/// This and [`crate::git_view::changes_from_porcelain`] are the two
/// projections of the one shared parser, which is what keeps their counters
/// identical.
pub fn status_from_porcelain(path: &str, status: &porcelain::PorcelainStatus) -> GitStatus {
    GitStatus {
        path: path.to_string(),
        branch: status.branch.clone(),
        head: status.head.clone(),
        upstream: status.upstream.clone(),
        detached: status.detached,
        dirty: status.dirty(),
        staged: status.staged(),
        unstaged: status.unstaged(),
        untracked: status.untracked(),
        conflicts: status.conflicts(),
        ahead: status.ahead,
        behind: status.behind,
        error: None,
    }
}

pub fn statuses(paths: Vec<PathBuf>, read: impl Fn(&Path) -> GitStatus + Sync) -> Vec<GitStatus> {
    let workers = paths.len().clamp(1, 6);
    let queue = Mutex::new(paths.into_iter().collect::<VecDeque<_>>());
    let results: Mutex<Vec<GitStatus>> = Mutex::new(vec![]);

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let next = {
                    let mut queue = queue.lock().unwrap();
                    queue.pop_front()
                };
                match next {
                    Some(path) => {
                        let status = read(&path);
                        results.lock().unwrap().push(status);
                    }
                    None => break,
                }
            });
        }
    });

    results.into_inner().unwrap_or_default()
}

pub fn recent_commits(git_bin: &str, path: &Path, limit: usize) -> Vec<CommitInfo> {
    let limit_arg = limit.max(1).to_string();
    let format = "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%s";
    let args: Vec<std::ffi::OsString> = vec![
        "-c".into(),
        "log.showSignature=false".into(),
        "log".into(),
        "-n".into(),
        limit_arg.into(),
        format.into(),
    ];
    let output = match git_exec::run(git_bin, path, args) {
        Ok(output) => output,
        Err(_) => return vec![],
    };
    if !output.status.success() {
        return vec![];
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split('\x1f').collect();
            if fields.len() < 6 {
                return None;
            }
            Some(CommitInfo {
                hash: fields[0].to_string(),
                short_hash: fields[1].to_string(),
                author: fields[2].to_string(),
                email: fields[3].to_string(),
                timestamp: fields[4].parse().unwrap_or(0),
                subject: fields[5..].join(" "),
            })
        })
        .collect()
}

pub fn count_linked_worktrees(common_dir: &Path) -> u32 {
    fs::read_dir(common_dir.join("worktrees"))
        .map(|entries| entries.flatten().filter(|e| e.path().is_dir()).count() as u32)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(path: &Path, content: impl AsRef<[u8]>) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    fn init_main_repo(root: &Path) {
        let git = root.join(".git");
        write(&git.join("HEAD"), "ref: refs/heads/main\n");
        write(
            &git.join("refs/heads/main"),
            "0123456789abcdef0123456789abcdef01234567\n",
        );
        write(
            &git.join("config"),
            "[core]\n\trepositoryformatversion = 0\n\tbare = false\n",
        );
        fs::create_dir_all(git.join("objects")).unwrap();
        fs::create_dir_all(git.join("refs")).unwrap();
    }

    #[test]
    fn reads_origin_without_exposing_url_credentials() {
        let temp = tempfile::tempdir().unwrap();
        let config = temp.path().join("config");
        let cases = [
            (
                concat!(
                    "https://test-user:",
                    "example-value",
                    "@example.com/repo.git?key=test#note"
                ),
                "https://example.com/repo.git",
            ),
            (
                "https://fixture@host.example/repo",
                "https://host.example/repo",
            ),
            (
                "ssh://git@example.com:22/repo",
                "ssh://git@example.com:22/repo",
            ),
            (
                "git@example.com:owner/repo.git",
                "git@example.com:owner/repo.git",
            ),
            ("/example/git/repo", "/example/git/repo"),
        ];
        for (url, expected) in cases {
            write(&config, format!("[remote \"origin\"]\n\turl = \"{url}\"\n"));
            assert_eq!(read_remote_url(temp.path()).as_deref(), Some(expected));
        }
    }

    #[test]
    fn detects_plain_directory() {
        let temp = tempfile::tempdir().unwrap();
        assert!(detect_git(temp.path()).is_none());
    }

    #[test]
    fn detects_main_repository_and_branch() {
        let temp = tempfile::tempdir().unwrap();
        init_main_repo(temp.path());
        let detection = detect_git(temp.path()).expect("repository");
        assert_eq!(detection.kind, NodeKind::Repository);
        assert_eq!(detection.branch.as_deref(), Some("main"));
        assert_eq!(
            detection.common_dir.as_deref().map(canonical),
            Some(canonical(&temp.path().join(".git")))
        );
    }

    #[test]
    fn detects_linked_worktree_with_relative_gitdir() {
        let temp = tempfile::tempdir().unwrap();
        let main = temp.path().join("main repo");
        init_main_repo(&main);
        let worktree = temp.path().join("worktree dir");
        let meta = main.join(".git/worktrees/task-a");
        write(&meta.join("commondir"), "../..\n");
        write(&meta.join("HEAD"), "ref: refs/heads/task/a\n");
        write(
            &worktree.join(".git"),
            "gitdir: ../main repo/.git/worktrees/task-a\r\n",
        );

        let detection = detect_git(&worktree).expect("worktree");
        assert_eq!(detection.kind, NodeKind::Worktree);
        assert_eq!(detection.branch.as_deref(), Some("task/a"));
        assert_eq!(
            detection.common_dir.as_deref().map(canonical),
            Some(canonical(&main.join(".git")))
        );
    }

    #[test]
    fn detects_submodule() {
        let temp = tempfile::tempdir().unwrap();
        let parent = temp.path().join("parent");
        init_main_repo(&parent);
        let meta = parent.join(".git/modules/vendor/lib");
        write(&meta.join("HEAD"), "ref: refs/heads/main\n");
        let submodule = parent.join("vendor/lib");
        fs::create_dir_all(&submodule).unwrap();
        write(
            &submodule.join(".git"),
            "gitdir: ../../.git/modules/vendor/lib\n",
        );

        let detection = detect_git(&submodule).expect("submodule");
        assert_eq!(detection.kind, NodeKind::Submodule);
        assert_eq!(
            detection.common_dir.as_deref().map(canonical),
            Some(canonical(&meta))
        );
    }

    #[test]
    fn detects_broken_git_link() {
        let temp = tempfile::tempdir().unwrap();
        write(
            &temp.path().join(".git"),
            "gitdir: /definitely/missing/.git/worktrees/x\n",
        );
        let detection = detect_git(temp.path()).expect("broken");
        assert_eq!(detection.kind, NodeKind::Broken);
        assert!(detection.broken_reason.is_some());
    }

    #[test]
    fn detects_bare_repository() {
        let temp = tempfile::tempdir().unwrap();
        write(&temp.path().join("HEAD"), "ref: refs/heads/main\n");
        fs::create_dir_all(temp.path().join("objects")).unwrap();
        fs::create_dir_all(temp.path().join("refs")).unwrap();
        write(&temp.path().join("config"), "[core]\n\tbare = true\n");
        let detection = detect_git(temp.path()).expect("bare");
        assert_eq!(detection.kind, NodeKind::Bare);
    }

    #[test]
    fn family_includes_main_linked_and_prunable() {
        let temp = tempfile::tempdir().unwrap();
        let main = temp.path().join("main");
        init_main_repo(&main);
        let main_git = main.join(".git");
        let worktree = temp.path().join("task-a");
        fs::create_dir_all(&worktree).unwrap();
        write(&worktree.join(".git"), "gitdir: placeholder\n");
        let meta = main_git.join("worktrees/task-a");
        write(
            &meta.join("gitdir"),
            format!("{}\n", worktree.join(".git").display()),
        );
        write(&meta.join("HEAD"), "ref: refs/heads/task/a\n");
        write(&meta.join("locked"), "reason\n");

        let prunable_meta = main_git.join("worktrees/gone");
        write(
            &prunable_meta.join("gitdir"),
            "/definitely/missing/task/.git\n",
        );
        write(&prunable_meta.join("HEAD"), "ref: refs/heads/gone\n");

        let scanned = ScannedEntry {
            path: main.clone(),
            detection: detect_git(&main).unwrap(),
        };
        let family = family_for_common(&main_git, &[scanned], 0);
        assert_eq!(family.worktrees.len(), 3);
        assert!(family.worktrees[0].is_main);
        assert_eq!(family.linked_count(), 2);
        let linked = family
            .worktrees
            .iter()
            .find(|wt| wt.path.ends_with("task-a"))
            .unwrap();
        assert!(linked.locked);
        let prunable = family.worktrees.iter().find(|wt| wt.prunable).unwrap();
        assert!(prunable.path.contains("missing"));
    }

    #[test]
    fn scan_aggregates_counts_and_families() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let repo = root.join("dev/backend");
        init_main_repo(&repo);
        let main_git = repo.join(".git");

        let worktree = root.join("worktrees/task-a");
        fs::create_dir_all(&worktree).unwrap();
        let meta = main_git.join("worktrees/task-a");
        write(&meta.join("commondir"), "../..\n");
        write(&meta.join("HEAD"), "ref: refs/heads/task/a\n");
        write(
            &meta.join("gitdir"),
            format!("{}\n", worktree.join(".git").display()),
        );
        write(
            &worktree.join(".git"),
            format!("gitdir: {}\n", meta.display()),
        );
        fs::create_dir_all(root.join("docs")).unwrap();

        let prefs = Preferences {
            scan_depth: 12,
            ..Preferences::default()
        };
        let outcome = crate::scan::scan_root(root, "test", "test", &prefs, false);
        let summary = outcome.summary;
        assert_eq!(summary.repos, 1);
        assert_eq!(summary.worktrees, 1);
        assert_eq!(summary.families.len(), 1);
        assert_eq!(summary.families[0].worktrees.len(), 2);
        let root_counts = summary
            .counts
            .get(&display_path(&canonical(root)))
            .cloned()
            .unwrap_or_default();
        assert_eq!(root_counts.repos, 1);
        assert_eq!(root_counts.worktrees, 1);
    }

    /// A porcelain-v2 report as `git status --porcelain=v2 -z` produces it:
    /// NUL separated records, and a rename carries its original path in the
    /// following record.
    ///
    /// The field counts matter and were taken from real `git status` output:
    /// `1` records have 9 fields, `2` records have 10, `u` records have 11
    /// (they carry three hashes), and `?` records have 2.
    const SAMPLE_PORCELAIN: &str = concat!(
        "# branch.oid 0123456789abcdef0123456789abcdef01234567\0",
        "# branch.head main\0",
        "# branch.upstream origin/main\0",
        "# branch.ab +2 -3\0",
        "1 M. N... 100644 100644 100644 aaaaaaa bbbbbbb staged.txt\0",
        "1 .M N... 100644 100644 100644 aaaaaaa bbbbbbb unstaged.txt\0",
        "2 R. N... 100644 100644 100644 aaaaaaa bbbbbbb R100 renamed.txt\0",
        "original.txt\0",
        "u UU N... 100644 100644 100644 100644 aaaaaaa bbbbbbb ccccccc conflict.txt\0",
        "? untracked.txt\0",
    );

    #[test]
    fn status_and_changes_agree_on_the_same_porcelain_output() {
        let parsed = porcelain::parse(SAMPLE_PORCELAIN);
        let status = status_from_porcelain("/repo", &parsed);
        let changes = crate::git_view::changes_from_porcelain("/repo", &parsed);

        // The tree badge and the Changes panel must never disagree.
        assert_eq!(status.staged, changes.staged);
        assert_eq!(status.unstaged, changes.unstaged);
        assert_eq!(status.untracked, changes.untracked);
        assert_eq!(status.conflicts, changes.conflicts);
        assert_eq!(status.branch, changes.branch);
        assert_eq!(status.head, changes.head);
        assert_eq!(status.upstream, changes.upstream);
        assert_eq!(status.ahead, changes.ahead);
        assert_eq!(status.behind, changes.behind);

        assert_eq!(status.staged, 2);
        assert_eq!(status.unstaged, 1);
        assert_eq!(status.untracked, 1);
        assert_eq!(status.conflicts, 1);
        assert!(status.dirty);
        assert_eq!(changes.files.len(), 5);

        let renamed = changes
            .files
            .iter()
            .find(|file| file.path == "renamed.txt")
            .expect("renamed file");
        assert_eq!(renamed.old_path.as_deref(), Some("original.txt"));
        assert!(renamed.staged);
        assert!(!renamed.unstaged);

        let conflicted = changes
            .files
            .iter()
            .find(|file| file.path == "conflict.txt")
            .expect("conflicted file");
        assert!(conflicted.conflicted);
        assert!(!conflicted.staged);
        assert!(!conflicted.unstaged);
    }

    #[test]
    fn porcelain_reports_detached_and_unborn_heads() {
        let detached = porcelain::parse(concat!(
            "# branch.oid 0123456789abcdef0123456789abcdef01234567\0",
            "# branch.head (detached)\0",
        ));
        assert!(detached.detached);
        assert!(detached.branch.is_none());
        assert_eq!(
            detached.head.as_deref(),
            Some("0123456789abcdef0123456789abcdef01234567")
        );

        let unborn = porcelain::parse(concat!(
            "# branch.oid (initial)\0",
            "# branch.head (unknown)\0",
        ));
        assert!(!unborn.detached);
        assert!(unborn.branch.is_none());
        assert!(unborn.head.is_none());
    }

    #[test]
    fn status_freshness_follows_the_index_and_head_timestamps() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        init_main_repo(&repo);
        write(&repo.join(".git/index"), "index");

        // The index was written before the status was read: still usable.
        assert_eq!(
            freshness::status_freshness(&repo, now_ms() + 5_000),
            freshness::StatusFreshness::MetadataUnchanged
        );
        assert!(!freshness::status_is_stale(&repo, now_ms() + 5_000));

        // The index was written after the status was read: refresh.
        assert_eq!(
            freshness::status_freshness(&repo, 0),
            freshness::StatusFreshness::MetadataChanged
        );
        assert!(freshness::status_is_stale(&repo, 0));

        // Without any Git metadata nothing can be proven.
        assert_eq!(
            freshness::status_freshness(temp.path(), now_ms()),
            freshness::StatusFreshness::Unknown
        );
        assert!(freshness::index_mtime_ms(temp.path()).is_none());
    }

    #[test]
    fn freshness_uses_the_git_directory_of_a_linked_worktree() {
        let temp = tempfile::tempdir().unwrap();
        let main = temp.path().join("main repo");
        init_main_repo(&main);
        let worktree = temp.path().join("worktree dir");
        let meta = main.join(".git/worktrees/task-a");
        write(&meta.join("commondir"), "../..\n");
        write(&meta.join("HEAD"), "ref: refs/heads/task/a\n");
        write(&meta.join("index"), "index");
        write(
            &worktree.join(".git"),
            "gitdir: ../main repo/.git/worktrees/task-a\r\n",
        );

        assert_eq!(
            freshness::resolve_git_dir(&worktree).as_deref(),
            Some(canonical(&meta).as_path())
        );
        assert_eq!(
            freshness::status_freshness(&worktree, now_ms() + 5_000),
            freshness::StatusFreshness::MetadataUnchanged
        );
        assert_eq!(
            freshness::status_freshness(&worktree, 0),
            freshness::StatusFreshness::MetadataChanged
        );
    }
}

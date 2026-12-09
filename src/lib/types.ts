export type NodeKind =
  'directory' | 'repository' | 'worktree' | 'submodule' | 'bare' | 'broken' | 'file';

export interface GitSummary {
  kind: NodeKind;
  commonDir?: string | null;
  gitDir?: string | null;
  branch?: string | null;
  head?: string | null;
  detached: boolean;
  worktreeCount: number;
  locked: boolean;
  prunable: boolean;
  brokenReason?: string | null;
}

export interface DirEntry {
  path: string;
  name: string;
  kind: NodeKind;
  isSymlink: boolean;
  mtimeMs: number;
  sizeBytes: number;
  git?: GitSummary | null;
  repoCount: number;
  worktreeCount: number;
  hasChildren: boolean;
}

export interface Counts {
  repos: number;
  worktrees: number;
}

export interface Root {
  id: string;
  path: string;
  name: string;
  createdAt: number;
  lastOpenedAt?: number | null;
  sortOrder: number;
}

export interface WorktreeInfo {
  path: string;
  gitDir: string;
  branch?: string | null;
  head?: string | null;
  detached: boolean;
  isMain: boolean;
  locked: boolean;
  prunable: boolean;
  external: boolean;
}

export interface RepoFamily {
  commonDir: string;
  mainWorktreePath?: string | null;
  bare: boolean;
  remoteUrl?: string | null;
  worktrees: WorktreeInfo[];
  lastScannedAt: number;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  email: string;
  timestamp: number;
  subject: string;
}

export interface GitStatus {
  path: string;
  branch?: string | null;
  head?: string | null;
  upstream?: string | null;
  detached: boolean;
  dirty: boolean;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicts: number;
  ahead: number;
  behind: number;
  error?: string | null;
}

export interface RepoDetail {
  path: string;
  name: string;
  kind: NodeKind;
  git?: GitSummary | null;
  status?: GitStatus | null;
  family?: RepoFamily | null;
  recentCommits: CommitInfo[];
  error?: string | null;
}

export interface ScanIssue {
  path: string;
  code: string;
  message: string;
}

export interface ScanSummary {
  rootId: string;
  root: DirEntry;
  scanned: number;
  repos: number;
  worktrees: number;
  submodules: number;
  families: RepoFamily[];
  counts: Record<string, Counts>;
  issues: ScanIssue[];
  durationMs: number;
  scannedAt: number;
  watchActive: boolean;
}

/**
 * Colour mode of the text surfaces — the source view, the diff viewer and the
 * integrated terminal.
 *
 * The rendered previews (Markdown, HTML, PDF, images) always follow the
 * application theme; this preference only moves the code surfaces.
 */
export type ViewerTheme = 'auto' | 'light' | 'dark';

export interface CustomOpenWithApp {
  name: string;
  path: string;
  supportsFiles: boolean;
  supportsFolders: boolean;
  /** Extensions without a leading dot. Empty means every file type. */
  extensions: string[];
  /** Command template with {path}, {app} and {executable} placeholders. */
  command: string;
}

export interface OpenWithCommandOverride {
  id: string;
  command: string;
}

export interface Preferences {
  /** Defaults to `dark`; older preference blobs do not carry the field. */
  viewerTheme?: ViewerTheme | string;
  /** The theme of the window chrome; one of the VS Code themes. */
  uiTheme?: string;
  /** The theme of the code view; one of the VS Code themes. */
  codeTheme?: string;
  /** The icon theme of the file icons; empty means the icons of the app. */
  iconTheme?: string;
  /** The font of the interface; `system` follows the platform. */
  uiFont?: string;
  /** The font of the code and path surfaces; `system` follows the platform. */
  monoFont?: string;
  /** The size of the interface text, in pixels. */
  uiFontSize?: number;
  /** The size of the code, in pixels. */
  codeFontSize?: number;
  density: 'compact' | 'comfortable' | string;
  gitPath?: string | null;
  ignoreNames: string[];
  ignoreGlobs: string[];
  /** Special file/folder name patterns; editable platform-specific defaults. */
  ignoreSystemNames: string[];
  watchEnabled: boolean;
  refreshIntervalSec: number;
  showHidden: boolean;
  scanDepth: number;
  openWithApps?: OpenWithApp[] | null;
  customOpenWithApps: CustomOpenWithApp[];
  hiddenOpenWithApps: string[];
  openWithCommandOverrides: OpenWithCommandOverride[];
}

/**
 * A theme of the app.
 *
 * A theme is a VS Code colour theme; the user can add any of them, so the
 * list is not fixed.
 */
export interface ThemeEntry {
  /** The identifier the preferences store. */
  id: string;
  /** The name the picker shows. */
  name: string;
  /** The file the theme is read from, relative to the themes directory. */
  file: string;
  /** `shipped` or `user`. */
  origin: 'shipped' | 'user' | string;
  /** `color` or `icon`. */
  themeType: 'color' | 'icon' | string;
}

/** A file that belongs to a theme: an image or a font. */
export interface ThemeAsset {
  /** The kind of the file. */
  mime: string;
  /** The content of the file, encoded. */
  base64: string;
}

export interface RuntimeInfo {
  appVersion: string;
  gitVersion?: string | null;
  platform: string;
  arch: string;
  dataDir: string;
  watchActive: boolean;
}

export interface FsChangedEvent {
  rootId: string;
  paths: string[];
}

/** A base64 chunk of bytes read from an integrated terminal. */
export interface TerminalOutputEvent {
  id: string;
  data: string;
}

/** The shell of an integrated terminal exited. */
export interface TerminalExitEvent {
  id: string;
  code: number | null;
}

export type ViewMode = 'directory' | 'repository';
export type FilterMode = 'all' | 'repositories' | 'worktrees' | 'dirty' | 'broken';

// ---------------------------------------------------------------------------
// Git viewing and operations
// ---------------------------------------------------------------------------

export interface ChangedFile {
  path: string;
  oldPath?: string | null;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface ChangesSummary {
  path: string;
  branch?: string | null;
  head?: string | null;
  upstream?: string | null;
  ahead: number;
  behind: number;
  files: ChangedFile[];
  staged: number;
  unstaged: number;
  untracked: number;
  conflicts: number;
}

export interface CommitRef {
  name: string;
  kind: 'head' | 'branch' | 'remote' | 'tag' | 'ref';
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  email: string;
  timestamp: number;
  subject: string;
  refs: CommitRef[];
}

export interface CommitFile {
  path: string;
  oldPath?: string | null;
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface CommitDetail {
  commit: GitCommit;
  body: string;
  files: CommitFile[];
  isMerge: boolean;
}

export interface GitRef {
  name: string;
  fullName: string;
  hash: string;
  kind: 'local' | 'remote' | 'tag';
  upstream?: string | null;
  ahead: number;
  behind: number;
  subject: string;
  current: boolean;
  date: number;
}

export interface GitRefs {
  local: GitRef[];
  remote: GitRef[];
  tags: GitRef[];
  current?: string | null;
  detached: boolean;
  head?: string | null;
}

export interface DiffResult {
  path: string;
  file?: string | null;
  scope: string;
  patch: string;
  binary: boolean;
  truncated: boolean;
}

export interface StashEntry {
  index: number;
  name: string;
  message: string;
  branch?: string | null;
  timestamp: number;
  hash: string;
}

export type WorktreeNotice =
  | { kind: 'mainWorktree' }
  | { kind: 'uncommitted'; staged: number; unstaged: number; untracked: number; conflicts: number }
  | { kind: 'submoduleChanges' }
  | { kind: 'locked' }
  | { kind: 'unpushed'; count: number }
  | { kind: 'noUpstream' }
  | { kind: 'detached' }
  | { kind: 'missingDirectory' };

export interface WorktreePreflight {
  path: string;
  branch?: string | null;
  head?: string | null;
  upstream?: string | null;
  isMain: boolean;
  locked: boolean;
  prunable: boolean;
  dirty: boolean;
  staged: number;
  unstaged: number;
  untracked: number;
  unpushed: number;
  submoduleChanges: boolean;
  blockers: WorktreeNotice[];
  warnings: WorktreeNotice[];
  safeToRemove: boolean;
}

export interface OperationResult {
  ok: boolean;
  kind: string;
  message: string;
  stdout: string;
  stderr: string;
  target?: string | null;
}

export interface OperationRecord {
  id: string;
  kind: string;
  targetPath?: string | null;
  status: string;
  detail?: string | null;
  createdAt: number;
}

export type GitOperation =
  | { kind: 'stage'; payload: { repo: string; paths: string[] } }
  | { kind: 'unstage'; payload: { repo: string; paths: string[] } }
  | { kind: 'discard'; payload: { repo: string; paths: string[]; untracked: string[] } }
  | { kind: 'commit'; payload: { repo: string; message: string; amend: boolean } }
  | { kind: 'fetch'; payload: { repo: string; all: boolean; remote?: string | null } }
  | { kind: 'pull'; payload: { repo: string; ffOnly: boolean } }
  | {
      kind: 'push';
      payload: {
        repo: string;
        remote?: string | null;
        branch?: string | null;
        setUpstream: boolean;
      };
    }
  | {
      kind: 'create_branch';
      payload: {
        repo: string;
        name: string;
        startPoint?: string | null;
        checkout: boolean;
      };
    }
  | { kind: 'switch_branch'; payload: { repo: string; name: string } }
  | { kind: 'delete_branch'; payload: { repo: string; name: string; force: boolean } }
  | {
      kind: 'create_tag';
      payload: {
        repo: string;
        name: string;
        message?: string | null;
        target?: string | null;
      };
    }
  | { kind: 'delete_tag'; payload: { repo: string; name: string } }
  | {
      kind: 'stash_push';
      payload: { repo: string; message?: string | null; includeUntracked: boolean };
    }
  | { kind: 'stash_apply'; payload: { repo: string; index: number; pop: boolean } }
  | { kind: 'stash_drop'; payload: { repo: string; index: number } }
  | {
      kind: 'create_worktree';
      payload: {
        repo: string;
        path: string;
        branch: string;
        createBranch: boolean;
        base?: string | null;
      };
    }
  | { kind: 'remove_worktree'; payload: { path: string; force: boolean } }
  | { kind: 'lock_worktree'; payload: { path: string; reason?: string | null } }
  | { kind: 'unlock_worktree'; payload: { path: string } }
  | { kind: 'prune_worktrees'; payload: { repo: string } }
  | { kind: 'repair_worktrees'; payload: { path: string } };

export interface FilePreview {
  path: string;
  content: string;
  sizeBytes: number;
  truncated: boolean;
  binary: boolean;
}

/** A PDF prepared for inline display. */
export interface PdfPreview {
  path: string;
  /** Base64 encoded file contents; empty when the document is too large. */
  data: string;
  sizeBytes: number;
  /** The document is larger than the inline preview limit. */
  tooLarge: boolean;
}

/** An image prepared for inline display. */
export interface ImagePreview {
  path: string;
  mimeType: string;
  /** Base64 encoded file contents; empty when the image is too large. */
  data: string;
  sizeBytes: number;
  /** The image is larger than the inline preview limit. */
  tooLarge: boolean;
}

export interface EditorInfo {
  id: string;
  name: string;
  family: 'vscode' | 'jetbrains' | 'zed' | 'sublime' | 'xcode' | string;
  detail?: string | null;
}

/** A program that can open a path. */
export interface OpenWithApp {
  /** The name the program is known by in the menu. */
  id: string;
  /** The name of the program, as it is shown. */
  name: string;
  /** The menu group: default, editor, terminal, custom, finder, viewer or browser. */
  kind: string;
  /** The icon of the program, as a picture the window can show. */
  icon?: string | null;
  /** The application bundle, when the program has one. */
  path?: string | null;
  /** Whether the program accepts files. */
  supportsFiles: boolean;
  /** Whether the program accepts folders. */
  supportsFolders: boolean;
  /** Accepted file extensions. Empty means every file type. */
  extensions: string[];
  /** Command template used to open the selected path. */
  command: string;
}

/**
 * One recorded step of the terminal input pipeline, captured only while the
 * optional diagnostics mode is on. The events stay in memory and are pulled
 * in a single snapshot when the user exports a report.
 *
 * `data` holds the raw input exactly as typed. That is essential for telling
 * a lost keystroke from one the shell received, but it can contain passwords
 * or other sensitive content; the UI must warn about that, and a report must
 * only leave the app through an explicit user-initiated copy.
 */
export interface TerminalDiagnosticEvent {
  /** Position in the single global stream of recorded events. */
  sequence: number;
  /** Wall clock time, milliseconds since the Unix epoch. */
  timestampMs: number;
  /**
   * Monotonic milliseconds since the recorder's origin, meaningful for
   * deltas between stages; null when the recorder has no monotonic clock.
   */
  monotonicMs: number | null;
  sessionId: string;
  /** Which pipeline step produced the event (e.g. "write_received"). */
  stage: string;
  /** Raw input text, captured at receipt; null for later stages. */
  data: string | null;
  /** Free-form extras such as byte counts or error messages. */
  details: Record<string, unknown> | null;
}

import type { StateCreator } from 'zustand';
import type { FolderViewState } from '@/stores/folder-views';
import type { PreviewTabState } from '@/stores/preview-tabs';
import type {
  DirEntry,
  FilterMode,
  GitStatus,
  Preferences,
  Root,
  RuntimeInfo,
  ScanSummary,
  ViewMode,
} from '@/lib/types';

/**
 * The store is composed from independent slices. Each slice owns one concern
 * and declares its own state and actions; the slices are merged into a single
 * Zustand store in `app-store.ts`.
 *
 * Because every slice sees the whole store, actions may call across slices
 * through `get()` without any of them importing another's implementation.
 */

export interface RootSlice {
  roots: Root[];
  activeRootId: string | null;

  bootstrap: () => Promise<void>;
  addRoot: (path: string) => Promise<void>;
  removeRoot: (id: string) => Promise<void>;
  renameRoot: (id: string, name: string) => Promise<void>;
  selectRoot: (id: string) => Promise<void>;
}

export interface TreeSlice {
  nodes: Record<string, DirEntry>;
  children: Record<string, string[]>;
  expanded: Record<string, boolean>;
  loading: Record<string, boolean>;
  scan: ScanSummary | null;
  scanning: boolean;
  scanError: string | null;
  treeFocusRequest: { path: string; nonce: number } | null;

  scanActive: () => Promise<void>;
  scanMetadataInPlace: () => Promise<void>;
  loadDir: (path: string, force?: boolean, silent?: boolean) => Promise<void>;
  toggle: (path: string) => Promise<void>;
  setExpanded: (path: string, expanded: boolean) => Promise<void>;
  locatePathInTree: (path: string) => Promise<void>;
  collapseAll: () => void;
  removeNode: (path: string) => void;
  /** Remove a path the app has just deleted, with the tabs that show it. */
  removeDeletedPath: (path: string) => void;
  removeDeletedPaths: (paths: string[]) => void;
  reloadExpanded: () => Promise<void>;
  refreshFromFs: (paths: string[]) => Promise<void>;
}

export interface SelectionSlice {
  selectedPath: string | null;
  selectedPaths: string[];
  selectionAnchor: string | null;

  selectPath: (path: string | null) => void;
  setSelection: (paths: string[], active?: string | null, anchor?: string | null) => void;
  toggleSelected: (path: string) => void;
}

export interface StatusSlice {
  statuses: Record<string, GitStatus>;

  /** Refresh only the listed entries, without traversing unrelated repositories. */
  refreshRepoStatuses: (paths: string[]) => Promise<void>;
  refreshStatuses: (paths?: string[]) => Promise<void>;
}

/**
 * A file preview that was opened from a folder page, together with the folder
 * state that the back button restores.
 */
export interface PreviewReturnState {
  folderPath: string;
  filePath: string;
  folderView: FolderViewState;
}

export interface PreviewSlice {
  /** The tabs of the right-hand panel. */
  previewTabs: PreviewTabState;
  /** Per-tab independent folder navigation state. */
  folderViews: Record<string, FolderViewState>;
  /** Folder-local search queries, keyed by the folder tab's root path. */
  folderSearch: Record<string, string>;
  /** Where the active file preview can go back to, when it came from a folder. */
  previewReturn: PreviewReturnState | null;

  /** Open a path: it takes the preview slot unless it is already pinned. */
  openPreviewTab: (path: string) => void;
  /** Preview a file from inside a folder page while remembering that folder. */
  openFilePreviewFromFolder: (tabPath: string, filePath: string) => void;
  /** Go back from a file preview to the folder page that opened it. */
  returnToFolderPreview: () => void;
  /** Filter the entries of one folder tab. */
  setFolderSearch: (tabPath: string, query: string) => void;
  /** Pin a tab so it survives the selection moving on, or unpin it. */
  togglePreviewTabPin: (path: string) => void;
  /** Close a tab. */
  closePreviewTab: (path: string) => void;
  /** Navigate into a directory inside a folder tab without moving the tree selection. */
  browseFolderInTab: (tabPath: string, targetPath: string) => void;
  /** Highlight an entry inside a folder tab without moving the tree selection. */
  selectFolderEntryInTab: (tabPath: string, entryPath: string | null) => void;
  /** Step back or forward in a folder tab's navigation history. */
  stepFolderHistoryInTab: (tabPath: string, delta: -1 | 1) => void;
  /** Reset a folder tab back to its root path. */
  resetFolderViewInTab: (tabPath: string) => void;
}

export interface UiSlice {
  view: ViewMode;
  search: string;
  filter: FilterMode;
  prefs: Preferences | null;
  runtime: RuntimeInfo | null;
  settingsOpen: boolean;
  detailOpen: boolean;
  terminalOpen: boolean;
  /** A request from a context menu to open a tab in a specific folder. */
  terminalRequest: { cwd: string } | null;
  /**
   * The commit shown in the column next to the detail panel.
   *
   * The column is part of the window layout, not a floating overlay, so it
   * can be closed by the user without losing the panel it was opened from.
   */
  commitPanel: { repo: string; hash: string } | null;
  bootstrapped: boolean;

  setView: (view: ViewMode) => void;
  setSearch: (search: string) => void;
  setFilter: (filter: FilterMode) => void;
  setDetailOpen: (open: boolean) => void;
  toggleDetail: () => void;
  setTerminalOpen: (open: boolean) => void;
  toggleTerminal: () => void;
  openTerminalAt: (cwd: string) => void;
  clearTerminalRequest: () => void;
  openSettings: () => void;
  closeSettings: () => void;
  openCommitPanel: (repo: string, hash: string) => void;
  closeCommitPanel: () => void;
  savePreferences: (prefs: Preferences, rescan?: boolean) => Promise<void>;
  refreshRuntime: () => Promise<void>;
}

export type AppStoreState = RootSlice &
  TreeSlice &
  SelectionSlice &
  PreviewSlice &
  StatusSlice &
  UiSlice;

/** A slice creator that sees the fully merged store. */
export type SliceCreator<T> = StateCreator<AppStoreState, [], [], T>;

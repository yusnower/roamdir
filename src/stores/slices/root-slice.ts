import { ipc } from '@/lib/ipc';
import { t, type MessageId } from '@/lib/i18n';
import { reportError } from '@/lib/notify';
import { isPathInside } from '@/lib/paths';
import { pruneFolderViews } from '@/stores/folder-views';
import { closeMatchingPreviews, EMPTY_PREVIEW_TABS, previewTabPaths } from '@/stores/preview-tabs';
import { previewNodes } from './preview-slice';
import { clearActiveRootId, readActiveRootId, writeActiveRootId } from '@/stores/persistence';
import type { RootSlice, SliceCreator } from './types';

const messages: Record<string, MessageId> = {
  initFailed: 'rootSlice.initFailed',
  addFailed: 'rootSlice.addFailed',
  removeFailed: 'rootSlice.removeFailed',
  renameFailed: 'rootSlice.renameFailed',
};

export const createRootSlice: SliceCreator<RootSlice> = (set, get) => ({
  roots: [],
  activeRootId: null,

  bootstrap: async () => {
    try {
      const [roots, prefs, runtime] = await Promise.all([
        ipc.listRoots(),
        ipc.getPreferences(),
        ipc.getRuntimeInfo(),
      ]);
      set({ roots, prefs, runtime, bootstrapped: true });
      if (roots.length === 0) return;
      const saved = readActiveRootId();
      const root =
        roots.find((candidate) => candidate.id === saved) ??
        roots.find((candidate) => candidate.lastOpenedAt) ??
        roots[0];
      if (root) await get().selectRoot(root.id);
    } catch (error) {
      set({ bootstrapped: true });
      reportError(t(messages.initFailed), error);
    }
  },

  addRoot: async (path) => {
    try {
      const root = await ipc.addRoot(path);
      set((state) => ({ roots: [...state.roots, root] }));
      await get().selectRoot(root.id);
    } catch (error) {
      reportError(t(messages.addFailed), error);
    }
  },

  removeRoot: async (id) => {
    try {
      await ipc.removeRoot(id);
      const state = get();
      const removed = state.roots.find((root) => root.id === id);
      const roots = state.roots.filter((root) => root.id !== id);
      const retainedScan = roots.some((root) => root.id === state.scan?.rootId) ? state.scan : null;
      const stillReadable = [
        ...roots.map((root) => root.path),
        ...(retainedScan?.families.flatMap((family) =>
          family.worktrees.map((worktree) => worktree.path),
        ) ?? []),
      ];
      // External worktrees can remain accessible through another registered root.
      const noLongerCovered = (path: string) =>
        roots.length === 0 ||
        Boolean(
          removed &&
          isPathInside(path, removed.path) &&
          !stillReadable.some((scope) => isPathInside(path, scope)),
        );
      const previewTabs = closeMatchingPreviews(state.previewTabs, noLongerCovered);
      set({
        roots,
        previewTabs,
        folderViews: pruneFolderViews(state.folderViews, previewTabPaths(previewTabs)),
      });
      if (state.selectedPath && noLongerCovered(state.selectedPath))
        get().selectPath(previewTabs.active);
      if (get().activeRootId === id) {
        const next = roots[0];
        if (next) {
          await get().selectRoot(next.id);
        } else {
          clearActiveRootId();
          invalidateScan();
          set({
            activeRootId: null,
            previewTabs: EMPTY_PREVIEW_TABS,
            loading: {},
            nodes: {},
            children: {},
            expanded: {},
            selectedPath: null,
            selectedPaths: [],
            selectionAnchor: null,
            folderViews: {},
            folderSearch: {},
            previewReturn: null,
            treeFocusRequest: null,
            statuses: {},
            scan: null,
            scanning: false,
          });
        }
      }
    } catch (error) {
      reportError(t(messages.removeFailed), error);
    }
  },

  renameRoot: async (id, name) => {
    try {
      const renamed = await ipc.renameRoot(id, name);
      set((state) => {
        const next: Partial<typeof state> = {
          roots: state.roots.map((root) => (root.id === id ? renamed : root)),
        };
        if (state.activeRootId === id && state.scan) {
          const rootPath = state.scan.root.path;
          next.scan = {
            ...state.scan,
            root: { ...state.scan.root, name: renamed.name },
          };
          if (state.nodes[rootPath]) {
            next.nodes = {
              ...state.nodes,
              [rootPath]: { ...state.nodes[rootPath], name: renamed.name },
            };
          }
        }
        return next;
      });
    } catch (error) {
      reportError(t(messages.renameFailed), error);
    }
  },

  selectRoot: async (id) => {
    invalidateScan();
    writeActiveRootId(id);
    const state = get();
    const pinned = state.previewTabs.pinned;
    set({
      activeRootId: id,
      previewTabs: { pinned, live: null, active: null },
      nodes: previewNodes(state, pinned),
      children: {},
      expanded: {},
      loading: {},
      selectedPath: null,
      selectedPaths: [],
      selectionAnchor: null,
      folderViews: pruneFolderViews(state.folderViews, pinned),
      folderSearch: {},
      previewReturn: null,
      treeFocusRequest: null,
      statuses: {},
      scan: null,
      scanError: null,
    });
    await get().scanActive();
    const current = get();
    if (current.activeRootId !== id) return;
    if (!current.previewTabs.active && current.scan) current.openPreviewTab(current.scan.root.path);
    ipc.touchRoot(id).catch(() => undefined);
  },
});

/**
 * Guards against a stale scan overwriting a newer one.
 *
 * The counter lives outside the store because it is request bookkeeping, not
 * application state: a scan that resolves after the user switched roots must
 * be discarded rather than applied.
 */
let scanToken = 0;

export function invalidateScan(): void {
  scanToken += 1;
}

export function nextScanToken(): number {
  scanToken += 1;
  return scanToken;
}

export function currentScanToken(): number {
  return scanToken;
}

export function isCurrentScan(token: number): boolean {
  return token === scanToken;
}

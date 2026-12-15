import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DirEntry, GitStatus, Root, ScanSummary } from '@/lib/types';

const { ipcMock } = vi.hoisted(() => ({
  ipcMock: {
    listRoots: vi.fn(),
    addRoot: vi.fn(),
    removeRoot: vi.fn(),
    renameRoot: vi.fn(),
    touchRoot: vi.fn(),
    scanRoot: vi.fn(),
    listDir: vi.fn(),
    getGitStatuses: vi.fn(),
    getPreferences: vi.fn(),
    setPreferences: vi.fn(),
    getRuntimeInfo: vi.fn(),
  },
}));

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: ipcMock };
});

const { useAppStore } = await import('@/stores/app-store');

function entry(path: string, overrides: Partial<DirEntry> = {}): DirEntry {
  const name = path.split('/').pop() ?? path;
  return {
    path,
    name,
    kind: 'directory',
    isSymlink: false,
    mtimeMs: 0,
    sizeBytes: 0,
    repoCount: 0,
    worktreeCount: 0,
    hasChildren: false,
    ...overrides,
  };
}

function root(id: string, path: string): Root {
  return { id, path, name: path.split('/').pop() ?? path, createdAt: 0, sortOrder: 0 };
}

function scanSummary(rootPath: string): ScanSummary {
  return {
    rootId: 'root-1',
    root: entry(rootPath),
    scanned: 1,
    repos: 0,
    worktrees: 0,
    submodules: 0,
    families: [],
    counts: {},
    issues: [],
    durationMs: 1,
    scannedAt: 0,
    watchActive: false,
  };
}

function status(path: string, overrides: Partial<GitStatus> = {}): GitStatus {
  return {
    path,
    detached: false,
    dirty: false,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicts: 0,
    ahead: 0,
    behind: 0,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useAppStore.setState({
    roots: [],
    activeRootId: null,
    view: 'directory',
    search: '',
    filter: 'all',
    nodes: {},
    children: {},
    expanded: {},
    loading: {},
    selectedPath: null,
    selectedPaths: [],
    selectionAnchor: null,
    previewTabs: { pinned: [], live: null, active: null },
    folderViews: {},
    treeFocusRequest: null,
    statuses: {},
    scan: null,
    scanning: false,
    scanError: null,
    prefs: null,
    runtime: null,
    settingsOpen: false,
    detailOpen: true,
    terminalOpen: false,
    terminalRequest: null,
    bootstrapped: false,
  });
});

describe('bootstrap', () => {
  it('loads roots, preferences and runtime info', async () => {
    ipcMock.listRoots.mockResolvedValue([root('root-1', '/projects')]);
    ipcMock.getPreferences.mockResolvedValue({ theme: 'auto' });
    ipcMock.getRuntimeInfo.mockResolvedValue({ appVersion: '0.1.0' });
    ipcMock.scanRoot.mockResolvedValue(scanSummary('/projects'));
    ipcMock.listDir.mockResolvedValue([]);

    await useAppStore.getState().bootstrap();

    const state = useAppStore.getState();
    expect(state.bootstrapped).toBe(true);
    expect(state.roots).toHaveLength(1);
    expect(state.activeRootId).toBe('root-1');
    expect(state.prefs).toEqual({ theme: 'auto' });
  });

  it('marks the store as bootstrapped even when loading fails', async () => {
    ipcMock.listRoots.mockRejectedValue(new Error('boom'));

    await useAppStore.getState().bootstrap();

    expect(useAppStore.getState().bootstrapped).toBe(true);
    expect(useAppStore.getState().activeRootId).toBeNull();
  });

  it('does not scan when there are no roots', async () => {
    ipcMock.listRoots.mockResolvedValue([]);
    ipcMock.getPreferences.mockResolvedValue({});
    ipcMock.getRuntimeInfo.mockResolvedValue({});

    await useAppStore.getState().bootstrap();

    expect(ipcMock.scanRoot).not.toHaveBeenCalled();
  });
});

describe('selection', () => {
  it('selecting a path replaces the selection and opens the detail panel', () => {
    useAppStore.setState({ detailOpen: false });

    useAppStore.getState().selectPath('/a/b');

    const state = useAppStore.getState();
    expect(state.selectedPath).toBe('/a/b');
    expect(state.selectedPaths).toEqual(['/a/b']);
    expect(state.selectionAnchor).toBe('/a/b');
    expect(state.detailOpen).toBe(true);
  });

  it('clearing the selection empties the path list', () => {
    useAppStore.getState().selectPath('/a/b');
    useAppStore.getState().selectPath(null);

    expect(useAppStore.getState().selectedPath).toBeNull();
    expect(useAppStore.getState().selectedPaths).toEqual([]);
  });

  it('setSelection de-duplicates and keeps the active path', () => {
    useAppStore.getState().setSelection(['/a', '/b', '/a'], '/a', '/a');

    const state = useAppStore.getState();
    expect(state.selectedPaths).toEqual(['/a', '/b']);
    expect(state.selectedPath).toBe('/a');
  });

  it('toggleSelected adds and removes a path', () => {
    useAppStore.getState().toggleSelected('/a');
    expect(useAppStore.getState().selectedPaths).toEqual(['/a']);

    useAppStore.getState().toggleSelected('/a');
    expect(useAppStore.getState().selectedPaths).toEqual([]);
    expect(useAppStore.getState().selectedPath).toBeNull();
  });

  it('toggleSelected keeps the active path when another entry is removed', () => {
    useAppStore.getState().setSelection(['/a', '/b'], '/a', '/a');

    useAppStore.getState().toggleSelected('/b');

    expect(useAppStore.getState().selectedPaths).toEqual(['/a']);
    expect(useAppStore.getState().selectedPath).toBe('/a');
  });
});

describe('preview tabs', () => {
  it('opens a tab for the selected path', () => {
    useAppStore.getState().selectPath('/a/b');

    const state = useAppStore.getState();
    expect(state.previewTabs.live).toBe('/a/b');
    expect(state.previewTabs.active).toBe('/a/b');
    expect(state.previewTabs.pinned).toEqual([]);
  });

  it('keeps a single tab while nothing is pinned', () => {
    useAppStore.getState().selectPath('/a');
    useAppStore.getState().selectPath('/b');

    const state = useAppStore.getState();
    expect(state.previewTabs.live).toBe('/b');
    expect(state.previewTabs.pinned).toEqual([]);
  });

  it('keeps a pinned tab open when the selection moves on', () => {
    useAppStore.getState().selectPath('/a');
    useAppStore.getState().togglePreviewTabPin('/a');
    useAppStore.getState().selectPath('/b');

    const state = useAppStore.getState();
    expect(state.previewTabs.pinned).toEqual(['/a']);
    expect(state.previewTabs.live).toBe('/b');
    expect(state.previewTabs.active).toBe('/b');
  });

  it('activates a pinned tab instead of opening a second one', () => {
    useAppStore.getState().selectPath('/a');
    useAppStore.getState().togglePreviewTabPin('/a');
    useAppStore.getState().selectPath('/b');
    useAppStore.getState().selectPath('/a');

    const state = useAppStore.getState();
    expect(state.previewTabs.active).toBe('/a');
    expect(state.previewTabs.pinned).toEqual(['/a']);
  });

  it('does not open a tab for a multi-selection', () => {
    useAppStore.getState().setSelection(['/a', '/b'], '/b', '/a');

    expect(useAppStore.getState().previewTabs.live).toBeNull();
    expect(useAppStore.getState().previewTabs.active).toBeNull();
  });

  it('closes a tab and moves the selection with it', () => {
    useAppStore.getState().selectPath('/a');
    useAppStore.getState().togglePreviewTabPin('/a');
    useAppStore.getState().selectPath('/b');
    useAppStore.getState().closePreviewTab('/b');

    const state = useAppStore.getState();
    expect(state.previewTabs.active).toBe('/a');
    expect(state.selectedPath).toBe('/a');
  });
});

describe('commit column', () => {
  it('opens and closes the commit column', () => {
    useAppStore.getState().openCommitPanel('/repo', 'abcdef12');
    expect(useAppStore.getState().commitPanel).toEqual({
      repo: '/repo',
      hash: 'abcdef12',
    });

    useAppStore.getState().closeCommitPanel();
    expect(useAppStore.getState().commitPanel).toBeNull();
  });

  it('switches to another commit while the column is open', () => {
    useAppStore.getState().openCommitPanel('/repo', 'abcdef12');
    useAppStore.getState().openCommitPanel('/repo', '12345678');
    expect(useAppStore.getState().commitPanel).toEqual({
      repo: '/repo',
      hash: '12345678',
    });
  });
});

describe('loadDir', () => {
  it('stores the entries and marks the parent as having children', async () => {
    ipcMock.listDir.mockResolvedValue([entry('/root/child', { kind: 'file' })]);
    useAppStore.setState({
      nodes: { '/root': entry('/root') },
      scan: scanSummary('/root'),
    });

    await useAppStore.getState().loadDir('/root');

    const state = useAppStore.getState();
    expect(state.children['/root']).toEqual(['/root/child']);
    expect(state.nodes['/root/child'].kind).toBe('file');
    expect(state.nodes['/root'].hasChildren).toBe(true);
    expect(state.loading['/root']).toBe(false);
  });

  it('skips a directory that is already loaded', async () => {
    ipcMock.listDir.mockResolvedValue([]);
    useAppStore.setState({
      nodes: { '/root': entry('/root') },
      children: { '/root': [] },
      scan: scanSummary('/root'),
    });

    await useAppStore.getState().loadDir('/root');

    expect(ipcMock.listDir).not.toHaveBeenCalled();
  });

  it('clears the loading flag when the read fails', async () => {
    ipcMock.listDir.mockRejectedValue(new Error('denied'));
    useAppStore.setState({
      nodes: { '/root': entry('/root') },
      scan: scanSummary('/root'),
    });

    await useAppStore.getState().loadDir('/root');

    expect(useAppStore.getState().loading['/root']).toBe(false);
  });
});

describe('removeNode', () => {
  it('coalesces metadata refreshes after successive file operations', async () => {
    let firstScan!: (scan: ScanSummary) => void;
    const summary = scanSummary('/root');
    ipcMock.scanRoot
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            firstScan = resolve;
          }),
      )
      .mockResolvedValueOnce({ ...summary, repos: 2 });
    useAppStore.setState({ activeRootId: 'root-1', scan: summary });
    const { scanMetadataInPlace } = useAppStore.getState();
    const pending = [scanMetadataInPlace(), scanMetadataInPlace(), scanMetadataInPlace()];
    expect(ipcMock.scanRoot).toHaveBeenCalledOnce();
    firstScan(summary);
    await Promise.all(pending);
    expect(ipcMock.scanRoot).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().scan?.repos).toBe(2);
  });

  it('removes a batch in one update and counts an overlapping subtree once', () => {
    const root = entry('/root', { repoCount: 2 });
    const a = entry('/root/a', { repoCount: 1 });
    const nested = entry('/root/a/repo', { repoCount: 1 });
    const b = entry('/root/b', { repoCount: 1 });
    const keep = entry('/root/keep');
    useAppStore.setState({
      scan: { ...scanSummary('/root'), repos: 2 },
      nodes: Object.fromEntries([root, a, nested, b, keep].map((node) => [node.path, node])),
      children: { '/root': [a.path, b.path, keep.path], [a.path]: [nested.path] },
      previewTabs: { pinned: [keep.path, nested.path], live: b.path, active: b.path },
      selectedPaths: [b.path],
      selectedPath: b.path,
      selectionAnchor: b.path,
    });
    const changed = vi.fn();
    const stop = useAppStore.subscribe(changed);
    useAppStore.getState().removeDeletedPaths([a.path, nested.path, b.path]);
    stop();
    const state = useAppStore.getState();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(state.nodes[root.path].repoCount).toBe(0);
    expect(state.scan?.repos).toBe(0);
    expect(state.children[root.path]).toEqual([keep.path]);
    expect(state.selectedPaths).toEqual([keep.path]);
    expect(state.previewTabs).toEqual({ pinned: [keep.path], live: null, active: keep.path });
  });

  it('drops the subtree and clears a selection inside it', () => {
    useAppStore.setState({
      nodes: {
        '/root': entry('/root'),
        '/root/a': entry('/root/a'),
        '/root/a/deep': entry('/root/a/deep'),
        '/root/b': entry('/root/b'),
      },
      children: { '/root': ['/root/a', '/root/b'], '/root/a': ['/root/a/deep'] },
      expanded: { '/root': true, '/root/a': true },
      selectedPath: '/root/a/deep',
      selectedPaths: ['/root/a/deep'],
      selectionAnchor: '/root/a/deep',
    });

    useAppStore.getState().removeNode('/root/a');

    const state = useAppStore.getState();
    expect(state.nodes['/root/a']).toBeUndefined();
    expect(state.nodes['/root/a/deep']).toBeUndefined();
    expect(state.nodes['/root/b']).toBeDefined();
    expect(state.children['/root/a']).toBeUndefined();
    expect(state.children['/root']).toEqual(['/root/b']);
    expect(state.selectedPath).toBeNull();
    expect(state.selectedPaths).toEqual([]);
  });

  it('closes the tabs of a path the app has just deleted', () => {
    useAppStore.setState({
      nodes: { '/root': entry('/root'), '/root/a': entry('/root/a') },
      children: { '/root': ['/root/a'] },
      previewTabs: { pinned: ['/root/a'], live: '/root/a', active: '/root/a' },
      selectedPath: '/root/a',
      selectedPaths: ['/root/a'],
      selectionAnchor: '/root/a',
    });

    useAppStore.getState().removeDeletedPath('/root/a');

    const state = useAppStore.getState();
    // The tab of the deleted path is gone, so the panel stops asking for a
    // path that is not there any more.
    expect(state.previewTabs.pinned).toEqual([]);
    expect(state.previewTabs.active).toBeNull();
    expect(state.nodes['/root/a']).toBeUndefined();
  });

  it('keeps a tab that points at another path', () => {
    useAppStore.setState({
      nodes: {
        '/root': entry('/root'),
        '/root/a': entry('/root/a'),
        '/root/b': entry('/root/b'),
      },
      children: { '/root': ['/root/a', '/root/b'] },
      previewTabs: { pinned: ['/root/b'], live: null, active: '/root/b' },
    });

    useAppStore.getState().removeDeletedPath('/root/a');

    const state = useAppStore.getState();
    expect(state.previewTabs.pinned).toEqual(['/root/b']);
    expect(state.previewTabs.active).toBe('/root/b');
  });

  it('keeps a selection outside the removed subtree', () => {
    useAppStore.setState({
      nodes: { '/root': entry('/root'), '/root/a': entry('/root/a'), '/root/b': entry('/root/b') },
      children: { '/root': ['/root/a', '/root/b'] },
      selectedPath: '/root/b',
      selectedPaths: ['/root/b'],
      selectionAnchor: '/root/b',
    });

    useAppStore.getState().removeNode('/root/a');

    expect(useAppStore.getState().selectedPath).toBe('/root/b');
  });
});

describe('refreshStatuses', () => {
  it('skips directories, files, bare repositories and prunable worktrees', async () => {
    ipcMock.getGitStatuses.mockResolvedValue([]);
    useAppStore.setState({
      nodes: {
        '/root/repo': entry('/root/repo', { kind: 'repository' }),
        '/root/dir': entry('/root/dir', { kind: 'directory' }),
        '/root/file': entry('/root/file', { kind: 'file' }),
        '/root/bare': entry('/root/bare', { kind: 'bare' }),
        '/root/gone': entry('/root/gone', {
          kind: 'worktree',
          git: {
            kind: 'worktree',
            detached: false,
            worktreeCount: 0,
            locked: false,
            prunable: true,
          },
        }),
      },
      scan: scanSummary('/root'),
    });

    await useAppStore.getState().refreshStatuses();

    expect(ipcMock.getGitStatuses).toHaveBeenCalledWith(['/root/repo']);
  });

  it('stores the returned statuses by path', async () => {
    ipcMock.getGitStatuses.mockResolvedValue([status('/root/repo', { dirty: true })]);
    useAppStore.setState({
      nodes: { '/root/repo': entry('/root/repo', { kind: 'repository' }) },
      scan: scanSummary('/root'),
    });

    await useAppStore.getState().refreshStatuses();

    expect(useAppStore.getState().statuses['/root/repo'].dirty).toBe(true);
  });

  it('does nothing when there is no candidate', async () => {
    ipcMock.getGitStatuses.mockResolvedValue([]);

    await useAppStore.getState().refreshStatuses();

    expect(ipcMock.getGitStatuses).not.toHaveBeenCalled();
  });
});

describe('expanded state', () => {
  it('persists the expanded directories for the active root', async () => {
    ipcMock.listDir.mockResolvedValue([]);
    useAppStore.setState({
      activeRootId: 'root-1',
      nodes: { '/root': entry('/root') },
      scan: scanSummary('/root'),
    });

    await useAppStore.getState().setExpanded('/root', true);

    expect(useAppStore.getState().expanded['/root']).toBe(true);
    expect(JSON.parse(localStorage.getItem('dirdeck.expanded.root-1') ?? '[]')).toContain('/root');
  });

  it('collapseAll keeps only the root expanded', () => {
    useAppStore.setState({
      activeRootId: 'root-1',
      scan: scanSummary('/root'),
      expanded: { '/root': true, '/root/a': true, '/root/b': true },
    });

    useAppStore.getState().collapseAll();

    expect(useAppStore.getState().expanded).toEqual({ '/root': true });
  });
});

describe('ui state', () => {
  it('persists the view mode', () => {
    useAppStore.getState().setView('repository');

    expect(useAppStore.getState().view).toBe('repository');
    expect(localStorage.getItem('dirdeck.view')).toBe('repository');
  });

  it('toggles the detail panel', () => {
    const before = useAppStore.getState().detailOpen;
    useAppStore.getState().toggleDetail();
    expect(useAppStore.getState().detailOpen).toBe(!before);
  });

  it('toggles the integrated terminal independently of the detail panel', () => {
    useAppStore.setState({ terminalOpen: false, detailOpen: true });

    useAppStore.getState().toggleTerminal();

    expect(useAppStore.getState().terminalOpen).toBe(true);
    expect(useAppStore.getState().detailOpen).toBe(true);

    useAppStore.getState().setTerminalOpen(false);
    expect(useAppStore.getState().terminalOpen).toBe(false);
  });

  it('queues a terminal request for a specific folder', () => {
    useAppStore.setState({ terminalOpen: false, terminalRequest: null });

    useAppStore.getState().openTerminalAt('/projects/dirdeck');

    expect(useAppStore.getState().terminalOpen).toBe(true);
    expect(useAppStore.getState().terminalRequest).toEqual({ cwd: '/projects/dirdeck' });

    useAppStore.getState().clearTerminalRequest();
    expect(useAppStore.getState().terminalRequest).toBeNull();
  });
});

describe('background refresh stability', () => {
  it('preserves unchanged directory objects and child ordering during a silent refresh', async () => {
    const parent = entry('/root', { hasChildren: true });
    const child = entry('/root/child');
    const nodes = { '/root': parent, '/root/child': child };
    const children = { '/root': ['/root/child'] };
    useAppStore.setState({ nodes, children, scan: scanSummary('/root') });
    ipcMock.listDir.mockResolvedValue([{ ...child }]);
    await useAppStore.getState().loadDir('/root', true, true);
    expect(useAppStore.getState().nodes).toBe(nodes);
    expect(useAppStore.getState().children).toBe(children);
  });

  it('waits for a shared directory load and coalesces forced refreshes into a fresh read', async () => {
    let finish!: (entries: DirEntry[]) => void;
    ipcMock.listDir.mockImplementationOnce(
      () =>
        new Promise<DirEntry[]>((resolve) => {
          finish = resolve;
        }),
    );
    ipcMock.listDir.mockResolvedValueOnce([entry('/root/final')]);
    useAppStore.setState({ nodes: { '/root': entry('/root') }, scan: scanSummary('/root') });
    const first = useAppStore.getState().loadDir('/root');
    const second = useAppStore.getState().loadDir('/root', true);
    const third = useAppStore.getState().loadDir('/root', true);
    finish([entry('/root/stale')]);
    await Promise.all([first, second, third]);
    expect(ipcMock.listDir).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().children['/root']).toEqual(['/root/final']);
    expect(useAppStore.getState().nodes['/root/stale']).toBeUndefined();
  });

  it('ignores a directory response after switching roots', async () => {
    let finish!: (entries: DirEntry[]) => void;
    ipcMock.listDir.mockImplementationOnce(
      () =>
        new Promise<DirEntry[]>((resolve) => {
          finish = resolve;
        }),
    );
    useAppStore.setState({
      activeRootId: 'old',
      nodes: { '/old': entry('/old') },
      scan: scanSummary('/old'),
    });
    const request = useAppStore.getState().loadDir('/old');
    const nextNodes = { '/new': entry('/new') };
    useAppStore.setState({ activeRootId: 'new', nodes: nextNodes });
    finish([entry('/old/stale')]);
    await request;
    expect(useAppStore.getState().nodes).toBe(nextNodes);
    expect(useAppStore.getState().nodes['/old/stale']).toBeUndefined();
  });

  it('coalesces concurrent status refreshes for the same repository', async () => {
    let finish!: (values: GitStatus[]) => void;
    ipcMock.getGitStatuses.mockImplementationOnce(
      () =>
        new Promise<GitStatus[]>((resolve) => {
          finish = resolve;
        }),
    );
    useAppStore.setState({
      nodes: { '/root/repo': entry('/root/repo', { kind: 'repository' }) },
      scan: scanSummary('/root'),
    });
    const first = useAppStore.getState().refreshStatuses();
    await useAppStore.getState().refreshStatuses();
    expect(ipcMock.getGitStatuses).toHaveBeenCalledTimes(1);
    finish([status('/root/repo')]);
    await first;
  });

  it('preserves the status map when polling returns unchanged values', async () => {
    const previous = status('/root/repo');
    const statuses = { '/root/repo': previous };
    useAppStore.setState({
      nodes: { '/root/repo': entry('/root/repo', { kind: 'repository' }) },
      statuses,
      scan: scanSummary('/root'),
    });
    ipcMock.getGitStatuses.mockResolvedValue([{ ...previous }]);
    await useAppStore.getState().refreshStatuses();
    expect(useAppStore.getState().statuses).toBe(statuses);
  });
});

describe('folder views and locatePathInTree', () => {
  it('browses subfolders and selects entries without altering left tree selection or expansion', () => {
    useAppStore.getState().selectPath('/root/a');
    useAppStore.setState({ expanded: { '/root': true } });

    useAppStore.getState().browseFolderInTab('/root/a', '/root/a/sub');
    useAppStore.getState().selectFolderEntryInTab('/root/a', '/root/a/sub/file.ts');

    const state = useAppStore.getState();
    expect(state.selectedPath).toBe('/root/a');
    expect(state.expanded).toEqual({ '/root': true });
    expect(state.folderViews['/root/a']).toMatchObject({
      currentPath: '/root/a/sub',
      selectedEntryPath: '/root/a/sub/file.ts',
    });

    useAppStore.getState().stepFolderHistoryInTab('/root/a', -1);
    expect(useAppStore.getState().folderViews['/root/a']?.currentPath).toBe('/root/a');
    expect(useAppStore.getState().selectedPath).toBe('/root/a');
  });

  it('prunes folderViews when live tab switches or pinned tab closes', () => {
    useAppStore.getState().selectPath('/root/a');
    useAppStore.getState().browseFolderInTab('/root/a', '/root/a/sub');
    useAppStore.getState().selectPath('/root/b');
    expect(useAppStore.getState().folderViews['/root/a']).toBeUndefined();

    useAppStore.getState().browseFolderInTab('/root/b', '/root/b/sub');
    useAppStore.getState().togglePreviewTabPin('/root/b');
    useAppStore.getState().selectPath('/root/c');
    expect(useAppStore.getState().folderViews['/root/b']?.currentPath).toBe('/root/b/sub');

    useAppStore.getState().closePreviewTab('/root/b');
    expect(useAppStore.getState().folderViews['/root/b']).toBeUndefined();
  });

  it('restores the folder view when returning from a file preview opened from that folder', () => {
    useAppStore.getState().selectPath('/root/a');
    useAppStore.getState().browseFolderInTab('/root/a', '/root/a/sub');
    useAppStore.getState().selectFolderEntryInTab('/root/a', '/root/a/sub/file.md');
    useAppStore.getState().openFilePreviewFromFolder('/root/a', '/root/a/sub/file.md');

    expect(useAppStore.getState().previewTabs.active).toBe('/root/a/sub/file.md');
    expect(useAppStore.getState().folderViews['/root/a']).toBeUndefined();

    useAppStore.getState().returnToFolderPreview();
    const state = useAppStore.getState();
    expect(state.previewTabs.active).toBe('/root/a');
    expect(state.folderViews['/root/a']).toMatchObject({
      currentPath: '/root/a/sub',
      selectedEntryPath: '/root/a/sub/file.md',
    });
  });

  it('keeps folder search queries per folder tab', () => {
    useAppStore.getState().setFolderSearch('/root/a', 'read');
    useAppStore.getState().setFolderSearch('/root/b', 'ts');
    expect(useAppStore.getState().folderSearch).toEqual({ '/root/a': 'read', '/root/b': 'ts' });
    useAppStore.getState().setFolderSearch('/root/a', '');
    expect(useAppStore.getState().folderSearch).toEqual({ '/root/b': 'ts' });
  });

  it('reconciles folderViews when removeNode drops a browsed path', () => {
    useAppStore.setState({
      nodes: {
        '/root': entry('/root'),
        '/root/a': entry('/root/a'),
        '/root/a/sub': entry('/root/a/sub'),
      },
      children: { '/root': ['/root/a'], '/root/a': ['/root/a/sub'] },
      previewTabs: { pinned: [], live: '/root/a', active: '/root/a' },
      folderViews: {
        '/root/a': {
          currentPath: '/root/a/sub',
          selectedEntryPath: '/root/a/sub',
          history: ['/root/a', '/root/a/sub'],
          historyIndex: 1,
        },
      },
    });

    useAppStore.getState().removeNode('/root/a/sub');
    expect(useAppStore.getState().folderViews['/root/a']).toEqual({
      currentPath: '/root/a',
      selectedEntryPath: null,
      history: ['/root/a'],
      historyIndex: 0,
    });
  });

  it('keeps pinned file and folder types on root switch and closes only removed-root tabs', async () => {
    const file = entry('/first/file.txt', { kind: 'file' });
    const folder = entry('/first/folder');
    const inner = entry('/first/folder/inner');
    const nested = entry('/first/nested/keep.txt', { kind: 'file' });
    useAppStore.setState({
      roots: [root('first', '/first'), root('second', '/second'), root('nested', '/first/nested')],
      activeRootId: 'first',
      scan: scanSummary('/first'),
      nodes: Object.fromEntries([file, folder, inner, nested].map((node) => [node.path, node])),
      previewTabs: {
        pinned: [file.path, folder.path, nested.path],
        live: '/first/unpinned',
        active: file.path,
      },
    });
    useAppStore.getState().browseFolderInTab(folder.path, inner.path);
    ipcMock.scanRoot.mockResolvedValue(scanSummary('/second'));
    ipcMock.listDir.mockResolvedValue([]);
    ipcMock.touchRoot.mockResolvedValue(undefined);
    await useAppStore.getState().selectRoot('second');
    const next = useAppStore.getState();
    expect(next.previewTabs).toEqual({
      pinned: [file.path, folder.path, nested.path],
      live: '/second',
      active: '/second',
    });
    expect(next.nodes[file.path]).toBe(file);
    expect(next.nodes[inner.path]).toBe(inner);
    expect(next.folderViews[folder.path]?.currentPath).toBe(inner.path);
    expect(next.nodes['/first/unpinned']).toBeUndefined();
    await next.removeRoot('first');
    expect(useAppStore.getState().previewTabs).toEqual({
      pinned: [nested.path],
      live: '/second',
      active: '/second',
    });
    expect(useAppStore.getState().folderViews[folder.path]).toBeUndefined();
  });

  it('waits for a list already in flight and ignores a vanished locate target', async () => {
    let finish!: (entries: DirEntry[]) => void;
    ipcMock.listDir.mockImplementationOnce(
      () =>
        new Promise<DirEntry[]>((resolve) => {
          finish = resolve;
        }),
    );
    useAppStore.setState({
      activeRootId: 'root-1',
      scan: scanSummary('/root'),
      nodes: { '/root': entry('/root'), '/root/a': entry('/root/a') },
      children: { '/root': ['/root/a'] },
      selectedPath: '/root',
      selectedPaths: ['/root'],
    });
    const read = useAppStore.getState().loadDir('/root/a');
    const locate = useAppStore.getState().locatePathInTree('/root/a/new');
    await Promise.resolve();
    expect(useAppStore.getState().selectedPath).toBe('/root');
    finish([entry('/root/a/new')]);
    await Promise.all([read, locate]);
    expect(useAppStore.getState().selectedPath).toBe('/root/a/new');
    await useAppStore.getState().locatePathInTree('/root/a/gone');
    expect(useAppStore.getState().selectedPath).toBe('/root/a/new');
  });

  it('locatePathInTree expands collapsed ancestors, clears blocking filters, and selects target', async () => {
    ipcMock.listDir.mockImplementation(async (dir: string) => {
      if (dir === '/root/a') return [entry('/root/a/b', { hasChildren: true })];
      if (dir === '/root/a/b') return [entry('/root/a/b/target')];
      return [];
    });
    useAppStore.setState({
      activeRootId: 'root-1',
      scan: scanSummary('/root'),
      nodes: {
        '/root': entry('/root', { hasChildren: true }),
        '/root/a': entry('/root/a', { hasChildren: true }),
      },
      children: { '/root': ['/root/a'] },
      expanded: { '/root': true },
      search: 'unrelated',
      filter: 'repositories',
      selectedPath: '/root',
      selectedPaths: ['/root'],
    });
    useAppStore.getState().browseFolderInTab('/root/a', '/root/a/b/target');

    await useAppStore.getState().locatePathInTree('/root/a/b/target');

    const state = useAppStore.getState();
    expect(state.expanded['/root/a']).toBe(true);
    expect(state.expanded['/root/a/b']).toBe(true);
    expect(state.search).toBe('');
    expect(state.filter).toBe('all');
    expect(state.selectedPath).toBe('/root/a/b/target');
    expect(state.previewTabs.active).toBe('/root/a/b/target');
    expect(state.treeFocusRequest?.path).toBe('/root/a/b/target');
    expect(state.treeFocusRequest?.nonce).toBeGreaterThan(0);
  });
});

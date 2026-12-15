import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DirEntry, GitStatus, ScanSummary } from '@/lib/types';

const { ipcMock, actionsMock, virtualWindow, scrollToIndex, scrollToOffset } = vi.hoisted(() => ({
  virtualWindow: { limit: Infinity },
  scrollToIndex: vi.fn(),
  scrollToOffset: vi.fn(),
  ipcMock: {
    listDir: vi.fn(),
    getGitStatuses: vi.fn(),
  },
  actionsMock: {
    copyName: vi.fn(),
    copyPath: vi.fn(),
    openFile: vi.fn(),
    revealPath: vi.fn(),
  },
}));

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: ipcMock };
});

vi.mock('@/lib/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/actions')>();
  return { ...actual, ...actionsMock };
});

// jsdom has no layout. Use a controllable window of virtual rows.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 26,
    getVirtualItems: () =>
      Array.from({ length: Math.min(count, virtualWindow.limit) }, (_, index) => ({
        index,
        key: index,
        start: index * 26,
        size: 26,
      })),
    measure: () => undefined,
    scrollToIndex,
    scrollToOffset,
  }),
}));

const { FolderDetailPanel } = await import('@/features/detail/FolderDetailPanel');
const { useAppStore } = await import('@/stores/app-store');

function entry(path: string, overrides: Partial<DirEntry> = {}): DirEntry {
  return {
    path,
    name: path.split('/').pop() ?? path,
    kind: 'directory',
    isSymlink: false,
    mtimeMs: 1_700_000_000_000,
    sizeBytes: 0,
    repoCount: 0,
    worktreeCount: 0,
    hasChildren: false,
    ...overrides,
  };
}

function scanSummary(rootPath: string): ScanSummary {
  return {
    rootId: 'root-1',
    root: entry(rootPath, { hasChildren: true }),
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

function renderFolder(tabPath: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <FolderDetailPanel tabPath={tabPath} />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

beforeEach(() => {
  virtualWindow.limit = Infinity;
  localStorage.clear();
  vi.clearAllMocks();
  ipcMock.listDir.mockResolvedValue([]);
  ipcMock.getGitStatuses.mockResolvedValue([]);
  useAppStore.setState({
    activeRootId: 'root-1',
    scan: scanSummary('/root'),
    nodes: {
      '/root': entry('/root', { name: 'Workspace', hasChildren: true }),
      '/root/plain': entry('/root/plain', { hasChildren: true }),
    },
    children: {},
    expanded: { '/root': true },
    loading: {},
    statuses: {},
    selectedPath: '/root/plain',
    selectedPaths: ['/root/plain'],
    selectionAnchor: '/root/plain',
    previewTabs: { pinned: [], live: '/root/plain', active: '/root/plain' },
    folderViews: {},
  });
});

describe('FolderDetailPanel', () => {
  it('shows a single path header and keeps a long tile name accessible with its suffix', async () => {
    const name = 'project archive for customer 2026 final.zip';
    ipcMock.listDir.mockResolvedValue([entry(`/root/plain/${name}`, { kind: 'file' })]);

    const { container } = renderFolder('/root/plain');
    const head = container.querySelector('.dd-folder-head');
    expect(head).toHaveAttribute('data-dirdeck-drop-path', '/root/plain');
    const pathButton = within(head as HTMLElement).getByRole('button', {
      name: 'Copy path: /root/plain',
    });
    expect(pathButton).toHaveTextContent('/root/plain');
    expect(pathButton).toHaveAttribute('title', '/root/plain');
    expect(head?.querySelector('svg')).toBeNull();
    expect(head?.lastElementChild?.lastElementChild).toHaveTextContent('Directory');
    fireEvent.click(pathButton);
    expect(actionsMock.copyPath).toHaveBeenCalledWith('/root/plain');

    const option = await screen.findByRole('option', { name: new RegExp(name) });
    const label = option.querySelector('.dd-folder-tile-name');
    expect(label).toHaveAttribute('title', name);
    expect(label).toHaveAttribute('data-shortened', 'true');
    expect(label?.children).toHaveLength(2);
    const first = label?.querySelector('.dd-folder-tile-name-first')?.textContent ?? '';
    const continuation = label?.querySelector('.dd-folder-tile-name-continue')?.textContent ?? '';
    const suffix = label?.querySelector('.dd-folder-tile-name-suffix')?.textContent ?? '';
    expect(name.startsWith(first + continuation)).toBe(true);
    expect(suffix).toMatch(/\.zip$/);
    expect(name.endsWith(suffix)).toBe(true);
  });

  it('filters the current folder entries with the folder search query', async () => {
    ipcMock.listDir.mockResolvedValue([
      entry('/root/plain/alpha.md', { kind: 'file' }),
      entry('/root/plain/beta.txt', { kind: 'file' }),
    ]);
    renderFolder('/root/plain');
    await screen.findByRole('option', { name: /alpha\.md/ });
    act(() => useAppStore.getState().setFolderSearch('/root/plain', 'alpha'));
    await waitFor(() => expect(screen.queryByRole('option', { name: /beta\.txt/ })).toBeNull());
    expect(screen.getByRole('option', { name: /alpha\.md/ })).toBeInTheDocument();
  });

  it('renders only visible grid rows and navigates by the measured column count', async () => {
    virtualWindow.limit = 3;
    const css = document.createElement('style');
    css.textContent = '.dd-folder-grid { grid-template-columns: 88px 88px 88px 88px }';
    document.head.append(css);
    try {
      const items = Array.from({ length: 1000 }, (_, i) => entry(`/root/plain/child-${i}`));
      ipcMock.listDir.mockResolvedValue(items);
      renderFolder('/root/plain');
      const list = await screen.findByRole('listbox');
      await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(12));
      fireEvent.keyDown(list, { key: 'Home' });
      fireEvent.keyDown(list, { key: 'ArrowDown' });
      expect(useAppStore.getState().folderViews['/root/plain'].selectedEntryPath).toBe(
        '/root/plain/child-4',
      );
      fireEvent.keyDown(list, { key: 'End' });
      expect(scrollToIndex).toHaveBeenLastCalledWith(249, { align: 'auto' });
      expect(useAppStore.getState().folderViews['/root/plain'].selectedEntryPath).toBe(
        '/root/plain/child-999',
      );
    } finally {
      css.remove();
    }
  });

  it('defaults to a flat icon grid without group headers or file sizes, preserving Git highlights', async () => {
    const repo = entry('/root/plain/my-repo', {
      kind: 'repository',
      hasChildren: true,
      git: {
        kind: 'repository',
        branch: 'main',
        detached: false,
        worktreeCount: 1,
        locked: false,
        prunable: false,
      },
    });
    const wt = entry('/root/plain/feat-wt', {
      kind: 'worktree',
      hasChildren: true,
      git: {
        kind: 'worktree',
        commonDir: '/root/plain/my-repo/.git',
        branch: 'feat/x',
        detached: false,
        worktreeCount: 0,
        locked: false,
        prunable: false,
      },
    });
    const sub = entry('/root/plain/sub', { hasChildren: true, repoCount: 2 });
    const readme = entry('/root/plain/README.md', { kind: 'file', sizeBytes: 1200 });

    const dirtyStatus: GitStatus = {
      path: repo.path,
      branch: 'main',
      detached: false,
      dirty: true,
      staged: 0,
      unstaged: 1,
      untracked: 0,
      conflicts: 0,
      ahead: 0,
      behind: 0,
    };
    ipcMock.listDir.mockResolvedValue([sub, repo, wt, readme]);
    ipcMock.getGitStatuses.mockResolvedValue([dirtyStatus]);

    const { container } = renderFolder('/root/plain');

    expect(container.querySelector('.dd-file-meta-strip')).toBeNull();
    const listbox = await screen.findByRole('listbox', { name: 'Folder contents' });
    expect(within(listbox).queryAllByRole('region')).toHaveLength(0);
    expect(listbox.querySelectorAll('.dd-folder-group-head')).toHaveLength(0);
    expect(listbox.querySelectorAll('.dd-folder-tile')).toHaveLength(4);

    expect(within(listbox).getAllByText('my-repo').length).toBeGreaterThanOrEqual(1);
    expect(within(listbox).getByText('feat-wt')).toBeInTheDocument();
    expect(within(listbox).getByText(/main/)).toBeInTheDocument();
    expect(within(listbox).getByText(/↳/)).toBeInTheDocument();
    expect(within(listbox).getByText('sub')).toBeInTheDocument();
    expect(within(listbox).getByText('2 repos')).toBeInTheDocument();
    expect(within(listbox).getByText('README.md')).toBeInTheDocument();
    expect(within(listbox).queryByText('1.2 KB')).toBeNull();

    await waitFor(() => {
      expect(within(listbox).getByLabelText('Uncommitted changes')).toBeInTheDocument();
    });

    // Switching to List view still reveals the file size column.
    fireEvent.click(screen.getByRole('button', { name: 'List view' }));
    expect(await screen.findByText('1.2 KB')).toBeInTheDocument();
  });

  it('selects and enters subfolders without changing the left tree selection or expansion', async () => {
    const sub = entry('/root/plain/sub', { hasChildren: true });
    const deep = entry('/root/plain/sub/deep', { hasChildren: false });
    const file = entry('/root/plain/sub/notes.txt', { kind: 'file', sizeBytes: 42 });

    ipcMock.listDir.mockImplementation(async (dir: string) => {
      if (dir === '/root/plain') return [sub];
      if (dir === '/root/plain/sub') return [deep, file];
      return [];
    });

    renderFolder('/root/plain');

    const subOption = await screen.findByRole('option', { name: /sub/ });
    fireEvent.click(subOption);
    expect(subOption).toHaveAttribute('data-selected', 'true');
    expect(useAppStore.getState().selectedPath).toBe('/root/plain');
    expect(useAppStore.getState().expanded).toEqual({ '/root': true });

    fireEvent.doubleClick(subOption);
    expect(await screen.findByRole('option', { name: /deep/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /notes\.txt/ })).toBeInTheDocument();
    expect(useAppStore.getState().selectedPath).toBe('/root/plain');
    expect(useAppStore.getState().expanded).toEqual({ '/root': true });

    // Double-clicking a file opens it with the default application.
    fireEvent.doubleClick(screen.getByRole('option', { name: /notes\.txt/ }));
    expect(actionsMock.openFile).toHaveBeenCalledWith('/root/plain/sub/notes.txt');

    // Back / Forward / Up / Breadcrumb navigation keeps left tree unchanged.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('option', { name: /sub/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(await screen.findByRole('option', { name: /deep/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Up' }));
    expect(await screen.findByRole('option', { name: /sub/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Workspace' }));
    expect(useAppStore.getState().folderViews['/root/plain']?.currentPath).toBe('/root');
    expect(useAppStore.getState().selectedPath).toBe('/root/plain');
  });

  it('sorts in grid view and switches cleanly to list view with persistence', async () => {
    const dirA = entry('/root/plain/alpha');
    const dirB = entry('/root/plain/zeta');
    const fileA = entry('/root/plain/a.txt', { kind: 'file', sizeBytes: 10 });
    const fileB = entry('/root/plain/z.txt', { kind: 'file', sizeBytes: 20 });
    ipcMock.listDir.mockResolvedValue([fileB, dirB, fileA, dirA]);

    const { container } = renderFolder('/root/plain');

    expect(container.querySelector('.dd-file-meta-strip')).toBeNull();
    const listbox = await screen.findByRole('listbox', { name: 'Folder contents' });
    const gridOrder = () =>
      within(listbox)
        .getAllByRole('option')
        .map((el) => el.querySelector('.dd-folder-tile-name')?.textContent);

    expect(gridOrder()).toEqual(['alpha', 'zeta', 'a.txt', 'z.txt']);

    // Reverse sort via the toolbar sort menu.
    fireEvent.click(screen.getByRole('button', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Descending' }));
    expect(gridOrder()).toEqual(['zeta', 'alpha', 'z.txt', 'a.txt']);

    // Switch to List view and verify persistence + column header sorting.
    fireEvent.click(screen.getByRole('button', { name: 'List view' }));
    expect(localStorage.getItem('dirdeck.folderViewMode')).toBe('list');
    const listListbox = await screen.findByRole('listbox', { name: 'Folder contents' });
    const listOrder = () =>
      within(listListbox)
        .getAllByRole('option')
        .map((el) => el.querySelector('.dd-row-name')?.textContent);

    expect(listOrder()).toEqual(['zeta', 'alpha', 'z.txt', 'a.txt']);
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(listOrder()).toEqual(['alpha', 'zeta', 'a.txt', 'z.txt']);
  });

  it('offers Copy name in the entry context menu', async () => {
    const file = entry('/root/plain/notes.txt', { kind: 'file' });
    ipcMock.listDir.mockResolvedValue([file]);
    renderFolder('/root/plain');

    const option = await screen.findByRole('option', { name: /notes\.txt/ });
    fireEvent.contextMenu(option);
    const item = await screen.findByRole('menuitem', { name: 'Copy name' });
    fireEvent.click(item);

    expect(actionsMock.copyName).toHaveBeenCalledWith('notes.txt');
  });

  it('resets the virtualizer scroll offset when entering another folder', async () => {
    const sub = entry('/root/plain/sub', { hasChildren: true });
    ipcMock.listDir.mockImplementation(async (dir: string) => (dir === '/root/plain' ? [sub] : []));
    renderFolder('/root/plain');

    const option = await screen.findByRole('option', { name: /sub/ });
    scrollToOffset.mockClear();
    fireEvent.doubleClick(option);

    await waitFor(() => expect(scrollToOffset).toHaveBeenCalledWith(0));
    expect(useAppStore.getState().folderViews['/root/plain']?.currentPath).toBe('/root/plain/sub');
  });

  it('shows empty state for empty folders and broken Git alert for broken entries', async () => {
    useAppStore.setState({
      nodes: {
        '/root': entry('/root', { name: 'Workspace', hasChildren: true }),
        '/root/broken': entry('/root/broken', {
          kind: 'broken',
          git: {
            kind: 'broken',
            detached: false,
            worktreeCount: 0,
            locked: false,
            prunable: false,
            brokenReason: 'missing .git target',
          },
        }),
      },
      previewTabs: { pinned: [], live: '/root/broken', active: '/root/broken' },
    });
    ipcMock.listDir.mockResolvedValue([]);

    renderFolder('/root/broken');

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Broken Git link')).toBeInTheDocument();
    expect(within(alert).getByText('missing .git target')).toBeInTheDocument();
    const emptyLabel = await screen.findByText('Empty folder');
    expect(emptyLabel).toBeInTheDocument();
    expect(emptyLabel.closest('[data-dirdeck-drop-path]')).toHaveAttribute(
      'data-dirdeck-drop-path',
      '/root/broken',
    );
  });
});

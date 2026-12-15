import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DirEntry, ScanSummary } from '@/lib/types';

const { ipcMock, scrollToIndexMock, scrollToOffsetMock } = vi.hoisted(() => ({
  ipcMock: {
    listDir: vi.fn(),
    getGitStatuses: vi.fn(),
    listOpenWithApps: vi.fn(),
  },
  scrollToIndexMock: vi.fn(),
  scrollToOffsetMock: vi.fn(),
}));

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: ipcMock };
});

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 22,
        size: 22,
      })),
    measure: () => undefined,
    scrollToIndex: scrollToIndexMock,
    scrollToOffset: scrollToOffsetMock,
  }),
}));

const { TreePanel } = await import('@/features/tree/TreePanel');
const { useAppStore } = await import('@/stores/app-store');

function entry(path: string, overrides: Partial<DirEntry> = {}): DirEntry {
  return {
    path,
    name: path.split('/').pop() ?? path,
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

function renderTree() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <TreePanel />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  ipcMock.listOpenWithApps.mockResolvedValue([]);
  ipcMock.getGitStatuses.mockResolvedValue([]);
  ipcMock.listDir.mockImplementation(async (dir: string) => {
    if (dir === '/root/a') return [entry('/root/a/b', { hasChildren: true })];
    if (dir === '/root/a/b') return [entry('/root/a/b/target', { hasChildren: false })];
    return [];
  });
  useAppStore.setState({
    roots: [{ id: 'root-1', path: '/root', name: 'Workspace', createdAt: 0, sortOrder: 0 }],
    activeRootId: 'root-1',
    scan: scanSummary('/root'),
    nodes: {
      '/root': entry('/root', { name: 'Workspace', hasChildren: true }),
      '/root/a': entry('/root/a', { hasChildren: true }),
    },
    children: { '/root': ['/root/a'] },
    expanded: { '/root': true },
    loading: {},
    statuses: {},
    search: '',
    filter: 'all',
    selectedPath: '/root/a',
    selectedPaths: ['/root/a'],
    selectionAnchor: '/root/a',
    previewTabs: { pinned: [], live: '/root/a', active: '/root/a' },
    folderViews: {},
    treeFocusRequest: null,
  });
});

describe('TreePanel locate button', () => {
  it('expands collapsed ancestors and focuses the browsed subfolder from the right panel', async () => {
    renderTree();

    const locateBtn = screen.getByRole('button', {
      name: 'Focus active item in directory tree',
    });
    expect(locateBtn).not.toHaveAttribute('data-diverged');

    act(() => {
      useAppStore.getState().browseFolderInTab('/root/a', '/root/a/b/target');
    });
    expect(locateBtn).toHaveAttribute('data-diverged', 'true');

    fireEvent.click(locateBtn);

    await waitFor(() => {
      expect(useAppStore.getState().selectedPath).toBe('/root/a/b/target');
    });
    expect(useAppStore.getState().expanded['/root/a']).toBe(true);
    expect(useAppStore.getState().expanded['/root/a/b']).toBe(true);
    expect(scrollToIndexMock).toHaveBeenCalledWith(2, { align: 'center' });
    expect(locateBtn).not.toHaveAttribute('data-diverged');
  });

  it('resets the virtualizer offset when the active root changes', async () => {
    renderTree();
    expect(scrollToOffsetMock).not.toHaveBeenCalled();

    act(() => {
      useAppStore.setState({
        scan: scanSummary('/other'),
        nodes: { '/other': entry('/other', { name: 'Other', hasChildren: true }) },
        children: {},
        expanded: { '/other': true },
        selectedPath: '/other',
        selectedPaths: ['/other'],
        selectionAnchor: '/other',
      });
    });

    await waitFor(() => expect(scrollToOffsetMock).toHaveBeenCalledWith(0));
  });

  it('focuses the child directory currently selected inside the right folder view', async () => {
    renderTree();

    act(() => {
      useAppStore.getState().browseFolderInTab('/root/a', '/root/a/b');
      useAppStore.getState().selectFolderEntryInTab('/root/a', '/root/a/b/target');
    });

    const locateBtn = screen.getByRole('button', {
      name: 'Focus active item in directory tree',
    });
    expect(locateBtn).toHaveAttribute('data-diverged', 'true');

    fireEvent.click(locateBtn);

    await waitFor(() => {
      expect(useAppStore.getState().selectedPath).toBe('/root/a/b/target');
    });
    expect(useAppStore.getState().previewTabs.active).toBe('/root/a/b/target');
    expect(scrollToIndexMock).toHaveBeenCalledWith(2, { align: 'center' });
  });
});

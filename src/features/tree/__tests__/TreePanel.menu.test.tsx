import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DirEntry, ScanSummary } from '@/lib/types';

const ipcMock = vi.hoisted(() => ({
  listOpenWithApps: vi.fn(),
  listThemes: vi.fn(),
}));

const actionsMock = vi.hoisted(() => ({
  copyName: vi.fn(),
  copyPath: vi.fn(),
}));

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: { ...actual.ipc, ...ipcMock } };
});

vi.mock('@/lib/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/actions')>();
  return { ...actual, ...actionsMock };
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
    scrollToIndex: () => undefined,
    scrollToOffset: () => undefined,
  }),
}));

const { TreePanel } = await import('@/features/tree/TreePanel');
const { useAppStore } = await import('@/stores/app-store');

function entry(path: string, kind: DirEntry['kind'], hasChildren = false): DirEntry {
  return {
    path,
    name: path.split('/').pop() ?? path,
    kind,
    isSymlink: false,
    mtimeMs: 0,
    sizeBytes: 0,
    repoCount: 0,
    worktreeCount: 0,
    hasChildren,
  };
}

const root = entry('/root', 'directory', true);
const repo = entry('/root/repo', 'repository', true);
const file = entry('/root/readme.md', 'file');

const scan: ScanSummary = {
  rootId: 'root-1',
  root,
  scanned: 3,
  repos: 1,
  worktrees: 0,
  submodules: 0,
  families: [],
  counts: {},
  issues: [],
  durationMs: 1,
  scannedAt: 0,
  watchActive: false,
};

function renderTree() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <TreePanel />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

function actionGroups(menu: HTMLElement): string[][] {
  const actions = menu.querySelector('.dd-context-menu-actions');
  const groups: string[][] = [[]];
  for (const child of Array.from(actions?.children ?? [])) {
    if (child.classList.contains('mantine-Menu-divider')) {
      groups.push([]);
    } else if (child.getAttribute('role') === 'menuitem') {
      groups.at(-1)?.push(child.textContent?.trim() ?? '');
    }
  }
  return groups.filter((group) => group.length > 0);
}

function expectNoStrayDividers(menu: HTMLElement) {
  const actions = menu.querySelector('.dd-context-menu-actions');
  const children = Array.from(actions?.children ?? []);
  const divider = (element: Element | undefined) =>
    element?.classList.contains('mantine-Menu-divider') ?? false;
  expect(divider(children[0])).toBe(false);
  expect(divider(children.at(-1))).toBe(false);
  for (let index = 1; index < children.length; index += 1) {
    expect(divider(children[index]) && divider(children[index - 1])).toBe(false);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  ipcMock.listOpenWithApps.mockResolvedValue([{ id: 'app', name: 'Editor', icon: null }]);
  ipcMock.listThemes.mockResolvedValue([]);
  useAppStore.setState({
    roots: [{ id: 'root-1', path: root.path, name: 'personal', createdAt: 0, sortOrder: 0 }],
    activeRootId: 'root-1',
    scan,
    nodes: { [root.path]: root, [repo.path]: repo, [file.path]: file },
    children: { [root.path]: [repo.path, file.path] },
    expanded: { [root.path]: true },
    loading: {},
    statuses: {},
    search: '',
    filter: 'all',
    selectedPath: repo.path,
    selectedPaths: [repo.path],
    selectionAnchor: repo.path,
    runtime: {
      appVersion: 'test',
      platform: 'macos',
      arch: 'arm64',
      dataDir: '',
      watchActive: false,
    },
  });
});

describe('TreePanel context menu', () => {
  it('groups folder actions in task order without a separate force-delete action', async () => {
    renderTree();
    fireEvent.contextMenu(screen.getByTitle(repo.path));

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('button', { name: 'Expand', hidden: true })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Refresh', hidden: true })).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole('menuitem', { hidden: true })
        .map((item) => item.textContent),
    ).toEqual([
      'New folder…',
      'Reveal in file manager',
      'Open Terminal Here',
      'Open with',
      'Rename…',
      'Copy',
      'Copy path',
      'Copy name',
      'Move to Trash…',
    ]);
    expect(within(menu).queryByText('Force delete…')).not.toBeInTheDocument();
    expect(actionGroups(menu)).toEqual([
      ['New folder…', 'Reveal in file manager'],
      ['Open Terminal Here', 'Open with'],
      ['Rename…', 'Copy', 'Copy path', 'Copy name'],
      ['Move to Trash…'],
    ]);
    expectNoStrayDividers(menu);
  });

  it('starts a file menu with reveal and includes ordinary delete', async () => {
    renderTree();
    fireEvent.contextMenu(screen.getByTitle(file.path));

    const menu = await screen.findByRole('menu');
    expect(
      within(menu).queryByRole('button', { name: 'Expand', hidden: true }),
    ).not.toBeInTheDocument();
    expect(
      within(menu).queryByRole('button', { name: 'Refresh', hidden: true }),
    ).not.toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole('menuitem', { hidden: true })
        .map((item) => item.textContent),
    ).toEqual([
      'Reveal in file manager',
      'Open Terminal in Parent Folder',
      'Open with',
      'Rename…',
      'Copy',
      'Copy path',
      'Copy name',
      'Move to Trash…',
    ]);
    expect(actionGroups(menu)).toEqual([
      ['Reveal in file manager'],
      ['Open Terminal in Parent Folder', 'Open with'],
      ['Rename…', 'Copy', 'Copy path', 'Copy name'],
      ['Move to Trash…'],
    ]);
    expectNoStrayDividers(menu);
  });

  it('keeps batch delete separate from copying selected paths', async () => {
    useAppStore.setState({ selectedPaths: [repo.path, file.path] });
    renderTree();
    fireEvent.contextMenu(screen.getByTitle(repo.path));

    const menu = await screen.findByRole('menu');
    expect(actionGroups(menu)).toEqual([
      ['Reveal in file manager'],
      ['Open Terminal Here', 'Open with'],
      ['Copy paths', 'Copy names'],
      ['Remove 2 selected…'],
    ]);
    expectNoStrayDividers(menu);

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Copy names', hidden: true }));
    expect(actionsMock.copyName).toHaveBeenCalledWith('repo\nreadme.md');
  });

  it('does not leave an empty deletion group for the registered root', async () => {
    renderTree();
    fireEvent.contextMenu(document.querySelector('.dd-tree-root-trigger')!);

    const menu = await screen.findByRole('menu');
    expect(actionGroups(menu)).toEqual([
      ['New folder…', 'Reveal in file manager'],
      ['Open Terminal Here', 'Open with'],
      ['Copy path', 'Copy name'],
    ]);
    expectNoStrayDividers(menu);
  });
});

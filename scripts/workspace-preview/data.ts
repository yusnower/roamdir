import type {
  DirEntry,
  GitStatus,
  Preferences,
  RepoFamily,
  Root,
  ScanSummary,
} from '../../src/lib/types';
export const root: Root = {
  id: 'preview',
  path: '/workspace',
  name: 'Workspace',
  createdAt: 0,
  sortOrder: 0,
};
const options = new URLSearchParams(window.location.search);
export const prefs: Preferences = {
  uiTheme: 'dark-modern',
  codeTheme: 'dark-plus',
  uiFontSize: Number(options.get('uiSize')) || 13,
  codeFontSize: 13,
  density: 'compact',
  ignoreNames: [],
  ignoreGlobs: [],
  ignoreSystemNames: [],
  watchEnabled: true,
  refreshIntervalSec: 60,
  showHidden: true,
  scanDepth: 3,
  customOpenWithApps: [],
  hiddenOpenWithApps: [],
  openWithCommandOverrides: [],
};
export const nodes: Record<string, DirEntry> = {};
export const children: Record<string, string[]> = {};
export function add(path: string, kind: DirEntry['kind'] = 'directory', branch?: string) {
  const node: DirEntry = {
    path,
    name: path.split('/').pop()!,
    kind,
    mtimeMs: Date.now(),
    sizeBytes: 320,
    isSymlink: false,
    repoCount: 0,
    worktreeCount: 0,
    hasChildren: false,
  };
  if (kind === 'repository' || kind === 'worktree')
    node.git = {
      kind,
      branch: branch ?? 'main',
      commonDir: '/workspace/projects/roamdir/.git',
      head: '8b4e2137a0ca',
      detached: false,
      worktreeCount: 2,
      locked: false,
      prunable: false,
    };
  nodes[path] = node;
  const parent = path.slice(0, path.lastIndexOf('/'));
  if (nodes[parent]) {
    (children[parent] ??= []).push(path);
    nodes[parent].hasChildren = true;
  }
  return node;
}
add('/workspace');
add('/workspace/projects');
add('/workspace/projects/roamdir', 'repository');
add('/workspace/projects/roamdir/.github');
add('/workspace/projects/roamdir/docs');
add('/workspace/projects/roamdir/docs/ARCHITECTURE.md', 'file');
add('/workspace/projects/roamdir/src');
for (const name of ['app', 'components', 'features', 'lib', 'stores', 'styles', 'themes'])
  add(`/workspace/projects/roamdir/src/${name}`);
add('/workspace/projects/roamdir/src/app/App.tsx', 'file');
add('/workspace/projects/roamdir/src/main.tsx', 'file');
add('/workspace/projects/roamdir/src-tauri');
for (const name of ['README.md', 'package.json', 'tsconfig.json', 'vite.config.ts'])
  add(`/workspace/projects/roamdir/${name}`, 'file');
add('/workspace/projects/atlas', 'repository', 'main');
add('/workspace/projects/notes', 'repository', 'main');
add('/workspace/worktrees');
add('/workspace/worktrees/roamdir-layout', 'worktree', 'feat/workspace-layout');
add('/workspace/worktrees/roamdir-terminal', 'worktree', 'fix/terminal-performance');
add('/workspace/references');
add('/workspace/references/directory-conventions.md', 'file');
add('/workspace/references/worktree-workflow.md', 'file');
export const stressEntries = Math.min(50000, Math.max(0, Number(options.get('entries')) || 0));
if (stressEntries) {
  add('/workspace/archive');
  for (let index = 0; index < stressEntries; index += 1)
    add(`/workspace/archive/project-${String(index).padStart(5, '0')}`);
}
export const statuses: Record<string, GitStatus> = {};
for (const node of Object.values(nodes)) {
  if (!node.git) continue;
  statuses[node.path] = {
    path: node.path,
    branch: node.git.branch,
    head: node.git.head,
    upstream: `origin/${node.git.branch}`,
    detached: false,
    dirty: node.name === 'roamdir',
    staged: 0,
    unstaged: node.name === 'roamdir' ? 3 : 0,
    untracked: 0,
    conflicts: 0,
    ahead: 0,
    behind: 0,
  };
}
export const family: RepoFamily = {
  commonDir: '/workspace/projects/roamdir/.git',
  mainWorktreePath: '/workspace/projects/roamdir',
  bare: false,
  remoteUrl: 'https://example.com/roamdir.git',
  lastScannedAt: Date.now() / 1000,
  worktrees: Object.values(nodes)
    .filter((node) => node.git && !['atlas', 'notes'].includes(node.name))
    .map((node) => ({
      path: node.path,
      gitDir: node.git!.commonDir!,
      branch: node.git!.branch,
      head: node.git!.head,
      detached: false,
      isMain: node.kind === 'repository',
      locked: false,
      prunable: false,
      external: false,
    })),
};
export const scan: ScanSummary = {
  rootId: root.id,
  root: nodes[root.path],
  scanned: Object.keys(nodes).length,
  repos: 3,
  worktrees: 2,
  submodules: 0,
  families: [family],
  counts: {},
  issues: [],
  durationMs: 42,
  scannedAt: Date.now() / 1000,
  watchActive: true,
};
export const selectedPath = '/workspace/projects/roamdir';

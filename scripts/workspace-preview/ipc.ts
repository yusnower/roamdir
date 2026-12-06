import { ipc as nativeIpc } from '../../src/lib/ipc';
import { children, family, nodes, prefs, root, scan, statuses } from './data';
import { emitPreview } from './events';
export { errorMessage, normalizeError } from '../../src/lib/ipc';
const themeFiles = import.meta.glob('../../src-tauri/themes/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const sessions = new Map<string, { cwd: string; input: string }>();
function output(id: string, text: string) {
  emitPreview('terminal://output', { id, data: btoa(unescape(encodeURIComponent(text))) });
}
export const ipc: typeof nativeIpc = {
  ...nativeIpc,
  listRoots: async () => [root],
  getPreferences: async () => prefs,
  setPreferences: async (next) => next,
  getRuntimeInfo: async () => ({
    appVersion: '0.1.0',
    gitVersion: '2.54.0',
    platform: 'macos',
    arch: 'aarch64',
    dataDir: '/preview',
    watchActive: true,
  }),
  touchRoot: async () => {},
  scanRoot: async () => scan,
  listDir: async (path) => (children[path] ?? []).map((child) => nodes[child]),
  getGitStatuses: async (paths) => paths.map((path) => statuses[path]).filter(Boolean),
  listThemes: async () =>
    ['dark-modern', 'dark-plus', 'light-modern', 'light-plus'].map((id) => ({
      id,
      name: id,
      file: `${id.replace('-', '_')}.json`,
      origin: 'shipped',
      themeType: 'color',
    })),
  readThemeFile: async (file) => themeFiles[`../../src-tauri/themes/${file}`] ?? null,
  themesDirectory: async () => '/preview/themes',
  listOperations: async () => [],
  listEditors: async () => [],
  listOpenWithApps: async () => [],
  getRepoDetail: async (path) => ({
    path,
    name: nodes[path]?.name ?? 'Repository',
    kind: nodes[path]?.kind ?? 'repository',
    git: nodes[path]?.git,
    status: statuses[path],
    family,
    recentCommits: [
      {
        hash: '8b4e2137a0ca',
        shortHash: '8b4e213',
        author: 'RoamDir',
        email: 'dev@example.com',
        timestamp: Date.now() / 1000 - 3600,
        subject: 'Refine workspace layout and terminal lifecycle',
      },
    ],
  }),
  getGitChanges: async (path) => ({
    path,
    branch: 'main',
    ahead: 0,
    behind: 0,
    files: [],
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflicts: 0,
  }),
  getGitLog: async () => [
    {
      hash: '8b4e2137a0ca',
      shortHash: '8b4e213',
      parents: [],
      refs: [{ name: 'main', kind: 'head' }],
      author: 'RoamDir',
      email: 'dev@example.com',
      timestamp: Date.now() / 1000 - 3600,
      subject: 'Refine workspace layout and terminal lifecycle',
    },
  ],
  getGitCommit: async (_path, hash) => ({
    commit: {
      hash,
      shortHash: hash.slice(0, 7),
      parents: [],
      refs: [],
      author: 'RoamDir',
      email: 'dev@example.com',
      timestamp: Date.now() / 1000 - 3600,
      subject: 'Refine workspace layout and terminal lifecycle',
    },
    body: 'Use a stable workspace and keep terminal sessions alive while hidden.',
    files: [
      { path: 'src/app/Workspace.tsx', status: 'M', additions: 2, deletions: 1, binary: false },
    ],
    isMerge: false,
  }),
  getGitDiff: async (path, scope) => ({
    path,
    scope,
    file: 'src/app/Workspace.tsx',
    patch:
      'diff --git a/src/app/Workspace.tsx b/src/app/Workspace.tsx\n--- a/src/app/Workspace.tsx\n+++ b/src/app/Workspace.tsx\n@@ -1 +1,2 @@\n-const layout = "fixed";\n+const layout = "flexible";\n+const preserveSessions = true;\n',
    binary: false,
    truncated: false,
  }),
  getGitStashes: async () => [],
  getGitRefs: async () => ({ local: [], remote: [], tags: [], current: 'main', detached: false }),
  readFilePreview: async (path) =>
    ({
      path,
      name: nodes[path]?.name,
      content:
        '# Workspace conventions\n\nA place for projects, worktrees, and references.\n\n- Keep each task in its own worktree.\n- Give directories a clear purpose.\n- Keep active work easy to find.\n',
      sizeBytes: 200,
      truncated: false,
      binary: false,
    }) as Awaited<ReturnType<typeof nativeIpc.readFilePreview>>,
  openTerminal: async (id, cwd) => {
    sessions.set(id, { cwd, input: '' });
    output(id, '\x1b[90mRoamDir UI preview · commands are not executed.\x1b[0m\r\n\r\n');
    output(id, `\x1b[36m${cwd}\x1b[0m \x1b[90m(main)\x1b[0m\r\n\x1b[32m❯\x1b[0m `);
  },
  writeTerminal: async (id, data) => {
    const session = sessions.get(id);
    if (!session) return;
    for (const character of data) {
      if (character === '\r') {
        output(
          id,
          '\r\n\x1b[90mPreview input received. Use the desktop app for a real shell.\x1b[0m\r\n❯ ',
        );
        session.input = '';
      } else if (character === '\x7f') {
        session.input = session.input.slice(0, -1);
        output(id, '\b \b');
      } else {
        session.input += character;
        output(id, character);
      }
    }
  },
  resizeTerminal: async () => {},
  ackTerminal: async () => {},
  closeTerminal: async (id) => {
    sessions.delete(id);
  },
};

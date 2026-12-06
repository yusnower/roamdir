import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { I18nProvider, isLocale, LOCALE_STORAGE_KEY } from '@/lib/i18n';
import { useAppStore } from '@/stores/app-store';
import { children, nodes, prefs, root, scan, selectedPath, statuses, stressEntries } from './data';
import '@/styles/global.css';
const locale = new URLSearchParams(window.location.search).get('locale');
if (isLocale(locale)) localStorage.setItem(LOCALE_STORAGE_KEY, locale!);
useAppStore.setState({
  view: 'directory',
  terminalOpen: new URLSearchParams(window.location.search).has('terminal'),
  roots: [root],
  activeRootId: root.id,
  prefs,
  scan,
  nodes,
  children,
  statuses,
  selectedPath,
  selectedPaths: [selectedPath],
  selectionAnchor: selectedPath,
  expanded: {
    '/workspace': true,
    '/workspace/archive': Boolean(stressEntries),
    '/workspace/projects': true,
    [selectedPath]: true,
    [`${selectedPath}/src`]: true,
    '/workspace/worktrees': true,
    '/workspace/references': true,
  },
  previewTabs: { pinned: [], live: selectedPath, active: selectedPath },
  runtime: {
    appVersion: '0.1.0',
    gitVersion: '2.54.0',
    platform: 'macos',
    arch: 'aarch64',
    dataDir: '/preview',
    watchActive: true,
  },
  bootstrapped: true,
  bootstrap: async () => {},
});
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>,
);

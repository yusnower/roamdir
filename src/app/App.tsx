import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Center, Group, Loader, MantineProvider, Text } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { ModalsProvider } from '@mantine/modals';
import { Spotlight, spotlight, type SpotlightActionData } from '@mantine/spotlight';
import { useHotkeys } from '@mantine/hooks';
import { useMantineColorScheme } from '@mantine/core';
import {
  IconCommand,
  IconCopy,
  IconFolderOpen,
  IconFolders,
  IconGitBranch,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconLayoutSidebarRight,
} from '@tabler/icons-react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { buildCssVariablesResolver, buildTheme } from './theme';
import { useAppStore } from '@/stores/app-store';
import type { FsChangedEvent } from '@/lib/types';
import { ipc } from '@/lib/ipc';
import { modKeyLabel } from '@/lib/format';
import { dirname, isPathInside } from '@/lib/paths';
import { copyPath, openInTerminal, pickAndAddRoot, revealPath } from '@/lib/actions';
import {
  IS_WINDOWS,
  codeFontSizePx,
  codeLineHeight,
  diffLineHeight,
  uiScaleFromSize,
} from '@/lib/fonts';
import { useI18n, type MessageId } from '@/lib/i18n';
import { applyCodeTheme, applyUiTheme } from '@/themes/apply';
import { refreshThemes, useCodeTheme, useUiTheme } from '@/themes';
import { AppHeader } from '@/components/AppHeader';
import { StatusBar } from '@/components/StatusBar';
import { EmptyState } from '@/components/EmptyState';
import { TerminalIcon } from '@/components/TerminalIcon';
import { Workspace } from './Workspace';
import { FileDragController } from '@/features/tree/file-drag';
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 3000,
    },
  },
});

const messages = {
  commandsGroup: 'app.commandsGroup',
  selectedGroup: 'app.selectedGroup',
  repositoriesGroup: 'app.repositoriesGroup',
  addRootCommand: 'app.addRootCommand',
  addRootDescription: 'app.addRootDescription',
  rescanCommand: 'app.rescanCommand',
  lastScan: 'app.lastScan',
  noScanYet: 'app.noScanYet',
  toggleDetailsCommand: 'app.toggleDetailsCommand',
  toggleTerminalCommand: 'app.toggleTerminalCommand',
  terminalDescription: 'app.terminalDescription',
  addRootFirst: 'app.addRootFirst',
  openSettingsCommand: 'app.openSettingsCommand',
  revealSelected: 'app.revealSelected',
  terminalSelected: 'app.terminalSelected',
  systemTerminalSelected: 'app.systemTerminalSelected',
  copySelectedPath: 'app.copySelectedPath',
  loadingDirDeck: 'app.loadingDirDeck',
  emptyTitle: 'app.emptyTitle',
  emptyDescription: 'app.emptyDescription',
  addRootAction: 'app.addRootAction',
  commandPaletteHint: 'app.commandPaletteHint',
  spotlightEmpty: 'app.spotlightEmpty',
  spotlightPlaceholder: 'app.spotlightPlaceholder',
} satisfies Record<string, MessageId>;

function SettingsSurface() {
  const open = useAppStore((state) => state.settingsOpen);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted || open ? (
    <Suspense fallback={null}>
      <SettingsPage />
    </Suspense>
  ) : null;
}

function AppView() {
  const bootstrapped = useAppStore((state) => state.bootstrapped);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const roots = useAppStore((state) => state.roots);
  const activeRootId = useAppStore((state) => state.activeRootId);
  const prefs = useAppStore((state) => state.prefs);
  const scan = useAppStore((state) => state.scan);
  const selectedPath = useAppStore((state) => state.selectedPath);
  const nodes = useAppStore((state) => state.nodes);
  const scanActive = useAppStore((state) => state.scanActive);
  const selectPath = useAppStore((state) => state.selectPath);
  const openSettings = useAppStore((state) => state.openSettings);
  const toggleDetail = useAppStore((state) => state.toggleDetail);
  const toggleTerminal = useAppStore((state) => state.toggleTerminal);
  const openTerminalAt = useAppStore((state) => state.openTerminalAt);

  const { setColorScheme } = useMantineColorScheme();
  const { locale, t } = useI18n();
  const queryClientInstance = useQueryClient();
  const bootstrappedRef = useRef(false);
  const uiTheme = useUiTheme();

  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    void bootstrap();
  }, [bootstrap]);

  // The interface theme carries the colours of the window, and with them the
  // scheme: a theme is either a light one or a dark one, so there is nothing
  // to choose and nothing to contradict.
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  useEffect(() => {
    setColorScheme(uiTheme.type);
  }, [uiTheme.type, setColorScheme]);

  // The native title bar follows the same scheme as the interface theme, so the
  // window chrome does not keep the system or wallpaper colour next to the app.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => {
        if (cancelled) return undefined;
        return getCurrentWindow().setTheme(uiTheme.type);
      })
      .catch((error) => console.warn('the window theme is unavailable', error));
    return () => {
      cancelled = true;
    };
  }, [uiTheme.type]);

  // Coalesce watcher bursts with bounded latency, even during continuous writes.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    let disposed = false;
    const pendingPaths = new Set<string>();
    let pendingRootId: string | null = null;

    void (async () => {
      try {
        const stop = await listen<FsChangedEvent>('fs://changed', (event) => {
          if (disposed) return;
          const state = useAppStore.getState();
          if (state.activeRootId !== event.payload.rootId) return;
          const rootId = event.payload.rootId;
          if (pendingRootId !== rootId) {
            pendingPaths.clear();
            window.clearTimeout(timer);
            timer = undefined;
            pendingRootId = rootId;
          }
          for (const path of event.payload.paths) pendingPaths.add(path);
          if (timer !== undefined) return;
          timer = window.setTimeout(() => {
            timer = undefined;
            const changed = [...pendingPaths];
            pendingPaths.clear();
            const current = useAppStore.getState();
            if (current.activeRootId !== rootId) return;
            const structural = changed.some((path) => /(^|[\\/])\.git([\\/]|$)/.test(path));
            const selected = current.previewTabs.active ?? current.selectedPath;
            const selectedAffected =
              selected &&
              changed.some((path) => isPathInside(path, selected) || isPathInside(selected, path));
            const kind = selected ? current.nodes[selected]?.kind : undefined;
            void current.refreshFromFs(changed).then(() => {
              if (useAppStore.getState().activeRootId !== rootId) return;
              if (structural) {
                void queryClientInstance.invalidateQueries({ queryKey: ['repoDetail'] });
                void queryClientInstance.invalidateQueries({ queryKey: ['git'] });
              } else if (selectedAffected) {
                void queryClientInstance.invalidateQueries({ queryKey: ['repoDetail', selected] });
                // Ordinary worktree edits can change the file list. History,
                // refs and stashes only need the Git metadata events above.
                const queryKey =
                  kind && kind !== 'bare' ? ['git', selected, 'changes'] : ['git', selected];
                void queryClientInstance.invalidateQueries({ queryKey });
              }
              if (selectedAffected) {
                for (const key of ['gitCommit', 'gitDiff', 'preview', 'worktreePreflight']) {
                  void queryClientInstance.invalidateQueries({ queryKey: [key] });
                }
              }
            });
          }, 400);
        });
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      } catch (error) {
        console.warn('fs://changed listener unavailable', error);
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
      window.clearTimeout(timer);
    };
  }, [queryClientInstance]);

  // Light periodic reconciliation of visible/expanded directories. This is
  // not a global scan; it is a safety net for filesystems where FSEvents can
  // miss an event.
  useEffect(() => {
    if (!activeRootId) return;
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      void useAppStore.getState().reloadExpanded();
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [activeRootId]);

  // Periodic status polling. Keep it out of the way while the window is
  // hidden, and refresh a small rotating batch instead of every repository.
  useEffect(() => {
    if (!activeRootId) return;
    const seconds = Math.max(5, prefs?.refreshIntervalSec ?? 20);
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      const state = useAppStore.getState();
      void state.refreshStatuses();
      if (!state.scan?.watchActive) {
        void state.reloadExpanded();
      }
    }, seconds * 1000);
    return () => window.clearInterval(interval);
  }, [activeRootId, prefs?.refreshIntervalSec]);

  // Catch up after the window becomes visible or focused again. Events are
  // intentionally cheap while hidden, and a suspended webview may miss
  // FSEvents entirely. Reconcile every loaded expanded directory as a safety
  // net; the operation is bounded and does not reset the tree.
  useEffect(() => {
    let lastReconcile = 0;
    const reconcile = (refreshMetadata: boolean) => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - lastReconcile < 1500) return;
      lastReconcile = now;
      const state = useAppStore.getState();
      void state.reloadExpanded().then(() => {
        void state.refreshStatuses();
        if (refreshMetadata) void state.scanMetadataInPlace();
        void queryClientInstance.invalidateQueries({ queryKey: ['repoDetail'] });
        void queryClientInstance.invalidateQueries({ queryKey: ['git'] });
        void queryClientInstance.invalidateQueries({ queryKey: ['preview'] });
      });
    };
    const onVisibility = () => reconcile(true);
    const onFocus = () => reconcile(false);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [queryClientInstance]);

  useHotkeys(
    [
      ['mod+K', () => spotlight.open()],
      ['mod+R', () => void scanActive()],
      ['mod+,', () => openSettings()],
      ['mod+B', () => toggleDetail()],
      [
        'mod+J',
        () => {
          if (activeRootId) toggleTerminal();
        },
      ],
    ],
    [],
  );

  const actions = useMemo<SpotlightActionData[]>(() => {
    const commands: SpotlightActionData[] = [
      {
        id: 'add-root',
        group: t(messages.commandsGroup),
        label: t(messages.addRootCommand),
        description: t(messages.addRootDescription),
        leftSection: <IconPlus size={15} />,
        onClick: () => void pickAndAddRoot(),
      },
      {
        id: 'rescan',
        group: t(messages.commandsGroup),
        label: t(messages.rescanCommand),
        description: scan
          ? t(messages.lastScan, { count: scan.scanned.toLocaleString(locale) })
          : t(messages.noScanYet),
        leftSection: <IconRefresh size={15} />,
        onClick: () => void scanActive(),
      },
      {
        id: 'toggle-detail',
        group: t(messages.commandsGroup),
        label: t(messages.toggleDetailsCommand),
        leftSection: <IconLayoutSidebarRight size={15} />,
        onClick: () => void toggleDetail(),
      },
      {
        id: 'toggle-terminal',
        group: t(messages.commandsGroup),
        label: t(messages.toggleTerminalCommand),
        description: activeRootId ? t(messages.terminalDescription) : t(messages.addRootFirst),
        leftSection: <TerminalIcon size={15} />,
        onClick: () => {
          if (activeRootId) toggleTerminal();
        },
      },
      {
        id: 'settings',
        group: t(messages.commandsGroup),
        label: t(messages.openSettingsCommand),
        leftSection: <IconSettings size={15} />,
        onClick: () => openSettings(),
      },
    ];

    if (selectedPath) {
      commands.push(
        {
          id: 'reveal-selected',
          group: t(messages.selectedGroup),
          label: t(messages.revealSelected),
          description: selectedPath,
          leftSection: <IconFolderOpen size={15} />,
          onClick: () => void revealPath(selectedPath),
        },
        {
          id: 'terminal-selected',
          group: t(messages.selectedGroup),
          label: t(messages.terminalSelected),
          description: selectedPath,
          leftSection: <TerminalIcon size={15} />,
          onClick: () => {
            const node = nodes[selectedPath];
            openTerminalAt(node?.kind === 'file' ? dirname(selectedPath) : selectedPath);
          },
        },
        {
          id: 'system-terminal-selected',
          group: t(messages.selectedGroup),
          label: t(messages.systemTerminalSelected),
          description: selectedPath,
          leftSection: <TerminalIcon size={15} />,
          onClick: () => void openInTerminal(selectedPath),
        },
        {
          id: 'copy-selected',
          group: t(messages.selectedGroup),
          label: t(messages.copySelectedPath),
          description: selectedPath,
          leftSection: <IconCopy size={15} />,
          onClick: () => void copyPath(selectedPath),
        },
      );
    }

    const repositories: SpotlightActionData[] = Object.values(nodes)
      .filter((node) => node.kind !== 'directory' && node.kind !== 'broken' && node.kind !== 'file')
      .slice(0, 80)
      .map((node) => ({
        id: `node-${node.path}`,
        group: t(messages.repositoriesGroup),
        label: node.name,
        description: node.path,
        leftSection: <IconGitBranch size={15} />,
        onClick: () => selectPath(node.path),
      }));

    return [...commands, ...repositories];
  }, [
    nodes,
    scan,
    selectedPath,
    toggleDetail,
    openSettings,
    scanActive,
    selectPath,
    activeRootId,
    toggleTerminal,
    openTerminalAt,
    locale,
    t,
  ]);

  const content = (() => {
    if (!bootstrapped) {
      return (
        <Center h="100%">
          <Group gap="sm">
            <Loader size="sm" color="indigo" />
            <Text size="sm" c="dimmed">
              {t(messages.loadingDirDeck)}
            </Text>
          </Group>
        </Center>
      );
    }

    if (roots.length === 0) {
      return (
        <EmptyState
          icon={<IconFolders size={26} />}
          title={t(messages.emptyTitle)}
          description={t(messages.emptyDescription)}
          action={{
            label: t(messages.addRootAction),
            onClick: () => void pickAndAddRoot(),
            icon: <IconPlus size={14} />,
          }}
          secondary={
            <Text size="10.5px" c="dimmed" mt={2}>
              {t(messages.commandPaletteHint, { mod: modKeyLabel() })}
            </Text>
          }
        />
      );
    }

    if (!activeRootId) {
      return (
        <Center h="100%">
          <Loader size="sm" color="indigo" />
        </Center>
      );
    }

    return <Workspace />;
  })();

  return (
    <>
      <div className="dd-app-shell">
        <header>
          <AppHeader onOpenSpotlight={() => spotlight.open()} />
        </header>
        <main className="dd-app-main">{content}</main>
        <footer>
          <StatusBar />
        </footer>
      </div>

      <SettingsSurface />

      <Spotlight
        actions={actions}
        nothingFound={t(messages.spotlightEmpty)}
        highlightQuery
        limit={14}
        searchProps={{
          placeholder: t(messages.spotlightPlaceholder),
          leftSection: <IconCommand size={15} />,
        }}
      />
    </>
  );
}

export function App() {
  const { t } = useI18n();
  const uiFont = useAppStore((state) => state.prefs?.uiFont);
  const monoFont = useAppStore((state) => state.prefs?.monoFont);
  const uiFontSize = useAppStore((state) => state.prefs?.uiFontSize);
  const codeFontSize = useAppStore((state) => state.prefs?.codeFontSize);
  const uiTheme = useUiTheme();
  const codeTheme = useCodeTheme();
  const theme = useMemo(
    () => buildTheme({ uiFont, monoFont, uiTheme }),
    [uiFont, monoFont, uiTheme],
  );
  const cssVariablesResolver = useMemo(() => buildCssVariablesResolver(), []);

  useEffect(() => {
    if (!isTauri()) return;
    void ipc.setTrayLabels(t('native.show'), t('native.quit')).catch((error: unknown) => {
      console.warn('Could not update tray labels', error);
    });
  }, [t]);

  // The interface size zooms the whole window, so the text, the icons and
  // the spacing grow together. The scale is a variable, so the stylesheet can
  // compensate for the zoom where it has to.
  useEffect(() => {
    document.documentElement.toggleAttribute('data-windows', IS_WINDOWS);
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--dd-ui-scale',
      String(uiScaleFromSize(uiFontSize)),
    );
  }, [uiFontSize]);

  // The size of the code is a size of its own: the code is read for hours.
  // The window is zoomed by the interface scale, so the size is divided by
  // it, and what the reader sees is the size they picked.
  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty(
      '--dd-code-font-size',
      `${codeFontSizePx(codeFontSize, uiFontSize).toFixed(2)}px`,
    );
    style.setProperty('--dd-code-line-height', `${codeLineHeight(codeFontSize, uiFontSize)}px`);
    style.setProperty('--dd-diff-line-height', `${diffLineHeight(codeFontSize, uiFontSize)}px`);
  }, [codeFontSize, uiFontSize]);

  // The code view is painted with the colours of the code theme, which are
  // independent of the colours of the window.
  useEffect(() => {
    applyCodeTheme(codeTheme);
  }, [codeTheme]);

  // A theme that is added to the themes folder of the app shows up without
  // being asked for.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void (async () => {
      try {
        const stop = await listen('themes://changed', () => {
          void refreshThemes();
        });
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      } catch (error) {
        console.warn('the theme watcher is unavailable', error);
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return (
    <MantineProvider
      theme={theme}
      defaultColorScheme="auto"
      cssVariablesResolver={cssVariablesResolver}
    >
      <Notifications position="bottom-right" limit={4} />
      <ModalsProvider modalProps={{ closeButtonProps: { 'aria-label': t('common.close') } }}>
        <QueryClientProvider client={queryClient}>
          <FileDragController />
          <AppView />
        </QueryClientProvider>
      </ModalsProvider>
    </MantineProvider>
  );
}

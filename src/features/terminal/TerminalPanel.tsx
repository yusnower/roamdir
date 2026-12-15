import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
} from 'react';
import { ActionIcon, Alert, Group, Loader, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconPlus, IconX } from '@tabler/icons-react';
import { listen } from '@tauri-apps/api/event';
import { useAppStore } from '@/stores/app-store';
import { useI18n } from '@/lib/i18n';
import { errorMessage } from '@/lib/ipc';
import { dirname } from '@/lib/paths';
import type { TerminalExitEvent, TerminalOutputEvent } from '@/lib/types';
import { codeViewerScope } from '@/lib/viewer-theme';
import { TerminalIcon } from '@/components/TerminalIcon';
import { TerminalView, type RegisterTerminal, type TerminalHandlers } from './TerminalView';
import {
  EMPTY_TERMINAL_WORKSPACE,
  MAX_TERMINAL_TABS,
  newTerminalId,
  terminalWorkspaceReducer,
  type TerminalAction,
  type TerminalTab,
} from './terminal-workspace';

const messages = {
  sessionsLabel: 'terminalPanel.sessionsLabel',
  closeTab: 'terminalPanel.closeTab',
  stateFailed: 'terminalPanel.stateFailed',
  stateExited: 'terminalPanel.stateExited',
  newTerminal: 'terminalPanel.newTerminal',
  eventsUnavailable: 'terminalPanel.eventsUnavailable',
  preparing: 'terminalPanel.preparing',
  preparingEllipsis: 'terminalPanel.preparingEllipsis',
  selectFolderFirst: 'terminalPanel.selectFolderFirst',
  tabLimitReached: 'terminalPanel.tabLimitReached',
  newInCurrentFolder: 'terminalPanel.newInCurrentFolder',
  noDirectorySelected: 'terminalPanel.noDirectorySelected',
  hidePanel: 'terminalPanel.hidePanel',
  openTerminalHint: 'terminalPanel.openTerminalHint',
  addRootHint: 'terminalPanel.addRootHint',
} as const;

/**
 * One mounted terminal session, isolated from the tab strip renders.
 *
 * The reducer only replaces the tab object that changed, and `dispatch` is
 * stable, so a memoized view re-renders solely when its own `active` flag or
 * tab entry changes. Without this boundary every workspace and tree update
 * would reconcile every hidden xterm view along with the strip.
 */
const TerminalTabView = memo(function TerminalTabView({
  tab,
  active,
  register,
  dispatch,
}: {
  tab: TerminalTab;
  active: boolean;
  register: RegisterTerminal;
  dispatch: Dispatch<TerminalAction>;
}) {
  const onFailed = useCallback(
    () => dispatch({ type: 'mark', id: tab.id, state: 'failed' }),
    [dispatch, tab.id],
  );
  const onExited = useCallback(
    () => dispatch({ type: 'mark', id: tab.id, state: 'exited' }),
    [dispatch, tab.id],
  );
  const onTitleChange = useCallback(
    (title: string) => dispatch({ type: 'title', id: tab.id, title }),
    [dispatch, tab.id],
  );
  return (
    <TerminalView
      id={tab.id}
      cwd={tab.cwd}
      active={active}
      register={register}
      onFailed={onFailed}
      onExited={onExited}
      onTitleChange={onTitleChange}
    />
  );
});

/**
 * The terminal panel inside the right-hand extension area.
 *
 * All tabs share one pair of Tauri event listeners; output is routed by the
 * session id. Hidden tabs stay mounted so their xterm scrollback survives a
 * tab switch, while only the active tab owns the keyboard focus.
 */
export function TerminalPanel({ visible = true }: { visible?: boolean }) {
  const selectedPath = useAppStore((state) => state.selectedPath);
  // Subscribe to the selected entry only, not the whole tree: the nodes map
  // is rebuilt on every directory reload and watcher batch, which would
  // otherwise re-render the panel (and every mounted terminal) each time.
  const selectedKind = useAppStore((state) =>
    state.selectedPath ? state.nodes[state.selectedPath]?.kind : undefined,
  );
  const roots = useAppStore((state) => state.roots);
  const activeRootId = useAppStore((state) => state.activeRootId);
  const setTerminalOpen = useAppStore((state) => state.setTerminalOpen);
  const terminalRequest = useAppStore((state) => state.terminalRequest);
  const clearTerminalRequest = useAppStore((state) => state.clearTerminalRequest);

  const [workspace, dispatch] = useReducer(terminalWorkspaceReducer, EMPTY_TERMINAL_WORKSPACE);
  const [eventsReady, setEventsReady] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const { t } = useI18n();

  const handlersRef = useRef(new Map<string, TerminalHandlers>());
  const initialisedRef = useRef(false);

  const currentCwd = useMemo(() => {
    if (selectedPath) {
      return selectedKind === 'file' ? dirname(selectedPath) : selectedPath;
    }
    const root = roots.find((candidate) => candidate.id === activeRootId);
    return root?.path ?? null;
  }, [activeRootId, roots, selectedKind, selectedPath]);

  const addTab = useCallback((cwd: string) => {
    dispatch({ type: 'add', id: newTerminalId(), cwd });
  }, []);

  // A context-menu request ("Open in integrated terminal") starts a tab in
  // the requested folder, even if the panel already has other tabs.
  useEffect(() => {
    if (!terminalRequest) return;
    initialisedRef.current = true;
    addTab(terminalRequest.cwd);
    clearTerminalRequest();
  }, [addTab, clearTerminalRequest, terminalRequest]);

  // Opening the panel for the first time (or after a root becomes available)
  // starts one shell in the current directory. A pending request owns the
  // first tab instead.
  useEffect(() => {
    if (initialisedRef.current || !visible || !currentCwd || terminalRequest) return;
    initialisedRef.current = true;
    addTab(currentCwd);
  }, [addTab, currentCwd, terminalRequest, visible]);

  const register = useCallback<RegisterTerminal>((id, handlers) => {
    handlersRef.current.set(id, handlers);
    return () => {
      handlersRef.current.delete(id);
    };
  }, []);

  // One listener pair for every tab. The pty emits base64 chunks because a
  // JSON string cannot safely split a multi-byte character across reads.
  useEffect(() => {
    let disposed = false;
    const stops: Array<() => void> = [];
    void (async () => {
      try {
        const stopOutput = await listen<TerminalOutputEvent>('terminal://output', (event) => {
          const { id, data } = event.payload;
          handlersRef.current.get(id)?.output(data);
        });
        if (disposed) {
          stopOutput();
          return;
        }
        stops.push(stopOutput);

        const stopExit = await listen<TerminalExitEvent>('terminal://exit', (event) => {
          const { id } = event.payload;
          const code = event.payload.code ?? null;
          handlersRef.current.get(id)?.exit(code);
        });
        if (disposed) {
          stopExit();
          return;
        }
        stops.push(stopExit);
        setEventsReady(true);
      } catch (error) {
        if (!disposed) setEventsError(errorMessage(error));
      }
    })();
    return () => {
      disposed = true;
      for (const stop of stops) stop();
    };
  }, []);

  const closeTab = (id: string) => {
    const remaining = workspace.tabs.length - 1;
    dispatch({ type: 'close', id });
    if (remaining <= 0) {
      initialisedRef.current = false;
      setTerminalOpen(false);
    }
  };

  const activeCwd = workspace.tabs.find((tab) => tab.id === workspace.activeId)?.cwd ?? currentCwd;
  const canAdd =
    eventsReady && !eventsError && Boolean(currentCwd) && workspace.tabs.length < MAX_TERMINAL_TABS;
  const addLabel = eventsError
    ? t(messages.eventsUnavailable)
    : !eventsReady
      ? t(messages.preparing)
      : !currentCwd
        ? t(messages.selectFolderFirst)
        : workspace.tabs.length >= MAX_TERMINAL_TABS
          ? t(messages.tabLimitReached)
          : t(messages.newInCurrentFolder);

  return (
    <div className="dd-terminal-panel" data-dd-viewer={codeViewerScope()}>
      <div className="dd-terminal-tabbar">
        <div className="dd-terminal-tabs">
          <div
            className="dd-terminal-tab-scroll"
            role="tablist"
            aria-label={t(messages.sessionsLabel)}
          >
            {workspace.tabs.map((tab) => {
              const active = tab.id === workspace.activeId;
              return (
                <div
                  key={tab.id}
                  className="dd-terminal-tab"
                  data-active={active || undefined}
                  data-state={tab.state}
                >
                  <button
                    type="button"
                    className="dd-terminal-tab-select"
                    role="tab"
                    id={`terminal-tab-${tab.id}`}
                    aria-controls={`terminal-view-${tab.id}`}
                    tabIndex={active ? 0 : -1}
                    onKeyDown={(event) => {
                      const index = workspace.tabs.findIndex((item) => item.id === tab.id);
                      const count = workspace.tabs.length;
                      const next =
                        event.key === 'ArrowRight'
                          ? (index + 1) % count
                          : event.key === 'ArrowLeft'
                            ? (index + count - 1) % count
                            : event.key === 'Home'
                              ? 0
                              : event.key === 'End'
                                ? count - 1
                                : -1;
                      if (next < 0) return;
                      event.preventDefault();
                      dispatch({ type: 'select', id: workspace.tabs[next].id });
                    }}
                    aria-selected={active}
                    title={tab.cwd}
                    onClick={() => dispatch({ type: 'select', id: tab.id })}
                  >
                    <TerminalIcon size={12} className="dd-terminal-tab-icon" />
                    <span className="dd-terminal-tab-title">{tab.title}</span>
                    {tab.state !== 'running' && (
                      <span className="dd-terminal-tab-state">
                        {tab.state === 'failed' ? t(messages.stateFailed) : t(messages.stateExited)}
                      </span>
                    )}
                  </button>
                  <ActionIcon
                    className="dd-terminal-tab-close"
                    size={18}
                    variant="subtle"
                    aria-label={t(messages.closeTab, { title: tab.title })}
                    onClick={() => closeTab(tab.id)}
                  >
                    <IconX size={10} />
                  </ActionIcon>
                </div>
              );
            })}
          </div>
          <Tooltip label={addLabel}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={t(messages.newTerminal)}
              disabled={!canAdd}
              onClick={() => {
                if (currentCwd) addTab(currentCwd);
              }}
            >
              <IconPlus size={12} />
            </ActionIcon>
          </Tooltip>
        </div>
        <Group gap={2} wrap="nowrap" style={{ minWidth: 0 }}>
          <Text className="dd-terminal-cwd" size="9.5px" c="dimmed" title={activeCwd ?? undefined}>
            {activeCwd ?? t(messages.noDirectorySelected)}
          </Text>
          <Tooltip label={t(messages.hidePanel)}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={t(messages.hidePanel)}
              onClick={() => setTerminalOpen(false)}
            >
              <IconX size={12} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      <div className="dd-terminal-body">
        {eventsError ? (
          <div className="dd-terminal-empty">
            <Alert
              color="red"
              variant="light"
              title={t(messages.eventsUnavailable)}
              icon={<IconAlertCircle size={15} />}
            >
              <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                {eventsError}
              </Text>
            </Alert>
          </div>
        ) : !eventsReady ? (
          <div className="dd-terminal-empty">
            <Loader size="sm" color="indigo" />
            <Text size="xs" c="dimmed">
              {t(messages.preparingEllipsis)}
            </Text>
          </div>
        ) : workspace.tabs.length === 0 ? (
          <div className="dd-terminal-empty">
            <TerminalIcon size={22} color="var(--mantine-color-dimmed)" />
            <Text size="xs" c="dimmed" ta="center">
              {currentCwd ? t(messages.openTerminalHint) : t(messages.addRootHint)}
            </Text>
          </div>
        ) : (
          workspace.tabs.map((tab) => (
            <TerminalTabView
              key={tab.id}
              tab={tab}
              active={visible && tab.id === workspace.activeId}
              register={register}
              dispatch={dispatch}
            />
          ))
        )}
      </div>
    </div>
  );
}

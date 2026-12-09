import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels';
import { useAppStore } from '@/stores/app-store';
import { useI18n, type MessageId } from '@/lib/i18n';
import { TreePanel } from '@/features/tree/TreePanel';
import { DetailPanel } from '@/features/detail/DetailPanel';
import { LazyFallback } from '@/components/LazyFallback';

const messages = {
  resizeCommitDetails: 'workspace.resizeCommitDetails',
  loadingCommit: 'workspace.loadingCommit',
  resizeTerminal: 'workspace.resizeTerminal',
  loadingTerminal: 'workspace.loadingTerminal',
  resizeNavigator: 'workspace.resizeNavigator',
  extensionsRegion: 'workspace.extensionsRegion',
} satisfies Record<string, MessageId>;

const CommitDetailPanel = lazy(() =>
  import('@/features/git/CommitDetailPanel').then((module) => ({
    default: module.CommitDetailPanel,
  })),
);
const TerminalPanel = lazy(() =>
  import('@/features/terminal/TerminalPanel').then((module) => ({ default: module.TerminalPanel })),
);

const Navigator = memo(function Navigator() {
  return <TreePanel />;
});

/** All optional inspectors share the upper part of the extension area. */
const Inspectors = memo(function Inspectors() {
  const detailOpen = useAppStore((state) => state.detailOpen);
  const commitPanel = useAppStore((state) => state.commitPanel);
  const closeCommitPanel = useAppStore((state) => state.closeCommitPanel);
  const { t } = useI18n();
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: 'dirdeck.extension-columns',
    panelIds: [...(detailOpen ? ['detail'] : []), ...(commitPanel ? ['commit'] : [])],
    onlySaveAfterUserInteractions: true,
  });

  if (!detailOpen && !commitPanel) return null;

  return (
    <Group
      id="extension-columns"
      className="dd-workspace-split"
      orientation="horizontal"
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
    >
      {detailOpen && (
        <Panel id="detail" defaultSize={commitPanel ? '50%' : '100%'} minSize="25%">
          <DetailPanel />
        </Panel>
      )}
      {detailOpen && commitPanel && (
        <Separator className="dd-separator" aria-label={t(messages.resizeCommitDetails)} />
      )}
      {commitPanel && (
        <Panel id="commit" defaultSize={detailOpen ? '50%' : '100%'} minSize="25%">
          <Suspense fallback={<LazyFallback label={t(messages.loadingCommit)} />}>
            <CommitDetailPanel
              repo={commitPanel.repo}
              hash={commitPanel.hash}
              onClose={closeCommitPanel}
            />
          </Suspense>
        </Panel>
      )}
    </Group>
  );
});

/** Collapsing the terminal never replaces the navigator or the live shell. */
function ExtensionArea() {
  const detailOpen = useAppStore((state) => state.detailOpen);
  const hasCommit = useAppStore((state) => state.commitPanel !== null);
  const terminalOpen = useAppStore((state) => state.terminalOpen);
  const setTerminalOpen = useAppStore((state) => state.setTerminalOpen);
  const { t } = useI18n();
  const terminalRef = usePanelRef();
  const [terminalMounted, setTerminalMounted] = useState(terminalOpen);
  const lastTerminalSize = useRef(38);
  const inspectorsOpen = detailOpen || hasCommit;

  if (terminalOpen && !terminalMounted) setTerminalMounted(true);

  useEffect(() => {
    // Let the panel library apply the new constraints before restoring the split.
    const frame = requestAnimationFrame(() => {
      if (terminalOpen) {
        terminalRef.current?.resize(inspectorsOpen ? `${lastTerminalSize.current}%` : '100%');
      } else {
        terminalRef.current?.collapse();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [terminalOpen, inspectorsOpen, terminalRef]);

  return (
    <Group
      id="extension-rows"
      orientation="vertical"
      className="dd-workspace-split"
      onLayoutChanged={(layout, meta) => {
        if (!meta.isUserInteraction) return;
        if (layout.terminal > 0 && layout.terminal < 100)
          lastTerminalSize.current = layout.terminal;
        if (layout.terminal === 0 && terminalOpen) setTerminalOpen(false);
      }}
    >
      <Panel
        id="inspectors"
        defaultSize="100%"
        minSize={inspectorsOpen ? '25%' : '0%'}
        maxSize={inspectorsOpen || !terminalOpen ? '100%' : '0%'}
      >
        <Inspectors />
      </Panel>
      <Separator
        className="dd-separator-horizontal"
        aria-label={t(messages.resizeTerminal)}
        style={terminalOpen && inspectorsOpen ? undefined : { display: 'none' }}
      />
      <Panel
        id="terminal"
        panelRef={terminalRef}
        defaultSize="0%"
        minSize={terminalOpen ? '18%' : '0%'}
        maxSize={terminalOpen ? (inspectorsOpen ? '75%' : '100%') : '0%'}
        collapsible
        collapsedSize="0%"
      >
        <div className="dd-main-fill" inert={!terminalOpen} aria-hidden={!terminalOpen}>
          {terminalMounted && (
            <Suspense fallback={<LazyFallback label={t(messages.loadingTerminal)} />}>
              <TerminalPanel visible={terminalOpen} />
            </Suspense>
          )}
        </div>
      </Panel>
    </Group>
  );
}

/** A full-height directory navigator beside a resizable extension area. */
export function Workspace() {
  const detailOpen = useAppStore((state) => state.detailOpen);
  const hasCommit = useAppStore((state) => state.commitPanel !== null);
  const terminalOpen = useAppStore((state) => state.terminalOpen);
  const { t } = useI18n();
  const extensionsOpen = detailOpen || hasCommit || terminalOpen;
  const extensionsRef = usePanelRef();
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: 'dirdeck.workspace-regions',
    onlySaveAfterUserInteractions: true,
  });

  const lastExtensionSize = useRef(defaultLayout?.extensions || 74);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (extensionsOpen) {
        extensionsRef.current?.resize(`${lastExtensionSize.current}%`);
      } else {
        extensionsRef.current?.collapse();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [extensionsOpen, extensionsRef]);

  return (
    <Group
      id="workspace-regions"
      orientation="horizontal"
      className="dd-workspace-split"
      defaultLayout={defaultLayout ?? { navigator: 26, extensions: 74 }}
      onLayoutChanged={(layout, meta) => {
        onLayoutChanged(layout, meta);
        if (meta.isUserInteraction && layout.extensions > 0)
          lastExtensionSize.current = layout.extensions;
      }}
    >
      <Panel
        id="navigator"
        defaultSize="26%"
        minSize={190}
        maxSize={extensionsOpen ? '75%' : '100%'}
      >
        <Navigator />
      </Panel>
      <Separator
        className="dd-separator"
        aria-label={t(messages.resizeNavigator)}
        style={extensionsOpen ? undefined : { display: 'none' }}
      />
      <Panel
        id="extensions"
        panelRef={extensionsRef}
        defaultSize="74%"
        minSize="25%"
        collapsible
        collapsedSize="0%"
      >
        <section
          className="dd-main-fill"
          aria-label={t(messages.extensionsRegion)}
          aria-hidden={!extensionsOpen}
          inert={!extensionsOpen}
        >
          <ExtensionArea />
        </section>
      </Panel>
    </Group>
  );
}

import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { ActionIcon, Alert, Button, Group, Loader, Menu, Text, Tooltip } from '@mantine/core';
import {
  IconAlertTriangle,
  IconApps,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconCopy,
  IconFolderOpen,
  IconFolderPlus,
  IconPencil,
  IconRefresh,
  IconSearch,
  IconTarget,
  IconTrash,
} from '@tabler/icons-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useQuery } from '@tanstack/react-query';
import { useAppStore } from '@/stores/app-store';
import { resolveTreeLocateTarget } from '@/stores/folder-views';
import { ipc } from '@/lib/ipc';
import type { DirEntry, GitStatus } from '@/lib/types';
import { useI18n, type MessageId } from '@/lib/i18n';
import { basename, dirname, isPathInside } from '@/lib/paths';
import { uiScaleFromSize } from '@/lib/fonts';
import { copyName, copyPath, copyText, openFile, openWithApp, revealPath } from '@/lib/actions';
import { OpenWithIcon } from '@/components/OpenWithIcon';
import { FileManagerIcon } from '@/components/FileManagerIcon';
import { EmptyState } from '@/components/EmptyState';
import { KindIcon } from '@/components/KindIcon';
import { TerminalIcon } from '@/components/TerminalIcon';
import { RootMenu } from '@/features/roots/RootMenu';
import { TreeRow, type TreeRowProps } from './TreeRow';
import { buildTreeRows, type TreeRowModel as Row } from './tree-rows';
import { DeleteEntryDialog } from './DeleteEntryDialog';
import { BatchDeleteDialog } from './BatchDeleteDialog';
import { PathActionDialog, type PathAction } from './PathActionDialog';

const messages = {
  collapse: 'treePanel.collapse',
  expand: 'treePanel.expand',
  refresh: 'treePanel.refresh',
  itemsSelected: 'treePanel.itemsSelected',
  revealInFileManager: 'treePanel.revealInFileManager',
  copiedPaths: 'treePanel.copiedPaths',
  copyPath: 'treePanel.copyPath',
  copyPaths: 'treePanel.copyPaths',
  copyName: 'treePanel.copyName',
  copyNames: 'treePanel.copyNames',
  copy: 'pathActionDialog.copy',
  rename: 'treePanel.rename',
  newFolder: 'treePanel.newFolder',
  openTerminalParent: 'treePanel.openTerminalParent',
  openTerminalHere: 'treePanel.openTerminalHere',
  openWith: 'treePanel.openWith',
  removeSelected: 'treePanel.removeSelected',
  removeWorktree: 'treePanel.removeWorktree',
  moveToTrash: 'treePanel.moveToTrash',
  scanningRoot: 'treePanel.scanningRoot',
  scanFailed: 'treePanel.scanFailed',
  retry: 'treePanel.retry',
  noMatchingPaths: 'treePanel.noMatchingPaths',
  noMatchingPathsHint: 'treePanel.noMatchingPathsHint',
  clearSearchAndFilter: 'treePanel.clearSearchAndFilter',
  readingRoot: 'treePanel.readingRoot',
  noSubdirectories: 'treePanel.noSubdirectories',
  noSubdirectoriesHint: 'treePanel.noSubdirectoriesHint',
  selectRootToBegin: 'treePanel.selectRootToBegin',
  directoryTree: 'treePanel.directoryTree',
  selectedBadge: 'treePanel.selectedBadge',
  matchedBadge: 'treePanel.matchedBadge',
  rowsBadge: 'treePanel.rowsBadge',
  collapseAll: 'treePanel.collapseAll',
  locateInTree: 'treePanel.locateInTree',
  locateTargetInTree: 'treePanel.locateTargetInTree',
} satisfies Record<string, MessageId>;

/** Stable identity so non-dirty filters never re-render on a status poll. */
const EMPTY_STATUSES: Record<string, GitStatus> = {};

interface ContextMenuState {
  x: number;
  y: number;
  path: string;
}

const ConnectedTreeRow = memo(function ConnectedTreeRow(props: TreeRowProps) {
  const status = useAppStore((state) => state.statuses[props.node.path]);
  return <TreeRow {...props} status={status} />;
});

export function TreePanel() {
  const { t } = useI18n();
  const nodes = useAppStore((state) => state.nodes);
  const children = useAppStore((state) => state.children);
  const expanded = useAppStore((state) => state.expanded);
  const selectedPath = useAppStore((state) => state.selectedPath);
  const selectedPaths = useAppStore((state) => state.selectedPaths);
  const selectionAnchor = useAppStore((state) => state.selectionAnchor);
  // Only the "dirty" filter needs the status map to build rows. Subscribing
  // to a stable empty object otherwise keeps a status poll from rebuilding
  // the whole row list, which would invalidate every row callback.
  const filterStatuses = useAppStore((state) =>
    state.filter === 'dirty' ? state.statuses : EMPTY_STATUSES,
  );
  const rawSearch = useAppStore((state) => state.search);
  const search = useDeferredValue(rawSearch);
  const filter = useAppStore((state) => state.filter);
  const scan = useAppStore((state) => state.scan);
  const scanning = useAppStore((state) => state.scanning);
  const scanError = useAppStore((state) => state.scanError);
  const prefs = useAppStore((state) => state.prefs);
  const toggle = useAppStore((state) => state.toggle);
  const setExpanded = useAppStore((state) => state.setExpanded);
  const selectPath = useAppStore((state) => state.selectPath);
  const setSelection = useAppStore((state) => state.setSelection);
  const toggleSelected = useAppStore((state) => state.toggleSelected);
  const collapseAll = useAppStore((state) => state.collapseAll);
  const setSearch = useAppStore((state) => state.setSearch);
  const setFilter = useAppStore((state) => state.setFilter);
  const scanActive = useAppStore((state) => state.scanActive);
  const loadDir = useAppStore((state) => state.loadDir);
  const refreshStatuses = useAppStore((state) => state.refreshStatuses);
  const openTerminalAt = useAppStore((state) => state.openTerminalAt);
  const locateTarget = useAppStore(resolveTreeLocateTarget);
  const locatePathInTree = useAppStore((state) => state.locatePathInTree);
  const resetFolderViewInTab = useAppStore((state) => state.resetFolderViewInTab);
  const treeFocusRequest = useAppStore((state) => state.treeFocusRequest);
  const loading = useAppStore((state) => state.loading);
  const platform = useAppStore((state) => state.runtime?.platform);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [deleteNode, setDeleteNode] = useState<DirEntry | null>(null);
  const [batchDeleteNodes, setBatchDeleteNodes] = useState<DirEntry[] | null>(null);
  const [pathAction, setPathAction] = useState<{ mode: PathAction; node: DirEntry } | null>(null);
  const [appsMenuOpen, setAppsMenuOpen] = useState(false);
  const openWithRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastFocusNonce = useRef(0);

  // The programs that can open the path the menu is on.
  const openWithQuery = useQuery({
    queryKey: ['open-with', contextMenu?.path],
    queryFn: () => ipc.listOpenWithApps(contextMenu?.path ?? ''),
    enabled: Boolean(contextMenu?.path),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const rootPath = scan?.root.path;
  const rootNode = rootPath ? nodes[rootPath] : undefined;
  const rowHeight = prefs?.density === 'comfortable' ? 26 : 22;
  const hasActiveFilter = filter !== 'all' || search.trim().length > 0;
  const canLocate = Boolean(rootPath && locateTarget && isPathInside(locateTarget, rootPath));
  const isLocateDiverged = Boolean(canLocate && locateTarget !== selectedPath);
  const locateTooltip =
    isLocateDiverged && locateTarget
      ? t(messages.locateTargetInTree, { name: basename(locateTarget) })
      : t(messages.locateInTree);

  const rows = useMemo(
    () =>
      buildTreeRows({
        rootPath,
        nodes,
        children,
        expanded,
        search,
        filter,
        statuses: filterStatuses,
      }),
    [rootPath, nodes, children, expanded, search, filter, filterStatuses],
  );

  const rowIndex = useMemo(() => new Map(rows.map((row, index) => [row.path, index])), [rows]);
  const selectedIndex = selectedPath ? (rowIndex.get(selectedPath) ?? -1) : -1;
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const selectedNodes = useMemo(
    () =>
      selectedPaths.map((path) => nodes[path]).filter((node): node is DirEntry => Boolean(node)),
    [nodes, selectedPaths],
  );
  const batchTargets = selectedNodes.filter((node) => node.path !== rootPath);

  const getItemKey = useCallback((index: number) => rows[index]?.path ?? index, [rows]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 16,
    getItemKey,
  });

  const visibleRows = virtualizer.getVirtualItems();
  const activeRowId = visibleRows.some((row) => row.index === selectedIndex)
    ? `tree-row-${selectedIndex}`
    : undefined;

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  // Switching roots replaces the scroll element while the virtualizer keeps
  // its previous offset. Without resetting it explicitly, the newly mounted
  // list can be laid out from the old offset, leaving a blank band at the top
  // until the next scroll or row change forces a re-measure.
  const lastRootPath = useRef(rootPath);
  useLayoutEffect(() => {
    if (lastRootPath.current === rootPath) return;
    lastRootPath.current = rootPath;
    scrollRef.current?.scrollTo?.({ top: 0 });
    virtualizer.scrollToOffset(0);
  }, [rootPath, virtualizer]);

  const scrollToRow = useCallback(
    (index: number) => {
      if (index < 0 || index >= rows.length) return;
      virtualizer.scrollToIndex(index, { align: 'auto' });
    },
    [rows.length, virtualizer],
  );

  const extendRange = useCallback(
    (target: Row, additive: boolean) => {
      const anchorPath = selectionAnchor ?? selectedPath ?? target.path;
      const anchorIndex = rowIndex.get(anchorPath) ?? -1;
      const targetIndex = rowIndex.get(target.path) ?? -1;
      if (anchorIndex < 0 || targetIndex < 0) {
        selectPath(target.path);
        return;
      }
      const [start, end] =
        anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
      const range = rows.slice(start, end + 1).map((row) => row.path);
      setSelection(
        additive ? Array.from(new Set([...selectedPaths, ...range])) : range,
        target.path,
        anchorPath,
      );
      scrollToRow(targetIndex);
    },
    [
      rows,
      rowIndex,
      selectedPath,
      selectedPaths,
      selectionAnchor,
      selectPath,
      setSelection,
      scrollToRow,
    ],
  );

  useEffect(() => {
    if (!selectedPath) return;
    const index = selectedIndex;
    if (index >= 0) scrollToRow(index);
    // `rows` changes identity on every tree mutation. Scrolling on that would
    // fight the user's own scrolling, so only selection and filter changes
    // re-anchor the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPath, filter, search]);

  useEffect(() => {
    if (!treeFocusRequest || treeFocusRequest.nonce === lastFocusNonce.current) return;
    if (treeFocusRequest.path === rootPath) {
      lastFocusNonce.current = treeFocusRequest.nonce;
      scrollRef.current?.scrollTo?.({ top: 0 });
      return;
    }
    const index = rowIndex.get(treeFocusRequest.path) ?? -1;
    if (index < 0) return;
    lastFocusNonce.current = treeFocusRequest.nonce;
    virtualizer.scrollToIndex(index, { align: 'center' });
    scrollRef.current?.focus();
  }, [treeFocusRequest, rowIndex, rootPath, virtualizer]);

  const selectRow = useCallback(
    (row: Row | undefined) => {
      if (!row) return;
      selectPath(row.path);
      const index = rowIndex.get(row.path) ?? -1;
      scrollToRow(index);
    },
    [rowIndex, scrollToRow, selectPath],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = selectedIndex;
    const current = index >= 0 ? rows[index] : undefined;

    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault();
        const next = rows[Math.min(rows.length - 1, index + 1)] ?? rows[0];
        if (event.shiftKey && next) extendRange(next, event.metaKey || event.ctrlKey);
        else selectRow(next);
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        const next = rows[Math.max(0, index - 1)] ?? rows[0];
        if (event.shiftKey && next) extendRange(next, event.metaKey || event.ctrlKey);
        else selectRow(next);
        break;
      }
      case 'ArrowRight': {
        event.preventDefault();
        if (!current) {
          selectRow(rows[0]);
        } else if (current.node.hasChildren && !expanded[current.path]) {
          void toggle(current.path);
        } else if (index + 1 < rows.length && rows[index + 1].depth > current.depth) {
          selectRow(rows[index + 1]);
        }
        break;
      }
      case 'ArrowLeft': {
        event.preventDefault();
        if (!current) return;
        if (expanded[current.path]) {
          void setExpanded(current.path, false);
        } else {
          for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
            if (rows[cursor].depth < current.depth) {
              selectRow(rows[cursor]);
              break;
            }
          }
        }
        break;
      }
      case ' ':
      case 'Spacebar': {
        event.preventDefault();
        if (current?.node.hasChildren) void toggle(current.path);
        break;
      }
      case 'Enter': {
        if (!current) {
          selectRow(rows[0]);
        } else if (current.node.kind === 'file') {
          // Keyboard users had no way to open a file: the double-click action
          // was mouse-only.
          void openFile(current.path);
        } else {
          selectPath(current.path);
        }
        break;
      }
      case 'Home': {
        event.preventDefault();
        selectRow(rows[0]);
        break;
      }
      case 'End': {
        event.preventDefault();
        selectRow(rows[rows.length - 1]);
        break;
      }
      case 'c':
      case 'C': {
        if ((event.metaKey || event.ctrlKey) && current) {
          event.preventDefault();
          if (selectedPaths.length > 1) {
            void copyText(selectedPaths.join('\n'), t(messages.copiedPaths));
          } else {
            void copyPath(current.path);
          }
        }
        break;
      }
      case 'a':
      case 'A': {
        if ((event.metaKey || event.ctrlKey) && rows.length > 0) {
          event.preventDefault();
          setSelection(
            rows.map((row) => row.path),
            selectedPath && selectedIndex >= 0 ? selectedPath : rows[rows.length - 1].path,
            rows[0].path,
          );
        }
        break;
      }
      case 'Escape': {
        event.preventDefault();
        selectPath(null);
        break;
      }
      default:
        break;
    }
  };

  const onSelect = useCallback(
    (node: DirEntry, event: React.MouseEvent) => {
      const row = rows[rowIndex.get(node.path) ?? -1];
      if (!row) return;
      if (event.shiftKey) {
        extendRange(row, event.metaKey || event.ctrlKey);
      } else if (event.metaKey || event.ctrlKey) {
        toggleSelected(node.path);
      } else {
        selectPath(node.path);
        if (node.path === selectedPath) {
          resetFolderViewInTab(node.path);
        }
      }
      scrollRef.current?.focus();
    },
    [extendRange, resetFolderViewInTab, rowIndex, rows, selectPath, selectedPath, toggleSelected],
  );

  const onToggle = useCallback(
    (node: DirEntry) => {
      void toggle(node.path);
    },
    [toggle],
  );

  const onOpenFile = useCallback((node: DirEntry) => {
    void openFile(node.path);
  }, []);

  const onContextMenu = useCallback(
    (event: MouseEvent, node: DirEntry) => {
      event.preventDefault();
      if (!selectedSet.has(node.path)) {
        selectPath(node.path);
      }
      setAppsMenuOpen(false);
      const scale = uiScaleFromSize(prefs?.uiFontSize);
      setContextMenu({
        x: Math.round(event.clientX / scale),
        y: Math.round(event.clientY / scale),
        path: node.path,
      });
      scrollRef.current?.focus();
    },
    [prefs?.uiFontSize, selectPath, selectedSet],
  );

  const renderContextMenu = () => {
    const node = contextMenu ? nodes[contextMenu.path] : undefined;
    const isExpanded = contextMenu ? Boolean(expanded[contextMenu.path]) : false;
    const apps = openWithQuery.data ?? [];
    const isFile = node?.kind === 'file';
    const isRoot = contextMenu?.path === rootPath;
    const singleSelection = selectedPaths.length <= 1;
    return (
      <Menu
        opened={Boolean(contextMenu) && Boolean(node)}
        onClose={() => {
          setAppsMenuOpen(false);
          setContextMenu(null);
        }}
        position="bottom-start"
        offset={2}
        middlewares={{ flip: { padding: 8 }, shift: { padding: 8, crossAxis: true } }}
        preventPositionChangeWhenVisible={false}
        withinPortal
        width="min(244px, calc(100dvw / var(--dd-ui-scale, 1) - 16px))"
      >
        <Menu.Target>
          <div
            aria-hidden
            style={{
              position: 'fixed',
              left: contextMenu
                ? `clamp(8px, ${contextMenu.x}px, calc(100dvw / var(--dd-ui-scale, 1) - 8px))`
                : -100,
              top: contextMenu
                ? `clamp(8px, ${contextMenu.y}px, calc(100dvh / var(--dd-ui-scale, 1) - 8px))`
                : -100,
              width: 1,
              height: 1,
              pointerEvents: 'none',
            }}
          />
        </Menu.Target>
        <Menu.Dropdown className="dd-context-menu-dropdown">
          <div className="dd-context-menu-actions">
            {!isFile && (
              <>
                <div className="dd-menu-quick">
                  <button
                    type="button"
                    className="dd-menu-quick-action"
                    disabled={!node?.hasChildren}
                    onClick={() => {
                      if (!contextMenu) return;
                      void setExpanded(contextMenu.path, !isExpanded);
                    }}
                  >
                    {isExpanded ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
                    <span>{isExpanded ? t(messages.collapse) : t(messages.expand)}</span>
                  </button>
                  <button
                    type="button"
                    className="dd-menu-quick-action"
                    onClick={() => {
                      if (!contextMenu) return;
                      void loadDir(contextMenu.path, true);
                      void refreshStatuses();
                    }}
                  >
                    <IconRefresh size={13} />
                    <span>{t(messages.refresh)}</span>
                  </button>
                </div>
                <Menu.Divider />
              </>
            )}
            {selectedPaths.length > 1 && (
              <Menu.Label>{t(messages.itemsSelected, { count: selectedPaths.length })}</Menu.Label>
            )}
            {singleSelection && !isFile && node && (
              <Menu.Item
                leftSection={<IconFolderPlus size={13} />}
                onClick={() => setPathAction({ mode: 'create', node })}
              >
                {t(messages.newFolder)}
              </Menu.Item>
            )}
            <Menu.Item
              leftSection={<FileManagerIcon platform={platform} size={13} />}
              onClick={() => {
                if (contextMenu) void revealPath(contextMenu.path);
              }}
            >
              {t(messages.revealInFileManager)}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              leftSection={<TerminalIcon size={14} />}
              onClick={() => {
                if (!contextMenu) return;
                openTerminalAt(
                  node?.kind === 'file' ? dirname(contextMenu.path) : contextMenu.path,
                );
              }}
            >
              {node?.kind === 'file'
                ? t(messages.openTerminalParent)
                : t(messages.openTerminalHere)}
            </Menu.Item>
            {apps.length > 0 && (
              <Menu.Sub
                opened={appsMenuOpen}
                onChange={setAppsMenuOpen}
                position="right-start"
                offset={10}
                openDelay={160}
                closeDelay={180}
                safeAreaPolygon={false}
                middlewares={{ flip: { padding: 8, crossAxis: false }, shift: { padding: 8 } }}
                preventPositionChangeWhenVisible={false}
                width="min(244px, calc((100dvw / var(--dd-ui-scale, 1) - 244px) / 2 - 18px))"
              >
                <Menu.Sub.Target>
                  <Menu.Sub.Item
                    ref={openWithRef}
                    leftSection={<IconApps size={14} />}
                    rightSection={<IconChevronRight size={13} />}
                    onClick={() => setAppsMenuOpen(true)}
                  >
                    {t(messages.openWith)}
                  </Menu.Sub.Item>
                </Menu.Sub.Target>
                <Menu.Sub.Dropdown
                  className="dd-open-with-menu"
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowLeft') return;
                    event.preventDefault();
                    event.stopPropagation();
                    openWithRef.current?.focus();
                    setAppsMenuOpen(false);
                  }}
                >
                  {apps.map((app) => (
                    <Menu.Item
                      key={app.id}
                      className="dd-open-with-menu-item"
                      leftSection={<OpenWithIcon icon={app.icon} />}
                      title={app.name}
                      onClick={() => {
                        if (contextMenu) {
                          void openWithApp(contextMenu.path, app.id, app.name);
                        }
                      }}
                    >
                      {app.name}
                    </Menu.Item>
                  ))}
                </Menu.Sub.Dropdown>
              </Menu.Sub>
            )}
            {apps.length === 0 && (
              <Menu.Item leftSection={<IconApps size={14} />} disabled>
                {t(messages.openWith)}
              </Menu.Item>
            )}
            <Menu.Divider />
            {singleSelection && node && !isRoot && (
              <Menu.Item
                leftSection={<IconPencil size={13} />}
                onClick={() => setPathAction({ mode: 'rename', node })}
              >
                {t(messages.rename)}
              </Menu.Item>
            )}
            {singleSelection && node && !isRoot && (
              <Menu.Item
                leftSection={<IconCopy size={13} />}
                onClick={() => setPathAction({ mode: 'duplicate', node })}
              >
                {t(messages.copy)}
              </Menu.Item>
            )}
            <Menu.Item
              leftSection={<IconCopy size={13} />}
              onClick={() => {
                if (!contextMenu) return;
                if (!singleSelection) {
                  void copyText(selectedPaths.join('\n'), t(messages.copiedPaths));
                } else {
                  void copyPath(contextMenu.path);
                }
              }}
            >
              {singleSelection ? t(messages.copyPath) : t(messages.copyPaths)}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconCopy size={13} />}
              onClick={() => {
                if (!contextMenu) return;
                if (!singleSelection) {
                  void copyName(selectedPaths.map((path) => basename(path)).join('\n'));
                } else {
                  void copyName(node?.name ?? basename(contextMenu.path));
                }
              }}
            >
              {singleSelection ? t(messages.copyName) : t(messages.copyNames)}
            </Menu.Item>
            {(singleSelection && node && !isRoot) || batchTargets.length > 0 ? (
              <Menu.Divider />
            ) : null}
            {!singleSelection && batchTargets.length > 0 ? (
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={13} />}
                onClick={() => setBatchDeleteNodes(batchTargets)}
              >
                {t(messages.removeSelected, { count: batchTargets.length })}
              </Menu.Item>
            ) : null}
            {singleSelection && node && !isRoot && (
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={13} />}
                onClick={() => setDeleteNode(node)}
              >
                {node.kind === 'worktree' ? t(messages.removeWorktree) : t(messages.moveToTrash)}
              </Menu.Item>
            )}
          </div>
        </Menu.Dropdown>
      </Menu>
    );
  };

  const content = (() => {
    if (!scan && scanning) {
      return (
        <div className="dd-empty">
          <Loader size="sm" color="indigo" />
          <Text size="xs" c="dimmed">
            {t(messages.scanningRoot)}
          </Text>
        </div>
      );
    }

    if (!scan && scanError) {
      return (
        <div style={{ padding: 12 }}>
          <Alert color="red" title={t(messages.scanFailed)} icon={<IconAlertTriangle size={15} />}>
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {scanError}
            </Text>
            <Button size="xs" mt="xs" variant="light" onClick={() => void scanActive()}>
              {t(messages.retry)}
            </Button>
          </Alert>
        </div>
      );
    }

    if (rows.length === 0) {
      if (hasActiveFilter) {
        return (
          <EmptyState
            icon={<IconSearch size={24} />}
            title={t(messages.noMatchingPaths)}
            description={t(messages.noMatchingPathsHint)}
            action={{
              label: t(messages.clearSearchAndFilter),
              onClick: () => {
                setSearch('');
                setFilter('all');
              },
            }}
          />
        );
      }
      if (rootPath && loading[rootPath]) {
        return (
          <div className="dd-empty">
            <Loader size="sm" color="indigo" />
            <Text size="xs" c="dimmed">
              {t(messages.readingRoot)}
            </Text>
          </div>
        );
      }
      if (scan) {
        return (
          <EmptyState
            icon={<IconFolderOpen size={24} />}
            title={t(messages.noSubdirectories)}
            description={t(messages.noSubdirectoriesHint)}
          />
        );
      }
      return (
        <div className="dd-empty">
          <Text size="xs" c="dimmed">
            {t(messages.selectRootToBegin)}
          </Text>
        </div>
      );
    }

    return null;
  })();

  return (
    <div className="dd-panel dd-tree-panel">
      <div className="dd-panel-head">
        <Group
          gap={6}
          wrap="nowrap"
          style={{ minWidth: 0, flex: 1 }}
          data-dirdeck-drop-path={rootPath ?? undefined}
        >
          {rootPath ? (
            <RootMenu
              icon={rootNode ? <KindIcon node={rootNode} size={13} expanded /> : undefined}
              selected={selectedPath === rootPath}
              onSelectActiveRoot={() => {
                selectPath(rootPath);
                resetFolderViewInTab(rootPath);
              }}
              onContextMenu={(event) => {
                if (rootNode) onContextMenu(event, rootNode);
              }}
            />
          ) : (
            <Text size="10.5px" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: 0.6 }}>
              {t(messages.directoryTree)}
            </Text>
          )}
          <span className="dd-scan-badge">
            {selectedPaths.length > 1
              ? t(messages.selectedBadge, { count: selectedPaths.length })
              : hasActiveFilter
                ? t(messages.matchedBadge, { count: rows.length })
                : t(messages.rowsBadge, { count: rows.length })}
          </span>
        </Group>
        <Group gap={2} wrap="nowrap">
          <Tooltip label={locateTooltip}>
            <ActionIcon
              size={22}
              variant={isLocateDiverged ? 'light' : 'subtle'}
              aria-label={t(messages.locateInTree)}
              data-diverged={isLocateDiverged || undefined}
              onClick={() => {
                if (locateTarget) void locatePathInTree(locateTarget);
              }}
              disabled={!canLocate}
            >
              <IconTarget size={13} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.collapseAll)}>
            <ActionIcon
              size={22}
              aria-label={t(messages.collapseAll)}
              onClick={collapseAll}
              disabled={rows.length === 0}
            >
              <IconChevronUp size={13} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      {content ?? (
        <div
          ref={scrollRef}
          className="dd-tree-scroll"
          tabIndex={0}
          role="tree"
          aria-label={t(messages.directoryTree)}
          aria-multiselectable="true"
          aria-activedescendant={activeRowId}
          onKeyDown={handleKeyDown}
        >
          <div className="dd-tree-inner" style={{ height: virtualizer.getTotalSize() }}>
            {visibleRows.map((virtualRow) => {
              const row = rows[virtualRow.index];
              if (!row) return null;
              return (
                <div
                  key={virtualRow.key}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <ConnectedTreeRow
                    node={row.node}
                    depth={row.depth}
                    expanded={Boolean(expanded[row.path])}
                    selected={selectedSet.has(row.path)}
                    contextOnly={row.contextOnly}
                    loading={Boolean(loading[row.path])}
                    rowId={`tree-row-${virtualRow.index}`}
                    onSelect={onSelect}
                    onToggle={onToggle}
                    onOpenFile={onOpenFile}
                    onContextMenu={onContextMenu}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {renderContextMenu()}
      <DeleteEntryDialog node={deleteNode} onClose={() => setDeleteNode(null)} />
      <BatchDeleteDialog nodes={batchDeleteNodes} onClose={() => setBatchDeleteNodes(null)} />
      {pathAction && (
        <PathActionDialog
          mode={pathAction.mode}
          node={pathAction.node}
          onClose={() => setPathAction(null)}
        />
      )}
    </div>
  );
}

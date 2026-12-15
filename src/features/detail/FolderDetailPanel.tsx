import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { ActionIcon, Alert, Badge, Group, Loader, Menu, Text, Tooltip } from '@mantine/core';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowRight,
  IconArrowsSort,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconCopy,
  IconExternalLink,
  IconEye,
  IconFolderOpen,
  IconGitBranch,
  IconLayoutGrid,
  IconLayoutSidebarRight,
  IconList,
  IconSearch,
  IconTarget,
} from '@tabler/icons-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAppStore, type AppStoreState } from '@/stores/app-store';
import { copyName, copyPath, openFile, revealPath } from '@/lib/actions';
import {
  fileExtension,
  formatBytes,
  formatRelative,
  formatTimestamp,
  kindColor,
  kindLabel,
  repoNameFromCommon,
} from '@/lib/format';
import { uiScaleFromSize } from '@/lib/fonts';
import { useI18n, type MessageId } from '@/lib/i18n';
import { basename, buildBreadcrumbs, dirname, isPathInside } from '@/lib/paths';
import type { DirEntry, GitStatus } from '@/lib/types';
import { DirtyDot, LockIcon } from '@/components/Badges';
import { EmptyState } from '@/components/EmptyState';
import { KindIcon } from '@/components/KindIcon';
import { FileManagerIcon } from '@/components/FileManagerIcon';
import { TerminalIcon } from '@/components/TerminalIcon';
import { FileDetailPanel } from '@/features/files/FileDetailPanel';
import { armFileDrag, continueFileDrag, disarmFileDrag } from '@/features/tree/file-drag';
import { splitTileName } from './tile-name';

const GIT_KINDS = new Set(['repository', 'worktree', 'submodule', 'bare']);
const FOLDER_VIEW_MODE_KEY = 'dirdeck.folderViewMode';
const FOLDER_SPLIT_PREVIEW_KEY = 'dirdeck.folderSplitPreview';

type FolderViewMode = 'grid' | 'list';
type SortField = 'name' | 'kind' | 'size' | 'modified';
type SortDirection = 'asc' | 'desc';

interface SortState {
  field: SortField;
  direction: SortDirection;
}

interface ContextMenuState {
  x: number;
  y: number;
  path: string;
}

const messages = {
  back: 'folderDetailPanel.back',
  forward: 'folderDetailPanel.forward',
  up: 'folderDetailPanel.up',
  navigation: 'folderDetailPanel.navigation',
  breadcrumbs: 'folderDetailPanel.breadcrumbs',
  columnName: 'folderDetailPanel.columnName',
  columnKind: 'folderDetailPanel.columnKind',
  columnSize: 'folderDetailPanel.columnSize',
  columnModified: 'folderDetailPanel.columnModified',
  readingFolder: 'folderDetailPanel.readingFolder',
  emptyTitle: 'folderDetailPanel.emptyTitle',
  emptyDescription: 'folderDetailPanel.emptyDescription',
  entriesLabel: 'folderDetailPanel.entriesLabel',
  symlinkBadge: 'folderDetailPanel.symlinkBadge',
  inspectRepo: 'folderDetailPanel.inspectRepo',
  previewFile: 'folderDetailPanel.previewFile',
  openFolder: 'folderDetailPanel.openFolder',
  openFile: 'folderDetailPanel.openFile',
  locateInTree: 'folderDetailPanel.locateInTree',
  reveal: 'folderDetailPanel.reveal',
  copyPath: 'folderDetailPanel.copyPath',
  copyName: 'folderDetailPanel.copyName',
  openTerminalHere: 'folderDetailPanel.openTerminalHere',
  openTerminalParent: 'folderDetailPanel.openTerminalParent',
  viewGrid: 'folderDetailPanel.viewGrid',
  viewList: 'folderDetailPanel.viewList',
  viewSplitPreview: 'folderDetailPanel.viewSplitPreview',
  selectFileToPreview: 'folderDetailPanel.selectFileToPreview',
  noMatchesTitle: 'folderDetailPanel.noMatchesTitle',
  noMatchesDescription: 'folderDetailPanel.noMatchesDescription',
  sortBy: 'folderDetailPanel.sortBy',
  sortAscending: 'folderDetailPanel.sortAscending',
  sortDescending: 'folderDetailPanel.sortDescending',
  brokenGitLink: 'detailPanel.brokenGitLink',
  brokenGitLinkFallback: 'detailPanel.brokenGitLinkFallback',
  linkedWorktreeOf: 'treeRow.linkedWorktreeOf',
  linkedWorktree: 'treeRow.linkedWorktree',
  branchLine: 'treeRow.branchLine',
  detachedHead: 'treeRow.detachedHead',
  noCommitsYet: 'treeRow.noCommitsYet',
  worktree: 'treeRow.worktree',
  unborn: 'treeRow.unborn',
  repoCount: 'treeRow.repoCount',
  repoCountPlural: 'treeRow.repoCountPlural',
  worktreeCount: 'treeRow.worktreeCount',
  prunable: 'treeRow.prunable',
  prunableTooltip: 'treeRow.prunableTooltip',
} satisfies Record<string, MessageId>;

function readFolderViewMode(): FolderViewMode {
  try {
    const stored = localStorage.getItem(FOLDER_VIEW_MODE_KEY);
    return stored === 'list' || stored === 'grid' ? stored : 'grid';
  } catch {
    return 'grid';
  }
}

function writeFolderViewMode(mode: FolderViewMode): void {
  try {
    localStorage.setItem(FOLDER_VIEW_MODE_KEY, mode);
  } catch {
    // Persistence is optional when storage is unavailable.
  }
}

function readSplitPreview(): boolean {
  try {
    return localStorage.getItem(FOLDER_SPLIT_PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSplitPreview(enabled: boolean): void {
  try {
    localStorage.setItem(FOLDER_SPLIT_PREVIEW_KEY, enabled ? '1' : '0');
  } catch {
    // Persistence is optional when storage is unavailable.
  }
}

function isEnterableFolder(entry: DirEntry): boolean {
  return entry.kind !== 'file' && !entry.isSymlink;
}

function fallbackNode(path: string): DirEntry {
  return {
    path,
    name: basename(path),
    kind: 'directory',
    isSymlink: false,
    mtimeMs: 0,
    sizeBytes: 0,
    repoCount: 0,
    worktreeCount: 0,
    hasChildren: false,
  };
}

/** Unrelated directory and Git-status updates must not re-sort this folder. */
function selectFolderEntries(path: string) {
  let previousPaths: string[] | undefined;
  let previousNodes: AppStoreState['nodes'] | undefined;
  let entries: DirEntry[] = [];
  return (state: AppStoreState) => {
    const paths = state.children[path];
    if (
      paths !== previousPaths ||
      (state.nodes !== previousNodes &&
        paths?.some((child, i) => entries[i] !== state.nodes[child]))
    ) {
      entries = (paths ?? []).map((child) => state.nodes[child]).filter(Boolean);
    }
    previousPaths = paths;
    previousNodes = state.nodes;
    return entries;
  };
}

interface FolderItemProps {
  entry: DirEntry;
  selected: boolean;
  optionId: string;
  status?: GitStatus;
  onSelect: (entry: DirEntry, event: MouseEvent<HTMLDivElement>) => void;
  onActivate: (entry: DirEntry) => void;
  onInspectRepo: (entry: DirEntry) => void;
  onPreviewFile: (entry: DirEntry) => void;
  onContextMenu: (event: MouseEvent<HTMLDivElement>, entry: DirEntry) => void;
}

const FolderRow = memo(function FolderRow({
  entry,
  selected,
  optionId,
  status,
  onSelect,
  onActivate,
  onInspectRepo,
  onPreviewFile,
  onContextMenu,
}: FolderItemProps) {
  const { locale, t } = useI18n();
  const platform = useAppStore((state) => state.runtime?.platform);
  const git = entry.git;
  const isGit = entry.kind !== 'directory' && entry.kind !== 'broken' && entry.kind !== 'file';
  const hasCounts = entry.kind === 'directory' && (entry.repoCount > 0 || entry.worktreeCount > 0);

  const worktreeOwner = entry.kind === 'worktree' ? repoNameFromCommon(git?.commonDir) : null;
  const branch = status?.branch ?? git?.branch;
  const detached = status?.detached ?? git?.detached ?? false;
  const head = status?.head ?? git?.head;
  const branchLabel = branch ?? (detached && head ? `@${head.slice(0, 7)}` : null);
  const branchLine = branch ? `\n${t(messages.branchLine, { branch })}` : '';
  const detailContext =
    entry.kind === 'worktree'
      ? worktreeOwner
        ? t(messages.linkedWorktreeOf, { owner: worktreeOwner }) + branchLine
        : t(messages.linkedWorktree)
      : branch
        ? t(messages.branchLine, { branch })
        : detached && head
          ? t(messages.detachedHead, { head })
          : t(messages.noCommitsYet);

  const ext = entry.kind === 'file' ? fileExtension(entry.name) : '';
  const kindDisplay = isGit ? (
    <Badge
      size="xs"
      variant="light"
      color={kindColor(entry.kind)}
      radius="xs"
      styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
    >
      {kindLabel(entry.kind, locale)}
    </Badge>
  ) : entry.kind === 'broken' ? (
    <Badge
      size="xs"
      variant="light"
      color="red"
      radius="xs"
      styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
    >
      {kindLabel(entry.kind, locale)}
    </Badge>
  ) : (
    <Text span size="11px" c="dimmed" truncate>
      {entry.kind === 'file'
        ? ext
          ? `.${ext}`
          : kindLabel('file', locale)
        : kindLabel('directory', locale)}
    </Text>
  );

  return (
    <div
      id={optionId}
      className="dd-folder-row"
      role="option"
      aria-selected={selected}
      data-selected={selected || undefined}
      data-kind={entry.kind}
      title={entry.path}
      data-dirdeck-drop-path={isEnterableFolder(entry) ? entry.path : undefined}
      onPointerDown={(event) => armFileDrag(event, entry.path)}
      onPointerMove={(event) => continueFileDrag(event, entry.path)}
      onPointerUp={(event) => disarmFileDrag(event, entry.path)}
      onPointerCancel={(event) => disarmFileDrag(event, entry.path)}
      onClick={(event) => onSelect(entry, event)}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onActivate(entry);
      }}
      onContextMenu={(event) => onContextMenu(event, entry)}
    >
      <div className="dd-folder-cell-name">
        <KindIcon node={entry} size={16} />
        <Text
          span
          className="dd-row-name"
          size="12px"
          fw={isGit ? 550 : 400}
          c={entry.isSymlink ? 'dimmed' : undefined}
        >
          {entry.name}
        </Text>

        {entry.kind === 'worktree' ? (
          <Tooltip label={detailContext} multiline>
            <Text span className="dd-row-context" title={detailContext}>
              <span aria-hidden>↳</span> {worktreeOwner ?? t(messages.worktree)}
            </Text>
          </Tooltip>
        ) : isGit ? (
          <Tooltip label={detailContext} multiline>
            <Text span className="dd-row-context" title={detailContext}>
              <span aria-hidden>·</span> {branchLabel ?? t(messages.unborn)}
            </Text>
          </Tooltip>
        ) : null}

        {hasCounts && (
          <Text span className="dd-row-meta">
            {[
              entry.repoCount > 0
                ? entry.repoCount === 1
                  ? t(messages.repoCount, { count: entry.repoCount })
                  : t(messages.repoCountPlural, { count: entry.repoCount })
                : null,
              entry.worktreeCount > 0
                ? t(messages.worktreeCount, { count: entry.worktreeCount })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}

        <span className="dd-row-spacer" />

        {git?.prunable && (
          <Tooltip label={t(messages.prunableTooltip)}>
            <Text span className="dd-row-meta" c="orange.5">
              {t(messages.prunable)}
            </Text>
          </Tooltip>
        )}
        {git?.locked && <LockIcon />}
        <DirtyDot status={status} />

        <div className="dd-folder-row-actions">
          {entry.kind === 'file' && (
            <Tooltip label={t(messages.previewFile)} openDelay={400}>
              <ActionIcon
                size={20}
                variant="subtle"
                aria-label={t(messages.previewFile)}
                onClick={(event) => {
                  event.stopPropagation();
                  onPreviewFile(entry);
                }}
              >
                <IconEye size={12} />
              </ActionIcon>
            </Tooltip>
          )}
          {isGit && (
            <Tooltip label={t(messages.inspectRepo)} openDelay={400}>
              <ActionIcon
                size={20}
                variant="subtle"
                aria-label={t(messages.inspectRepo)}
                onClick={(event) => {
                  event.stopPropagation();
                  onInspectRepo(entry);
                }}
              >
                <IconGitBranch size={12} />
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip label={t(messages.reveal)} openDelay={400}>
            <ActionIcon
              size={20}
              variant="subtle"
              aria-label={t(messages.reveal)}
              onClick={(event) => {
                event.stopPropagation();
                void revealPath(entry.path);
              }}
            >
              <FileManagerIcon platform={platform} size={12} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.copyPath)} openDelay={400}>
            <ActionIcon
              size={20}
              variant="subtle"
              aria-label={t(messages.copyPath)}
              onClick={(event) => {
                event.stopPropagation();
                void copyPath(entry.path);
              }}
            >
              <IconCopy size={12} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>

      <div className="dd-folder-cell-kind">{kindDisplay}</div>
      <div className="dd-folder-cell-size">
        {entry.kind === 'file' && !entry.isSymlink ? formatBytes(entry.sizeBytes) : '—'}
      </div>
      <div
        className="dd-folder-cell-modified"
        title={entry.mtimeMs ? formatTimestamp(entry.mtimeMs / 1000, locale) : undefined}
      >
        {formatRelative(entry.mtimeMs / 1000, locale)}
      </div>
    </div>
  );
});

const ConnectedFolderRow = memo(function ConnectedFolderRow(props: FolderItemProps) {
  const status = useAppStore((state) => state.statuses[props.entry.path]);
  return <FolderRow {...props} status={status} />;
});

const FolderTile = memo(function FolderTile({
  entry,
  selected,
  optionId,
  status,
  onSelect,
  onActivate,
  onInspectRepo,
  onPreviewFile,
  onContextMenu,
}: FolderItemProps) {
  const { locale, t } = useI18n();
  const git = entry.git;
  const isGit = entry.kind !== 'directory' && entry.kind !== 'broken' && entry.kind !== 'file';
  const hasCounts = entry.kind === 'directory' && (entry.repoCount > 0 || entry.worktreeCount > 0);
  const splitName = splitTileName(entry.name);

  const worktreeOwner = entry.kind === 'worktree' ? repoNameFromCommon(git?.commonDir) : null;
  const branch = status?.branch ?? git?.branch;
  const detached = status?.detached ?? git?.detached ?? false;
  const head = status?.head ?? git?.head;
  const branchLabel = branch ?? (detached && head ? `@${head.slice(0, 7)}` : null);
  const branchLine = branch ? `\n${t(messages.branchLine, { branch })}` : '';
  const detailContext =
    entry.kind === 'worktree'
      ? worktreeOwner
        ? t(messages.linkedWorktreeOf, { owner: worktreeOwner }) + branchLine
        : t(messages.linkedWorktree)
      : branch
        ? t(messages.branchLine, { branch })
        : detached && head
          ? t(messages.detachedHead, { head })
          : t(messages.noCommitsYet);

  const countsLabel = hasCounts
    ? [
        entry.repoCount > 0
          ? entry.repoCount === 1
            ? t(messages.repoCount, { count: entry.repoCount })
            : t(messages.repoCountPlural, { count: entry.repoCount })
          : null,
        entry.worktreeCount > 0 ? t(messages.worktreeCount, { count: entry.worktreeCount }) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  const iconVisual = entry.isSymlink ? (
    <div className="dd-folder-tile-well" data-symlink="true">
      <KindIcon node={entry} size={22} />
    </div>
  ) : entry.kind !== 'directory' && entry.kind !== 'file' ? (
    <div className="dd-folder-tile-well" data-kind={entry.kind}>
      <KindIcon node={entry} size={22} />
    </div>
  ) : (
    <KindIcon node={entry} size={36} />
  );

  return (
    <div
      id={optionId}
      className="dd-folder-tile"
      role="option"
      aria-selected={selected}
      data-selected={selected || undefined}
      data-kind={entry.kind}
      title={entry.path}
      data-dirdeck-drop-path={isEnterableFolder(entry) ? entry.path : undefined}
      onPointerDown={(event) => armFileDrag(event, entry.path)}
      onPointerMove={(event) => continueFileDrag(event, entry.path)}
      onPointerUp={(event) => disarmFileDrag(event, entry.path)}
      onPointerCancel={(event) => disarmFileDrag(event, entry.path)}
      onClick={(event) => onSelect(entry, event)}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onActivate(entry);
      }}
      onContextMenu={(event) => onContextMenu(event, entry)}
    >
      {(entry.kind === 'file' || isGit) && (
        <div className="dd-folder-tile-quick">
          {entry.kind === 'file' ? (
            <Tooltip label={t(messages.previewFile)} openDelay={400}>
              <ActionIcon
                size={20}
                variant="subtle"
                aria-label={t(messages.previewFile)}
                onClick={(event) => {
                  event.stopPropagation();
                  onPreviewFile(entry);
                }}
              >
                <IconEye size={12} />
              </ActionIcon>
            </Tooltip>
          ) : (
            <Tooltip label={t(messages.inspectRepo)} openDelay={400}>
              <ActionIcon
                size={20}
                variant="subtle"
                aria-label={t(messages.inspectRepo)}
                onClick={(event) => {
                  event.stopPropagation();
                  onInspectRepo(entry);
                }}
              >
                <IconGitBranch size={12} />
              </ActionIcon>
            </Tooltip>
          )}
        </div>
      )}

      <div className="dd-folder-tile-icon">
        {iconVisual}
        <div className="dd-folder-tile-status">
          {git?.prunable && (
            <Tooltip label={t(messages.prunableTooltip)}>
              <IconAlertTriangle size={11} color="var(--mantine-color-orange-5)" />
            </Tooltip>
          )}
          {git?.locked && <LockIcon />}
          <DirtyDot status={status} />
        </div>
      </div>

      <span
        className="dd-folder-tile-name"
        data-git={isGit || undefined}
        data-symlink={entry.isSymlink || undefined}
        data-shortened={splitName ? 'true' : undefined}
        aria-label={entry.name}
        title={entry.name}
      >
        {splitName ? (
          <>
            <span className="dd-folder-tile-name-first" aria-hidden="true">
              {splitName.first}
            </span>
            <span className="dd-folder-tile-name-second" aria-hidden="true">
              <span className="dd-folder-tile-name-continue">{splitName.continuation}</span>
              <span className="dd-folder-tile-name-ellipsis">…</span>
              <span className="dd-folder-tile-name-suffix">{splitName.suffix}</span>
            </span>
          </>
        ) : (
          entry.name
        )}
      </span>

      {entry.kind === 'worktree' ? (
        <Tooltip label={detailContext} multiline>
          <span className="dd-folder-tile-meta" data-mono="true" title={detailContext}>
            <span aria-hidden>↳</span> {worktreeOwner ?? t(messages.worktree)}
          </span>
        </Tooltip>
      ) : isGit ? (
        <Tooltip label={detailContext} multiline>
          <span className="dd-folder-tile-meta" data-mono="true" title={detailContext}>
            <span aria-hidden>·</span> {branchLabel ?? t(messages.unborn)}
          </span>
        </Tooltip>
      ) : entry.kind === 'broken' ? (
        <span className="dd-folder-tile-meta" style={{ color: 'var(--mantine-color-red-5)' }}>
          {kindLabel('broken', locale)}
        </span>
      ) : countsLabel ? (
        <span className="dd-folder-tile-meta">{countsLabel}</span>
      ) : null}
    </div>
  );
});

const ConnectedFolderTile = memo(function ConnectedFolderTile(props: FolderItemProps) {
  const status = useAppStore((state) => state.statuses[props.entry.path]);
  return <FolderTile {...props} status={status} />;
});

export function FolderDetailPanel({ tabPath }: { tabPath: string }) {
  const { locale, t } = useI18n();
  const platform = useAppStore((state) => state.runtime?.platform);
  const folderView = useAppStore((state) => state.folderViews[tabPath]);
  const currentPath = folderView?.currentPath ?? tabPath;
  const selectedEntryPath = folderView?.selectedEntryPath ?? null;
  const history = folderView?.history ?? [tabPath];
  const historyIndex = folderView?.historyIndex ?? 0;

  const storedNode = useAppStore((state) => state.nodes[currentPath]);
  const currentNode = useMemo(
    () => storedNode ?? fallbackNode(currentPath),
    [storedNode, currentPath],
  );

  const activeRoot = useAppStore((state) => state.scan?.root);
  const ownerRoot = useAppStore((state) =>
    state.roots.reduce<(typeof state.roots)[number] | undefined>(
      (owner, root) =>
        isPathInside(currentPath, root.path) && (!owner || owner.path.length < root.path.length)
          ? root
          : owner,
      undefined,
    ),
  );
  const rootPath =
    ownerRoot?.path ??
    (activeRoot && isPathInside(currentPath, activeRoot.path) ? activeRoot.path : tabPath);
  const rootName = useAppStore((state) => ownerRoot?.name ?? state.nodes[rootPath]?.name);
  const loaded = useAppStore((state) => state.children[currentPath] !== undefined);
  const entriesForPath = useMemo(() => selectFolderEntries(currentPath), [currentPath]);
  const rawEntries = useAppStore(entriesForPath);
  const isLoading = useAppStore((state) => Boolean(state.loading[currentPath]));
  const prefs = useAppStore((state) => state.prefs);

  const loadDir = useAppStore((state) => state.loadDir);
  const refreshRepoStatuses = useAppStore((state) => state.refreshRepoStatuses);
  const browseFolderInTab = useAppStore((state) => state.browseFolderInTab);
  const selectFolderEntryInTab = useAppStore((state) => state.selectFolderEntryInTab);
  const stepFolderHistoryInTab = useAppStore((state) => state.stepFolderHistoryInTab);
  const openPreviewTab = useAppStore((state) => state.openPreviewTab);
  const openFilePreviewFromFolder = useAppStore((state) => state.openFilePreviewFromFolder);
  const setFolderSearch = useAppStore((state) => state.setFolderSearch);
  const searchQuery = useAppStore((state) => state.folderSearch[tabPath] ?? '');
  const locatePathInTree = useAppStore((state) => state.locatePathInTree);
  const openTerminalAt = useAppStore((state) => state.openTerminalAt);

  const [viewMode, setViewMode] = useState<FolderViewMode>(readFolderViewMode);
  const [splitPreview, setSplitPreview] = useState(readSplitPreview);
  const [sort, setSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [gridColumns, setGridColumns] = useState(1);
  const breadcrumbsRef = useRef<HTMLDivElement>(null);

  const changeViewMode = useCallback((mode: FolderViewMode) => {
    setViewMode(mode);
    writeFolderViewMode(mode);
  }, []);

  const toggleSplitPreview = useCallback(() => {
    setSplitPreview((previous) => {
      const next = !previous;
      writeSplitPreview(next);
      return next;
    });
  }, []);

  // Moving to another folder starts a fresh search; the query belongs to the
  // folder it was typed in, not to the tab.
  useEffect(() => {
    setFolderSearch(tabPath, '');
  }, [currentPath, setFolderSearch, tabPath]);

  useEffect(() => {
    if (!loaded) {
      void loadDir(currentPath);
    }
  }, [loaded, currentPath, loadDir]);

  useEffect(() => {
    const strip = breadcrumbsRef.current;
    if (!strip) return;
    strip.scrollLeft = strip.scrollWidth;
  }, [currentPath]);

  const entries = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1;
    const names = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    const kinds = new Intl.Collator(locale, { sensitivity: 'base' });
    const compareNames = (a: DirEntry, b: DirEntry) => names.compare(a.name, b.name);
    const kindText = (entry: DirEntry) => {
      if (entry.kind === 'file') {
        const ext = fileExtension(entry.name);
        return ext ? `.${ext}` : kindLabel('file', locale);
      }
      return kindLabel(entry.kind, locale);
    };
    const needle = searchQuery.trim().toLocaleLowerCase(locale);
    const visible = needle
      ? rawEntries.filter((entry) => entry.name.toLocaleLowerCase(locale).includes(needle))
      : rawEntries;

    return [...visible].sort((a, b) => {
      const aFile = a.kind === 'file';
      const bFile = b.kind === 'file';
      if (aFile !== bFile) return aFile ? 1 : -1;

      let diff = 0;
      switch (sort.field) {
        case 'name':
          diff = compareNames(a, b);
          break;
        case 'kind':
          diff = kinds.compare(kindText(a), kindText(b));
          if (diff === 0) diff = compareNames(a, b);
          break;
        case 'size':
          diff = a.sizeBytes - b.sizeBytes;
          if (diff === 0) diff = compareNames(a, b);
          break;
        case 'modified':
          diff = a.mtimeMs - b.mtimeMs;
          if (diff === 0) diff = compareNames(a, b);
          break;
      }
      return diff * dir;
    });
  }, [rawEntries, sort, locale, searchQuery]);

  const entryIndexByPath = useMemo(() => {
    const map = new Map<string, number>();
    entries.forEach((entry, index) => map.set(entry.path, index));
    return map;
  }, [entries]);

  const hasEntries = entries.length > 0;
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || viewMode !== 'grid') return;
    const measureColumns = () => {
      // The browser resolves auto-fill after applying panel breakpoints and UI zoom.
      const tracks = getComputedStyle(grid).gridTemplateColumns;
      setGridColumns(tracks && tracks !== 'none' ? tracks.trim().split(/\s+/).length : 1);
    };
    measureColumns();
    const observer = new ResizeObserver(measureColumns);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [viewMode, hasEntries, prefs?.density]);

  const columns = viewMode === 'grid' ? gridColumns : 1;
  const rowHeight = viewMode === 'grid' ? 82 : prefs?.density === 'comfortable' ? 30 : 26;
  const getItemKey = useCallback(
    (row: number) => entries[row * columns]?.path ?? row,
    [entries, columns],
  );
  const virtualizer = useVirtualizer({
    count: Math.ceil(entries.length / columns),
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: viewMode === 'grid' ? 3 : 16,
    getItemKey,
  });
  const visibleRows = virtualizer.getVirtualItems();

  useLayoutEffect(() => {
    virtualizer.measure();
  }, [rowHeight, columns, virtualizer]);
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    // Resetting the DOM property alone can happen while the new folder is
    // still empty, so no scroll event reaches the virtualizer and it keeps
    // rendering from the previous folder's offset. Command the reset through
    // the virtualizer as well so the new list starts at the top.
    virtualizer.scrollToOffset(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath, viewMode, searchQuery, splitPreview]);

  useEffect(() => {
    const statuses = useAppStore.getState().statuses;
    const missing: string[] = [];
    for (const row of visibleRows) {
      const end = Math.min((row.index + 1) * columns, entries.length);
      for (let i = row.index * columns; i < end; i += 1) {
        const entry = entries[i];
        if (!statuses[entry.path]) missing.push(entry.path);
      }
    }
    if (missing.length > 0) void refreshRepoStatuses(missing);
  }, [entries, visibleRows, columns, refreshRepoStatuses]);

  const optionIdForIndex = useCallback(
    (index: number) => `${viewMode === 'grid' ? 'folder-tile' : 'folder-row'}-${index}`,
    [viewMode],
  );

  const activeOptionId = useMemo(() => {
    if (!selectedEntryPath) return undefined;
    const index = entryIndexByPath.get(selectedEntryPath);
    if (
      index === undefined ||
      !visibleRows.some((row) => row.index === Math.floor(index / columns))
    )
      return undefined;
    return optionIdForIndex(index);
  }, [entryIndexByPath, optionIdForIndex, selectedEntryPath, visibleRows, columns]);

  const parentPath = dirname(currentPath);
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < history.length - 1;
  const canGoUp = Boolean(
    parentPath &&
    parentPath !== '.' &&
    parentPath !== currentPath &&
    (!rootPath || isPathInside(parentPath, rootPath)),
  );
  const breadcrumbs = useMemo(
    () => buildBreadcrumbs(currentPath, rootPath, rootName),
    [currentPath, rootPath, rootName],
  );
  const selectedEntry = useMemo(
    () =>
      selectedEntryPath ? rawEntries.find((entry) => entry.path === selectedEntryPath) : undefined,
    [rawEntries, selectedEntryPath],
  );

  const toggleSort = useCallback((field: SortField) => {
    setSort((prev) =>
      prev.field === field
        ? { field, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { field, direction: 'asc' },
    );
  }, []);

  const handleSelectEntry = useCallback(
    (entry: DirEntry, event: MouseEvent<HTMLDivElement>) => {
      event.stopPropagation();
      selectFolderEntryInTab(tabPath, entry.path);
      scrollRef.current?.focus();
    },
    [selectFolderEntryInTab, tabPath],
  );

  const handleActivateEntry = useCallback(
    (entry: DirEntry) => {
      if (entry.kind === 'file') {
        void openFile(entry.path);
      } else if (isEnterableFolder(entry)) {
        browseFolderInTab(tabPath, entry.path);
      }
    },
    [browseFolderInTab, tabPath],
  );

  const handleInspectRepo = useCallback(
    (entry: DirEntry) => {
      openPreviewTab(entry.path);
    },
    [openPreviewTab],
  );

  const handlePreviewFile = useCallback(
    (entry: DirEntry) => {
      openFilePreviewFromFolder(tabPath, entry.path);
    },
    [openFilePreviewFromFolder, tabPath],
  );

  const handleContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>, entry: DirEntry) => {
      event.preventDefault();
      event.stopPropagation();
      selectFolderEntryInTab(tabPath, entry.path);
      const scale = uiScaleFromSize(prefs?.uiFontSize);
      setContextMenu({
        x: Math.round(event.clientX / scale),
        y: Math.round(event.clientY / scale),
        path: entry.path,
      });
      scrollRef.current?.focus();
    },
    [prefs?.uiFontSize, selectFolderEntryInTab, tabPath],
  );

  const selectIndex = useCallback(
    (nextIndex: number) => {
      const target = entries[nextIndex];
      if (!target) return;
      selectFolderEntryInTab(tabPath, target.path);
      virtualizer.scrollToIndex(Math.floor(nextIndex / columns), { align: 'auto' });
    },
    [entries, selectFolderEntryInTab, tabPath, columns, virtualizer],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = selectedEntryPath ? (entryIndexByPath.get(selectedEntryPath) ?? -1) : -1;
    const current = index >= 0 ? entries[index] : undefined;

    if (event.altKey && event.key === 'ArrowLeft') {
      if (canGoBack) {
        event.preventDefault();
        stepFolderHistoryInTab(tabPath, -1);
      }
      return;
    }
    if (event.altKey && event.key === 'ArrowRight') {
      if (canGoForward) {
        event.preventDefault();
        stepFolderHistoryInTab(tabPath, 1);
      }
      return;
    }
    if (event.metaKey && event.key === '[') {
      if (canGoBack) {
        event.preventDefault();
        stepFolderHistoryInTab(tabPath, -1);
      }
      return;
    }
    if (event.metaKey && event.key === ']') {
      if (canGoForward) {
        event.preventDefault();
        stepFolderHistoryInTab(tabPath, 1);
      }
      return;
    }
    if ((event.altKey || event.metaKey) && event.key === 'ArrowUp') {
      if (canGoUp) {
        event.preventDefault();
        browseFolderInTab(tabPath, parentPath);
      }
      return;
    }

    switch (event.key) {
      case 'ArrowRight': {
        if (viewMode !== 'grid' || entries.length === 0) return;
        event.preventDefault();
        const nextIndex = index < 0 ? 0 : Math.min(entries.length - 1, index + 1);
        selectIndex(nextIndex);
        break;
      }
      case 'ArrowLeft': {
        if (viewMode !== 'grid' || entries.length === 0) return;
        event.preventDefault();
        const nextIndex = index < 0 ? entries.length - 1 : Math.max(0, index - 1);
        selectIndex(nextIndex);
        break;
      }
      case 'ArrowDown': {
        if (entries.length === 0) return;
        event.preventDefault();
        const nextIndex = index < 0 ? 0 : Math.min(entries.length - 1, index + columns);
        selectIndex(nextIndex);
        break;
      }
      case 'ArrowUp': {
        if (entries.length === 0) return;
        event.preventDefault();
        const nextIndex = index < 0 ? entries.length - 1 : Math.max(0, index - columns);
        selectIndex(nextIndex);
        break;
      }
      case 'Home': {
        if (entries.length === 0) return;
        event.preventDefault();
        selectIndex(0);
        break;
      }
      case 'End': {
        if (entries.length === 0) return;
        event.preventDefault();
        selectIndex(entries.length - 1);
        break;
      }
      case 'Enter': {
        if (!current) return;
        event.preventDefault();
        handleActivateEntry(current);
        break;
      }
      case 'Backspace': {
        if (canGoUp) {
          event.preventDefault();
          browseFolderInTab(tabPath, parentPath);
        }
        break;
      }
      case 'Escape': {
        event.preventDefault();
        selectFolderEntryInTab(tabPath, null);
        break;
      }
      case 'c':
      case 'C': {
        if (event.metaKey || event.ctrlKey) {
          event.preventDefault();
          void copyPath(selectedEntryPath ?? currentPath);
        }
        break;
      }
      default:
        break;
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sort.field !== field) return null;
    return sort.direction === 'asc' ? <IconChevronUp size={11} /> : <IconChevronDown size={11} />;
  };

  const contextEntry = useAppStore((state) =>
    contextMenu ? state.nodes[contextMenu.path] : undefined,
  );
  const contextIsGit = contextEntry ? GIT_KINDS.has(contextEntry.kind) : false;
  const canLocateContext = Boolean(
    contextEntry && activeRoot && isPathInside(contextEntry.path, activeRoot.path),
  );

  const sortFields: { field: SortField; label: MessageId }[] = [
    { field: 'name', label: messages.columnName },
    { field: 'kind', label: messages.columnKind },
    { field: 'size', label: messages.columnSize },
    { field: 'modified', label: messages.columnModified },
  ];

  return (
    <div className="dd-panel-content dd-folder-panel">
      <div className="dd-folder-head" data-dirdeck-drop-path={currentPath}>
        <Group
          justify="space-between"
          align="center"
          wrap="nowrap"
          gap="xs"
          onPointerDown={(event) => armFileDrag(event, currentPath)}
          onPointerMove={(event) => continueFileDrag(event, currentPath)}
          onPointerUp={(event) => disarmFileDrag(event, currentPath)}
          onPointerCancel={(event) => disarmFileDrag(event, currentPath)}
        >
          <button
            type="button"
            className="dd-path dd-folder-head-path"
            title={currentPath}
            aria-label={`${t(messages.copyPath)}: ${currentPath}`}
            onClick={() => void copyPath(currentPath)}
          >
            {currentPath}
          </button>
          {currentNode.isSymlink && (
            <Badge
              size="xs"
              variant="outline"
              color="gray"
              radius="xs"
              styles={{ root: { flex: '0 0 auto' }, label: { textTransform: 'none', fontSize: 9 } }}
            >
              {t(messages.symlinkBadge)}
            </Badge>
          )}
          <Badge
            size="xs"
            variant="light"
            color={kindColor(currentNode.kind)}
            radius="xs"
            styles={{ root: { flex: '0 0 auto' }, label: { textTransform: 'none', fontSize: 9.5 } }}
          >
            {kindLabel(currentNode.kind, locale)}
          </Badge>
        </Group>
      </div>

      <div className="dd-folder-toolbar" role="navigation" aria-label={t(messages.navigation)}>
        <Group gap={2} wrap="nowrap">
          <Tooltip label={t(messages.back)}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={t(messages.back)}
              disabled={!canGoBack}
              onClick={() => stepFolderHistoryInTab(tabPath, -1)}
            >
              <IconArrowLeft size={13} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.forward)}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={t(messages.forward)}
              disabled={!canGoForward}
              onClick={() => stepFolderHistoryInTab(tabPath, 1)}
            >
              <IconArrowRight size={13} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.up)}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={t(messages.up)}
              disabled={!canGoUp}
              onClick={() => {
                if (canGoUp) browseFolderInTab(tabPath, parentPath);
              }}
            >
              <IconArrowUp size={13} />
            </ActionIcon>
          </Tooltip>
          {GIT_KINDS.has(currentNode.kind) && (
            <Tooltip label={t(messages.inspectRepo)}>
              <ActionIcon
                size={22}
                variant="subtle"
                aria-label={t(messages.inspectRepo)}
                onClick={() => openPreviewTab(currentPath)}
              >
                <IconGitBranch size={13} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
        <span className="dd-toolbar-divider" aria-hidden="true" />
        <div
          ref={breadcrumbsRef}
          className="dd-folder-breadcrumbs"
          aria-label={t(messages.breadcrumbs)}
        >
          {breadcrumbs.map((segment, index) => {
            const isCurrent = index === breadcrumbs.length - 1;
            return (
              <Group key={segment.path} gap={2} wrap="nowrap" style={{ flex: '0 0 auto' }}>
                {index > 0 && (
                  <span className="dd-breadcrumb-sep" aria-hidden="true">
                    <IconChevronRight size={11} />
                  </span>
                )}
                <button
                  type="button"
                  className="dd-breadcrumb-item"
                  data-current={isCurrent || undefined}
                  aria-current={isCurrent ? 'location' : undefined}
                  title={segment.path}
                  data-dirdeck-drop-path={segment.path}
                  onClick={() => browseFolderInTab(tabPath, segment.path)}
                >
                  {segment.name}
                </button>
              </Group>
            );
          })}
        </div>
        <span className="dd-toolbar-divider" aria-hidden="true" />
        <Group gap={2} wrap="nowrap">
          <Menu position="bottom-end" withinPortal width={168}>
            <Menu.Target>
              <Tooltip label={t(messages.sortBy)}>
                <ActionIcon size={22} variant="subtle" aria-label={t(messages.sortBy)}>
                  <IconArrowsSort size={13} />
                </ActionIcon>
              </Tooltip>
            </Menu.Target>
            <Menu.Dropdown>
              {sortFields.map(({ field, label }) => (
                <Menu.Item
                  key={field}
                  rightSection={sort.field === field ? <IconCheck size={12} /> : undefined}
                  onClick={() => toggleSort(field)}
                >
                  {t(label)}
                </Menu.Item>
              ))}
              <Menu.Divider />
              <Menu.Item
                rightSection={sort.direction === 'asc' ? <IconCheck size={12} /> : undefined}
                onClick={() => setSort((prev) => ({ ...prev, direction: 'asc' }))}
              >
                {t(messages.sortAscending)}
              </Menu.Item>
              <Menu.Item
                rightSection={sort.direction === 'desc' ? <IconCheck size={12} /> : undefined}
                onClick={() => setSort((prev) => ({ ...prev, direction: 'desc' }))}
              >
                {t(messages.sortDescending)}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          <Group gap={1} wrap="nowrap">
            <Tooltip label={t(messages.viewGrid)}>
              <ActionIcon
                size={22}
                variant={viewMode === 'grid' ? 'light' : 'subtle'}
                aria-label={t(messages.viewGrid)}
                aria-pressed={viewMode === 'grid'}
                onClick={() => changeViewMode('grid')}
              >
                <IconLayoutGrid size={13} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t(messages.viewList)}>
              <ActionIcon
                size={22}
                variant={viewMode === 'list' ? 'light' : 'subtle'}
                aria-label={t(messages.viewList)}
                aria-pressed={viewMode === 'list'}
                onClick={() => changeViewMode('list')}
              >
                <IconList size={13} />
              </ActionIcon>
            </Tooltip>
          </Group>
          <Tooltip label={t(messages.viewSplitPreview)}>
            <ActionIcon
              size={22}
              variant={splitPreview ? 'light' : 'subtle'}
              aria-label={t(messages.viewSplitPreview)}
              aria-pressed={splitPreview}
              onClick={toggleSplitPreview}
            >
              <IconLayoutSidebarRight size={13} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      {currentNode.kind === 'broken' && (
        <Alert
          color="red"
          variant="light"
          title={t(messages.brokenGitLink)}
          icon={<IconAlertCircle size={15} />}
          m="xs"
          mb={0}
        >
          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
            {currentNode.git?.brokenReason ?? t(messages.brokenGitLinkFallback)}
          </Text>
        </Alert>
      )}

      <div className="dd-folder-body" data-split={splitPreview || undefined}>
        <div className="dd-folder-main">
          {viewMode === 'list' && (
            <div className="dd-folder-columns">
              <div className="dd-folder-cell-name">
                <button
                  type="button"
                  className="dd-folder-col-btn"
                  onClick={() => toggleSort('name')}
                >
                  <span>{t(messages.columnName)}</span>
                  {renderSortIcon('name')}
                </button>
              </div>
              <div className="dd-folder-cell-kind">
                <button
                  type="button"
                  className="dd-folder-col-btn"
                  onClick={() => toggleSort('kind')}
                >
                  <span>{t(messages.columnKind)}</span>
                  {renderSortIcon('kind')}
                </button>
              </div>
              <div className="dd-folder-cell-size">
                <button
                  type="button"
                  className="dd-folder-col-btn"
                  onClick={() => toggleSort('size')}
                >
                  <span>{t(messages.columnSize)}</span>
                  {renderSortIcon('size')}
                </button>
              </div>
              <div className="dd-folder-cell-modified">
                <button
                  type="button"
                  className="dd-folder-col-btn"
                  onClick={() => toggleSort('modified')}
                >
                  <span>{t(messages.columnModified)}</span>
                  {renderSortIcon('modified')}
                </button>
              </div>
            </div>
          )}

          {isLoading && !loaded ? (
            <div className="dd-empty">
              <Loader size="sm" color="indigo" />
              <Text size="xs" c="dimmed">
                {t(messages.readingFolder)}
              </Text>
            </div>
          ) : loaded && entries.length === 0 ? (
            rawEntries.length === 0 ? (
              <div className="dd-folder-empty-drop" data-dirdeck-drop-path={currentPath}>
                <EmptyState
                  icon={<IconFolderOpen size={24} />}
                  title={t(messages.emptyTitle)}
                  description={t(messages.emptyDescription)}
                />
              </div>
            ) : (
              <div className="dd-folder-empty-drop">
                <EmptyState
                  icon={<IconSearch size={24} />}
                  title={t(messages.noMatchesTitle)}
                  description={t(messages.noMatchesDescription, { query: searchQuery.trim() })}
                />
              </div>
            )
          ) : viewMode === 'grid' ? (
            <div
              ref={scrollRef}
              className="dd-folder-grid-scroll"
              data-dirdeck-drop-path={currentPath}
              tabIndex={0}
              role="listbox"
              aria-label={t(messages.entriesLabel)}
              aria-activedescendant={activeOptionId}
              onKeyDown={handleKeyDown}
              onClick={(event) => {
                if (
                  event.target === event.currentTarget ||
                  (event.target instanceof HTMLElement &&
                    event.target.matches('.dd-folder-grid, .dd-folder-grid-line'))
                ) {
                  selectFolderEntryInTab(tabPath, null);
                }
              }}
            >
              <div
                ref={gridRef}
                className="dd-folder-grid"
                style={{ height: virtualizer.getTotalSize() }}
                data-density={prefs?.density === 'comfortable' ? 'comfortable' : undefined}
              >
                {visibleRows.map((row) => (
                  <div
                    key={row.key}
                    className="dd-folder-grid-line"
                    ref={virtualizer.measureElement}
                    data-index={row.index}
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    {entries
                      .slice(row.index * columns, (row.index + 1) * columns)
                      .map((entry, offset) => (
                        <ConnectedFolderTile
                          key={entry.path}
                          entry={entry}
                          selected={selectedEntryPath === entry.path}
                          optionId={optionIdForIndex(row.index * columns + offset)}
                          onSelect={handleSelectEntry}
                          onActivate={handleActivateEntry}
                          onInspectRepo={handleInspectRepo}
                          onPreviewFile={handlePreviewFile}
                          onContextMenu={handleContextMenu}
                        />
                      ))}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div
              ref={scrollRef}
              className="dd-folder-scroll"
              data-dirdeck-drop-path={currentPath}
              tabIndex={0}
              role="listbox"
              aria-label={t(messages.entriesLabel)}
              aria-activedescendant={activeOptionId}
              onKeyDown={handleKeyDown}
              onClick={(event) => {
                if (
                  event.target === event.currentTarget ||
                  (event.target instanceof HTMLElement &&
                    event.target.classList.contains('dd-folder-inner'))
                ) {
                  selectFolderEntryInTab(tabPath, null);
                }
              }}
            >
              <div className="dd-folder-inner" style={{ height: virtualizer.getTotalSize() }}>
                {visibleRows.map((virtualRow) => {
                  const entry = entries[virtualRow.index];
                  if (!entry) return null;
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
                      <ConnectedFolderRow
                        entry={entry}
                        selected={selectedEntryPath === entry.path}
                        optionId={optionIdForIndex(virtualRow.index)}
                        onSelect={handleSelectEntry}
                        onActivate={handleActivateEntry}
                        onInspectRepo={handleInspectRepo}
                        onPreviewFile={handlePreviewFile}
                        onContextMenu={handleContextMenu}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        {splitPreview && (
          <aside className="dd-folder-preview-pane" aria-label={t(messages.previewFile)}>
            {selectedEntry?.kind === 'file' ? (
              <FileDetailPanel key={selectedEntry.path} node={selectedEntry} embedded />
            ) : (
              <div className="dd-folder-preview-empty">
                <IconEye size={22} color="var(--mantine-color-dimmed)" />
                <Text size="xs" c="dimmed">
                  {t(messages.selectFileToPreview)}
                </Text>
              </div>
            )}
          </aside>
        )}
      </div>

      <Menu
        opened={Boolean(contextMenu) && Boolean(contextEntry)}
        onClose={() => setContextMenu(null)}
        position="bottom-start"
        offset={2}
        middlewares={{ flip: { padding: 8 }, shift: { padding: 8, crossAxis: true } }}
        preventPositionChangeWhenVisible={false}
        withinPortal
        width={220}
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
          {contextEntry && (
            <>
              {contextEntry.kind === 'file' ? (
                <>
                  <Menu.Item
                    leftSection={<IconEye size={13} />}
                    onClick={() => openFilePreviewFromFolder(tabPath, contextEntry.path)}
                  >
                    {t(messages.previewFile)}
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconExternalLink size={13} />}
                    onClick={() => void openFile(contextEntry.path)}
                  >
                    {t(messages.openFile)}
                  </Menu.Item>
                </>
              ) : (
                <>
                  {isEnterableFolder(contextEntry) && (
                    <Menu.Item
                      leftSection={<IconFolderOpen size={13} />}
                      onClick={() => browseFolderInTab(tabPath, contextEntry.path)}
                    >
                      {t(messages.openFolder)}
                    </Menu.Item>
                  )}
                  {contextIsGit && (
                    <Menu.Item
                      leftSection={<IconGitBranch size={13} />}
                      onClick={() => openPreviewTab(contextEntry.path)}
                    >
                      {t(messages.inspectRepo)}
                    </Menu.Item>
                  )}
                </>
              )}
              {canLocateContext && (
                <Menu.Item
                  leftSection={<IconTarget size={13} />}
                  onClick={() => void locatePathInTree(contextEntry.path)}
                >
                  {t(messages.locateInTree)}
                </Menu.Item>
              )}
              <Menu.Divider />
              <Menu.Item
                leftSection={<FileManagerIcon platform={platform} size={13} />}
                onClick={() => void revealPath(contextEntry.path)}
              >
                {t(messages.reveal)}
              </Menu.Item>
              <Menu.Item
                leftSection={<TerminalIcon size={14} />}
                onClick={() =>
                  openTerminalAt(
                    contextEntry.kind === 'file' ? dirname(contextEntry.path) : contextEntry.path,
                  )
                }
              >
                {contextEntry.kind === 'file'
                  ? t(messages.openTerminalParent)
                  : t(messages.openTerminalHere)}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconCopy size={13} />}
                onClick={() => void copyPath(contextEntry.path)}
              >
                {t(messages.copyPath)}
              </Menu.Item>
              <Menu.Item
                leftSection={<IconCopy size={13} />}
                onClick={() => void copyName(contextEntry.name)}
              >
                {t(messages.copyName)}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
    </div>
  );
}

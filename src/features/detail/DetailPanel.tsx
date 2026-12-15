import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Loader,
  SimpleGrid,
  Skeleton,
  Stack,
  Tabs,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconBinaryTree,
  IconClock,
  IconCopy,
  IconExternalLink,
  IconFolderOpen,
  IconLink,
  IconRefresh,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useAppStore } from '@/stores/app-store';
import { notifications } from '@mantine/notifications';
import { useI18n } from '@/lib/i18n';
import { errorMessage, ipc, normalizeError } from '@/lib/ipc';
import { formatRelative, formatTimestamp, kindColor, kindLabel, shortHash } from '@/lib/format';
import { copyPath, openFile, revealPath } from '@/lib/actions';
import { dirname } from '@/lib/paths';
import { FileManagerIcon } from '@/components/FileManagerIcon';
import { TerminalIcon } from '@/components/TerminalIcon';
import { AheadBehind, BranchBadge, WorktreeCountBadge } from '@/components/Badges';
import { EmptyState } from '@/components/EmptyState';
import { LazyFallback } from '@/components/LazyFallback';
import { FileDetailPanel } from '@/features/files/FileDetailPanel';
import { FolderDetailPanel } from './FolderDetailPanel';
import { MultiSelectionPanel } from './MultiSelectionPanel';
import { PreviewTabBar } from './PreviewTabBar';
import { GitToolbar } from '@/features/git/GitToolbar';
import { WorktreeSection } from '@/features/worktrees/WorktreeSection';

const ChangesTab = lazy(() =>
  import('@/features/git/ChangesTab').then((module) => ({ default: module.ChangesTab })),
);
const LogTab = lazy(() =>
  import('@/features/git/LogTab').then((module) => ({ default: module.LogTab })),
);
const BranchesTab = lazy(() =>
  import('@/features/git/BranchesTab').then((module) => ({ default: module.BranchesTab })),
);
const StashTab = lazy(() =>
  import('@/features/git/StashTab').then((module) => ({ default: module.StashTab })),
);

const GIT_KINDS = new Set(['repository', 'worktree', 'submodule', 'bare']);

const messages = {
  folderSection: 'detailPanel.folderSection',
  repositoriesBelow: 'detailPanel.repositoriesBelow',
  linkedWorktreesBelow: 'detailPanel.linkedWorktreesBelow',
  symlink: 'detailPanel.symlink',
  yes: 'detailPanel.yes',
  no: 'detailPanel.no',
  modified: 'detailPanel.modified',
  brokenGitLink: 'detailPanel.brokenGitLink',
  brokenGitLinkFallback: 'detailPanel.brokenGitLinkFallback',
  currentTabActions: 'detailPanel.currentTabActions',
  openWithDefaultApp: 'detailPanel.openWithDefaultApp',
  openFile: 'detailPanel.openFile',
  reveal: 'detailPanel.reveal',
  copyPath: 'detailPanel.copyPath',
  openParentInTerminal: 'detailPanel.openParentInTerminal',
  openInTerminal: 'detailPanel.openInTerminal',
  openInTerminalAction: 'detailPanel.openInTerminalAction',
  refreshDetails: 'detailPanel.refreshDetails',
  refreshFolder: 'detailPanel.refreshFolder',
  pathNoLongerExists: 'detailPanel.pathNoLongerExists',
  pathRemovedNotification: 'detailPanel.pathRemovedNotification',
  selectDirectory: 'detailPanel.selectDirectory',
  selectDirectoryDescription: 'detailPanel.selectDirectoryDescription',
  pathRemovedDescription: 'detailPanel.pathRemovedDescription',
  notARepository: 'detailPanel.notARepository',
  notARepositoryDescription: 'detailPanel.notARepositoryDescription',
  couldNotLoadRepository: 'detailPanel.couldNotLoadRepository',
  retry: 'detailPanel.retry',
  linkedBadge: 'detailPanel.linkedBadge',
  tabOverview: 'detailPanel.tabOverview',
  tabChanges: 'detailPanel.tabChanges',
  tabLog: 'detailPanel.tabLog',
  tabBranches: 'detailPanel.tabBranches',
  tabStash: 'detailPanel.tabStash',
  repositoryState: 'detailPanel.repositoryState',
  branchStat: 'detailPanel.branchStat',
  stateStat: 'detailPanel.stateStat',
  bareNoWorkingTree: 'detailPanel.bareNoWorkingTree',
  dirtyBadge: 'detailPanel.dirtyBadge',
  cleanBadge: 'detailPanel.cleanBadge',
  stagedCount: 'detailPanel.stagedCount',
  modifiedCount: 'detailPanel.modifiedCount',
  untrackedCount: 'detailPanel.untrackedCount',
  conflictsCount: 'detailPanel.conflictsCount',
  upstreamStat: 'detailPanel.upstreamStat',
  worktreesStat: 'detailPanel.worktreesStat',
  worktreesBare: 'detailPanel.worktreesBare',
  worktreesMain: 'detailPanel.worktreesMain',
  remoteOrigin: 'detailPanel.remoteOrigin',
  copyRemoteUrl: 'detailPanel.copyRemoteUrl',
  recentCommits: 'detailPanel.recentCommits',
  noCommitsYet: 'detailPanel.noCommitsYet',
  gitMetadata: 'detailPanel.gitMetadata',
  commonDir: 'detailPanel.commonDir',
  gitDir: 'detailPanel.gitDir',
  copyCommonDir: 'detailPanel.copyCommonDir',
  copyGitDir: 'detailPanel.copyGitDir',
  gitStatusUnavailable: 'detailPanel.gitStatusUnavailable',
  selectAnotherWorktree: 'detailPanel.selectAnotherWorktree',
  loadingChanges: 'detailPanel.loadingChanges',
  loadingLog: 'detailPanel.loadingLog',
  loadingBranches: 'detailPanel.loadingBranches',
  loadingStash: 'detailPanel.loadingStash',
  searchFolder: 'folderDetailPanel.searchPlaceholder',
  clearSearch: 'appHeader.clearFilterAria',
} as const;

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <div className="dd-stat-label">{label}</div>
      <div className="dd-stat-value">{children}</div>
    </Box>
  );
}

type GitTab = 'overview' | 'changes' | 'log' | 'branches' | 'stash';

/**
 * Actions for the active preview tab, fixed at the right edge of its tab bar.
 *
 * The actions depend on what the active tab shows: a file can be opened with
 * the default application, a folder can be opened in a terminal or refreshed.
 */
function DetailActions({ path }: { path: string | null }) {
  const platform = useAppStore((state) => state.runtime?.platform);
  const folderView = useAppStore((state) => (path ? state.folderViews[path] : undefined));
  const effectivePath = folderView?.currentPath ?? path;
  const tabNode = useAppStore((state) => (path ? state.nodes[path] : undefined));
  const effectiveNode = useAppStore((state) =>
    effectivePath ? state.nodes[effectivePath] : undefined,
  );
  const folderSearch = useAppStore((state) => (path ? (state.folderSearch[path] ?? '') : ''));
  const setFolderSearch = useAppStore((state) => state.setFolderSearch);
  const queryClient = useQueryClient();
  const openTerminalAt = useAppStore((state) => state.openTerminalAt);
  const loadDir = useAppStore((state) => state.loadDir);
  const refreshRepoStatuses = useAppStore((state) => state.refreshRepoStatuses);
  const { t } = useI18n();
  const isFile = effectiveNode?.kind === 'file';
  const isFolderTab = Boolean(tabNode && tabNode.kind !== 'file' && !GIT_KINDS.has(tabNode.kind));
  const isGit = !isFolderTab && (tabNode ? GIT_KINDS.has(tabNode.kind) : Boolean(path));

  if (!effectivePath) return null;

  return (
    <Group gap={1} wrap="nowrap" role="group" aria-label={t(messages.currentTabActions)}>
      {isFile && (
        <Tooltip label={t(messages.openWithDefaultApp)}>
          <ActionIcon
            size={22}
            aria-label={t(messages.openFile)}
            onClick={() => void openFile(effectivePath)}
          >
            <IconExternalLink size={13} />
          </ActionIcon>
        </Tooltip>
      )}
      {isFolderTab && path && (
        <TextInput
          className="dd-folder-search"
          size="xs"
          value={folderSearch}
          placeholder={t(messages.searchFolder)}
          aria-label={t(messages.searchFolder)}
          leftSection={<IconSearch size={12} />}
          rightSectionPointerEvents="all"
          rightSection={
            folderSearch ? (
              <ActionIcon
                size={16}
                aria-label={t(messages.clearSearch)}
                onClick={() => setFolderSearch(path, '')}
              >
                <IconX size={10} />
              </ActionIcon>
            ) : null
          }
          onChange={(event) => setFolderSearch(path, event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !folderSearch) return;
            event.stopPropagation();
            setFolderSearch(path, '');
          }}
        />
      )}
      <Tooltip label={t(messages.reveal)}>
        <ActionIcon
          size={22}
          aria-label={t(messages.reveal)}
          onClick={() => void revealPath(effectivePath)}
        >
          <FileManagerIcon platform={platform} size={13} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={isFile ? t(messages.openParentInTerminal) : t(messages.openInTerminal)}>
        <ActionIcon
          size={22}
          aria-label={t(messages.openInTerminalAction)}
          onClick={() => openTerminalAt(isFile ? dirname(effectivePath) : effectivePath)}
        >
          <TerminalIcon size={14} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t(messages.copyPath)}>
        <ActionIcon
          size={22}
          aria-label={t(messages.copyPath)}
          onClick={() => void copyPath(effectivePath)}
        >
          <IconCopy size={13} />
        </ActionIcon>
      </Tooltip>
      {isFolderTab && (
        <Tooltip label={t(messages.refreshFolder)}>
          <ActionIcon
            size={22}
            aria-label={t(messages.refreshFolder)}
            onClick={() => {
              void loadDir(effectivePath, true).then(() => {
                const state = useAppStore.getState();
                void refreshRepoStatuses(state.children[effectivePath] ?? []);
              });
            }}
          >
            <IconRefresh size={13} />
          </ActionIcon>
        </Tooltip>
      )}
      {isGit && (
        <Tooltip label={t(messages.refreshDetails)}>
          <ActionIcon
            size={22}
            aria-label={t(messages.refreshDetails)}
            onClick={() => {
              void queryClient
                .fetchQuery({
                  queryKey: ['repoDetail', effectivePath],
                  queryFn: () => ipc.getRepoDetail(effectivePath, true),
                  staleTime: 0,
                  retry: false,
                })
                .catch((error: unknown) => console.warn('Repository refresh failed', error));
            }}
          >
            <IconRefresh size={13} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}

/**
 * The right-hand panel.
 *
 * The panel shows one tab per open path, with actions beside the tabs.
 * The content below it is whatever the active tab points at.
 */
export function DetailPanel() {
  const selectedPaths = useAppStore((state) => state.selectedPaths);
  const activePath = useAppStore((state) => state.previewTabs.active);

  // A multi-selection is a bulk action, not a tab: it takes over the panel.
  if (selectedPaths.length > 1) {
    return <MultiSelectionPanel paths={selectedPaths} />;
  }

  return (
    <div className="dd-panel">
      <PreviewTabBar actions={<DetailActions path={activePath} />} />
      <DetailContent path={activePath} />
    </div>
  );
}

function DetailContent({ path }: { path: string | null }) {
  const node = useAppStore((state) => (path ? state.nodes[path] : undefined));
  const previewReturn = useAppStore((state) => state.previewReturn);
  const returnToFolderPreview = useAppStore((state) => state.returnToFolderPreview);
  const openPreviewTab = useAppStore((state) => state.openPreviewTab);
  const [tab, setTab] = useState<GitTab>('overview');
  const queryClient = useQueryClient();
  const handledMissing = useRef<string | null>(null);
  const { locale, t } = useI18n();

  const isGit = node ? GIT_KINDS.has(node.kind) : true;
  const query = useQuery({
    queryKey: ['repoDetail', path],
    queryFn: () => ipc.getRepoDetail(path as string),
    enabled: Boolean(path) && isGit,
    staleTime: 3000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (query.data?.kind === 'bare' && (tab === 'changes' || tab === 'stash')) {
    setTab('overview');
  }

  useEffect(() => {
    if (!query.isError || !path) return;
    if (normalizeError(query.error).code !== 'path_not_found') return;
    if (handledMissing.current === path) return;
    handledMissing.current = path;
    const state = useAppStore.getState();
    state.removeNode(path);
    state.selectPath(null);
    notifications.show({
      title: t(messages.pathNoLongerExists),
      message: t(messages.pathRemovedNotification, { path }),
      color: 'orange',
      autoClose: 9000,
    });
    void state.scanMetadataInPlace();
    void queryClient.invalidateQueries({ queryKey: ['repoDetail'] });
    void queryClient.invalidateQueries({ queryKey: ['git'] });
  }, [query.error, query.isError, queryClient, path, t]);

  if (!path) {
    return (
      <div className="dd-panel-content">
        <EmptyState
          icon={<IconBinaryTree size={24} />}
          title={t(messages.selectDirectory)}
          description={t(messages.selectDirectoryDescription)}
        />
      </div>
    );
  }

  if (node?.kind === 'file') {
    const canReturnToFolder = previewReturn?.filePath === node.path;
    const back = () => {
      if (canReturnToFolder) returnToFolderPreview();
      else openPreviewTab(dirname(node.path));
    };
    // Keyed by path, so another tab starts on its default (rendered) view.
    return <FileDetailPanel key={node.path} node={node} onBack={back} />;
  }

  if (node && !GIT_KINDS.has(node.kind)) {
    return <FolderDetailPanel key={node.path} tabPath={node.path} />;
  }

  if (query.isLoading) {
    return (
      <div className="dd-detail-scroll">
        <Stack gap="sm">
          <Skeleton height={22} width="55%" />
          <Skeleton height={14} width="85%" />
          <Skeleton height={110} />
          <Skeleton height={90} />
        </Stack>
      </div>
    );
  }

  if (query.isError) {
    const code = normalizeError(query.error).code;
    if (code === 'path_not_found') {
      return (
        <div className="dd-panel-content">
          <EmptyState
            icon={<IconAlertCircle size={24} />}
            title={t(messages.pathNoLongerExists)}
            description={t(messages.pathRemovedDescription, { path })}
          />
        </div>
      );
    }
    if (code === 'not_a_repository') {
      // The scan did not find a repository here, so there is nothing to show.
      // That is not a failure, so it does not get a red alert.
      return (
        <div className="dd-panel-content">
          <EmptyState
            icon={<IconFolderOpen size={24} />}
            title={t(messages.notARepository)}
            description={t(messages.notARepositoryDescription, { path })}
          />
        </div>
      );
    }
    return (
      <div className="dd-detail-scroll">
        <Alert
          color="red"
          variant="light"
          title={t(messages.couldNotLoadRepository)}
          icon={<IconAlertCircle size={15} />}
        >
          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
            {errorMessage(query.error)}
          </Text>
          <Button size="xs" mt="sm" variant="light" onClick={() => void query.refetch()}>
            {t(messages.retry)}
          </Button>
        </Alert>
      </div>
    );
  }

  const detail = query.data;
  if (!detail) {
    return (
      <div className="dd-empty">
        <Loader size="sm" color="indigo" />
      </div>
    );
  }

  const git = detail.git;
  const status = detail.status;
  const branchLabel =
    status?.branch ??
    git?.branch ??
    (status?.detached || git?.detached
      ? `detached @ ${shortHash(status?.head ?? git?.head)}`
      : 'unborn');
  const dirty = Boolean(status?.dirty);
  const family = detail.family;
  const linked = family?.worktrees.filter((worktree) => !worktree.isMain).length ?? 0;
  const changeCount =
    (status?.staged ?? 0) +
    (status?.unstaged ?? 0) +
    (status?.untracked ?? 0) +
    (status?.conflicts ?? 0);

  return (
    <>
      <div className="dd-git-detail-head">
        <Group gap={6} wrap="nowrap" style={{ width: '100%', minWidth: 0 }}>
          <Text className="dd-path" title={detail.path} style={{ flex: '1 1 0', minWidth: 0 }}>
            {detail.path}
          </Text>
          {detail.kind === 'worktree' && (
            <Badge
              size="xs"
              variant="outline"
              color="gray"
              radius="sm"
              styles={{
                root: { flex: '0 0 auto' },
                label: { textTransform: 'none', fontSize: 9.5 },
              }}
            >
              {t(messages.linkedBadge)}
            </Badge>
          )}
          <Badge
            size="xs"
            variant="light"
            color={kindColor(detail.kind)}
            radius="sm"
            styles={{ root: { flex: '0 0 auto' }, label: { textTransform: 'none', fontSize: 9.5 } }}
          >
            {kindLabel(detail.kind, locale)}
          </Badge>
        </Group>
      </div>

      <Tabs
        value={tab}
        onChange={(value) => setTab((value as GitTab) ?? 'overview')}
        className="dd-git-tabs"
        keepMounted={false}
      >
        <div className="dd-git-tabbar">
          <Tabs.List>
            <Tabs.Tab value="overview">{t(messages.tabOverview)}</Tabs.Tab>
            {detail.kind !== 'bare' && (
              <Tabs.Tab value="changes">
                <Group gap={4} wrap="nowrap">
                  {t(messages.tabChanges)}
                  {changeCount > 0 && (
                    <Badge
                      size="xs"
                      radius="sm"
                      variant="light"
                      color="orange"
                      styles={{ label: { fontSize: 9, minWidth: 14 } }}
                    >
                      {changeCount}
                    </Badge>
                  )}
                </Group>
              </Tabs.Tab>
            )}
            <Tabs.Tab value="log">{t(messages.tabLog)}</Tabs.Tab>
            <Tabs.Tab value="branches">{t(messages.tabBranches)}</Tabs.Tab>
            {detail.kind !== 'bare' && <Tabs.Tab value="stash">{t(messages.tabStash)}</Tabs.Tab>}
          </Tabs.List>
          <GitToolbar
            repo={detail.path}
            branch={status?.branch ?? git?.branch}
            upstream={status?.upstream ?? null}
            canPull={detail.kind !== 'bare'}
          />
        </div>

        <Tabs.Panel value="overview" className="dd-tab-panel">
          <div className="dd-detail-scroll">
            <Stack gap={10}>
              {detail.error && (
                <Alert
                  color="red"
                  variant="light"
                  title={t(messages.brokenGitLink)}
                  icon={<IconAlertCircle size={15} />}
                >
                  <Text size="xs">{detail.error}</Text>
                </Alert>
              )}

              {status?.error && (
                <Alert
                  color="orange"
                  variant="light"
                  title={t(messages.gitStatusUnavailable)}
                  icon={<IconAlertCircle size={15} />}
                >
                  <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                    {status.error}
                  </Text>
                </Alert>
              )}

              <div className="dd-section">
                <div className="dd-section-head">
                  <Text size="xs" fw={600}>
                    {t(messages.repositoryState)}
                  </Text>
                  <Group gap={5}>
                    <BranchBadge git={git} status={status} size="sm" />
                    <WorktreeCountBadge count={git?.worktreeCount ?? linked} />
                  </Group>
                </div>
                <Box p={10}>
                  <SimpleGrid cols={2} spacing={10} verticalSpacing={6}>
                    <Stat label={t(messages.branchStat)}>{branchLabel}</Stat>
                    <Stat label={t(messages.stateStat)}>
                      <Group gap={5} wrap="nowrap">
                        {detail.kind === 'bare' ? (
                          <Badge
                            size="xs"
                            variant="light"
                            color="grape"
                            radius="sm"
                            styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
                          >
                            {t(messages.bareNoWorkingTree)}
                          </Badge>
                        ) : dirty ? (
                          <Badge
                            size="xs"
                            variant="light"
                            color="orange"
                            radius="sm"
                            styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
                          >
                            {t(messages.dirtyBadge)}
                          </Badge>
                        ) : (
                          <Badge
                            size="xs"
                            variant="light"
                            color="teal"
                            radius="sm"
                            styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
                          >
                            {t(messages.cleanBadge)}
                          </Badge>
                        )}
                        {status && status.staged > 0 && (
                          <Text size="10px" c="dimmed">
                            {t(messages.stagedCount, { count: status.staged })}
                          </Text>
                        )}
                        {status && status.unstaged > 0 && (
                          <Text size="10px" c="dimmed">
                            {t(messages.modifiedCount, { count: status.unstaged })}
                          </Text>
                        )}
                        {status && status.untracked > 0 && (
                          <Text size="10px" c="dimmed">
                            {t(messages.untrackedCount, { count: status.untracked })}
                          </Text>
                        )}
                        {status && status.conflicts > 0 && (
                          <Text size="10px" c="red.5">
                            {t(messages.conflictsCount, { count: status.conflicts })}
                          </Text>
                        )}
                      </Group>
                    </Stat>
                    <Stat label="HEAD">
                      <Text span ff="monospace" size="11px">
                        {shortHash(status?.head ?? git?.head) || '—'}
                      </Text>
                    </Stat>
                    <Stat label={t(messages.upstreamStat)}>
                      <Group gap={5} wrap="nowrap">
                        {status?.upstream ?? '—'}
                        <AheadBehind status={status} />
                      </Group>
                    </Stat>
                    <Stat label={t(messages.worktreesStat)}>
                      {family ? (
                        <Text size="12.5px">
                          {family.bare
                            ? t(messages.worktreesBare, { count: linked })
                            : t(messages.worktreesMain, { count: linked })}
                        </Text>
                      ) : (
                        <Text size="12.5px" c="dimmed">
                          —
                        </Text>
                      )}
                    </Stat>
                    <Stat label={t(messages.remoteOrigin)}>
                      {family?.remoteUrl ? (
                        <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
                          <Text size="11px" ff="monospace" truncate title={family.remoteUrl}>
                            {family.remoteUrl}
                          </Text>
                          <ActionIcon
                            size={18}
                            aria-label={t(messages.copyRemoteUrl)}
                            onClick={() => void copyPath(family.remoteUrl!)}
                          >
                            <IconCopy size={11} />
                          </ActionIcon>
                        </Group>
                      ) : (
                        <Text size="12.5px" c="dimmed">
                          —
                        </Text>
                      )}
                    </Stat>
                  </SimpleGrid>
                </Box>
              </div>

              {family && <WorktreeSection family={family} />}

              <div className="dd-section">
                <div className="dd-section-head">
                  <Group gap={6}>
                    <IconClock size={13} />
                    <Text size="xs" fw={600}>
                      {t(messages.recentCommits)}
                    </Text>
                  </Group>
                  <Text size="10px" c="dimmed">
                    {detail.recentCommits.length}
                  </Text>
                </div>
                {detail.recentCommits.length === 0 ? (
                  <Box p="sm">
                    <Text size="xs" c="dimmed">
                      {t(messages.noCommitsYet)}
                    </Text>
                  </Box>
                ) : (
                  detail.recentCommits.map((commit) => (
                    <div className="dd-commit-row" key={commit.hash}>
                      <Text
                        span
                        ff="monospace"
                        size="10.5px"
                        c="indigo.4"
                        style={{ flex: '0 0 auto' }}
                      >
                        {commit.shortHash}
                      </Text>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <Text size="xs" truncate title={commit.subject}>
                          {commit.subject}
                        </Text>
                        <Text size="10px" c="dimmed" truncate>
                          {commit.author} · {formatRelative(commit.timestamp, locale)}
                        </Text>
                      </div>
                      <Tooltip label={formatTimestamp(commit.timestamp, locale)}>
                        <IconExternalLink size={11} color="var(--mantine-color-dimmed)" />
                      </Tooltip>
                    </div>
                  ))
                )}
              </div>

              <div className="dd-section">
                <div className="dd-section-head">
                  <Text size="xs" fw={600}>
                    {t(messages.gitMetadata)}
                  </Text>
                </div>
                <Box p="sm">
                  <Stack gap={7}>
                    <Group justify="space-between" gap="xs" wrap="nowrap">
                      <Text size="10px" c="dimmed" style={{ flex: '0 0 auto' }}>
                        {t(messages.commonDir)}
                      </Text>
                      <Group gap={2} wrap="nowrap" style={{ minWidth: 0 }}>
                        <Text
                          className="dd-path"
                          title={git?.commonDir ?? ''}
                          style={{ maxWidth: 300 }}
                        >
                          {git?.commonDir ?? '—'}
                        </Text>
                        {git?.commonDir && (
                          <ActionIcon
                            size={18}
                            aria-label={t(messages.copyCommonDir)}
                            onClick={() => void copyPath(git.commonDir!)}
                          >
                            <IconCopy size={10} />
                          </ActionIcon>
                        )}
                      </Group>
                    </Group>
                    <Group justify="space-between" gap="xs" wrap="nowrap">
                      <Text size="10px" c="dimmed" style={{ flex: '0 0 auto' }}>
                        {t(messages.gitDir)}
                      </Text>
                      <Group gap={2} wrap="nowrap" style={{ minWidth: 0 }}>
                        <Text
                          className="dd-path"
                          title={git?.gitDir ?? ''}
                          style={{ maxWidth: 300 }}
                        >
                          {git?.gitDir ?? '—'}
                        </Text>
                        {git?.gitDir && (
                          <ActionIcon
                            size={18}
                            aria-label={t(messages.copyGitDir)}
                            onClick={() => void copyPath(git.gitDir!)}
                          >
                            <IconCopy size={10} />
                          </ActionIcon>
                        )}
                      </Group>
                    </Group>
                    {git?.brokenReason && (
                      <>
                        <Divider />
                        <Text size="xs" c="red.5">
                          {git.brokenReason}
                        </Text>
                      </>
                    )}
                  </Stack>
                </Box>
              </div>

              <Group justify="space-between">
                <Text size="10px" c="dimmed">
                  {t(messages.selectAnotherWorktree)}
                </Text>
                <Button
                  size="xs"
                  variant="subtle"
                  leftSection={<IconLink size={12} />}
                  onClick={() => void copyPath(detail.path)}
                >
                  {t(messages.copyPath)}
                </Button>
              </Group>
            </Stack>
          </div>
        </Tabs.Panel>

        {detail.kind !== 'bare' && (
          <Tabs.Panel value="changes" className="dd-tab-panel">
            <Suspense fallback={<LazyFallback label={t(messages.loadingChanges)} />}>
              <ChangesTab repo={detail.path} />
            </Suspense>
          </Tabs.Panel>
        )}

        <Tabs.Panel value="log" className="dd-tab-panel">
          <Suspense fallback={<LazyFallback label={t(messages.loadingLog)} />}>
            <LogTab repo={detail.path} />
          </Suspense>
        </Tabs.Panel>

        <Tabs.Panel value="branches" className="dd-tab-panel">
          <Suspense fallback={<LazyFallback label={t(messages.loadingBranches)} />}>
            <BranchesTab repo={detail.path} isBare={detail.kind === 'bare'} />
          </Suspense>
        </Tabs.Panel>

        {detail.kind !== 'bare' && (
          <Tabs.Panel value="stash" className="dd-tab-panel">
            <Suspense fallback={<LazyFallback label={t(messages.loadingStash)} />}>
              <StashTab repo={detail.path} />
            </Suspense>
          </Tabs.Panel>
        )}
      </Tabs>
    </>
  );
}

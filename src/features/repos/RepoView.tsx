import { useDeferredValue, useMemo } from 'react';
import { ActionIcon, Badge, Group, Loader, Stack, Text, ThemeIcon, Tooltip } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCopy,
  IconDatabase,
  IconGitBranch,
  IconGitFork,
  IconLink,
  IconLock,
  IconRefresh,
} from '@tabler/icons-react';
import { useI18n } from '@/lib/i18n';
import { useAppStore } from '@/stores/app-store';
import { shortHash } from '@/lib/format';
import { basename } from '@/lib/paths';
import { copyPath, revealPath } from '@/lib/actions';
import type { GitStatus, RepoFamily, WorktreeInfo } from '@/lib/types';
import { EmptyState } from '@/components/EmptyState';
import { FileManagerIcon } from '@/components/FileManagerIcon';
import { TerminalIcon } from '@/components/TerminalIcon';
import { AheadBehind, DirtyDot } from '@/components/Badges';

const EMPTY_STATUSES: Record<string, GitStatus> = {};

const messages = {
  panelTitle: 'repoView.panelTitle',
  repositoryFamilies: 'repoView.repositoryFamilies',
  discovering: 'repoView.discovering',
  scanFailed: 'repoView.scanFailed',
  notScannedYet: 'repoView.notScannedYet',
  rescanToDiscover: 'repoView.rescanToDiscover',
  rescanRoot: 'repoView.rescanRoot',
  familyCountSingular: 'repoView.familyCountSingular',
  familyCountPlural: 'repoView.familyCountPlural',
  scanSummary: 'repoView.scanSummary',
  scanIssueSingular: 'repoView.scanIssueSingular',
  scanIssuePlural: 'repoView.scanIssuePlural',
  noMatchingWorktrees: 'repoView.noMatchingWorktrees',
  noRepositoriesFound: 'repoView.noRepositoriesFound',
  tryAnotherSearch: 'repoView.tryAnotherSearch',
  adjustRootsTip: 'repoView.adjustRootsTip',
  clearSearchAndFilter: 'repoView.clearSearchAndFilter',
  badgeMain: 'repoView.badgeMain',
  badgeLinked: 'repoView.badgeLinked',
  badgeExternal: 'repoView.badgeExternal',
  badgePrunable: 'repoView.badgePrunable',
  badgeBare: 'repoView.badgeBare',
  linkedCount: 'repoView.linkedCount',
  detachedAt: 'repoView.detachedAt',
  unborn: 'repoView.unborn',
  externalTooltip: 'repoView.externalTooltip',
  lockedTooltip: 'repoView.lockedTooltip',
  prunableTooltip: 'repoView.prunableTooltip',
  revealTooltip: 'repoView.revealTooltip',
  revealWorktreeAria: 'repoView.revealWorktreeAria',
  openInTerminalTooltip: 'repoView.openInTerminalTooltip',
  openWorktreeInTerminalAria: 'repoView.openWorktreeInTerminalAria',
  copyPathTooltip: 'repoView.copyPathTooltip',
  copyWorktreePathAria: 'repoView.copyWorktreePathAria',
  copyRemoteUrlTooltip: 'repoView.copyRemoteUrlTooltip',
  copyRemoteUrlAria: 'repoView.copyRemoteUrlAria',
  inspectTarget: 'repoView.inspectTarget',
  noWorktreesForRepo: 'repoView.noWorktreesForRepo',
} as const;

function familyTitle(family: RepoFamily): string {
  if (family.mainWorktreePath) return basename(family.mainWorktreePath);
  return basename(family.commonDir);
}

function WorktreeBranch({ worktree }: { worktree: WorktreeInfo }) {
  const { t } = useI18n();
  const detached = worktree.detached;
  const label =
    worktree.branch ??
    (detached ? t(messages.detachedAt, { hash: shortHash(worktree.head) }) : t(messages.unborn));
  return (
    <Badge
      size="xs"
      variant="light"
      color={detached ? 'orange' : 'indigo'}
      radius="sm"
      leftSection={<IconGitBranch size={9} />}
      styles={{
        label: {
          textTransform: 'none',
          fontFamily: 'var(--mantine-font-family-monospace)',
          fontSize: 10,
        },
      }}
      maw={180}
    >
      <Text span size="10px" truncate>
        {label}
      </Text>
    </Badge>
  );
}

function WorktreeRow({ worktree }: { worktree: WorktreeInfo }) {
  const { t } = useI18n();
  const platform = useAppStore((state) => state.runtime?.platform);
  const selectPath = useAppStore((state) => state.selectPath);
  const openTerminalAt = useAppStore((state) => state.openTerminalAt);
  const status = useAppStore((state) => state.statuses[worktree.path]);
  const selected = useAppStore((state) => state.selectedPath === worktree.path);

  return (
    <div
      className="dd-worktree-row"
      data-selected={selected || undefined}
      tabIndex={worktree.prunable ? undefined : 0}
      role="button"
      aria-label={t(messages.inspectTarget, { target: worktree.branch ?? worktree.path })}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || worktree.prunable) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectPath(worktree.path);
        }
      }}
      style={{ cursor: worktree.prunable ? 'default' : 'pointer' }}
      onClick={() => {
        if (!worktree.prunable) selectPath(worktree.path);
      }}
    >
      <Badge
        size="xs"
        radius="sm"
        variant={worktree.isMain ? 'filled' : 'light'}
        color={worktree.isMain ? 'indigo' : 'violet'}
        styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
        style={{ flex: '0 0 auto' }}
      >
        {worktree.isMain ? t(messages.badgeMain) : t(messages.badgeLinked)}
      </Badge>
      {worktree.external && (
        <Tooltip label={t(messages.externalTooltip)}>
          <Badge
            size="xs"
            variant="outline"
            color="gray"
            radius="sm"
            styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
          >
            {t(messages.badgeExternal)}
          </Badge>
        </Tooltip>
      )}
      <WorktreeBranch worktree={worktree} />
      <Text className="dd-path" style={{ flex: '1 1 auto', minWidth: 0 }} title={worktree.path}>
        {worktree.path}
      </Text>
      <DirtyDot status={status} />
      <AheadBehind status={status} />
      {worktree.locked && (
        <Tooltip label={t(messages.lockedTooltip)}>
          <IconLock size={11} color="var(--mantine-color-gray-5)" />
        </Tooltip>
      )}
      {worktree.prunable && (
        <Tooltip label={t(messages.prunableTooltip)}>
          <Badge
            size="xs"
            variant="light"
            color="orange"
            radius="sm"
            styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
          >
            {t(messages.badgePrunable)}
          </Badge>
        </Tooltip>
      )}
      <Group
        gap={1}
        wrap="nowrap"
        className="dd-row-actions"
        onClick={(event) => event.stopPropagation()}
      >
        {!worktree.prunable && (
          <>
            <Tooltip label={t(messages.revealTooltip)}>
              <ActionIcon
                size={22}
                aria-label={t(messages.revealWorktreeAria)}
                onClick={() => void revealPath(worktree.path)}
              >
                <FileManagerIcon platform={platform} size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t(messages.openInTerminalTooltip)}>
              <ActionIcon
                size={22}
                aria-label={t(messages.openWorktreeInTerminalAria)}
                onClick={() => openTerminalAt(worktree.path)}
              >
                <TerminalIcon size={13} />
              </ActionIcon>
            </Tooltip>
          </>
        )}
        <Tooltip label={t(messages.copyPathTooltip)}>
          <ActionIcon
            size={22}
            aria-label={t(messages.copyWorktreePathAria)}
            onClick={() => void copyPath(worktree.path)}
          >
            <IconCopy size={12} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </div>
  );
}

function FamilyCard({ family }: { family: RepoFamily }) {
  const { t } = useI18n();
  const selectPath = useAppStore((state) => state.selectPath);
  const status = useAppStore((state) => state.statuses[family.mainWorktreePath ?? '']);
  const linked = family.worktrees.filter((worktree) => !worktree.isMain).length;
  const mainPath = family.mainWorktreePath ?? family.worktrees[0]?.path ?? family.commonDir;
  const mainWorktree = family.worktrees.find((worktree) => worktree.path === mainPath);
  const mainMissing = Boolean(mainWorktree?.prunable);

  return (
    <div className="dd-family-card">
      <div
        style={{
          padding: '6px 10px',
          background: 'var(--dd-chrome)',
          borderBottom: '1px solid var(--dd-border-soft, var(--mantine-color-default-border))',
          cursor: mainMissing ? 'default' : 'pointer',
        }}
        onClick={() => {
          if (!mainMissing) selectPath(mainPath);
        }}
      >
        <Group justify="space-between" wrap="nowrap" gap={8}>
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <ThemeIcon
              size={22}
              radius="sm"
              variant="light"
              color={family.bare ? 'grape' : 'indigo'}
            >
              {family.bare ? <IconDatabase size={13} /> : <IconGitBranch size={13} />}
            </ThemeIcon>
            <div style={{ minWidth: 0 }}>
              <Group gap={6} wrap="nowrap">
                <Text size="sm" fw={600} truncate>
                  {familyTitle(family)}
                </Text>
                {family.bare && (
                  <Badge
                    size="xs"
                    variant="light"
                    color="grape"
                    radius="sm"
                    styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
                  >
                    {t(messages.badgeBare)}
                  </Badge>
                )}
                <DirtyDot status={status} />
                <AheadBehind status={status} />
              </Group>
              <Text className="dd-path" title={family.commonDir}>
                {family.commonDir}
              </Text>
            </div>
          </Group>
          <Group gap={6} wrap="nowrap" style={{ flex: '0 0 auto' }}>
            <Badge
              size="xs"
              variant="light"
              color="violet"
              radius="sm"
              leftSection={<IconGitFork size={9} />}
              styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
            >
              {t(messages.linkedCount, { count: linked })}
            </Badge>
            {family.remoteUrl && (
              <Tooltip label={t(messages.copyRemoteUrlTooltip, { url: family.remoteUrl })}>
                <ActionIcon
                  size={22}
                  aria-label={t(messages.copyRemoteUrlAria)}
                  onClick={() => void copyPath(family.remoteUrl!)}
                >
                  <IconLink size={12} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Group>
      </div>
      {family.worktrees.length === 0 ? (
        <div style={{ padding: '10px 12px' }}>
          <Text size="xs" c="dimmed">
            {t(messages.noWorktreesForRepo)}
          </Text>
        </div>
      ) : (
        family.worktrees.map((worktree) => <WorktreeRow key={worktree.path} worktree={worktree} />)
      )}
    </div>
  );
}

export function RepoView() {
  const { t } = useI18n();
  const scan = useAppStore((state) => state.scan);
  const scanning = useAppStore((state) => state.scanning);
  const scanError = useAppStore((state) => state.scanError);
  const scanActive = useAppStore((state) => state.scanActive);

  const setSearch = useAppStore((state) => state.setSearch);
  const setFilter = useAppStore((state) => state.setFilter);
  const rawSearch = useAppStore((state) => state.search);
  const search = useDeferredValue(rawSearch).trim().toLowerCase();
  const filter = useAppStore((state) => state.filter);
  const statuses = useAppStore((state) =>
    state.filter === 'dirty' ? state.statuses : EMPTY_STATUSES,
  );
  const families = useMemo(
    () =>
      (scan?.families ?? []).flatMap((family) => {
        const familyMatches = `${familyTitle(family)} ${family.commonDir}`
          .toLowerCase()
          .includes(search);
        const worktrees = family.worktrees.filter((worktree) => {
          if (
            search &&
            !familyMatches &&
            !`${worktree.path} ${worktree.branch ?? ''}`.toLowerCase().includes(search)
          )
            return false;
          if (filter === 'dirty') return Boolean(statuses[worktree.path]?.dirty);
          if (filter === 'worktrees') return !worktree.isMain;
          if (filter === 'repositories') return worktree.isMain;
          if (filter === 'broken') return worktree.prunable;
          return true;
        });
        if (
          worktrees.length === 0 &&
          !(family.bare && familyMatches && (filter === 'all' || filter === 'repositories'))
        )
          return [];
        return [worktrees.length === family.worktrees.length ? family : { ...family, worktrees }];
      }),
    [scan?.families, search, filter, statuses],
  );

  if (!scan && scanning) {
    return (
      <div className="dd-panel dd-repo-panel">
        <div className="dd-panel-head">
          <Text size="10.5px" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: 0.6 }}>
            {t(messages.panelTitle)}
          </Text>
        </div>
        <div className="dd-empty">
          <Loader size="sm" color="indigo" />
          <Text size="xs" c="dimmed">
            {t(messages.discovering)}
          </Text>
        </div>
      </div>
    );
  }

  if (!scan) {
    return (
      <div className="dd-panel dd-repo-panel">
        <div className="dd-panel-head">
          <Text size="10.5px" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: 0.6 }}>
            {t(messages.panelTitle)}
          </Text>
        </div>
        <EmptyState
          icon={<IconAlertTriangle size={24} />}
          title={scanError ? t(messages.scanFailed) : t(messages.notScannedYet)}
          description={scanError ?? t(messages.rescanToDiscover)}
          action={{
            label: t(messages.rescanRoot),
            onClick: () => void scanActive(),
            icon: <IconRefresh size={13} />,
          }}
          color="red"
        />
      </div>
    );
  }

  return (
    <div className="dd-panel dd-repo-panel">
      <div className="dd-panel-head">
        <Group gap={6} wrap="nowrap">
          <Text size="10.5px" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: 0.6 }}>
            {t(messages.repositoryFamilies)}
          </Text>
          <span className="dd-scan-badge">
            {t(families.length === 1 ? messages.familyCountSingular : messages.familyCountPlural, {
              count: families.length,
            })}
          </span>
          <span className="dd-scan-badge">
            {t(messages.scanSummary, {
              repos: scan?.repos ?? 0,
              worktrees: scan?.worktrees ?? 0,
            })}
          </span>
        </Group>
        <Tooltip label={t(messages.rescanRoot)}>
          <ActionIcon
            size={22}
            aria-label={t(messages.rescanRoot)}
            onClick={() => void scanActive()}
            disabled={scanning}
          >
            <IconRefresh size={13} className={scanning ? 'dd-spin' : undefined} />
          </ActionIcon>
        </Tooltip>
      </div>

      {scan && scan.issues.length > 0 && (
        <Group
          gap={5}
          wrap="nowrap"
          style={{
            padding: '5px 10px',
            borderBottom: '1px solid var(--mantine-color-default-border)',
            color: 'var(--mantine-color-yellow-6)',
            fontSize: 10.5,
          }}
        >
          <IconAlertTriangle size={11} />
          <Text span size="10.5px" c="yellow.6">
            {t(scan.issues.length === 1 ? messages.scanIssueSingular : messages.scanIssuePlural, {
              count: scan.issues.length,
            })}
          </Text>
        </Group>
      )}

      {families.length === 0 ? (
        <EmptyState
          icon={<IconGitBranch size={24} />}
          title={
            search || filter !== 'all'
              ? t(messages.noMatchingWorktrees)
              : t(messages.noRepositoriesFound)
          }
          description={
            search || filter !== 'all' ? t(messages.tryAnotherSearch) : t(messages.adjustRootsTip)
          }
          action={
            search || filter !== 'all'
              ? {
                  label: t(messages.clearSearchAndFilter),
                  onClick: () => {
                    setSearch('');
                    setFilter('all');
                  },
                }
              : {
                  label: t(messages.rescanRoot),
                  onClick: () => void scanActive(),
                  icon: <IconRefresh size={13} />,
                }
          }
        />
      ) : (
        <div className="dd-tree-scroll" style={{ padding: 8 }}>
          <Stack gap={8}>
            {families.map((family) => (
              <FamilyCard key={family.commonDir} family={family} />
            ))}
          </Stack>
        </div>
      )}
    </div>
  );
}

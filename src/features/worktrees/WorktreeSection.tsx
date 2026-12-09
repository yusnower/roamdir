import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import { open } from '@tauri-apps/plugin-dialog';
import {
  IconAlertTriangle,
  IconCopy,
  IconDots,
  IconGitFork,
  IconLock,
  IconLockOpen,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Trans, useI18n } from '@/lib/i18n';
import { errorMessage, ipc } from '@/lib/ipc';
import type { RepoFamily, WorktreeInfo } from '@/lib/types';
import { copyPath, revealPath } from '@/lib/actions';
import { useAppStore } from '@/stores/app-store';
import { BranchBadge, DirtyDot } from '@/components/Badges';
import { useGitOperation } from '@/features/git/useGitOperation';
import { FileManagerIcon } from '@/components/FileManagerIcon';
import { worktreeNoticeText } from './notices';

const messages = {
  badgeMain: 'worktreeSection.badgeMain',
  badgeLinked: 'worktreeSection.badgeLinked',
  badgeExternal: 'worktreeSection.badgeExternal',
  badgePrunable: 'worktreeSection.badgePrunable',
  outsideScanRootTooltip: 'worktreeSection.outsideScanRootTooltip',
  prunableTooltip: 'worktreeSection.prunableTooltip',
  worktreeActionsAria: 'worktreeSection.worktreeActionsAria',
  reveal: 'worktreeSection.reveal',
  copyPath: 'worktreeSection.copyPath',
  unlockWorktree: 'worktreeSection.unlockWorktree',
  lockWorktree: 'worktreeSection.lockWorktree',
  repairMetadata: 'worktreeSection.repairMetadata',
  removeWorktreeEllipsis: 'worktreeSection.removeWorktreeEllipsis',
  pruneStaleMetadata: 'worktreeSection.pruneStaleMetadata',
  worktrees: 'worktreeSection.worktrees',
  mainPlusLinked: 'worktreeSection.mainPlusLinked',
  linkedCount: 'worktreeSection.linkedCount',
  pruneStaleMetadataTooltip: 'worktreeSection.pruneStaleMetadataTooltip',
  pruneStaleWorktreesAria: 'worktreeSection.pruneStaleWorktreesAria',
  newWorktreeTooltip: 'worktreeSection.newWorktreeTooltip',
  createWorktreeAria: 'worktreeSection.createWorktreeAria',
  noWorktreesRegistered: 'worktreeSection.noWorktreesRegistered',
  newWorktreeTitle: 'worktreeSection.newWorktreeTitle',
  repositoryLabel: 'worktreeSection.repositoryLabel',
  newBranch: 'worktreeSection.newBranch',
  existingBranch: 'worktreeSection.existingBranch',
  branchName: 'worktreeSection.branchName',
  baseRevision: 'worktreeSection.baseRevision',
  baseRevisionHint: 'worktreeSection.baseRevisionHint',
  branch: 'worktreeSection.branch',
  chooseBranch: 'worktreeSection.chooseBranch',
  noLocalBranches: 'worktreeSection.noLocalBranches',
  destinationFolder: 'worktreeSection.destinationFolder',
  destinationHint: 'worktreeSection.destinationHint',
  browse: 'worktreeSection.browse',
  cancel: 'worktreeSection.cancel',
  createWorktree: 'worktreeSection.createWorktree',
  removeWorktreeTitle: 'worktreeSection.removeWorktreeTitle',
  checkingPreflight: 'worktreeSection.checkingPreflight',
  couldNotInspect: 'worktreeSection.couldNotInspect',
  lockedBadge: 'worktreeSection.lockedBadge',
  unpushedCount: 'worktreeSection.unpushedCount',
  untrackedCount: 'worktreeSection.untrackedCount',
  notSafeToRemove: 'worktreeSection.notSafeToRemove',
  safeToRemove: 'worktreeSection.safeToRemove',
  safeToRemoveBody: 'worktreeSection.safeToRemoveBody',
  unlock: 'worktreeSection.unlock',
  removeWorktree: 'worktreeSection.removeWorktree',
  pruneConfirmTitle: 'worktreeSection.pruneConfirmTitle',
  pruneConfirmBody: 'worktreeSection.pruneConfirmBody',
  prune: 'worktreeSection.prune',
  pickDestinationTitle: 'worktreeSection.pickDestinationTitle',
} as const;

function WorktreeRow({
  worktree,
  busy,
  onRemove,
  onLock,
  onUnlock,
  onPrune,
  onRepair,
}: {
  worktree: WorktreeInfo;
  busy: boolean;
  onRemove: () => void;
  onLock: () => void;
  onUnlock: () => void;
  onPrune: () => void;
  onRepair: () => void;
}) {
  const { t } = useI18n();
  const status = useAppStore((state) => state.statuses[worktree.path]);
  const platform = useAppStore((state) => state.runtime?.platform);
  return (
    <div className="dd-worktree-row">
      <Badge
        size="xs"
        radius="sm"
        variant={worktree.isMain ? 'filled' : 'light'}
        color={worktree.isMain ? 'indigo' : 'violet'}
        styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
      >
        {worktree.isMain ? t(messages.badgeMain) : t(messages.badgeLinked)}
      </Badge>
      <Tooltip label={worktree.path}>
        <BranchBadge
          git={{
            kind: 'repository',
            branch: worktree.branch,
            head: worktree.head,
            detached: worktree.detached,
            worktreeCount: 0,
            locked: worktree.locked,
            prunable: worktree.prunable,
          }}
        />
      </Tooltip>
      <Text className="dd-path" style={{ flex: '1 1 auto', minWidth: 0 }} title={worktree.path}>
        {worktree.path}
      </Text>
      {worktree.external && (
        <Tooltip label={t(messages.outsideScanRootTooltip)}>
          <Badge
            size="xs"
            variant="outline"
            color="gray"
            radius="sm"
            styles={{ label: { textTransform: 'none', fontSize: 9 } }}
          >
            {t(messages.badgeExternal)}
          </Badge>
        </Tooltip>
      )}
      {worktree.locked && <IconLock size={11} color="var(--mantine-color-gray-5)" />}
      {worktree.prunable && (
        <Tooltip label={t(messages.prunableTooltip)}>
          <Badge
            size="xs"
            variant="light"
            color="orange"
            radius="sm"
            styles={{ label: { textTransform: 'none', fontSize: 9 } }}
          >
            {t(messages.badgePrunable)}
          </Badge>
        </Tooltip>
      )}
      <DirtyDot status={status} />
      <Menu position="bottom-end" withinPortal width={190}>
        <Menu.Target>
          <ActionIcon size={20} aria-label={t(messages.worktreeActionsAria)} disabled={busy}>
            <IconDots size={12} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            leftSection={<FileManagerIcon platform={platform} size={13} />}
            disabled={worktree.prunable}
            onClick={() => void revealPath(worktree.path)}
          >
            {t(messages.reveal)}
          </Menu.Item>
          <Menu.Item
            leftSection={<IconCopy size={13} />}
            onClick={() => void copyPath(worktree.path)}
          >
            {t(messages.copyPath)}
          </Menu.Item>
          {!worktree.isMain && !worktree.prunable && (
            <>
              <Menu.Divider />
              {worktree.locked ? (
                <Menu.Item leftSection={<IconLockOpen size={13} />} onClick={onUnlock}>
                  {t(messages.unlockWorktree)}
                </Menu.Item>
              ) : (
                <Menu.Item leftSection={<IconLock size={13} />} onClick={onLock}>
                  {t(messages.lockWorktree)}
                </Menu.Item>
              )}
              <Menu.Item leftSection={<IconRefresh size={13} />} onClick={onRepair}>
                {t(messages.repairMetadata)}
              </Menu.Item>
            </>
          )}
          {!worktree.isMain && (
            <>
              <Menu.Divider />
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={13} />}
                disabled={worktree.prunable}
                onClick={onRemove}
              >
                {t(messages.removeWorktreeEllipsis)}
              </Menu.Item>
            </>
          )}
          {worktree.prunable && (
            <>
              <Menu.Divider />
              <Menu.Item leftSection={<IconRefresh size={13} />} onClick={onPrune}>
                {t(messages.pruneStaleMetadata)}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
    </div>
  );
}

export function WorktreeSection({ family }: { family: RepoFamily }) {
  const { t } = useI18n();
  const [createOpen, setCreateOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<WorktreeInfo | null>(null);
  const [branchMode, setBranchMode] = useState<'new' | 'existing'>('new');
  const [newBranch, setNewBranch] = useState('');
  const [existingBranch, setExistingBranch] = useState<string | null>(null);
  const [base, setBase] = useState('');
  const [destination, setDestination] = useState('');

  const removeDeletedPath = useAppStore((state) => state.removeDeletedPath);
  const operation = useGitOperation({
    inPlaceFor: [
      'remove_worktree',
      'lock_worktree',
      'unlock_worktree',
      'repair_worktrees',
      'prune_worktrees',
    ],
    onSuccess: (result) => {
      if (!result.ok) return;
      if (result.kind === 'remove_worktree') {
        removeDeletedPath(result.target ?? removeTarget?.path ?? '');
      }
      if (result.kind === 'create_worktree') {
        setCreateOpen(false);
        setNewBranch('');
        setExistingBranch(null);
        setBase('');
        setDestination('');
      }
      if (result.kind === 'remove_worktree') {
        setRemoveTarget(null);
      }
    },
  });
  const busy = operation.isPending;
  const repoPath = family.bare
    ? family.commonDir
    : (family.worktrees.find((worktree) => worktree.isMain && !worktree.prunable)?.path ??
      family.mainWorktreePath ??
      family.worktrees.find((worktree) => !worktree.prunable)?.path ??
      family.commonDir);
  const linked = family.worktrees.filter((worktree) => !worktree.isMain).length;
  const hasPrunable = family.worktrees.some((worktree) => worktree.prunable);

  const refsQuery = useQuery({
    queryKey: ['git', repoPath, 'refs'],
    queryFn: () => ipc.getGitRefs(repoPath),
    enabled: createOpen,
    staleTime: 3000,
  });

  const preflightQuery = useQuery({
    queryKey: ['worktreePreflight', removeTarget?.path],
    queryFn: () => ipc.preflightWorktreeRemove(removeTarget!.path),
    enabled: Boolean(removeTarget && !removeTarget.prunable),
    staleTime: 0,
  });

  const existingOptions = useMemo(
    () =>
      (refsQuery.data?.local ?? [])
        // GitReference.current is a boolean branch marker, not a React ref.
        // eslint-disable-next-line react-hooks/refs
        .filter((gitRef) => !gitRef.current)
        .map((gitRef) => ({ value: gitRef.name, label: gitRef.name })),
    [refsQuery.data],
  );

  const pickDestination = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: t(messages.pickDestinationTitle),
      });
      if (typeof selected === 'string') setDestination(selected);
    } catch {
      // The picker can be cancelled.
    }
  };

  const submitCreate = () => {
    const branch = branchMode === 'new' ? newBranch.trim() : (existingBranch ?? '');
    if (!branch || !destination.trim()) return;
    operation.mutate({
      kind: 'create_worktree',
      payload: {
        repo: repoPath,
        path: destination.trim(),
        branch,
        createBranch: branchMode === 'new',
        base: branchMode === 'new' ? base.trim() || null : null,
      },
    });
  };

  const lock = (worktree: WorktreeInfo) =>
    operation.mutate({
      kind: 'lock_worktree',
      payload: { path: worktree.path, reason: 'Locked from RoamDir' },
    });
  const unlock = (worktree: WorktreeInfo) =>
    operation.mutate({ kind: 'unlock_worktree', payload: { path: worktree.path } });
  const repair = (worktree: WorktreeInfo) =>
    operation.mutate({ kind: 'repair_worktrees', payload: { path: worktree.path } });
  const prune = () =>
    modals.openConfirmModal({
      title: t(messages.pruneConfirmTitle),
      centered: true,
      children: <Text size="sm">{t(messages.pruneConfirmBody)}</Text>,
      labels: { confirm: t(messages.prune), cancel: t(messages.cancel) },
      onConfirm: () =>
        operation.mutate({
          kind: 'prune_worktrees',
          payload: { repo: family.commonDir },
        }),
    });

  const preflight = preflightQuery.data;

  return (
    <>
      <div className="dd-section">
        <div className="dd-section-head">
          <Group gap={6}>
            <IconGitFork size={13} />
            <Text size="xs" fw={600}>
              {t(messages.worktrees)}
            </Text>
            <Badge
              size="xs"
              variant="light"
              color="violet"
              radius="sm"
              styles={{ label: { textTransform: 'none', fontSize: 9.5 } }}
            >
              {t(family.bare ? messages.linkedCount : messages.mainPlusLinked, { count: linked })}
            </Badge>
          </Group>
          <Group gap={2}>
            {hasPrunable && (
              <Tooltip label={t(messages.pruneStaleMetadataTooltip)}>
                <ActionIcon
                  size={22}
                  aria-label={t(messages.pruneStaleWorktreesAria)}
                  disabled={busy}
                  onClick={prune}
                >
                  <IconRefresh size={12} />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={t(messages.newWorktreeTooltip)}>
              <ActionIcon
                size={22}
                aria-label={t(messages.createWorktreeAria)}
                onClick={() => setCreateOpen(true)}
              >
                <IconPlus size={13} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </div>
        {family.worktrees.length === 0 ? (
          <Box p={10}>
            <Text size="xs" c="dimmed">
              {t(messages.noWorktreesRegistered)}
            </Text>
          </Box>
        ) : (
          family.worktrees.map((worktree) => (
            <WorktreeRow
              key={worktree.path}
              worktree={worktree}
              busy={busy}
              onRemove={() => setRemoveTarget(worktree)}
              onLock={() => lock(worktree)}
              onUnlock={() => unlock(worktree)}
              onPrune={prune}
              onRepair={() => repair(worktree)}
            />
          ))
        )}
      </div>

      <Modal
        closeButtonProps={{ 'aria-label': t('common.close') }}
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t(messages.newWorktreeTitle)}
        centered
        size="md"
      >
        <Stack gap="sm">
          <Text size="10px" c="dimmed">
            {t(messages.repositoryLabel)}
            <span style={{ fontFamily: 'var(--mantine-font-family-monospace)' }}>{repoPath}</span>
          </Text>
          <SegmentedControl
            size="xs"
            value={branchMode}
            onChange={(value) => setBranchMode(value as 'new' | 'existing')}
            data={[
              { value: 'new', label: t(messages.newBranch) },
              { value: 'existing', label: t(messages.existingBranch) },
            ]}
          />
          {branchMode === 'new' ? (
            <>
              <TextInput
                label={t(messages.branchName)}
                size="xs"
                value={newBranch}
                onChange={(event) => setNewBranch(event.currentTarget.value)}
                placeholder="feature/my-work"
              />
              <TextInput
                label={t(messages.baseRevision)}
                description={t(messages.baseRevisionHint)}
                size="xs"
                value={base}
                onChange={(event) => setBase(event.currentTarget.value)}
                placeholder="HEAD"
              />
            </>
          ) : (
            <Select
              label={t(messages.branch)}
              size="xs"
              data={existingOptions}
              value={existingBranch}
              onChange={setExistingBranch}
              placeholder={t(messages.chooseBranch)}
              searchable
              nothingFoundMessage={t(messages.noLocalBranches)}
            />
          )}
          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput
              label={t(messages.destinationFolder)}
              description={t(messages.destinationHint)}
              size="xs"
              value={destination}
              onChange={(event) => setDestination(event.currentTarget.value)}
              placeholder="/path/to/new-worktree"
              style={{ flex: 1 }}
            />
            <Button size="xs" variant="default" onClick={() => void pickDestination()}>
              {t(messages.browse)}
            </Button>
          </Group>
          <Group justify="flex-end" gap="xs">
            <Button size="xs" variant="default" onClick={() => setCreateOpen(false)}>
              {t(messages.cancel)}
            </Button>
            <Button
              size="xs"
              loading={busy}
              disabled={
                !destination.trim() || (branchMode === 'new' ? !newBranch.trim() : !existingBranch)
              }
              onClick={submitCreate}
            >
              {t(messages.createWorktree)}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        closeButtonProps={{ 'aria-label': t('common.close') }}
        opened={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title={t(messages.removeWorktreeTitle)}
        centered
        size="md"
      >
        {!removeTarget ? null : preflightQuery.isLoading ? (
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="xs" c="dimmed">
              {t(messages.checkingPreflight)}
            </Text>
          </Group>
        ) : preflightQuery.isError ? (
          <Alert
            color="red"
            variant="light"
            title={t(messages.couldNotInspect)}
            icon={<IconAlertTriangle size={15} />}
          >
            <Text size="xs">{errorMessage(preflightQuery.error)}</Text>
          </Alert>
        ) : preflight ? (
          <Stack gap="sm">
            <Text size="11px" ff="monospace" c="dimmed">
              {preflight.path}
            </Text>
            <Group gap={6} wrap="wrap">
              {preflight.branch && (
                <Badge
                  size="xs"
                  variant="light"
                  color="indigo"
                  radius="sm"
                  styles={{ label: { textTransform: 'none' } }}
                >
                  {preflight.branch}
                </Badge>
              )}
              {preflight.locked && (
                <Badge size="xs" color="gray" radius="sm">
                  {t(messages.lockedBadge)}
                </Badge>
              )}
              {preflight.unpushed > 0 && (
                <Badge size="xs" color="orange" radius="sm">
                  {t(messages.unpushedCount, { count: preflight.unpushed })}
                </Badge>
              )}
              {preflight.untracked > 0 && (
                <Badge size="xs" color="orange" radius="sm">
                  {t(messages.untrackedCount, { count: preflight.untracked })}
                </Badge>
              )}
            </Group>
            {preflight.blockers.length > 0 ? (
              <Alert
                color="red"
                variant="light"
                title={t(messages.notSafeToRemove)}
                icon={<IconAlertTriangle size={15} />}
              >
                <Stack gap={3}>
                  {preflight.blockers.map((blocker) => (
                    <Text key={blocker.kind} size="xs">
                      • {worktreeNoticeText(blocker, t)}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            ) : (
              <Alert color="teal" variant="light" title={t(messages.safeToRemove)}>
                <Text size="xs">
                  <Trans
                    id={messages.safeToRemoveBody}
                    values={{ command: <code>git worktree remove</code> }}
                  />
                </Text>
              </Alert>
            )}
            {preflight.warnings.length > 0 && (
              <Alert color="yellow" variant="light">
                <Stack gap={2}>
                  {preflight.warnings.map((warning) => (
                    <Text key={warning.kind} size="xs">
                      • {worktreeNoticeText(warning, t)}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            )}
            <Group justify="space-between" gap="xs">
              <Group gap="xs">
                {preflight.locked && (
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconLockOpen size={12} />}
                    loading={busy}
                    onClick={() => {
                      operation.mutate(
                        { kind: 'unlock_worktree', payload: { path: removeTarget.path } },
                        { onSuccess: () => void preflightQuery.refetch() },
                      );
                    }}
                  >
                    {t(messages.unlock)}
                  </Button>
                )}
              </Group>
              <Group gap="xs">
                <Button size="xs" variant="default" onClick={() => setRemoveTarget(null)}>
                  {t(messages.cancel)}
                </Button>
                <Button
                  size="xs"
                  color="red"
                  loading={busy}
                  disabled={!preflight.safeToRemove}
                  onClick={() =>
                    operation.mutate({
                      kind: 'remove_worktree',
                      payload: { path: removeTarget.path, force: false },
                    })
                  }
                >
                  {t(messages.removeWorktree)}
                </Button>
              </Group>
            </Group>
          </Stack>
        ) : null}
      </Modal>
    </>
  );
}

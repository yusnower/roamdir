import { useMemo, useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconTrash } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import type { DirEntry } from '@/lib/types';
import { errorMessage, ipc } from '@/lib/ipc';
import { dirname } from '@/lib/paths';
import { useI18n } from '@/lib/i18n';
import { useAppStore } from '@/stores/app-store';
import { mayChangeRepositoryLayout } from '@/stores/reconcile';
import { KindIcon } from '@/components/KindIcon';
import { collapseToTopLevel } from './tree-selection';
import { worktreeNoticeText } from '@/features/worktrees/notices';

const messages = {
  someItemsFailed: 'batchDeleteDialog.someItemsFailed',
  selectedItemsRemoved: 'batchDeleteDialog.selectedItemsRemoved',
  removedFailedDetail: 'batchDeleteDialog.removedFailedDetail',
  oneItemRemoved: 'batchDeleteDialog.oneItemRemoved',
  manyItemsRemoved: 'batchDeleteDialog.manyItemsRemoved',
  removeOneTitle: 'batchDeleteDialog.removeOneTitle',
  removeManyTitle: 'batchDeleteDialog.removeManyTitle',
  batchRemove: 'batchDeleteDialog.batchRemove',
  checkingWorktrees: 'batchDeleteDialog.checkingWorktrees',
  worktreesUncommittedTitle: 'batchDeleteDialog.worktreesUncommittedTitle',
  notSafeToRemove: 'batchDeleteDialog.notSafeToRemove',
  showingFirst: 'batchDeleteDialog.showingFirst',
  removingProgress: 'batchDeleteDialog.removingProgress',
  cancel: 'batchDeleteDialog.cancel',
  removeCount: 'batchDeleteDialog.removeCount',
  forceDeleteOption: 'deleteEntryDialog.forceDeleteOption',
  forceDeleteWarning: 'forceDeleteDialog.bypassWarning',
  permanentlyDeletedCount: 'batchDeleteDialog.permanentlyDeletedCount',
} as const;

export function BatchDeleteDialog({
  nodes,
  onClose,
}: {
  nodes: DirEntry[] | null;
  onClose: () => void;
}) {
  const [running, setRunning] = useState(false);
  const [forceDelete, setForceDelete] = useState(false);
  const [processed, setProcessed] = useState(0);
  const rootPath = useAppStore((state) => state.scan?.root.path);
  const queryClient = useQueryClient();
  const { t, locale } = useI18n();

  const initialSelected = useMemo(
    () => (nodes ? collapseToTopLevel(nodes, rootPath) : []),
    [nodes, rootPath],
  );
  const [previousSelection, setPreviousSelection] = useState(initialSelected);
  if (previousSelection !== initialSelected) {
    setPreviousSelection(initialSelected);
    setProcessed(0);
    setForceDelete(false);
  }

  const worktrees = useMemo(
    () =>
      forceDelete || running
        ? []
        : initialSelected.filter((node) => node.kind === 'worktree' && !node.isSymlink),
    [forceDelete, running, initialSelected],
  );
  const preflight = useQuery({
    queryKey: ['worktreePreflight', 'batch', locale, worktrees.map((node) => node.path)],
    enabled: worktrees.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const issues: string[] = [];
      // Each preflight runs several Git commands. Limit concurrent processes and
      // stop scheduling work when the selection or deletion mode changes.
      const batchSize = 4;
      for (let i = 0; i < worktrees.length; i += batchSize) {
        if (signal.aborted) return issues;
        const results = await Promise.all(
          worktrees.slice(i, i + batchSize).map(async (node) => {
            try {
              const result = await ipc.preflightWorktreeRemove(node.path);
              if (result.safeToRemove) return null;
              const detail = result.blockers
                .map((notice) => worktreeNoticeText(notice, t))
                .join(' · ');
              return `${node.name}: ${detail || t(messages.notSafeToRemove)}`;
            } catch (error) {
              return `${node.name}: ${errorMessage(error)}`;
            }
          }),
        );
        for (const issue of results) if (issue) issues.push(issue);
      }
      return issues;
    },
  });
  const checking = worktrees.length > 0 && (preflight.isPending || preflight.isFetching);
  const blockers = preflight.isError ? [errorMessage(preflight.error)] : (preflight.data ?? []);

  if (!nodes) return null;

  const removeSelected = async () => {
    if (checking || blockers.length > 0 || running) return;
    setRunning(true);
    const failures: string[] = [];
    const deleted: DirEntry[] = [];
    let permanentlyDeleted = 0;
    let done = 0;

    for (const node of initialSelected) {
      try {
        if (forceDelete) {
          await ipc.forceDeletePath(node.path);
          permanentlyDeleted += 1;
        } else {
          const disposition = await ipc.trashPath(node.path);
          if (disposition === 'deleted') permanentlyDeleted += 1;
        }
        deleted.push(node);
      } catch (error) {
        failures.push(`${node.name}: ${errorMessage(error)}`);
      }
      done += 1;
      setProcessed(done);
    }

    const removed = deleted.length;
    if (removed > 0) {
      const store = useAppStore.getState();
      store.removeDeletedPaths(deleted.map((node) => node.path));
      if (deleted.some(mayChangeRepositoryLayout)) {
        await store.scanMetadataInPlace();
      } else {
        await store.refreshStatuses([...new Set(deleted.map((node) => dirname(node.path)))]);
      }
      await Promise.all(
        [
          'git',
          'repoDetail',
          'gitCommit',
          'gitDiff',
          'preview',
          'worktreePreflight',
          'operations',
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      );
    }

    notifications.show({
      title: failures.length ? t(messages.someItemsFailed) : t(messages.selectedItemsRemoved),
      message: [
        failures.length
          ? t(messages.removedFailedDetail, {
              removed,
              failed: failures.length,
              details: failures.slice(0, 3).join(' | '),
            })
          : removed === 1
            ? t(messages.oneItemRemoved, { count: removed })
            : t(messages.manyItemsRemoved, { count: removed }),
        permanentlyDeleted > 0
          ? t(messages.permanentlyDeletedCount, { count: permanentlyDeleted })
          : '',
      ]
        .filter(Boolean)
        .join(' '),
      color: failures.length ? 'orange' : 'teal',
      autoClose: failures.length ? 12000 : 4000,
    });

    setRunning(false);
    onClose();
  };

  return (
    <Modal
      closeButtonProps={{ 'aria-label': t('common.close') }}
      opened
      onClose={running ? () => undefined : onClose}
      centered
      size="md"
      title={
        initialSelected.length === 1
          ? t(messages.removeOneTitle, { count: initialSelected.length })
          : t(messages.removeManyTitle, { count: initialSelected.length })
      }
    >
      <Stack gap="sm">
        {!forceDelete && (
          <Text size="xs" c="dimmed">
            {t(messages.batchRemove)}
          </Text>
        )}

        {checking && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="xs" c="dimmed">
              {t(messages.checkingWorktrees)}
            </Text>
          </Group>
        )}

        {blockers.length > 0 && (
          <Alert
            color="red"
            variant="light"
            title={t(messages.worktreesUncommittedTitle)}
            icon={<IconAlertTriangle size={15} />}
          >
            <Stack gap={2}>
              {blockers.map((blocker) => (
                <Text key={blocker} size="xs">
                  • {blocker}
                </Text>
              ))}
            </Stack>
          </Alert>
        )}

        <div className="dd-multi-list">
          {initialSelected.slice(processed, processed + 100).map((node) => (
            <div className="dd-multi-item" key={node.path}>
              <KindIcon node={node} size={14} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <Group gap={5} wrap="nowrap">
                  <Text size="xs" fw={550} truncate>
                    {node.name}
                  </Text>
                  {node.kind === 'worktree' && (
                    <Badge size="xs" color="violet" variant="light" radius="sm">
                      {t('batchDeleteDialog.worktree')}
                    </Badge>
                  )}
                </Group>
                <Text className="dd-path" title={node.path}>
                  {node.path}
                </Text>
              </div>
            </div>
          ))}
        </div>
        {initialSelected.length - processed > 100 && (
          <Text size="xs" c="dimmed">
            {t(messages.showingFirst, { total: initialSelected.length - processed })}
          </Text>
        )}

        <Checkbox
          size="xs"
          checked={forceDelete}
          disabled={running}
          onChange={(event) => setForceDelete(event.currentTarget.checked)}
          label={t(messages.forceDeleteOption)}
        />
        {forceDelete ? (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={15} />}>
            <Text size="xs">{t(messages.forceDeleteWarning)}</Text>
          </Alert>
        ) : null}

        {running && (
          <Text size="xs" c="dimmed">
            {t(messages.removingProgress, {
              current: Math.min(processed + 1, Math.max(initialSelected.length, 1)),
              total: initialSelected.length,
            })}
          </Text>
        )}

        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="default" onClick={onClose} disabled={running}>
            {t(messages.cancel)}
          </Button>
          <Button
            size="xs"
            color="red"
            leftSection={<IconTrash size={12} />}
            loading={running}
            disabled={checking || blockers.length > 0 || initialSelected.length === 0}
            onClick={() => void removeSelected()}
          >
            {t(forceDelete ? 'forceDeleteDialog.permanentlyDeleteCount' : messages.removeCount, {
              count: initialSelected.length,
            })}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

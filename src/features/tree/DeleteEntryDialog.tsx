import { useState } from 'react';
import { Alert, Button, Checkbox, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import type { DirEntry } from '@/lib/types';
import { errorMessage, ipc } from '@/lib/ipc';
import { Trans, useI18n } from '@/lib/i18n';
import { useAppStore } from '@/stores/app-store';
import { mayChangeRepositoryLayout } from '@/stores/reconcile';
import { useGitOperation } from '@/features/git/useGitOperation';
import { worktreeNoticeText } from '@/features/worktrees/notices';

const messages = {
  movedToTrash: 'deleteEntryDialog.movedToTrash',
  couldNotMoveToTrash: 'deleteEntryDialog.couldNotMoveToTrash',
  removeWorktreeTitle: 'deleteEntryDialog.removeWorktreeTitle',
  moveToTrashTitle: 'deleteEntryDialog.moveToTrashTitle',
  checkingWork: 'deleteEntryDialog.checkingWork',
  couldNotInspect: 'deleteEntryDialog.couldNotInspect',
  notSafeTitle: 'deleteEntryDialog.notSafeTitle',
  safeTitle: 'deleteEntryDialog.safeTitle',
  safeBody: 'deleteEntryDialog.safeBody',
  unlock: 'deleteEntryDialog.unlock',
  cancel: 'deleteEntryDialog.cancel',
  removeWorktree: 'deleteEntryDialog.removeWorktree',
  moveToTrashPrompt: 'deleteEntryDialog.moveToTrashPrompt',
  bareRepository: 'deleteEntryDialog.bareRepository',
  submoduleTree: 'deleteEntryDialog.submoduleTree',
  gitWorkingTree: 'deleteEntryDialog.gitWorkingTree',
  mainWorktreeOne: 'deleteEntryDialog.mainWorktreeOne',
  mainWorktreeMany: 'deleteEntryDialog.mainWorktreeMany',
  repositoryCount: 'deleteEntryDialog.repositoryCount',
  repositoriesCount: 'deleteEntryDialog.repositoriesCount',
  linkedWorktreeCount: 'deleteEntryDialog.linkedWorktreeCount',
  linkedWorktreesCount: 'deleteEntryDialog.linkedWorktreesCount',
  folderContains: 'deleteEntryDialog.folderContains',
  nestedWorktrees: 'deleteEntryDialog.nestedWorktrees',
  symlinkOnly: 'deleteEntryDialog.symlinkOnly',
  trashFooter: 'deleteEntryDialog.trashFooter',
  moveToTrash: 'deleteEntryDialog.moveToTrash',
  forceDeleteOption: 'deleteEntryDialog.forceDeleteOption',
  permanentlyDeleted: 'forceDeleteDialog.permanentlyDeleted',
  forceDeleteWarning: 'forceDeleteDialog.bypassWarning',
  worktreeRestore: 'deleteEntryDialog.worktreeRestore',
} as const;

export function DeleteEntryDialog({
  node,
  onClose,
}: {
  node: DirEntry | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isWorktree = node?.kind === 'worktree' && !node.isSymlink;
  const { t } = useI18n();
  const [forceDelete, setForceDelete] = useState(false);
  const [previousPath, setPreviousPath] = useState(node?.path);
  if (previousPath !== node?.path) {
    setPreviousPath(node?.path);
    setForceDelete(false);
  }

  const operation = useGitOperation({ inPlaceFor: ['unlock_worktree'] });

  const preflight = useQuery({
    queryKey: ['worktreePreflight', node?.path],
    queryFn: () => ipc.preflightWorktreeRemove(node!.path),
    enabled: Boolean(isWorktree && !forceDelete),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  const removal = useMutation({
    mutationFn: async ({ entry, force }: { entry: DirEntry; force: boolean }) => {
      if (force) {
        await ipc.forceDeletePath(entry.path);
        return 'deleted' as const;
      }
      return ipc.trashPath(entry.path);
    },
    onSuccess: async (disposition, { entry }) => {
      notifications.show({
        title: t(disposition === 'trashed' ? messages.movedToTrash : messages.permanentlyDeleted),
        message: entry.path,
        color: 'teal',
      });
      const store = useAppStore.getState();
      store.removeDeletedPath(entry.path);
      if (node?.path === entry.path) onClose();
      if (mayChangeRepositoryLayout(entry)) await store.scanMetadataInPlace();
      else await store.refreshStatuses([entry.path]);
      await Promise.all(
        ['git', 'repoDetail', 'gitCommit', 'gitDiff', 'operations'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (error) => {
      notifications.show({
        title: t(messages.couldNotMoveToTrash),
        message: errorMessage(error),
        color: 'red',
        autoClose: 9000,
      });
    },
  });

  if (!node) return null;

  const isRepository =
    node.kind === 'repository' || node.kind === 'bare' || node.kind === 'submodule';
  const containsWorktrees = node.kind !== 'worktree' && node.worktreeCount > 0;
  const hasChildren = node.repoCount > 0 || node.worktreeCount > 0;
  const busy = operation.isPending || removal.isPending || preflight.isFetching;

  const reposPhrase =
    node.repoCount === 1
      ? t(messages.repositoryCount, { count: node.repoCount })
      : t(messages.repositoriesCount, { count: node.repoCount });
  const worktreesPhrase =
    node.worktreeCount === 1
      ? t(messages.linkedWorktreeCount, { count: node.worktreeCount })
      : t(messages.linkedWorktreesCount, { count: node.worktreeCount });

  return (
    <Modal
      closeButtonProps={{ 'aria-label': t('common.close') }}
      opened={Boolean(node)}
      onClose={removal.isPending || operation.isPending ? () => undefined : onClose}
      centered
      size="md"
      title={isWorktree ? t(messages.removeWorktreeTitle) : t(messages.moveToTrashTitle)}
    >
      {isWorktree ? (
        <Stack gap="sm">
          <Text size="11px" ff="monospace" c="dimmed" style={{ wordBreak: 'break-all' }}>
            {node.path}
          </Text>
          <Checkbox
            size="xs"
            checked={forceDelete}
            disabled={busy}
            onChange={(event) => setForceDelete(event.currentTarget.checked)}
            label={t(messages.forceDeleteOption)}
          />
          {forceDelete ? (
            <>
              <Alert color="red" variant="light" icon={<IconAlertTriangle size={15} />}>
                <Text size="xs">{t(messages.forceDeleteWarning)}</Text>
              </Alert>
              <Group justify="flex-end" gap="xs">
                <Button size="xs" variant="default" onClick={onClose} disabled={removal.isPending}>
                  {t(messages.cancel)}
                </Button>
                <Button
                  size="xs"
                  color="red"
                  leftSection={<IconTrash size={12} />}
                  loading={removal.isPending}
                  onClick={() => removal.mutate({ entry: node, force: true })}
                >
                  {t(messages.forceDeleteOption)}
                </Button>
              </Group>
            </>
          ) : preflight.isLoading ? (
            <Group gap="sm">
              <Loader size="sm" />
              <Text size="xs" c="dimmed">
                {t(messages.checkingWork)}
              </Text>
            </Group>
          ) : preflight.isError ? (
            <Alert
              color="red"
              variant="light"
              title={t(messages.couldNotInspect)}
              icon={<IconAlertTriangle size={15} />}
            >
              <Text size="xs">{errorMessage(preflight.error)}</Text>
            </Alert>
          ) : preflight.data ? (
            <Stack gap="sm">
              {preflight.data.blockers.length > 0 ? (
                <Alert
                  color="red"
                  variant="light"
                  title={t(messages.notSafeTitle)}
                  icon={<IconAlertTriangle size={15} />}
                >
                  <Stack gap={3}>
                    {preflight.data.blockers.map((blocker) => (
                      <Text key={blocker.kind} size="xs">
                        • {worktreeNoticeText(blocker, t)}
                      </Text>
                    ))}
                  </Stack>
                </Alert>
              ) : (
                <Alert color="teal" variant="light" title={t(messages.safeTitle)}>
                  <Text size="xs">{t(messages.safeBody)}</Text>
                </Alert>
              )}
              <Text size="xs" c="dimmed">
                {t(messages.worktreeRestore)}
              </Text>
              {preflight.data.warnings.length > 0 && (
                <Alert color="yellow" variant="light">
                  <Stack gap={2}>
                    {preflight.data.warnings.map((warning) => (
                      <Text key={warning.kind} size="xs">
                        • {worktreeNoticeText(warning, t)}
                      </Text>
                    ))}
                  </Stack>
                </Alert>
              )}
              <Group justify="space-between" gap="xs">
                <Group gap="xs">
                  {preflight.data.locked && (
                    <Button
                      size="xs"
                      variant="light"
                      loading={busy}
                      onClick={() =>
                        operation.mutate(
                          { kind: 'unlock_worktree', payload: { path: node.path } },
                          { onSuccess: () => void preflight.refetch() },
                        )
                      }
                    >
                      {t(messages.unlock)}
                    </Button>
                  )}
                </Group>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={onClose}
                    disabled={removal.isPending || operation.isPending}
                  >
                    {t(messages.cancel)}
                  </Button>
                  <Button
                    size="xs"
                    color="red"
                    leftSection={<IconTrash size={12} />}
                    loading={busy}
                    disabled={!preflight.data.safeToRemove}
                    onClick={() => removal.mutate({ entry: node, force: false })}
                  >
                    {t(messages.moveToTrash)}
                  </Button>
                </Group>
              </Group>
            </Stack>
          ) : null}
        </Stack>
      ) : (
        <Stack gap="sm">
          <Text size="sm">
            <Trans
              id={messages.moveToTrashPrompt}
              values={{ name: <strong>{node.name}</strong> }}
            />
          </Text>
          <Text size="11px" ff="monospace" c="dimmed" style={{ wordBreak: 'break-all' }}>
            {node.path}
          </Text>

          {isRepository && (
            <Alert color="orange" variant="light" icon={<IconAlertTriangle size={15} />}>
              <Text size="xs">
                {node.kind === 'bare'
                  ? t(messages.bareRepository)
                  : node.kind === 'submodule'
                    ? t(messages.submoduleTree)
                    : t(messages.gitWorkingTree)}
              </Text>
            </Alert>
          )}

          {node.kind === 'repository' && (node.git?.worktreeCount ?? 0) > 0 && (
            <Alert color="red" variant="light" icon={<IconAlertTriangle size={15} />}>
              <Text size="xs">
                {(node.git?.worktreeCount ?? 0) === 1
                  ? t(messages.mainWorktreeOne, { count: node.git?.worktreeCount ?? 0 })
                  : t(messages.mainWorktreeMany, { count: node.git?.worktreeCount ?? 0 })}
              </Text>
            </Alert>
          )}

          {hasChildren && (
            <Alert
              color={containsWorktrees ? 'orange' : 'yellow'}
              variant="light"
              icon={<IconAlertTriangle size={15} />}
            >
              <Text size="xs">
                {t(messages.folderContains, {
                  repos: reposPhrase,
                  worktrees: worktreesPhrase,
                })}
              </Text>
              {containsWorktrees && (
                <Text size="xs" mt={4}>
                  <Trans
                    id={messages.nestedWorktrees}
                    values={{ command: <code>git worktree remove</code> }}
                  />
                </Text>
              )}
            </Alert>
          )}

          {node.isSymlink && (
            <Alert color="gray" variant="light">
              <Text size="xs">{t(messages.symlinkOnly)}</Text>
            </Alert>
          )}

          <Text size="xs" c="dimmed">
            {t(messages.trashFooter)}
          </Text>

          <Checkbox
            size="xs"
            checked={forceDelete}
            disabled={busy}
            onChange={(event) => setForceDelete(event.currentTarget.checked)}
            label={t(messages.forceDeleteOption)}
          />
          {forceDelete && (
            <Alert color="red" variant="light" icon={<IconAlertTriangle size={15} />}>
              <Text size="xs">{t(messages.forceDeleteWarning)}</Text>
            </Alert>
          )}

          <Group justify="flex-end" gap="xs">
            <Button size="xs" variant="default" onClick={onClose} disabled={removal.isPending}>
              {t(messages.cancel)}
            </Button>
            <Button
              size="xs"
              color="red"
              leftSection={<IconTrash size={12} />}
              loading={removal.isPending}
              onClick={() => removal.mutate({ entry: node, force: forceDelete })}
            >
              {t(forceDelete ? messages.forceDeleteOption : messages.moveToTrash)}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

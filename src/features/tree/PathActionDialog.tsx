import { useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle, IconCopy, IconFolderPlus, IconPencil } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import type { DirEntry } from '@/lib/types';
import { errorMessage, ipc } from '@/lib/ipc';
import { dirname } from '@/lib/paths';
import { useI18n, type MessageId } from '@/lib/i18n';
import { useAppStore } from '@/stores/app-store';

export type PathAction = 'create' | 'rename' | 'duplicate';

const TITLES: Record<PathAction, MessageId> = {
  create: 'pathActionDialog.createTitle',
  rename: 'pathActionDialog.rename',
  duplicate: 'pathActionDialog.duplicate',
};

const ICONS = {
  create: IconFolderPlus,
  rename: IconPencil,
  duplicate: IconCopy,
};

const messages = {
  folderCreated: 'pathActionDialog.folderCreated',
  renamed: 'pathActionDialog.renamed',
  copied: 'pathActionDialog.copied',
  nameRequired: 'pathActionDialog.nameRequired',
  gitWarning: 'pathActionDialog.gitWarning',
  folderName: 'pathActionDialog.folderName',
  newName: 'pathActionDialog.newName',
  copyName: 'pathActionDialog.copyName',
  copyPlaceholder: 'pathActionDialog.copyPlaceholder',
  cancel: 'pathActionDialog.cancel',
  create: 'pathActionDialog.createButton',
  rename: 'pathActionDialog.rename',
  copy: 'pathActionDialog.copy',
} as const;

export function PathActionDialog({
  mode,
  node,
  onClose,
}: {
  mode: PathAction;
  node: DirEntry;
  onClose: () => void;
}) {
  const [name, setName] = useState(mode === 'rename' ? node.name : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const loadDir = useAppStore((state) => state.loadDir);
  const selectPath = useAppStore((state) => state.selectPath);
  const scanMetadataInPlace = useAppStore((state) => state.scanMetadataInPlace);

  const parent =
    mode === 'create'
      ? node.kind === 'file'
        ? dirname(node.path)
        : node.path
      : dirname(node.path);
  const gitWarning =
    mode !== 'create' &&
    (node.kind === 'repository' ||
      node.kind === 'worktree' ||
      node.kind === 'submodule' ||
      node.kind === 'bare');

  const [previousAction, setPreviousAction] = useState({ mode, name: node.name });
  if (previousAction.mode !== mode || previousAction.name !== node.name) {
    setPreviousAction({ mode, name: node.name });
    setError(null);
    setName(mode === 'rename' ? node.name : '');
  }

  const submit = async () => {
    if (busy) return;
    if (mode !== 'duplicate' && !name.trim()) {
      setError(t(messages.nameRequired));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created =
        mode === 'create'
          ? await ipc.createDirectory(parent, name)
          : mode === 'rename'
            ? await ipc.renamePath(node.path, name)
            : await ipc.duplicatePath(node.path, name);
      const parentPath = dirname(created);
      await loadDir(parentPath, true, true);
      selectPath(created);
      await scanMetadataInPlace();
      await queryClient.invalidateQueries({ queryKey: ['git'] });
      await queryClient.invalidateQueries({ queryKey: ['repoDetail'] });
      await queryClient.invalidateQueries({ queryKey: ['preview'] });
      await queryClient.invalidateQueries({ queryKey: ['operations'] });
      notifications.show({
        title:
          mode === 'create'
            ? t(messages.folderCreated)
            : mode === 'rename'
              ? t(messages.renamed)
              : t(messages.copied),
        message: created,
        color: 'teal',
        autoClose: 3500,
      });
      onClose();
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  };

  const Icon = ICONS[mode];

  return (
    <Modal
      closeButtonProps={{ 'aria-label': t('common.close') }}
      opened
      onClose={busy ? () => undefined : onClose}
      centered
      size="sm"
      title={t(TITLES[mode])}
    >
      <Stack gap="sm">
        <Text
          size="11px"
          ff="monospace"
          c="dimmed"
          title={parent}
          style={{ wordBreak: 'break-all' }}
        >
          {parent}
        </Text>
        {gitWarning && (
          <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={15} />}>
            <Text size="xs">{t(messages.gitWarning)}</Text>
          </Alert>
        )}
        <TextInput
          label={
            mode === 'create'
              ? t(messages.folderName)
              : mode === 'rename'
                ? t(messages.newName)
                : t(messages.copyName)
          }
          placeholder={mode === 'duplicate' ? t(messages.copyPlaceholder) : ''}
          value={name}
          autoFocus
          data-autofocus
          disabled={busy}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit();
            if (event.key === 'Escape') onClose();
          }}
        />
        {error && (
          <Alert color="red" variant="light">
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {error}
            </Text>
          </Alert>
        )}
        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="default" onClick={onClose} disabled={busy}>
            {t(messages.cancel)}
          </Button>
          <Button
            size="xs"
            leftSection={<Icon size={12} />}
            loading={busy}
            onClick={() => void submit()}
          >
            {mode === 'create'
              ? t(messages.create)
              : mode === 'rename'
                ? t(messages.rename)
                : t(messages.copy)}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

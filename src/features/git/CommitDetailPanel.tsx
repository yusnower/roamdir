import { useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconAlertCircle, IconCopy, IconGitCommit, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, ipc } from '@/lib/ipc';
import { formatRelative, formatTimestamp } from '@/lib/format';
import { copyPath } from '@/lib/actions';
import { useI18n } from '@/lib/i18n';
import { GitDiff } from './GitDiff';
import { messages } from './messages';

function statusColor(status: string): string {
  if (status === 'A') return 'teal';
  if (status === 'D') return 'red';
  if (status === 'R' || status === 'C') return 'violet';
  return 'blue';
}

/**
 * The commit detail, shown in the column next to the detail panel.
 *
 * It is a column of the window rather than a floating drawer: the log stays
 * visible behind it, and the column can be closed by the user at any time.
 */
export function CommitDetailPanel({
  repo,
  hash,
  onClose,
}: {
  repo: string;
  hash: string | null;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const [selection, setSelection] = useState<{
    hash: string | null;
    repo: string;
    file: string;
  } | null>(null);

  const detailQuery = useQuery({
    queryKey: ['gitCommit', repo, hash],
    queryFn: () => ipc.getGitCommit(repo, hash as string),
    enabled: Boolean(hash),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const detail = detailQuery.data;

  // A different commit starts with its first file; explicit selections are
  // scoped to the repository and commit rather than reset in an effect.
  const selectedFile =
    selection?.hash === hash && selection.repo === repo
      ? selection.file
      : (detail?.files[0]?.path ?? null);
  const setSelectedFile = (file: string) => setSelection({ hash, repo, file });
  if (selection && (selection.hash !== hash || selection.repo !== repo)) {
    setSelection(null);
  }

  const diffQuery = useQuery({
    queryKey: ['gitDiff', repo, 'commit', hash, selectedFile],
    queryFn: () => ipc.getGitDiff(repo, 'commit', hash, selectedFile),
    enabled: Boolean(hash) && Boolean(detail) && Boolean(selectedFile),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  return (
    <div className="dd-panel dd-commit-panel">
      <div className="dd-panel-head">
        <Group gap={7} wrap="nowrap" style={{ minWidth: 0 }}>
          <IconGitCommit size={15} />
          <Text size="sm" fw={650} truncate>
            {t(messages.commitTitle, { hash: hash ? hash.slice(0, 8) : '' })}
          </Text>
          {detail && (
            <Badge
              size="xs"
              variant="light"
              color="gray"
              radius="sm"
              styles={{ label: { textTransform: 'none' } }}
            >
              {detail.commit.shortHash}
            </Badge>
          )}
        </Group>
        <Tooltip label={t(messages.closeCommitColumn)}>
          <ActionIcon size={24} aria-label={t(messages.closeCommitColumn)} onClick={onClose}>
            <IconX size={14} />
          </ActionIcon>
        </Tooltip>
      </div>

      {detailQuery.isLoading ? (
        <div className="dd-git-empty">
          <Loader size="sm" color="indigo" />
        </div>
      ) : detailQuery.isError ? (
        <Box p="md">
          <Alert
            color="red"
            variant="light"
            title={t(messages.couldNotLoadCommit)}
            icon={<IconAlertCircle size={15} />}
          >
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {errorMessage(detailQuery.error)}
            </Text>
          </Alert>
        </Box>
      ) : detail ? (
        <div className="dd-commit-detail">
          <div className="dd-commit-detail-head">
            <Stack gap={4}>
              <Group gap={6} wrap="nowrap">
                <Text size="sm" fw={650} style={{ flex: '1 1 auto', minWidth: 0 }} lineClamp={2}>
                  {detail.commit.subject}
                </Text>
                <Tooltip label={t(messages.copyFullHash)}>
                  <ActionIcon
                    size={22}
                    aria-label={t(messages.copyCommitHash)}
                    onClick={() => void copyPath(detail.commit.hash)}
                  >
                    <IconCopy size={12} />
                  </ActionIcon>
                </Tooltip>
              </Group>
              <Group gap={8} wrap="wrap">
                <Text size="10.5px" c="dimmed">
                  {detail.commit.author} · {formatRelative(detail.commit.timestamp, locale)}
                </Text>
                <Text
                  size="10px"
                  c="dimmed"
                  ff="monospace"
                  title={formatTimestamp(detail.commit.timestamp, locale)}
                >
                  {detail.commit.hash.slice(0, 10)}
                </Text>
                {detail.isMerge && (
                  <Badge
                    size="xs"
                    variant="light"
                    color="violet"
                    radius="sm"
                    styles={{ label: { textTransform: 'none', fontSize: 9 } }}
                  >
                    {t(messages.mergeFirstParentDiff)}
                  </Badge>
                )}
                {detail.commit.refs.map((commitRef) => (
                  <Badge
                    key={`${commitRef.kind}:${commitRef.name}`}
                    size="xs"
                    variant="light"
                    color={
                      commitRef.kind === 'head'
                        ? 'teal'
                        : commitRef.kind === 'tag'
                          ? 'orange'
                          : commitRef.kind === 'remote'
                            ? 'cyan'
                            : 'indigo'
                    }
                    radius="sm"
                    styles={{ label: { textTransform: 'none', fontSize: 9 } }}
                  >
                    {commitRef.name}
                  </Badge>
                ))}
              </Group>
              {detail.body && (
                <ScrollArea.Autosize mah={140} type="auto">
                  <Text
                    size="11px"
                    c="dimmed"
                    style={{
                      whiteSpace: 'pre-wrap',
                      fontFamily: 'var(--mantine-font-family-monospace)',
                    }}
                  >
                    {detail.body}
                  </Text>
                </ScrollArea.Autosize>
              )}
            </Stack>
          </div>

          <div className="dd-commit-detail-body">
            <div className="dd-commit-files">
              <div className="dd-commit-files-head">
                <Text size="10px" fw={650} tt="uppercase" c="dimmed" style={{ letterSpacing: 0.5 }}>
                  {t(messages.filesHeading)}
                </Text>
                <Text size="10px" c="dimmed">
                  {detail.files.length}
                </Text>
              </div>
              <ScrollArea className="dd-commit-files-scroll" type="auto">
                {detail.files.length === 0 ? (
                  <Box p="sm">
                    <Text size="xs" c="dimmed">
                      {t(messages.noFileChanges)}
                    </Text>
                  </Box>
                ) : (
                  detail.files.map((file) => (
                    <div
                      key={file.path}
                      className="dd-commit-file"
                      data-selected={selectedFile === file.path || undefined}
                      onClick={() => setSelectedFile(file.path)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') setSelectedFile(file.path);
                      }}
                    >
                      <Badge
                        size="xs"
                        radius="sm"
                        variant="light"
                        color={statusColor(file.status)}
                        styles={{
                          label: {
                            textTransform: 'none',
                            fontSize: 9,
                            fontFamily: 'var(--mantine-font-family-monospace)',
                          },
                        }}
                      >
                        {file.status}
                      </Badge>
                      <Text size="10.5px" truncate title={file.path} style={{ flex: 1 }}>
                        {file.path}
                      </Text>
                      {!file.binary && (
                        <Group gap={3} wrap="nowrap" style={{ flex: '0 0 auto' }}>
                          <Text size="9px" c="teal.5">
                            +{file.additions}
                          </Text>
                          <Text size="9px" c="red.5">
                            −{file.deletions}
                          </Text>
                        </Group>
                      )}
                    </div>
                  ))
                )}
              </ScrollArea>
            </div>
            <div className="dd-commit-diff">
              {diffQuery.isError ? (
                <Box p="sm">
                  <Alert
                    color="red"
                    variant="light"
                    title={t(messages.couldNotLoadDiff)}
                    icon={<IconAlertCircle size={15} />}
                  >
                    <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                      {errorMessage(diffQuery.error)}
                    </Text>
                  </Alert>
                </Box>
              ) : (
                <GitDiff
                  patch={diffQuery.data?.patch}
                  binary={diffQuery.data?.binary}
                  truncated={diffQuery.data?.truncated}
                  file={selectedFile}
                  loading={Boolean(selectedFile) && diffQuery.isLoading}
                  emptyLabel={selectedFile ? t(messages.noDiffForFile) : t(messages.selectAFile)}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

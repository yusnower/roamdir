import { Box, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconGitBranch } from '@tabler/icons-react';
import { useAppStore } from '@/stores/app-store';
import { TerminalIcon } from '@/components/TerminalIcon';
import { formatDuration } from '@/lib/format';
import { useI18n, type MessageId } from '@/lib/i18n';
import type { ScanIssue } from '@/lib/types';

const messages = {
  scanning: 'statusBar.scanning',
  scanSummary: 'statusBar.scanSummary',
  scanSummaryWithSubmodules: 'statusBar.scanSummaryWithSubmodules',
  submoduleSingular: 'statusBar.submoduleSingular',
  submodulePlural: 'statusBar.submodulePlural',
  notScanned: 'statusBar.notScanned',
  moreIssues: 'statusBar.moreIssues',
  issueSingular: 'statusBar.issueSingular',
  issuePlural: 'statusBar.issuePlural',
  noRootSelected: 'statusBar.noRootSelected',
  watcherActive: 'statusBar.watcherActive',
  watcherStarting: 'statusBar.watcherStarting',
  watcherDisabled: 'statusBar.watcherDisabled',
  watching: 'statusBar.watching',
  manual: 'statusBar.manual',
  gitVersion: 'statusBar.gitVersion',
  gitNotFound: 'statusBar.gitNotFound',
  terminalTooltip: 'statusBar.terminalTooltip',
  terminalLabel: 'statusBar.terminalLabel',
} satisfies Record<string, MessageId>;

export function StatusBar() {
  const scan = useAppStore((state) => state.scan);
  const scanning = useAppStore((state) => state.scanning);
  const runtime = useAppStore((state) => state.runtime);
  const prefs = useAppStore((state) => state.prefs);
  const roots = useAppStore((state) => state.roots);
  const activeRootId = useAppStore((state) => state.activeRootId);
  const activeRoot = roots.find((root) => root.id === activeRootId);
  const terminalOpen = useAppStore((state) => state.terminalOpen);
  const { locale, t } = useI18n();

  const issues: ScanIssue[] = scan?.issues ?? [];
  const watching = Boolean(prefs?.watchEnabled && scan?.watchActive);

  const scanSummary = scan
    ? t(scan.submodules ? messages.scanSummaryWithSubmodules : messages.scanSummary, {
        dirs: scan.scanned.toLocaleString(locale),
        repos: scan.repos,
        worktrees: scan.worktrees,
        submodules: scan.submodules,
        submoduleLabel: t(
          scan.submodules === 1 ? messages.submoduleSingular : messages.submodulePlural,
        ),
      })
    : t(messages.notScanned);

  const scanLabel = scanning ? t(messages.scanning) : scanSummary;

  return (
    <div className="dd-footer">
      <Group gap={7} wrap="nowrap" style={{ minWidth: 0 }}>
        {scanning ? (
          <Loader size={10} color="indigo" />
        ) : (
          <IconGitBranch size={11} stroke={1.8} color="var(--mantine-color-dimmed)" />
        )}
        <Text span size="10.5px" truncate title={scanLabel}>
          {scanLabel}
        </Text>
        {scan && !scanning && (
          <Text span size="10.5px" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
            · {formatDuration(scan.durationMs)}
          </Text>
        )}
        {issues.length > 0 && (
          <Tooltip
            multiline
            maw={440}
            label={
              <Stack gap={3}>
                {issues.slice(0, 8).map((issue, index) => (
                  <Text key={`${issue.path}-${index}`} size="10.5px">
                    <strong>{issue.code}</strong> · {issue.path} — {issue.message}
                  </Text>
                ))}
                {issues.length > 8 && (
                  <Text size="10.5px" c="dimmed">
                    {t(messages.moreIssues, { count: issues.length - 8 })}
                  </Text>
                )}
              </Stack>
            }
          >
            <Group gap={3} wrap="nowrap" style={{ cursor: 'help' }}>
              <IconAlertTriangle size={11} color="var(--mantine-color-yellow-6)" />
              <Text span size="10.5px" c="yellow.6">
                {t(issues.length === 1 ? messages.issueSingular : messages.issuePlural, {
                  count: issues.length,
                })}
              </Text>
            </Group>
          </Tooltip>
        )}
      </Group>

      <Box style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}>
        <Text className="dd-path" ta="center" title={activeRoot?.path}>
          {activeRoot?.path ?? t(messages.noRootSelected)}
        </Text>
      </Box>

      <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
        <Tooltip
          label={
            watching
              ? t(messages.watcherActive)
              : prefs?.watchEnabled
                ? t(messages.watcherStarting)
                : t(messages.watcherDisabled)
          }
        >
          <Group gap={5} wrap="nowrap">
            <span
              className="dd-status-dot"
              data-active={watching ? 'true' : 'false'}
              aria-hidden="true"
            />
            <Text span size="10.5px">
              {watching ? t(messages.watching) : t(messages.manual)}
            </Text>
          </Group>
        </Tooltip>
        <span className="dd-footer-divider" aria-hidden="true" />
        <Text span size="10.5px" c="dimmed">
          {t(messages.gitVersion, { version: runtime?.gitVersion ?? t(messages.gitNotFound) })}
        </Text>
        {terminalOpen && activeRootId && (
          <>
            <span className="dd-footer-divider" aria-hidden="true" />
            <Tooltip label={t(messages.terminalTooltip)}>
              <Group gap={3} wrap="nowrap">
                <TerminalIcon size={10} />
                <Text span size="10.5px">
                  {t(messages.terminalLabel)}
                </Text>
              </Group>
            </Tooltip>
          </>
        )}
      </Group>
    </div>
  );
}

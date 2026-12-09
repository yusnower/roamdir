import { useMemo, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Group, Loader, Text, Tooltip } from '@mantine/core';
import {
  IconAlertCircle,
  IconCode,
  IconCopy,
  IconExternalLink,
  IconRefresh,
  IconWorld,
} from '@tabler/icons-react';
import type { FilePreview } from '@/lib/types';
import type { MessageId } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n';
import { copyText, openFile } from '@/lib/actions';
import { formatBytes } from '@/lib/format';
import { basename } from '@/lib/paths';
import { APP_VIEWER_SCOPE } from '@/lib/viewer-theme';

const messages = {
  readingDocument: 'htmlViewer.readingDocument',
  readErrorTitle: 'htmlViewer.readErrorTitle',
  tryAgain: 'htmlViewer.tryAgain',
  sandboxNotice: 'htmlViewer.sandboxNotice',
  sandboxBadge: 'htmlViewer.sandboxBadge',
  truncatedBadge: 'htmlViewer.truncatedBadge',
  lineCount: 'htmlViewer.lineCount',
  reloadTooltip: 'htmlViewer.reloadTooltip',
  reloadAria: 'htmlViewer.reloadAria',
  viewSourceTooltip: 'htmlViewer.viewSourceTooltip',
  viewSourceAria: 'htmlViewer.viewSourceAria',
  raw: 'htmlViewer.raw',
  copyHtml: 'htmlViewer.copyHtml',
  copiedNotice: 'htmlViewer.copiedNotice',
  openTooltip: 'htmlViewer.openTooltip',
  openAria: 'htmlViewer.openAria',
  binaryUnavailable: 'htmlViewer.binaryUnavailable',
  previewTitle: 'htmlViewer.previewTitle',
  truncatedNotice: 'htmlViewer.truncatedNotice',
} satisfies Record<string, MessageId>;

/**
 * Remove the two tags that can still cause a network request or an automatic
 * navigation inside the sandbox: a meta refresh and a base URL override.
 * Everything else is contained by the iframe sandbox and the app's CSP.
 */
function sandboxedHtml(content: string): string {
  return content
    .replace(/<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"refresh"|'refresh'|refresh)[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');
}

/**
 * Rendered HTML.
 *
 * The document goes into a sandboxed iframe with an empty `sandbox`
 * attribute: scripts, forms, popups, downloads and top-level navigation are
 * all disabled, and the frame has an opaque origin. That is what makes it
 * safe to render an arbitrary HTML file from a repository.
 *
 * Relative assets are not rewritten. The app's CSP only allows its own
 * origin, inline styles and `data:` images, so a document that depends on a
 * neighbouring stylesheet or an `https:` image renders without it. Inline
 * `<style>` blocks, inline styles and `data:` images still work.
 */
export function HtmlViewer({
  preview,
  loading,
  error,
  onViewSource,
  onReload,
}: {
  preview?: FilePreview;
  loading?: boolean;
  error?: string | null;
  onViewSource?: () => void;
  /** Re-read the file from disk; the iframe is remounted either way. */
  onReload?: () => void;
}) {
  const { locale, t } = useI18n();
  const [reloadKey, setReloadKey] = useState(0);
  const content = preview?.content ?? '';
  const lineCount = useMemo(() => (content ? content.split('\n').length : 0), [content]);
  const srcDoc = useMemo(() => sandboxedHtml(content), [content]);

  if (loading) {
    return (
      <div className="dd-doc-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
        <div className="dd-code-empty">
          <Loader size="sm" color="indigo" />
          <Text size="xs" c="dimmed">
            {t(messages.readingDocument)}
          </Text>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="dd-doc-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
        <div className="dd-code-empty">
          <Alert
            color="red"
            variant="light"
            title={t(messages.readErrorTitle)}
            icon={<IconAlertCircle size={15} />}
          >
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {error}
            </Text>
          </Alert>
          {onReload && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconRefresh size={12} />}
              onClick={() => {
                setReloadKey((key) => key + 1);
                onReload();
              }}
            >
              {t(messages.tryAgain)}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (!preview) return null;

  return (
    <div className="dd-doc-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
      <div className="dd-viewer-toolbar">
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          <IconWorld size={13} color="var(--mantine-color-dimmed)" />
          <Badge
            size="xs"
            radius="sm"
            variant="light"
            color="indigo"
            styles={{ label: { textTransform: 'none', fontSize: 9 } }}
          >
            HTML
          </Badge>
          <Tooltip label={t(messages.sandboxNotice)}>
            <Badge
              size="xs"
              radius="sm"
              variant="light"
              color="gray"
              styles={{ label: { textTransform: 'none', fontSize: 9 } }}
            >
              {t(messages.sandboxBadge)}
            </Badge>
          </Tooltip>
          <Text size="9.5px" c="dimmed">
            {t(messages.lineCount, {
              count: lineCount.toLocaleString(locale),
              size: formatBytes(preview.sizeBytes),
            })}
          </Text>
          {preview.truncated && (
            <Badge
              size="xs"
              radius="sm"
              variant="light"
              color="orange"
              styles={{ label: { textTransform: 'none', fontSize: 9 } }}
            >
              {t(messages.truncatedBadge)}
            </Badge>
          )}
        </Group>
        <Group gap={2} wrap="nowrap">
          <Tooltip label={t(messages.reloadTooltip)}>
            <ActionIcon
              size={24}
              aria-label={t(messages.reloadAria)}
              onClick={() => {
                setReloadKey((key) => key + 1);
                onReload?.();
              }}
            >
              <IconRefresh size={12} />
            </ActionIcon>
          </Tooltip>
          {onViewSource && (
            <Tooltip label={t(messages.viewSourceTooltip)}>
              <Button
                size="compact-xs"
                variant="light"
                color="gray"
                leftSection={<IconCode size={11} />}
                aria-label={t(messages.viewSourceAria)}
                onClick={onViewSource}
                styles={{ root: { height: 22, padding: '0 7px' }, label: { fontSize: 9.5 } }}
              >
                {t(messages.raw)}
              </Button>
            </Tooltip>
          )}
          <Tooltip label={t(messages.copyHtml)}>
            <ActionIcon
              size={24}
              aria-label={t(messages.copyHtml)}
              onClick={() => void copyText(preview.content, t(messages.copiedNotice))}
            >
              <IconCopy size={12} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.openTooltip)}>
            <ActionIcon
              size={24}
              aria-label={t(messages.openAria)}
              onClick={() => void openFile(preview.path)}
            >
              <IconExternalLink size={12} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      {preview.binary ? (
        <div className="dd-code-empty">
          <IconAlertCircle size={18} color="var(--mantine-color-dimmed)" />
          <Text size="xs" c="dimmed">
            {t(messages.binaryUnavailable)}
          </Text>
        </div>
      ) : (
        <div className="dd-html-stage">
          <iframe
            key={reloadKey}
            className="dd-html-frame"
            title={t(messages.previewTitle, { name: basename(preview.path) })}
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
          />
        </div>
      )}
      {preview.truncated && (
        <div className="dd-code-truncated">
          {t(messages.truncatedNotice, { size: formatBytes(512 * 1024) })}
        </div>
      )}
    </div>
  );
}

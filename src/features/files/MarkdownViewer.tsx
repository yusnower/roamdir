import { useMemo, type ComponentProps } from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSlug from 'rehype-slug';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import { ActionIcon, Alert, Badge, Button, Group, Loader, Text, Tooltip } from '@mantine/core';
import {
  IconAlertCircle,
  IconCode,
  IconCopy,
  IconExternalLink,
  IconMarkdown,
  IconPhotoOff,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import type { FilePreview } from '@/lib/types';
import type { MessageId } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n';
import { copyText, openFile, openUrl } from '@/lib/actions';
import { errorMessage, ipc } from '@/lib/ipc';
import { formatBytes } from '@/lib/format';
import { dirname, resolveFrom } from '@/lib/paths';
import { imageDataUri } from '@/lib/images';
import { escapeHtml, highlightCode, resolveLanguageId } from '@/lib/highlight';
import { APP_VIEWER_SCOPE } from '@/lib/viewer-theme';
import { useCodeTheme } from '@/themes';
import { parseMarkdownDocument } from './frontmatter';
import { MarkdownFrontmatter } from './MarkdownFrontmatter';

const messages = {
  remoteImageNotLoaded: 'markdownViewer.remoteImageNotLoaded',
  loadingImage: 'markdownViewer.loadingImage',
  unsupportedLink: 'markdownViewer.unsupportedLink',
  copyCode: 'markdownViewer.copyCode',
  codeCopied: 'markdownViewer.codeCopied',
  readingDocument: 'markdownViewer.readingDocument',
  readErrorTitle: 'markdownViewer.readErrorTitle',
  truncatedBadge: 'markdownViewer.truncatedBadge',
  lineCount: 'markdownViewer.lineCount',
  viewSourceTooltip: 'markdownViewer.viewSourceTooltip',
  viewSourceAria: 'markdownViewer.viewSourceAria',
  raw: 'markdownViewer.raw',
  copyMarkdown: 'markdownViewer.copyMarkdown',
  copiedNotice: 'markdownViewer.copiedNotice',
  openTooltip: 'markdownViewer.openTooltip',
  openAria: 'markdownViewer.openAria',
  binaryUnavailable: 'markdownViewer.binaryUnavailable',
  truncatedNotice: 'markdownViewer.truncatedNotice',
} satisfies Record<string, MessageId>;

/**
 * The schema follows GitHub's sanitation, with one addition: inline image
 * data is allowed. Rendered documents are local and untrusted, so raw HTML
 * is kept only when it is harmless. `rehype-sanitize` prefixes every id with
 * `user-content-`; `MarkdownLink` applies the same prefix to fragment links.
 */
const MARKDOWN_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), 'data'],
  },
};

const WINDOWS_DRIVE = /^[a-zA-Z]:[\\/]/;

interface HastNode {
  type: string;
  value?: string;
  children?: HastNode[];
}

/** The raw text of a code block, taken from the parsed tree. */
function textFromNode(node: ExtraProps['node']): string {
  if (!node) return '';
  const collect = (current: HastNode): string => {
    if (current.type === 'text') return current.value ?? '';
    return (current.children ?? []).map(collect).join('');
  };
  return collect(node as unknown as HastNode);
}

function decodeLink(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Strip a query string and a fragment from a local source reference. */
function stripQueryAndHash(value: string): string {
  return value.split('#')[0]?.split('?')[0] ?? value;
}

/**
 * Whether the browser should fetch the source itself.
 *
 * Remote images never load: the app's CSP allows local and inline images
 * only, and a preview should not make network requests behind the user's
 * back. `data:` images are already in the document and are rendered.
 */
function isRemoteSource(src: string): boolean {
  if (WINDOWS_DRIVE.test(src)) return false;
  if (/^data:/i.test(src)) return !/^data:image\//i.test(src);
  if (src.startsWith('//')) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(src)?.[1]?.toLowerCase();
  return Boolean(scheme);
}

/**
 * Keep the URL shapes the renderer understands and drop the rest.
 *
 * `rehype-sanitize` makes the same decision, but `react-markdown` transforms
 * URLs before rehype runs; this keeps `data:image` sources from being
 * stripped and stops an unsupported scheme from becoming a live link.
 */
function markdownUrlTransform(url: string): string {
  const value = url.trim();
  if (!value) return '';
  if (value.startsWith('#') || value.startsWith('/') || WINDOWS_DRIVE.test(value)) return value;
  if (/^data:image\//i.test(value)) return value;
  if (/^(https?:|mailto:)/i.test(value)) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return '';
  return value;
}

function MarkdownImage({
  src,
  alt,
  title,
  basePath,
}: {
  src?: string;
  alt?: string;
  title?: string;
  basePath: string;
}) {
  const { t } = useI18n();
  const source = typeof src === 'string' ? src : '';
  const inline = /^data:image\//i.test(source);
  const remote = isRemoteSource(source);
  const localPath =
    !inline && !remote && source
      ? resolveFrom(dirname(basePath), decodeLink(stripQueryAndHash(source)))
      : null;

  const image = useQuery({
    queryKey: ['preview', 'markdown-image', localPath],
    queryFn: () => ipc.readImagePreview(localPath as string),
    enabled: Boolean(localPath),
    staleTime: 5000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (!source) return null;

  if (inline) {
    return <img src={source} alt={alt ?? ''} title={title} loading="lazy" />;
  }

  if (remote) {
    return (
      <span className="dd-md-image-missing" title={source}>
        <IconPhotoOff size={13} />
        {alt || t(messages.remoteImageNotLoaded)}
      </span>
    );
  }

  if (image.isLoading) {
    return (
      <span className="dd-md-image-missing dd-md-image-loading">
        <Loader size={12} color="gray" />
        {alt || t(messages.loadingImage)}
      </span>
    );
  }

  if (image.isError || !image.data) {
    return (
      <span
        className="dd-md-image-missing"
        title={image.isError ? errorMessage(image.error) : undefined}
      >
        <IconPhotoOff size={13} />
        {alt || source}
      </span>
    );
  }

  if (image.data.tooLarge) {
    return (
      <span className="dd-md-image-missing">
        <IconPhotoOff size={13} />
        {alt || source} · {formatBytes(image.data.sizeBytes)}
      </span>
    );
  }

  return (
    <img
      src={imageDataUri(image.data.mimeType, image.data.data)}
      alt={alt ?? ''}
      title={title}
      loading="lazy"
    />
  );
}

function MarkdownLink({
  href,
  children,
  basePath,
  node: _node,
  ...props
}: ComponentProps<'a'> & ExtraProps & { basePath: string }) {
  const { t } = useI18n();
  const target = typeof href === 'string' ? href : '';

  if (!target) {
    return <span className="dd-md-link-disabled">{children}</span>;
  }

  if (target.startsWith('#')) {
    const fragment = decodeLink(target.slice(1));
    const prefixed = fragment.startsWith('user-content-') ? fragment : `user-content-${fragment}`;
    return (
      <a {...props} href={`#${prefixed}`}>
        {children}
      </a>
    );
  }

  if (/^(https?:|mailto:)/i.test(target)) {
    return (
      <a
        {...props}
        href={target}
        onClick={(event) => {
          event.preventDefault();
          void openUrl(target);
        }}
      >
        {children}
      </a>
    );
  }

  // Protocol-relative links are remote too, but they have no scheme.
  if (target.startsWith('//')) {
    return (
      <a
        {...props}
        href={`https:${target}`}
        onClick={(event) => {
          event.preventDefault();
          void openUrl(`https:${target}`);
        }}
      >
        {children}
      </a>
    );
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !WINDOWS_DRIVE.test(target)) {
    return (
      <span className="dd-md-link-disabled" title={t(messages.unsupportedLink, { target })}>
        {children}
      </span>
    );
  }

  const path = resolveFrom(dirname(basePath), decodeLink(stripQueryAndHash(target)));
  return (
    <a
      {...props}
      href={target}
      title={path}
      onClick={(event) => {
        event.preventDefault();
        void openFile(path);
      }}
    >
      {children}
    </a>
  );
}

/**
 * Rendered Markdown with GFM (tables, task lists, strikethrough, autolinks)
 * and syntax-highlighted fences. Raw HTML is parsed and sanitized, so
 * `<details>`, `<kbd>` and badges survive but scripts and event handlers do
 * not.
 */
export function MarkdownViewer({
  preview,
  loading,
  error,
  onViewSource,
}: {
  preview?: FilePreview;
  loading?: boolean;
  error?: string | null;
  onViewSource?: () => void;
}) {
  const { locale, t } = useI18n();
  const basePath = preview?.path ?? '';
  const content = preview?.content ?? '';
  const lineCount = useMemo(() => (content ? content.split('\n').length : 0), [content]);
  const document = useMemo(() => parseMarkdownDocument(content), [content]);
  const codeTheme = useCodeTheme();

  const components = useMemo<Components>(
    () => ({
      a: (props) => <MarkdownLink {...props} basePath={basePath} />,
      img: (props) => <MarkdownImage {...props} basePath={basePath} />,
      code: ({ className, children, node: _node, ...props }) => {
        const language = /language-([^\s]+)/.exec(className ?? '')?.[1];
        if (!language) return <code {...props}>{children}</code>;
        const text = String(children ?? '').replace(/\n$/, '');
        const scope = resolveLanguageId(language);
        const html = scope ? highlightCode(text, scope, codeTheme) : escapeHtml(text);
        return (
          <code
            {...props}
            className={className}
            data-language={scope ?? language}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      },
      table: ({ children, node: _tableNode, ...props }) => (
        <div className="dd-markdown-table-wrap">
          <table {...props}>{children}</table>
        </div>
      ),
      pre: ({ children, node, ...props }) => {
        const source = textFromNode(node).replace(/\n$/, '');
        return (
          <div className="dd-md-code-block">
            <pre {...props}>{children}</pre>
            {source && (
              <Tooltip label={t(messages.copyCode)}>
                <ActionIcon
                  className="dd-md-code-copy"
                  size={20}
                  variant="subtle"
                  aria-label={t(messages.copyCode)}
                  onClick={() => void copyText(source, t(messages.codeCopied))}
                >
                  <IconCopy size={12} />
                </ActionIcon>
              </Tooltip>
            )}
          </div>
        );
      },
    }),
    [basePath, codeTheme, t],
  );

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
        </div>
      </div>
    );
  }

  if (!preview) return null;

  return (
    <div className="dd-doc-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
      <div className="dd-viewer-toolbar">
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          <IconMarkdown size={13} color="var(--mantine-color-dimmed)" />
          <Badge
            size="xs"
            radius="sm"
            variant="light"
            color="indigo"
            styles={{ label: { textTransform: 'none', fontSize: 9 } }}
          >
            Markdown
          </Badge>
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
          <Tooltip label={t(messages.copyMarkdown)}>
            <ActionIcon
              size={24}
              aria-label={t(messages.copyMarkdown)}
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
        <div className="dd-markdown-scroll">
          <article className="dd-markdown">
            {document.raw !== undefined && (
              <MarkdownFrontmatter
                entries={document.entries}
                raw={document.raw}
                error={document.error}
              />
            )}
            {document.body.trim() && (
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeRaw, rehypeSlug, [rehypeSanitize, MARKDOWN_SCHEMA]]}
                urlTransform={markdownUrlTransform}
                components={components}
              >
                {document.body}
              </ReactMarkdown>
            )}
          </article>
          {preview.truncated && (
            <div className="dd-code-truncated">
              {t(messages.truncatedNotice, { size: formatBytes(512 * 1024) })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

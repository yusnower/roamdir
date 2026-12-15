import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import type { FilePreview } from '@/lib/types';
import { I18nProvider, useI18n, type Locale } from '@/lib/i18n';

const { ipcMock } = vi.hoisted(() => ({
  ipcMock: {
    readImagePreview: vi.fn(),
    openUrl: vi.fn(),
    openFile: vi.fn(),
  },
}));

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: ipcMock };
});

const { MarkdownViewer } = await import('@/features/files/MarkdownViewer');
const { useAppStore } = await import('@/stores/app-store');

function preview(content: string, overrides: Partial<FilePreview> = {}): FilePreview {
  return {
    path: '/root/docs/README.md',
    content,
    sizeBytes: content.length,
    truncated: false,
    binary: false,
    ...overrides,
  };
}

function WithLocale({ locale, children }: { locale: Locale; children: ReactNode }) {
  const { setLocale } = useI18n();
  useEffect(() => setLocale(locale), [locale, setLocale]);
  return <>{children}</>;
}

function renderViewer(file: FilePreview, onViewSource = vi.fn(), locale?: Locale) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return {
    onViewSource,
    ...render(
      <MantineProvider>
        <I18nProvider>
          <QueryClientProvider client={client}>
            {locale ? (
              <WithLocale locale={locale}>
                <MarkdownViewer preview={file} onViewSource={onViewSource} />
              </WithLocale>
            ) : (
              <MarkdownViewer preview={file} onViewSource={onViewSource} />
            )}
          </QueryClientProvider>
        </I18nProvider>
      </MantineProvider>,
    ),
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  ipcMock.readImagePreview.mockRejectedValue(new Error('not an image'));
  useAppStore.setState({ detailOpen: true, prefs: null });
});

describe('MarkdownViewer', () => {
  it('renders headings, GFM tables and task lists', async () => {
    const file = preview(
      [
        '# DirDeck',
        '',
        '| Feature | Status |',
        '| --- | --- |',
        '| Preview | Ready |',
        '',
        '- [x] Markdown',
        '- [ ] PDF',
      ].join('\n'),
    );
    const { container } = renderViewer(file);

    expect(screen.getByRole('heading', { name: 'DirDeck' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  });

  it('renders fenced code and offers a copy button', () => {
    const file = preview('```ts\nconst answer = 42;\n```\n');
    const { container } = renderViewer(file);

    // The colours of the tokens come from the engine of TextMate, which
    // needs the regular expression engine; the scope of the fence is what
    // the viewer knows without it.
    const code = container.querySelector('code[data-language="source.ts"]');
    expect(code).not.toBeNull();
    expect(code?.textContent).toContain('const answer = 42;');
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
  });

  it('keeps inert raw HTML and removes active content', () => {
    const file = preview(
      [
        '# Title',
        '',
        '<details><summary>More</summary>Hidden text</details>',
        '',
        '<script>alert("xss")</script>',
        '',
        '<img src="x" onerror="alert(1)">',
      ].join('\n'),
    );
    const { container } = renderViewer(file);

    expect(screen.getByText('More')).toBeInTheDocument();
    expect(screen.getByText('Hidden text')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
  });

  it('prefixes fragment links to match the sanitized heading ids', () => {
    const file = preview('[Jump](#install)\n\n## Install\n');
    const { container } = renderViewer(file);

    const heading = screen.getByRole('heading', { name: 'Install' });
    expect(heading).toHaveAttribute('id', 'user-content-install');
    expect(screen.getByRole('link', { name: 'Jump' })).toHaveAttribute(
      'href',
      '#user-content-install',
    );
    expect(container.querySelector('.dd-markdown')).not.toBeNull();
  });

  it('decodes a percent-encoded fragment before matching the heading id', () => {
    const file = preview('[跳转](#%E5%AE%89%E8%A3%85)\n\n## 安装\n');
    renderViewer(file);

    expect(screen.getByRole('heading', { name: '安装' })).toHaveAttribute(
      'id',
      'user-content-安装',
    );
    expect(screen.getByRole('link', { name: '跳转' })).toHaveAttribute(
      'href',
      '#user-content-安装',
    );
  });

  it('opens web links through the backend instead of navigating the webview', async () => {
    const file = preview('[Documentation](https://example.com/docs)\n');
    renderViewer(file);

    fireEvent.click(screen.getByRole('link', { name: 'Documentation' }));

    await waitFor(() => {
      expect(ipcMock.openUrl).toHaveBeenCalledWith('https://example.com/docs');
    });
  });

  it('resolves a relative image through the file preview command', async () => {
    ipcMock.readImagePreview.mockResolvedValue({
      path: '/root/docs/img/logo.png',
      mimeType: 'image/png',
      data: 'AAAA',
      sizeBytes: 3,
      tooLarge: false,
    });
    const file = preview('![Logo](img/logo.png)\n');
    renderViewer(file);

    const image = await screen.findByRole('img', { name: 'Logo' });
    expect(image).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    expect(ipcMock.readImagePreview).toHaveBeenCalledWith('/root/docs/img/logo.png');
  });

  it('does not fetch remote images', () => {
    const file = preview('![Badge](https://example.com/badge.svg)\n');
    renderViewer(file);

    expect(screen.getByText('Badge')).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    expect(ipcMock.readImagePreview).not.toHaveBeenCalled();
  });

  it('disables an unsafe link scheme', () => {
    const file = preview('[Click](javascript:alert(1))\n');
    const { container } = renderViewer(file);

    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.getByText('Click')).toBeInTheDocument();
  });

  it('switches to the source view', () => {
    const { onViewSource } = renderViewer(preview('# Title\n'));

    expect(screen.getByText('Raw')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View Markdown source' }));

    expect(onViewSource).toHaveBeenCalledTimes(1);
  });

  it('marks a truncated document', () => {
    renderViewer(preview('# Title\n', { truncated: true }));

    expect(screen.getByText('truncated')).toBeInTheDocument();
    expect(screen.getByText(/Preview truncated to 512 KB/i)).toBeInTheDocument();
  });

  it('localizes the toolbar and notices in Simplified Chinese', () => {
    renderViewer(preview('# Title\n', { truncated: true }), vi.fn(), 'zh-CN');

    expect(screen.getByRole('button', { name: '查看 Markdown 源代码' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制 Markdown 源代码' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开文件' })).toBeInTheDocument();
    expect(screen.getByText('已截断')).toBeInTheDocument();
    expect(screen.getByText(/预览已截断至 512 KB/)).toBeInTheDocument();
  });

  it('localizes the code copy button in Simplified Chinese', () => {
    renderViewer(preview('```ts\nconst answer = 42;\n```\n'), vi.fn(), 'zh-CN');

    expect(screen.getByRole('button', { name: '复制代码' })).toBeInTheDocument();
  });

  it('renders YAML front matter as a metadata card instead of Markdown body text', () => {
    const file = preview(
      [
        '---',
        'title: Release notes',
        'date: 2026-12-15',
        'tags: [release, markdown]',
        'author:',
        '  name: Ada',
        '  role: maintainer',
        '---',
        '',
        '# Heading',
        '',
        'Body text',
      ].join('\n'),
    );
    renderViewer(file);

    const metadata = screen.getByRole('region', { name: 'Metadata' });
    expect(within(metadata).getByText('title')).toBeInTheDocument();
    expect(within(metadata).getByText('Release notes')).toBeInTheDocument();
    expect(within(metadata).getByText('2026-12-15')).toBeInTheDocument();
    expect(within(metadata).getByText('release')).toBeInTheDocument();
    expect(within(metadata).getByText('Ada')).toBeInTheDocument();
    expect(within(metadata).getByText('maintainer')).toBeInTheDocument();
    expect(within(metadata).queryByText('---')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Heading' })).toBeInTheDocument();
    expect(screen.getByText('Body text')).toBeInTheDocument();
  });

  it('keeps the raw metadata visible when YAML cannot be parsed', () => {
    const file = preview('---\ntitle: [unclosed\n---\n\n# Still rendered\n');
    renderViewer(file);

    const metadata = screen.getByRole('region', { name: 'Metadata' });
    expect(within(metadata).getByText('Could not parse metadata')).toBeInTheDocument();
    expect(within(metadata).getByText(/title: \[unclosed/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Still rendered' })).toBeInTheDocument();
  });
});

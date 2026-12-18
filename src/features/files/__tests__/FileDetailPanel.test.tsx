import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider, useI18n, type Locale } from '@/lib/i18n';
import type { DirEntry } from '@/lib/types';

const { ipcMock } = vi.hoisted(() => ({
  ipcMock: {
    readFilePreview: vi.fn(),
    readImagePreview: vi.fn(),
    readPdfPreview: vi.fn(),
  },
}));

vi.mock('pdfjs-dist/legacy/build/pdf.min.mjs', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(),
  version: 'test',
}));

vi.mock('@/lib/ipc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ipc')>();
  return { ...actual, ipc: ipcMock };
});

const { FileDetailPanel } = await import('@/features/files/FileDetailPanel');
const { useAppStore } = await import('@/stores/app-store');

const defaultPrefs = {
  theme: 'auto',
  density: 'compact',
  gitPath: null,
  ignoreNames: [],
  ignoreGlobs: [],
  ignoreSystemNames: [],
  watchEnabled: true,
  refreshIntervalSec: 20,
  showHidden: true,
  scanDepth: 1,
  customOpenWithApps: [],
  hiddenOpenWithApps: [],
  openWithCommandOverrides: [],
};

const fileNode: DirEntry = {
  path: '/root/main.rs',
  name: 'main.rs',
  kind: 'file',
  isSymlink: false,
  mtimeMs: 1_700_000_000_000,
  sizeBytes: 42,
  repoCount: 0,
  worktreeCount: 0,
  hasChildren: false,
};

const markdownNode: DirEntry = {
  path: '/root/docs/README.md',
  name: 'README.md',
  kind: 'file',
  isSymlink: false,
  mtimeMs: 1_700_000_000_000,
  sizeBytes: 8,
  repoCount: 0,
  worktreeCount: 0,
  hasChildren: false,
};

const pdfNode: DirEntry = {
  path: '/root/docs/manual.pdf',
  name: 'manual.pdf',
  kind: 'file',
  isSymlink: false,
  mtimeMs: 1_700_000_000_000,
  sizeBytes: 40 * 1024 * 1024,
  repoCount: 0,
  worktreeCount: 0,
  hasChildren: false,
};

const imageNode: DirEntry = {
  path: '/root/pixel.png',
  name: 'pixel.png',
  kind: 'file',
  isSymlink: false,
  mtimeMs: 1_700_000_000_000,
  sizeBytes: 3,
  repoCount: 0,
  worktreeCount: 0,
  hasChildren: false,
};

/** Switch the locale of the surrounding provider, for localized renders. */
function SetLocale({ locale }: { locale: Locale }) {
  const { setLocale } = useI18n();
  useEffect(() => {
    setLocale(locale);
  }, [locale, setLocale]);
  return null;
}

function renderPanel(
  props: { node?: DirEntry; onBack?: () => void; embedded?: boolean } = {},
  locale: Locale | null = null,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const panel = (
    <FileDetailPanel
      node={props.node ?? fileNode}
      onBack={props.onBack}
      embedded={props.embedded}
    />
  );
  return render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        {locale ? (
          <I18nProvider>
            <SetLocale locale={locale} />
            {panel}
          </I18nProvider>
        ) : (
          panel
        )}
      </QueryClientProvider>
    </MantineProvider>,
  );
}

/** Put the standalone locale back to English after a localized render. */
function resetLocale() {
  render(
    <I18nProvider>
      <SetLocale locale="en" />
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({ detailOpen: true });
});

describe('FileDetailPanel', () => {
  it('renders the file header without the metadata strip', async () => {
    ipcMock.readFilePreview.mockResolvedValue({
      path: fileNode.path,
      content: 'fn main() {}\n',
      sizeBytes: 42,
      truncated: false,
      binary: false,
    });

    const { container } = renderPanel();

    const header = container.querySelector('.dd-file-head') as HTMLElement;
    expect(within(header).getByText('/root/main.rs')).toBeInTheDocument();
    expect(within(header).getByText('File')).toBeInTheDocument();
    expect(within(header).queryByText('main.rs')).toBeNull();
    expect(container.querySelector('.dd-file-meta-strip')).toBeNull();
    expect(screen.queryByText('.rs')).toBeNull();
    expect(screen.queryByText('Read-only')).toBeNull();
  });

  it('renders the preview toolbar with a back action and path breadcrumbs', () => {
    const onBack = vi.fn();
    const { container } = renderPanel({ onBack });
    const bar = container.querySelector('.dd-file-toolbar') as HTMLElement;
    expect(bar).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(bar.querySelector('[aria-label="Sort by"]')).toBeNull();
    expect(container.querySelector('.dd-folder-columns')).toBeNull();
  });

  it('hides the preview toolbar when embedded beside a folder', () => {
    const { container } = renderPanel({ embedded: true });
    expect(container.querySelector('.dd-file-toolbar')).toBeNull();
  });

  it('loads the viewer lazily and renders the preview toolbar', async () => {
    ipcMock.readFilePreview.mockResolvedValue({
      path: fileNode.path,
      content: 'fn main() {}\n',
      sizeBytes: 42,
      truncated: false,
      binary: false,
    });

    renderPanel();

    // The viewer sits behind React.lazy, so its toolbar only appears once the
    // chunk has been fetched. Waiting for it proves the lazy boundary works.
    expect(await screen.findByText(/lines · 42 B/)).toBeInTheDocument();
  });

  it('shows an error when the preview cannot be read', async () => {
    ipcMock.readFilePreview.mockRejectedValue({
      code: 'path_not_found',
      message: 'That path no longer exists.',
    });

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText(/no longer exists/i)).toBeInTheDocument();
    });
  });

  it('keeps the source view on the dark code scope', async () => {
    ipcMock.readFilePreview.mockResolvedValue({
      path: fileNode.path,
      content: 'fn main() {}\n',
      sizeBytes: 42,
      truncated: false,
      binary: false,
    });
    useAppStore.setState({ prefs: { ...defaultPrefs } });

    const { container } = renderPanel();

    await waitFor(() => {
      expect(container.querySelector('[data-dd-viewer="code"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-dd-viewer="app"]')).toBeNull();
  });

  it('renders Markdown and toggles between the rendered and source views', async () => {
    // Load the real lazy module before the DOM query timeout starts on cold CI workers.
    await import('@/features/files/MarkdownViewer');
    ipcMock.readFilePreview.mockResolvedValue({
      path: markdownNode.path,
      content: '# Hello\n',
      sizeBytes: 8,
      truncated: false,
      binary: false,
    });

    renderPanel({ node: markdownNode });

    expect(await screen.findByRole('heading', { name: 'Hello' })).toBeInTheDocument();
    expect(ipcMock.readFilePreview).toHaveBeenCalledWith(markdownNode.path);

    fireEvent.click(screen.getByRole('button', { name: 'View Markdown source' }));
    const renderedSwitch = await screen.findByRole('button', { name: 'Show rendered preview' });
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(screen.getByText(/lines · 8 B/)).toBeInTheDocument();

    fireEvent.click(renderedSwitch);
    expect(await screen.findByRole('heading', { name: 'Hello' })).toBeInTheDocument();
  });

  it('routes a PDF to the PDF viewer instead of the text preview', async () => {
    ipcMock.readPdfPreview.mockResolvedValue({
      path: pdfNode.path,
      data: '',
      sizeBytes: pdfNode.sizeBytes,
      tooLarge: true,
    });

    renderPanel({ node: pdfNode });

    expect(await screen.findByText(/too large to preview inline/i)).toBeInTheDocument();
    expect(ipcMock.readPdfPreview).toHaveBeenCalledWith(pdfNode.path);
    expect(ipcMock.readFilePreview).not.toHaveBeenCalled();
  });

  it('routes an image to the image viewer instead of the text preview', async () => {
    ipcMock.readImagePreview.mockResolvedValue({
      path: '/root/pixel.png',
      mimeType: 'image/png',
      data: 'AAAA',
      sizeBytes: 3,
      tooLarge: false,
    });
    const { container } = renderPanel({ node: imageNode });

    // The picture is rendered as an <img>, and the text preview is never
    // requested for it.
    await waitFor(() => {
      expect(container.querySelector('img')).not.toBeNull();
    });
    expect(ipcMock.readImagePreview).toHaveBeenCalledWith('/root/pixel.png');
    expect(ipcMock.readFilePreview).not.toHaveBeenCalled();
  });

  it('renders the file details in Simplified Chinese', async () => {
    ipcMock.readFilePreview.mockResolvedValue({
      path: fileNode.path,
      content: 'fn main() {}\n',
      sizeBytes: 42,
      truncated: false,
      binary: false,
    });

    const { container } = renderPanel({}, 'zh-CN');
    const header = container.querySelector('.dd-file-head') as HTMLElement;

    expect(within(header).getByText('/root/main.rs')).toBeInTheDocument();
    expect(within(header).getByText('文件')).toBeInTheDocument();
    expect(within(header).queryByText('main.rs')).toBeNull();
    expect(screen.queryByText('大小')).toBeNull();
    expect(screen.queryByText('修改时间')).toBeNull();
    expect(screen.queryByText('扩展名')).toBeNull();
    expect(screen.queryByText('类型')).toBeNull();
    expect(screen.queryByText('只读')).toBeNull();

    // The provider syncs the standalone locale; put English back so the tests
    // that render without a provider keep seeing English.
    resetLocale();
  });
});

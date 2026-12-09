import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Group, Loader, Text, Tooltip } from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowsMaximize,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconFileTypePdf,
  IconZoomIn,
  IconZoomOut,
} from '@tabler/icons-react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PdfPreview } from '@/lib/types';
import type { MessageId } from '@/lib/i18n';
import { t, useI18n } from '@/lib/i18n';
import { openFile } from '@/lib/actions';
import { formatBytes } from '@/lib/format';
import { basename } from '@/lib/paths';
import { APP_VIEWER_SCOPE } from '@/lib/viewer-theme';

const messages = {
  readingDocument: 'pdfViewer.readingDocument',
  readErrorTitle: 'pdfViewer.readErrorTitle',
  tooLarge: 'pdfViewer.tooLarge',
  openWithDefault: 'pdfViewer.openWithDefault',
  openTooltip: 'pdfViewer.openTooltip',
  openAria: 'pdfViewer.openAria',
  pageCount: 'pdfViewer.pageCount',
  stageAria: 'pdfViewer.stageAria',
  renderErrorTitle: 'pdfViewer.renderErrorTitle',
  canvasAria: 'pdfViewer.canvasAria',
  pageRenderErrorTitle: 'pdfViewer.pageRenderErrorTitle',
  previousTooltip: 'pdfViewer.previousTooltip',
  previousAria: 'pdfViewer.previousAria',
  pageLabelTooltip: 'pdfViewer.pageLabelTooltip',
  pageLabel: 'pdfViewer.pageLabel',
  nextTooltip: 'pdfViewer.nextTooltip',
  nextAria: 'pdfViewer.nextAria',
  zoomOut: 'pdfViewer.zoomOut',
  zoomIn: 'pdfViewer.zoomIn',
  fitToPane: 'pdfViewer.fitToPane',
  passwordProtected: 'pdfViewer.passwordProtected',
  invalidPdf: 'pdfViewer.invalidPdf',
  missingPdf: 'pdfViewer.missingPdf',
} satisfies Record<string, MessageId>;

// The worker is a separate asset, so opening a PDF does not parse the
// renderer on the main thread. The legacy build carries its own polyfills
// for older WKWebView versions.
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const MAX_DEVICE_RATIO = 2;

/** Keep a zoomed page from allocating a gigabyte-sized canvas. */
const MAX_CANVAS_PIXELS = 12_000_000;

let workerBlobUrl: Promise<string> | null = null;

/**
 * Build a worker URL from the emitted asset.
 *
 * PDF.js decides whether a worker URL is same-origin with `URL.origin`. A
 * custom Tauri scheme such as `tauri://localhost` reports a `null` origin even
 * though the webview treats it as the app origin, so PDF.js would wrap the
 * worker in a second Blob that imports the custom scheme. That path is both
 * fragile and blocked by a strict CSP. Fetching the self-contained worker and
 * starting it from a Blob avoids both problems.
 */
function pdfWorkerBlobUrl(): Promise<string> {
  if (!workerBlobUrl) {
    workerBlobUrl = fetch(workerUrl)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Could not load the PDF worker (${response.status})`);
        }
        return response.text();
      })
      .then((source) => URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))
      .catch((error) => {
        workerBlobUrl = null;
        throw error;
      });
  }
  return workerBlobUrl;
}

interface PdfWorkerHandle {
  worker: pdfjs.PDFWorker;
  native: Worker;
}

async function createPdfWorker(): Promise<PdfWorkerHandle> {
  const blobUrl = await pdfWorkerBlobUrl();
  const native = new Worker(blobUrl, { type: 'module' });
  try {
    const worker = pdfjs.PDFWorker.fromPort({ port: native }) as pdfjs.PDFWorker;
    return { worker, native };
  } catch (error) {
    native.terminate();
    throw error;
  }
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function pdfErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  switch (name) {
    case 'PasswordException':
      return t(messages.passwordProtected);
    case 'InvalidPDFException':
      return t(messages.invalidPdf);
    case 'MissingPDFException':
      return t(messages.missingPdf);
    default: {
      const message = (error as { message?: unknown } | null)?.message;
      if (typeof message === 'string' && message) return message;
      return error instanceof Error ? error.message : String(error);
    }
  }
}

/**
 * Inline PDF preview.
 *
 * Only the selected page is rasterized, at the width of the pane. That keeps
 * memory bounded for long documents and avoids building a second virtualized
 * list inside the detail panel. Page navigation and zoom live in a compact
 * footer.
 */
export function PdfViewer({
  preview,
  loading,
  error,
}: {
  preview?: PdfPreview;
  loading?: boolean;
  error?: string | null;
}) {
  const { locale, t } = useI18n();
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [loadingDocument, setLoadingDocument] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [stageWidth, setStageWidth] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lastWheelRef = useRef(0);
  const previewPath = preview?.path;
  const previewData = preview?.data;
  const previewTooLarge = preview?.tooLarge;

  // Load (and release) the document whenever the selected file changes.
  useEffect(() => {
    // PDF.js owns the loading task; clear its previous document before starting
    // the replacement task and guard all asynchronous completions on cleanup.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPdfDocument(null);
    setPage(null);
    setDocumentError(null);
    setPageError(null);
    setRendering(false);
    setLoadingDocument(false);
    setPageNumber(1);
    setZoom(1);

    if (!previewPath || previewTooLarge) return;
    let cancelled = false;
    let loadingTask: pdfjs.PDFDocumentLoadingTask | null = null;
    let workerHandle: PdfWorkerHandle | null = null;
    setLoadingDocument(true);

    void (async () => {
      try {
        const data = decodeBase64(previewData ?? '');
        try {
          workerHandle = await createPdfWorker();
        } catch (workerError) {
          // Let PDF.js fall back to its own resolution (or a fake worker).
          console.warn('[dirdeck] PDF worker unavailable', workerError);
        }
        if (cancelled) {
          workerHandle?.native.terminate();
          workerHandle?.worker.destroy();
          return;
        }
        const base = new URL(import.meta.env.BASE_URL, window.location.href).toString();
        loadingTask = pdfjs.getDocument({
          data,
          worker: workerHandle?.worker,
          isEvalSupported: false,
          cMapUrl: `${base}pdfjs/cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
        });
        const next = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setPdfDocument(next);
      } catch (loadError) {
        if (!cancelled) setDocumentError(pdfErrorMessage(loadError));
      } finally {
        if (!cancelled) setLoadingDocument(false);
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy();
      // PDFWorker.fromPort does not own a native `Worker`, so terminate it
      // explicitly. The PDFWorker.destroy() call is idempotent.
      if (workerHandle) {
        workerHandle.worker.destroy();
        workerHandle.native.terminate();
      }
    };
  }, [previewPath, previewData, previewTooLarge]);

  // A new page object for each navigation; its viewport depends on the zoom
  // and the measured width of the pane.
  useEffect(() => {
    if (!pdfDocument) {
      // A released PDF.js document must not leave a stale page displayed.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPage(null);
      return;
    }
    let cancelled = false;
    setPage(null);
    setPageError(null);
    setRendering(true);
    void pdfDocument
      .getPage(pageNumber)
      .then((next) => {
        if (!cancelled) setPage(next);
      })
      .catch((loadError) => {
        if (cancelled) return;
        setPageError(pdfErrorMessage(loadError));
        setRendering(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pdfDocument, pageNumber]);

  // A new page starts at the top of the stage.
  useEffect(() => {
    if (!stageRef.current) return;
    stageRef.current.scrollTop = 0;
    stageRef.current.scrollLeft = 0;
  }, [previewPath, pageNumber]);

  // Track the stage width so the page can fit the pane; the stage only
  // appears once a document is available.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    setStageWidth(element.clientWidth);
    // Resizing the detail panel fires continuously; wait for a short pause
    // before asking PDF.js to re-rasterize the page at the new width.
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setStageWidth(element.clientWidth), 120);
    });
    observer.observe(element);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [previewPath, previewTooLarge, loadingDocument]);

  const baseViewport = useMemo(() => page?.getViewport({ scale: 1 }), [page]);
  const availableWidth = Math.max(200, stageWidth - 28);
  const fitScale = baseViewport ? Math.max(0.1, availableWidth / baseViewport.width) : 1;
  const scale = Math.max(0.2, Math.min(6, fitScale * zoom));
  const viewport = useMemo(() => page?.getViewport({ scale }), [page, scale]);

  // Rasterize the page. A page object can be asked to render again at a new
  // scale; the previous task is cancelled when the effect reruns.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!page || !viewport || !canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    setPageError(null);

    const pagePixels = viewport.width * viewport.height;
    const ratio = Math.min(
      window.devicePixelRatio || 1,
      MAX_DEVICE_RATIO,
      pagePixels > 0 ? Math.sqrt(MAX_CANVAS_PIXELS / pagePixels) : MAX_DEVICE_RATIO,
    );
    canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
    canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    setRendering(true);

    const task = page.render({
      canvasContext: context,
      viewport,
      background: '#ffffff',
      transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
    });
    let cancelled = false;
    task.promise
      .then(() => {
        if (!cancelled) setRendering(false);
      })
      .catch((renderError) => {
        if (cancelled) return;
        if ((renderError as { name?: string } | null)?.name !== 'RenderingCancelledException') {
          setPageError(pdfErrorMessage(renderError));
        }
        setRendering(false);
      });

    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [page, viewport]);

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

  const numPages = pdfDocument?.numPages ?? 0;
  const busy = loadingDocument || !page || rendering;

  if (preview.tooLarge) {
    return (
      <div className="dd-doc-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
        <div className="dd-code-empty">
          <IconFileTypePdf size={20} color="var(--mantine-color-dimmed)" />
          <Text size="xs" c="dimmed" ta="center">
            {t(messages.tooLarge, { size: formatBytes(preview.sizeBytes) })}
          </Text>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconExternalLink size={13} />}
            onClick={() => void openFile(preview.path)}
          >
            {t(messages.openWithDefault)}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="dd-doc-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
      <div className="dd-viewer-toolbar">
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          <IconFileTypePdf size={13} color="var(--mantine-color-dimmed)" />
          <Badge
            size="xs"
            radius="sm"
            variant="light"
            color="indigo"
            styles={{ label: { textTransform: 'none', fontSize: 9 } }}
          >
            PDF
          </Badge>
          <Text size="9.5px" c="dimmed" truncate>
            {numPages > 0
              ? t(messages.pageCount, {
                  count: numPages.toLocaleString(locale),
                  size: formatBytes(preview.sizeBytes),
                })
              : formatBytes(preview.sizeBytes)}
          </Text>
        </Group>
        <Group gap={2} wrap="nowrap">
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

      {documentError ? (
        <div className="dd-code-empty">
          <Alert
            color="red"
            variant="light"
            title={t(messages.renderErrorTitle)}
            icon={<IconAlertCircle size={15} />}
          >
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {documentError}
            </Text>
          </Alert>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconExternalLink size={13} />}
            onClick={() => void openFile(preview.path)}
          >
            {t(messages.openWithDefault)}
          </Button>
        </div>
      ) : (
        <div
          ref={stageRef}
          className="dd-pdf-stage"
          aria-busy={busy}
          aria-label={t(messages.stageAria)}
          tabIndex={0}
          onClick={() => stageRef.current?.focus()}
          onWheel={(event) => {
            if (numPages === 0) return;
            const now = Date.now();
            if (now - lastWheelRef.current < 350) return;
            const element = event.currentTarget;
            const atTop = element.scrollTop <= 1;
            const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 1;
            if (event.deltaY > 0 && atBottom && pageNumber < numPages) {
              lastWheelRef.current = now;
              setPageNumber((current) => Math.min(numPages, current + 1));
            } else if (event.deltaY < 0 && atTop && pageNumber > 1) {
              lastWheelRef.current = now;
              setPageNumber((current) => Math.max(1, current - 1));
            }
          }}
          onKeyDown={(event) => {
            if (numPages === 0) return;
            if (event.key === 'PageDown') {
              event.preventDefault();
              setPageNumber((current) => Math.min(numPages, current + 1));
            } else if (event.key === 'PageUp') {
              event.preventDefault();
              setPageNumber((current) => Math.max(1, current - 1));
            } else if (event.key === 'Home') {
              event.preventDefault();
              setPageNumber(1);
            } else if (event.key === 'End') {
              event.preventDefault();
              setPageNumber(numPages);
            }
          }}
        >
          <div className="dd-pdf-page" data-loading={busy || undefined}>
            <canvas
              ref={canvasRef}
              className="dd-pdf-canvas"
              role="img"
              aria-label={t(messages.canvasAria, {
                name: basename(preview.path),
                number: String(pageNumber),
              })}
            />
            {busy && (
              <div className="dd-pdf-overlay">
                <Loader size="sm" color="indigo" />
              </div>
            )}
            {pageError && (
              <div className="dd-pdf-overlay dd-pdf-overlay-error">
                <Alert color="red" variant="light" title={t(messages.pageRenderErrorTitle)}>
                  <Text size="xs">{pageError}</Text>
                </Alert>
              </div>
            )}
          </div>
        </div>
      )}

      {!documentError && (
        <div className="dd-pdf-meta">
          <Group gap={2} wrap="nowrap">
            <Tooltip label={t(messages.previousTooltip)}>
              <ActionIcon
                size={24}
                variant="subtle"
                aria-label={t(messages.previousAria)}
                disabled={pageNumber <= 1 || numPages === 0}
                onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
              >
                <IconChevronLeft size={14} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t(messages.pageLabelTooltip)}>
              <Text size="10px" className="dd-pdf-page-label">
                {numPages > 0
                  ? t(messages.pageLabel, { current: String(pageNumber), total: String(numPages) })
                  : '—'}
              </Text>
            </Tooltip>
            <Tooltip label={t(messages.nextTooltip)}>
              <ActionIcon
                size={24}
                variant="subtle"
                aria-label={t(messages.nextAria)}
                disabled={numPages === 0 || pageNumber >= numPages}
                onClick={() => setPageNumber((current) => Math.min(numPages, current + 1))}
              >
                <IconChevronRight size={14} />
              </ActionIcon>
            </Tooltip>
          </Group>
          <Group gap={2} wrap="nowrap">
            <Tooltip label={t(messages.zoomOut)}>
              <ActionIcon
                size={22}
                variant="subtle"
                aria-label={t(messages.zoomOut)}
                disabled={zoom <= MIN_ZOOM}
                onClick={() => setZoom((current) => Math.max(MIN_ZOOM, current - ZOOM_STEP))}
              >
                <IconZoomOut size={13} />
              </ActionIcon>
            </Tooltip>
            <Text size="10px" className="dd-pdf-zoom-label">
              {Math.round(scale * 100)}%
            </Text>
            <Tooltip label={t(messages.zoomIn)}>
              <ActionIcon
                size={22}
                variant="subtle"
                aria-label={t(messages.zoomIn)}
                disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((current) => Math.min(MAX_ZOOM, current + ZOOM_STEP))}
              >
                <IconZoomIn size={13} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t(messages.fitToPane)}>
              <ActionIcon
                size={22}
                variant="subtle"
                aria-label={t(messages.fitToPane)}
                disabled={zoom === 1}
                onClick={() => setZoom(1)}
              >
                <IconArrowsMaximize size={13} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </div>
      )}
    </div>
  );
}

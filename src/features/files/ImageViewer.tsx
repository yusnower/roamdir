import { useState } from 'react';
import { ActionIcon, Alert, Button, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconExternalLink, IconMaximize, IconZoomScan } from '@tabler/icons-react';
import type { ImagePreview } from '@/lib/types';
import type { MessageId } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n';
import { openFile } from '@/lib/actions';
import { formatBytes } from '@/lib/format';
import { basename } from '@/lib/paths';
import { imageDataUri } from '@/lib/images';
import { APP_VIEWER_SCOPE } from '@/lib/viewer-theme';

const messages = {
  readErrorTitle: 'imageViewer.readErrorTitle',
  tooLarge: 'imageViewer.tooLarge',
  openWithDefault: 'imageViewer.openWithDefault',
  fitToPane: 'imageViewer.fitToPane',
  actualSize: 'imageViewer.actualSize',
  openImage: 'imageViewer.openImage',
} satisfies Record<string, MessageId>;

interface NaturalSize {
  width: number;
  height: number;
}

/**
 * Inline preview for an image file.
 *
 * The bytes arrive as base64 from the backend and are rendered with a plain
 * `<img>`, so no decoding happens in JavaScript. SVG is included: an SVG
 * loaded through an `<img>` never runs its scripts.
 */
export function ImageViewer({
  preview,
  loading,
  error,
}: {
  preview?: ImagePreview;
  loading?: boolean;
  error?: string | null;
}) {
  const { t } = useI18n();
  const [natural, setNatural] = useState<NaturalSize | null>(null);
  const [actualSize, setActualSize] = useState(false);

  // A new image starts in "fit" mode and reports its own dimensions once it
  // has been decoded by the browser.
  const [previousPath, setPreviousPath] = useState(preview?.path);
  if (previousPath !== preview?.path) {
    setPreviousPath(preview?.path);
    setNatural(null);
    setActualSize(false);
  }

  if (loading) {
    return (
      <div className="dd-image-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
        <div className="dd-image-stage">
          <Loader size="sm" color="indigo" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="dd-image-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
        <div className="dd-image-stage">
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

  if (preview.tooLarge) {
    return (
      <div className="dd-image-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
        <div className="dd-image-stage">
          <Stack gap="xs" align="center">
            <Text size="xs" c="dimmed">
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
          </Stack>
        </div>
      </div>
    );
  }

  return (
    <div className="dd-image-viewer" data-dd-viewer={APP_VIEWER_SCOPE}>
      <div className="dd-image-stage">
        <img
          className="dd-image"
          data-actual-size={actualSize || undefined}
          src={imageDataUri(preview.mimeType, preview.data)}
          alt={basename(preview.path)}
          onLoad={(event) =>
            setNatural({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
        />
      </div>

      <div className="dd-image-meta">
        <Group gap={10} wrap="nowrap">
          <Text span size="10px">
            {natural ? `${natural.width} × ${natural.height} px` : '—'}
          </Text>
          <Text span size="10px" c="dimmed">
            {formatBytes(preview.sizeBytes)}
          </Text>
          <Text span size="10px" c="dimmed">
            {preview.mimeType}
          </Text>
        </Group>
        <Group gap={2} wrap="nowrap">
          <Tooltip label={actualSize ? t(messages.fitToPane) : t(messages.actualSize)}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={actualSize ? t(messages.fitToPane) : t(messages.actualSize)}
              onClick={() => setActualSize((current) => !current)}
            >
              {actualSize ? <IconZoomScan size={13} /> : <IconMaximize size={13} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t(messages.openWithDefault)}>
            <ActionIcon
              size={22}
              variant="subtle"
              aria-label={t(messages.openImage)}
              onClick={() => void openFile(preview.path)}
            >
              <IconExternalLink size={13} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>
    </div>
  );
}

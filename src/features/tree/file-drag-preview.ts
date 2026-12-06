import { basename } from '@/lib/paths';

const ICON_SIZE = 20;
const ICON_GAP = 8;
const MIN_PREVIEW_WIDTH = 120;
const HORIZONTAL_PADDING = 18;

function drawEntryIcon(context: CanvasRenderingContext2D, source: HTMLElement): void {
  const container = source.querySelector(
    '.dd-folder-tile-icon > :first-child, .dd-folder-cell-name > :first-child, .dd-chevron + *',
  );
  const selector = 'img, svg.tabler-icon, .dd-file-icon-font, .dd-file-badge';
  const icon = container?.matches(selector) ? container : container?.querySelector(selector);
  if (icon instanceof HTMLImageElement && icon.complete && icon.naturalWidth) {
    context.drawImage(icon, 0, 0, ICON_SIZE, ICON_SIZE);
    return;
  }
  if (icon instanceof HTMLElement && icon.textContent) {
    const style = getComputedStyle(icon);
    context.fillStyle = style.backgroundColor;
    context.beginPath();
    context.roundRect(0, 0, ICON_SIZE, ICON_SIZE, 4);
    context.fill();
    context.fillStyle = style.color;
    context.font = `${style.fontWeight} ${icon.matches('.dd-file-badge') ? 10 : 18}px ${style.fontFamily}`;
    context.textAlign = 'center';
    context.fillText(icon.textContent, ICON_SIZE / 2, ICON_SIZE / 2, ICON_SIZE);
    return;
  }
  // RoamDir's built-in Tabler icons use stroked paths in a 24 × 24 viewBox.
  context.scale(ICON_SIZE / 24, ICON_SIZE / 24);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  if (icon instanceof SVGSVGElement) {
    const style = getComputedStyle(icon);
    context.strokeStyle = style.stroke;
    context.lineWidth = parseFloat(style.strokeWidth) || 1.7;
    for (const path of icon.querySelectorAll('path[d]')) {
      context.stroke(new Path2D(path.getAttribute('d')!));
    }
    return;
  }
  // Detail headers have a path label but no entry icon.
  const folder =
    source.hasAttribute('data-dirdeck-drop-path') || Boolean(source.closest('.dd-folder-head'));
  context.strokeStyle = folder ? '#e6a318' : '#8593a4';
  context.lineWidth = 1.7;
  context.stroke(new Path2D(folder ? 'M3 6h6l3 3h9v10H3Z' : 'M6 3h8l4 4v14H6ZM14 3v5h4'));
}

/** Capture the displayed entry icon and its name while the source is still mounted. */
export function fileDragPreview(source: HTMLElement, path: string, scale: number): string {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create the drag preview');
  const label = source.querySelector('.dd-row-name, .dd-folder-tile-name');
  const style = getComputedStyle(label ?? source);
  const font = `${style.fontWeight} 13px ${style.fontFamily || 'system-ui'}`;
  context.font = font;
  const glyphs = Array.from(
    label?.getAttribute('aria-label') ?? label?.textContent ?? basename(path),
  );
  let name = glyphs.join('');
  while (glyphs.length && context.measureText(name).width > 188) {
    glyphs.pop();
    name = glyphs.join('') + '…';
  }
  const contentWidth = ICON_SIZE + ICON_GAP + Math.ceil(context.measureText(name).width);
  const width = Math.max(MIN_PREVIEW_WIDTH, contentWidth + 2 * HORIZONTAL_PADDING);
  const iconX = Math.floor((width - contentWidth) / 2);
  const height = 30;
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  context.scale(scale, scale);
  const shell = source.closest('.dd-app-shell') ?? document.body;
  context.fillStyle = getComputedStyle(shell).backgroundColor;
  context.beginPath();
  context.roundRect(0.5, 0.5, width - 1, height - 1, 6);
  context.fill();
  context.strokeStyle = style.color;
  context.globalAlpha = 0.25;
  context.stroke();
  context.globalAlpha = 1;
  context.font = font;
  context.fillStyle = style.color;
  context.textBaseline = 'middle';
  context.fillText(name, iconX + ICON_SIZE + ICON_GAP, height / 2);
  context.translate(iconX, (height - ICON_SIZE) / 2);
  drawEntryIcon(context, source);
  return canvas.toDataURL('image/png').split(',')[1];
}

import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect, type PointerEvent } from 'react';
import { IS_WINDOWS } from '@/lib/fonts';
import { t } from '@/lib/i18n';
import { ipc, normalizeError } from '@/lib/ipc';
import { reportError } from '@/lib/notify';
import { dirname, isPathInside } from '@/lib/paths';
import { useAppStore } from '@/stores/app-store';
import { mayChangeRepositoryLayout } from '@/stores/reconcile';
import { fileDragPreview } from './file-drag-preview';

interface DragSession {
  id: number;
  path: string;
  viewportOrigin: [number, number];
}

let activeSource: DragSession | null = null;
let nativeDragInFlight = false;
let nextDragId = 1;
let pointerStart: {
  path: string;
  element: HTMLElement;
  x: number;
  y: number;
  pointerId: number;
  preparing: boolean;
} | null = null;

function clearPointerStart(): void {
  pointerStart = null;
  window.removeEventListener('pointermove', globalPointerMove, true);
  window.removeEventListener('pointerup', globalPointerEnd, true);
  window.removeEventListener('pointercancel', globalPointerEnd, true);
}

function globalPointerMove(event: globalThis.PointerEvent): void {
  const start = pointerStart;
  if (start) void tryStartFileDrag(event, start.path);
}

function globalPointerEnd(event: globalThis.PointerEvent): void {
  if (pointerStart?.pointerId === event.pointerId) clearPointerStart();
}

async function tryStartFileDrag(
  event: Pick<globalThis.PointerEvent, 'pointerId' | 'buttons' | 'clientX' | 'clientY'>,
  path: string,
): Promise<void> {
  const start = pointerStart;
  if (!start || start.path !== path || start.pointerId !== event.pointerId) return;
  if (!(event.buttons & 1)) {
    clearPointerStart();
    return;
  }
  if (start.preparing || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return;
  start.preparing = true;
  const platform = useAppStore.getState().runtime?.platform;
  let session: DragSession | undefined;
  try {
    const viewportOrigin: [number, number] =
      platform === 'macos' ? await ipc.fileDragViewportOrigin() : [0, 0];
    if (pointerStart !== start) return;
    clearPointerStart();
    const scale = platform === 'linux' ? 1 : Math.min(window.devicePixelRatio || 1, 4);
    const preview = fileDragPreview(start.element, path, scale);
    session = { id: nextDragId++, path, viewportOrigin };
    activeSource = session;
    nativeDragInFlight = true;
    try {
      await ipc.startFileDrag(path, preview, session.id);
    } finally {
      nativeDragInFlight = false;
    }
  } catch (error) {
    if (pointerStart === start) clearPointerStart();
    if (activeSource === session) activeSource = null;
    reportError(t('fileDrag.dragFailed'), error);
  }
}

/** Use a native file drag so Finder, Explorer, GTK and other apps receive a real file. */
export function armFileDrag(event: PointerEvent<HTMLElement>, path: string): void {
  if (event.button !== 0 || !isTauri() || nativeDragInFlight) return;
  if (
    event.target instanceof Element &&
    event.target.closest('.dd-chevron, .dd-folder-tile-quick, .dd-folder-row-actions')
  ) {
    return;
  }
  clearPointerStart();
  pointerStart = {
    path,
    element: event.currentTarget,
    x: event.clientX,
    y: event.clientY,
    pointerId: event.pointerId,
    preparing: false,
  };
  window.addEventListener('pointermove', globalPointerMove, true);
  window.addEventListener('pointerup', globalPointerEnd, true);
  window.addEventListener('pointercancel', globalPointerEnd, true);
}

export function continueFileDrag(event: PointerEvent<HTMLElement>, path: string): Promise<void> {
  return tryStartFileDrag(event, path);
}

export function disarmFileDrag(event: PointerEvent<HTMLElement>, path: string): void {
  if (pointerStart?.path === path && pointerStart.pointerId === event.pointerId) {
    clearPointerStart();
  }
}

function dragPathKey(path: string): string {
  const platform = useAppStore.getState().runtime?.platform;
  if (platform === 'windows' || (platform == null && IS_WINDOWS)) {
    return path.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  }
  const value = path.replace(/\/+$/, '') || '/';
  return platform === 'macos' ? value.normalize('NFC') : value;
}

function isMoveTarget(source: string, destination: string): boolean {
  const target = dragPathKey(destination);
  return target !== dragPathKey(dirname(source)) && !isPathInside(target, dragPathKey(source));
}

function eventPositionToViewport(
  position: { x: number; y: number },
  [left, top]: [number, number],
) {
  const runtimePlatform = useAppStore.getState().runtime?.platform;
  const usesPhysicalDragCoords =
    runtimePlatform === 'windows' || (runtimePlatform == null && IS_WINDOWS);
  const scale = usesPhysicalDragCoords ? window.devicePixelRatio || 1 : 1;
  return {
    x: position.x / scale - left,
    y: position.y / scale - top,
  };
}

interface MoveRecord {
  original: string;
  moved: string;
  id: string | null;
  rootId: string | null;
  refreshTopology: boolean;
}

async function refreshMovedPath(record: MoveRecord, undo = false): Promise<void> {
  const source = undo ? record.moved : record.original;
  const moved = undo ? record.original : record.moved;
  const store = useAppStore.getState();
  if (store.activeRootId !== record.rootId) return;
  store.removeDeletedPath(source);
  await Promise.all([
    store.loadDir(dirname(source), true, true),
    store.loadDir(dirname(moved), true, true),
  ]);
  if (useAppStore.getState().activeRootId !== record.rootId) return;
  store.selectPath(moved);
  if (record.refreshTopology) void store.scanMetadataInPlace();
  else void store.refreshStatuses([source, moved]);
}

async function moveDraggedPath(
  source: string,
  destination: string,
  onMoved: (record: MoveRecord) => void,
): Promise<void> {
  if (!isMoveTarget(source, destination)) return;
  const { activeRootId: rootId, nodes } = useAppStore.getState();
  const refreshTopology = mayChangeRepositoryLayout(nodes[source]);
  try {
    const { path: moved, id } = await ipc.movePath(source, destination);
    if (moved === source) return;
    const record = { original: source, moved, id, rootId, refreshTopology };
    onMoved(record);
    await refreshMovedPath(record);
  } catch (error) {
    reportError(t('fileDrag.moveFailed'), error);
  }
}

/** One listener handles all tree rows and folder previews in the current window. */
export function FileDragController(): null {
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlistenDrop: (() => void) | undefined;
    let unlistenEnd: (() => void) | undefined;
    let endTimer: number | undefined;
    let highlighted: HTMLElement | null = null;
    const undoStack: MoveRecord[] = [];
    let undoInFlight = false;

    const rememberMove = (record: MoveRecord) => {
      if (!record.id) return;
      undoStack.push(record);
      if (undoStack.length > 100) undoStack.shift();
    };

    const isEditingText = (target: EventTarget | null): boolean =>
      target instanceof Element &&
      Boolean(target.closest('input, textarea, [contenteditable], [role="textbox"], .xterm'));

    const lastMove = () =>
      undoStack.findLast((record) => record.rootId === useAppStore.getState().activeRootId);

    const forgetMove = (record: MoveRecord) => {
      const index = undoStack.indexOf(record);
      if (index !== -1) undoStack.splice(index, 1);
    };

    const undoLastMove = async (record: MoveRecord) => {
      if (undoInFlight || !record.id) return;
      undoInFlight = true;
      try {
        const restored = await ipc.movePath(record.moved, dirname(record.original), record.id);
        forgetMove(record);
        await refreshMovedPath({ ...record, original: restored.path }, true);
      } catch (error) {
        if (normalizeError(error).code === 'stale_move') forgetMove(record);
        reportError(t('fileDrag.undoFailed'), error);
      } finally {
        undoInFlight = false;
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 'z' ||
        isEditingText(event.target) ||
        isEditingText(document.activeElement)
      ) {
        return;
      }
      const macos = useAppStore.getState().runtime?.platform === 'macos';
      if (macos ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
      const record = lastMove();
      if (!record) return;
      event.preventDefault();
      void undoLastMove(record);
    };

    window.addEventListener('keydown', onKeyDown);

    const highlight = (target: HTMLElement | null) => {
      if (highlighted === target) return;
      highlighted?.removeAttribute('data-file-drop-over');
      highlighted = target;
      highlighted?.setAttribute('data-file-drop-over', 'true');
    };

    const targetAtPoint = (source: string, point: { x: number; y: number }): HTMLElement | null => {
      const { x, y } = point;
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < 0 ||
        y < 0 ||
        x >= window.innerWidth ||
        y >= window.innerHeight
      ) {
        return null;
      }
      const underPointer = document.elementFromPoint(x, y);
      const target = underPointer?.closest<HTMLElement>('[data-dirdeck-drop-path]') ?? null;
      if (!target) return null;
      const destination = target.dataset.dirdeckDropPath;
      return destination && isMoveTarget(source, destination) ? target : null;
    };

    // On Windows the native OLE source keeps the UI thread in its original
    // modal drag loop. Native WebView2 messages supply realtime hover feedback
    // independently of queued Tauri events; only Tauri drops perform a move.
    const windowsWebview = (window as Window & { chrome?: { webview?: EventTarget } }).chrome
      ?.webview;
    const onWindowsFeedback = (event: Event) => {
      const data = (event as MessageEvent).data;
      const session = activeSource;
      if (
        disposed ||
        useAppStore.getState().runtime?.platform !== 'windows' ||
        !session ||
        !data ||
        data.roamdirDragFeedback !== session.id
      ) {
        return;
      }
      const position = data.position;
      if (!position || typeof position.x !== 'number' || typeof position.y !== 'number') {
        highlight(null);
        return;
      }
      highlight(
        targetAtPoint(session.path, eventPositionToViewport(position, session.viewportOrigin)),
      );
    };
    windowsWebview?.addEventListener('message', onWindowsFeedback);

    void (async () => {
      try {
        const stopDrop = await getCurrentWebview().onDragDropEvent(({ payload }) => {
          if (disposed) return;
          if (payload.type === 'leave') {
            highlight(null);
            return;
          }
          const session = activeSource;
          if (!session) {
            highlight(null);
            return;
          }
          const source = session.path;
          if (
            payload.type === 'enter' &&
            payload.paths.length > 0 &&
            !payload.paths.some((path) => dragPathKey(path) === dragPathKey(source))
          ) {
            activeSource = null;
            highlight(null);
            return;
          }
          const viewport = eventPositionToViewport(payload.position, session.viewportOrigin);
          const target = targetAtPoint(source, viewport);
          if (payload.type !== 'drop') {
            highlight(target);
            return;
          }
          highlight(null);
          activeSource = null;
          const destination = target?.dataset.dirdeckDropPath;
          if (
            destination &&
            payload.paths.some((path) => dragPathKey(path) === dragPathKey(source))
          ) {
            void moveDraggedPath(source, destination, rememberMove);
          }
        });
        if (disposed) stopDrop();
        else unlistenDrop = stopDrop;

        const stopEnd = await getCurrentWebview().listen<number>(
          'dirdeck:file-drag-ended',
          ({ payload: endedId }) => {
            if (disposed || activeSource?.id !== endedId) return;
            // AppKit can send the source-ended callback just before the webview
            // receives its drop event. Keep the source token briefly for that event,
            // and only clear the session that actually ended.
            window.clearTimeout(endTimer);
            endTimer = window.setTimeout(() => {
              endTimer = undefined;
              if (activeSource?.id === endedId) {
                activeSource = null;
                highlight(null);
              }
            }, 500);
          },
        );
        if (disposed) stopEnd();
        else unlistenEnd = stopEnd;
      } catch (error) {
        console.warn('Native file-drop listener unavailable', error);
      }
    })();

    return () => {
      disposed = true;
      clearPointerStart();
      activeSource = null;
      window.clearTimeout(endTimer);
      unlistenDrop?.();
      unlistenEnd?.();
      window.removeEventListener('keydown', onKeyDown);
      windowsWebview?.removeEventListener('message', onWindowsFeedback);
      highlight(null);
    };
  }, []);
  return null;
}

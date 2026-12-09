import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import type { PointerEvent } from 'react';
import type { DragDropEvent } from '@tauri-apps/api/webview';
import { PhysicalPosition } from '@tauri-apps/api/dpi';

const mocks = vi.hoisted(() => ({
  onDragDropEvent: vi.fn(),
  listen: vi.fn(),
  fileDragViewportOrigin: vi.fn(),
  startFileDrag: vi.fn(),
  movePath: vi.fn(),
  removeDeletedPath: vi.fn(),
  loadDir: vi.fn(),
  selectPath: vi.fn(),
  scanMetadataInPlace: vi.fn(),
  refreshStatuses: vi.fn(),
  reportError: vi.fn(),
  platform: 'macos',
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: mocks.onDragDropEvent, listen: mocks.listen }),
}));
vi.mock('@/lib/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ipc')>()),
  ipc: {
    fileDragViewportOrigin: mocks.fileDragViewportOrigin,
    startFileDrag: mocks.startFileDrag,
    movePath: mocks.movePath,
  },
}));
vi.mock('@/lib/i18n', () => ({ t: (id: string) => id }));
vi.mock('@/features/tree/file-drag-preview', () => ({ fileDragPreview: () => 'preview-png' }));
vi.mock('@/lib/notify', () => ({ reportError: mocks.reportError }));
vi.mock('@/stores/app-store', () => ({
  useAppStore: {
    getState: () => ({
      removeDeletedPath: mocks.removeDeletedPath,
      loadDir: mocks.loadDir,
      selectPath: mocks.selectPath,
      scanMetadataInPlace: mocks.scanMetadataInPlace,
      runtime: { platform: mocks.platform },
      activeRootId: 'root',
      nodes: { '/root/file.txt': { name: 'file.txt', kind: 'file' } },
      refreshStatuses: mocks.refreshStatuses,
    }),
  },
}));

const { FileDragController, armFileDrag, continueFileDrag, disarmFileDrag } =
  await import('@/features/tree/file-drag');

type NativeEvent = { payload: DragDropEvent };
let dropHandler: ((event: NativeEvent) => void) | undefined;
let endHandler: ((event: { payload: number }) => void) | undefined;
let nextPointerId = 10;

beforeEach(() => {
  vi.clearAllMocks();
  dropHandler = undefined;
  endHandler = undefined;
  mocks.onDragDropEvent.mockImplementation(async (handler: (event: NativeEvent) => void) => {
    dropHandler = handler;
    return vi.fn();
  });
  mocks.listen.mockImplementation(
    async (event: string, handler: (event: { payload: number }) => void) => {
      if (event === 'dirdeck:file-drag-ended') endHandler = handler;
      return vi.fn();
    },
  );
  mocks.startFileDrag.mockResolvedValue(undefined);
  mocks.fileDragViewportOrigin.mockResolvedValue([0, 0]);
  mocks.movePath.mockResolvedValue({ path: '/root/destination/file.txt', id: 'entry-id' });
  mocks.loadDir.mockResolvedValue(undefined);
  mocks.scanMetadataInPlace.mockResolvedValue(undefined);
  mocks.platform = 'macos';
  nextPointerId = 10;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'elementFromPoint');
  document.body.style.zoom = '';
  document.body.innerHTML = '';
});

function startNativeDrag(source: string): Promise<void> {
  const pointerId = nextPointerId++;
  armFileDrag(
    { button: 0, pointerId, clientX: 10, clientY: 10 } as PointerEvent<HTMLElement>,
    source,
  );
  return continueFileDrag(
    { buttons: 1, pointerId, clientX: 20, clientY: 10 } as PointerEvent<HTMLElement>,
    source,
  );
}

async function dragAndDrop(source: string, position: PhysicalPosition): Promise<void> {
  await startNativeDrag(source);
  dropHandler?.({ payload: { type: 'drop', paths: [source], position } });
}

describe('native file drag', () => {
  it('highlights and drops in the same visible row below the macOS title bar', async () => {
    const rows = ['/root/first', '/root/second'].map((path) => {
      const row = document.createElement('div');
      row.dataset.dirdeckDropPath = path;
      document.body.append(row);
      return row;
    });
    const hit = vi.fn((_x: number, y: number) => (y < 32 ? rows[0] : rows[1]));
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hit });
    mocks.fileDragViewportOrigin.mockResolvedValue([0, 32]);
    vi.stubGlobal('devicePixelRatio', 2);
    document.body.style.zoom = '1.25';
    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    const source = '/root/item';
    await startNativeDrag(source);

    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(80, 31) } });
    expect(hit).not.toHaveBeenCalled();
    const position = new PhysicalPosition(80, 63);
    dropHandler?.({ payload: { type: 'enter', paths: [source], position } });
    expect(rows[0]).toHaveAttribute('data-file-drop-over', 'true');
    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(80, 64) } });
    expect(rows[0]).not.toHaveAttribute('data-file-drop-over');
    expect(rows[1]).toHaveAttribute('data-file-drop-over', 'true');
    dropHandler?.({ payload: { type: 'drop', paths: [source], position } });
    expect(mocks.movePath).toHaveBeenCalledExactlyOnceWith(source, '/root/first');
    await waitFor(() => expect(mocks.scanMetadataInPlace).toHaveBeenCalledOnce());
    expect(mocks.fileDragViewportOrigin).toHaveBeenCalledOnce();
  });

  it('does not start a drag released while macOS is measuring the viewport', async () => {
    let measured!: (origin: [number, number]) => void;
    mocks.fileDragViewportOrigin.mockReturnValue(new Promise((resolve) => (measured = resolve)));
    const source = '/root/item';
    const pending = startNativeDrag(source);
    disarmFileDrag({ pointerId: nextPointerId - 1 } as PointerEvent<HTMLElement>, source);
    measured([0, 32]);
    await pending;
    expect(mocks.startFileDrag).not.toHaveBeenCalled();
  });

  it('uses logical viewport coordinates synchronously on macOS Retina without dividing by DPR or zoom', async () => {
    const folder = document.createElement('div');
    folder.dataset.dirdeckDropPath = '/root/destination';
    const child = document.createElement('span');
    folder.append(child);
    document.body.append(folder);
    const elementFromPoint = vi.fn(() => child);
    vi.stubGlobal('devicePixelRatio', 2);
    document.body.style.zoom = '1.25';
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: elementFromPoint,
    });

    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    const position = new PhysicalPosition(50, 40);

    // An external drop from Finder must not trigger an app move.
    dropHandler?.({ payload: { type: 'drop', paths: ['/root/file.txt'], position } });
    expect(mocks.movePath).not.toHaveBeenCalled();

    await startNativeDrag('/root/file.txt');
    expect(mocks.startFileDrag).toHaveBeenCalledWith(
      '/root/file.txt',
      'preview-png',
      expect.any(Number),
    );

    // Synchronously highlights on enter and over without waiting on async IPC.
    dropHandler?.({ payload: { type: 'enter', paths: ['/root/file.txt'], position } });
    expect(elementFromPoint).toHaveBeenCalledWith(50, 40);
    expect(folder).toHaveAttribute('data-file-drop-over', 'true');

    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(55, 42) } });
    expect(elementFromPoint).toHaveBeenLastCalledWith(55, 42);
    expect(folder).toHaveAttribute('data-file-drop-over', 'true');

    // Drop of a different path clears highlight and does not move.
    dropHandler?.({ payload: { type: 'drop', paths: ['/root/other.txt'], position } });
    expect(folder).not.toHaveAttribute('data-file-drop-over');
    expect(mocks.movePath).not.toHaveBeenCalled();

    await startNativeDrag('/root/file.txt');
    dropHandler?.({ payload: { type: 'drop', paths: ['/root/file.txt'], position } });
    expect(elementFromPoint).toHaveBeenLastCalledWith(50, 40);
    await waitFor(() => {
      expect(mocks.movePath).toHaveBeenCalledExactlyOnceWith('/root/file.txt', '/root/destination');
      expect(mocks.removeDeletedPath).toHaveBeenCalledWith('/root/file.txt');
      expect(mocks.loadDir).toHaveBeenCalledWith('/root', true, true);
      expect(mocks.loadDir).toHaveBeenCalledWith('/root/destination', true, true);
      expect(mocks.selectPath).toHaveBeenCalledWith('/root/destination/file.txt');
      expect(mocks.scanMetadataInPlace).not.toHaveBeenCalled();
      expect(mocks.refreshStatuses).toHaveBeenCalledWith([
        '/root/file.txt',
        '/root/destination/file.txt',
      ]);
    });

    dropHandler?.({ payload: { type: 'drop', paths: ['/root/file.txt'], position } });
    expect(mocks.movePath).toHaveBeenCalledTimes(1);
  });

  it('uses logical coordinates on macOS non-Retina and Linux, and divides by DPR on Windows', async () => {
    const folder = document.createElement('div');
    folder.dataset.dirdeckDropPath = '/root/destination';
    document.body.append(folder);
    const elementFromPoint = vi.fn(() => folder);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: elementFromPoint,
    });

    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());

    // macOS non-Retina external 4K monitor (devicePixelRatio = 1)
    mocks.platform = 'macos';
    vi.stubGlobal('devicePixelRatio', 1);
    await startNativeDrag('/root/file.txt');
    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(50, 40) } });
    expect(elementFromPoint).toHaveBeenLastCalledWith(50, 40);
    expect(folder).toHaveAttribute('data-file-drop-over', 'true');

    // Linux with HiDPI scaling (devicePixelRatio = 2): wry emits logical GTK coords
    mocks.platform = 'linux';
    vi.stubGlobal('devicePixelRatio', 2);
    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(60, 45) } });
    expect(elementFromPoint).toHaveBeenLastCalledWith(60, 45);

    // Windows with HiDPI scaling (devicePixelRatio = 2): wry emits physical client pixels
    mocks.platform = 'windows';
    vi.stubGlobal('devicePixelRatio', 2);
    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(100, 80) } });
    expect(elementFromPoint).toHaveBeenLastCalledWith(50, 40);
  });

  it('updates Windows target feedback while the native source drag is still running', async () => {
    mocks.platform = 'windows';
    vi.stubGlobal('devicePixelRatio', 1.5);
    const nativeWebview = new EventTarget();
    vi.stubGlobal('chrome', { webview: nativeWebview });
    const first = document.createElement('div');
    first.dataset.dirdeckDropPath = 'D:/first';
    const second = document.createElement('div');
    second.dataset.dirdeckDropPath = 'D:/second';
    document.body.append(first, second);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (_x: number, y: number) => (y < 40 ? first : second),
    });
    let endNativeDrag!: () => void;
    mocks.startFileDrag.mockReturnValue(new Promise<void>((resolve) => (endNativeDrag = resolve)));
    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    const source = 'D:/source/item';
    const running = startNativeDrag(source);
    await waitFor(() => expect(mocks.startFileDrag).toHaveBeenCalledOnce());

    const session = mocks.startFileDrag.mock.lastCall![2];
    const feedback = (position: { x: number; y: number } | null, id = session) =>
      nativeWebview.dispatchEvent(
        new MessageEvent('message', { data: { roamdirDragFeedback: id, position } }),
      );
    feedback({ x: 30, y: 45 });
    expect(first).toHaveAttribute('data-file-drop-over', 'true');
    feedback({ x: 30, y: 75 }, session + 1); // stale/unrelated feedback is ignored
    expect(first).toHaveAttribute('data-file-drop-over', 'true');
    feedback({ x: 30, y: 75 });
    expect(first).not.toHaveAttribute('data-file-drop-over');
    expect(second).toHaveAttribute('data-file-drop-over', 'true');
    feedback(null);
    expect(second).not.toHaveAttribute('data-file-drop-over');
    feedback({ x: 30, y: 75 });
    expect(second).toHaveAttribute('data-file-drop-over', 'true');
    await startNativeDrag('D:/other/item');
    expect(mocks.startFileDrag).toHaveBeenCalledOnce();
    expect(mocks.movePath).not.toHaveBeenCalled();

    dropHandler?.({
      payload: { type: 'drop', paths: [source], position: new PhysicalPosition(30, 75) },
    });
    expect(second).not.toHaveAttribute('data-file-drop-over');
    expect(mocks.movePath).toHaveBeenCalledExactlyOnceWith(source, 'D:/second');
    endNativeDrag();
    await running;
  });

  it('rejects out-of-bounds, invalid targets, external drags, and clears highlight on leave', async () => {
    const sourceFolder = document.createElement('div');
    sourceFolder.dataset.dirdeckDropPath = '/root/folder';
    const childFolder = document.createElement('div');
    childFolder.dataset.dirdeckDropPath = '/root/folder/sub';
    const parentFolder = document.createElement('div');
    parentFolder.dataset.dirdeckDropPath = '/root';
    const validFolder = document.createElement('div');
    validFolder.dataset.dirdeckDropPath = '/root/other';
    document.body.append(sourceFolder, childFolder, parentFolder, validFolder);

    let hit: HTMLElement = validFolder;
    const elementFromPoint = vi.fn(() => hit);
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: elementFromPoint,
    });

    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    await startNativeDrag('/root/folder');

    // Out-of-bounds coordinates never call elementFromPoint
    for (const pos of [
      new PhysicalPosition(-1, 20),
      new PhysicalPosition(20, -1),
      new PhysicalPosition(800, 20),
      new PhysicalPosition(20, 600),
    ]) {
      dropHandler?.({ payload: { type: 'over', position: pos } });
      expect(elementFromPoint).not.toHaveBeenCalled();
    }

    // Self, descendant, and current parent targets are not highlighted
    for (const invalid of [sourceFolder, childFolder, parentFolder]) {
      hit = invalid;
      dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(40, 40) } });
      expect(invalid).not.toHaveAttribute('data-file-drop-over');
    }

    // Valid target highlights, external enter is ignored, leave clears highlight
    hit = validFolder;
    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(40, 40) } });
    expect(validFolder).toHaveAttribute('data-file-drop-over', 'true');

    dropHandler?.({
      payload: {
        type: 'enter',
        paths: ['/external/file.txt'],
        position: new PhysicalPosition(40, 40),
      },
    });
    expect(validFolder).not.toHaveAttribute('data-file-drop-over');

    await startNativeDrag('/root/folder');
    dropHandler?.({
      payload: { type: 'enter', paths: ['/root/folder'], position: new PhysicalPosition(40, 40) },
    });
    expect(validFolder).toHaveAttribute('data-file-drop-over', 'true');

    dropHandler?.({ payload: { type: 'leave' } });
    expect(validFolder).not.toHaveAttribute('data-file-drop-over');
  });

  it('does not let a previous drag-ended timer cancel a newer drag session', async () => {
    const folder = document.createElement('div');
    folder.dataset.dirdeckDropPath = '/root/destination';
    document.body.append(folder);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => folder,
    });

    render(<FileDragController />);
    await waitFor(() => {
      expect(dropHandler).toBeDefined();
      expect(endHandler).toBeDefined();
    });

    vi.useFakeTimers();

    // First drag ends and schedules cleanup
    await startNativeDrag('/root/a.txt');
    const previous = mocks.startFileDrag.mock.lastCall![2] as number;
    endHandler?.({ payload: previous });

    // Second drag starts before 500ms elapses
    vi.advanceTimersByTime(100);
    await startNativeDrag('/root/b.txt');
    endHandler?.({ payload: previous });

    // First drag's 500ms cleanup fires and must NOT clear the active second drag
    vi.advanceTimersByTime(65_000);
    dropHandler?.({ payload: { type: 'over', position: new PhysicalPosition(50, 40) } });
    expect(folder).toHaveAttribute('data-file-drop-over', 'true');
  });

  it('rejects a different Linux filename on enter, over and drop', async () => {
    mocks.platform = 'linux';
    const folder = document.createElement('div');
    folder.dataset.dirdeckDropPath = '/root/target';
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => folder,
    });
    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    const position = new PhysicalPosition(10, 10);
    for (const [source, external] of [
      ['/root/a\\b', '/root/a/b'],
      ['/root/café', '/root/cafe\u0301'],
    ]) {
      await startNativeDrag(source);
      dropHandler?.({ payload: { type: 'enter', paths: [external], position } });
      dropHandler?.({ payload: { type: 'over', position } });
      expect(folder).not.toHaveAttribute('data-file-drop-over');
      dropHandler?.({ payload: { type: 'drop', paths: [external], position } });
      expect(mocks.movePath).not.toHaveBeenCalled();
    }
  });

  it('ignores armFileDrag on action controls inside rows and tiles', () => {
    const row = document.createElement('div');
    const chevron = document.createElement('span');
    chevron.className = 'dd-chevron';
    const quick = document.createElement('div');
    quick.className = 'dd-folder-tile-quick';
    const quickButton = document.createElement('button');
    quick.append(quickButton);
    const actions = document.createElement('div');
    actions.className = 'dd-folder-row-actions';
    row.append(chevron, quick, actions);
    document.body.append(row);

    for (const target of [chevron, quickButton, actions]) {
      const pointerId = nextPointerId++;
      armFileDrag(
        {
          button: 0,
          pointerId,
          clientX: 10,
          clientY: 10,
          target,
        } as unknown as PointerEvent<HTMLElement>,
        '/root/item',
      );
      continueFileDrag(
        { buttons: 1, pointerId, clientX: 30, clientY: 10 } as PointerEvent<HTMLElement>,
        '/root/item',
      );
    }
    expect(mocks.startFileDrag).not.toHaveBeenCalled();
  });

  it('undoes multiple app moves in reverse order with Command-Z while preserving text undo', async () => {
    const first = document.createElement('div');
    first.dataset.dirdeckDropPath = '/root/first';
    const second = document.createElement('div');
    second.dataset.dirdeckDropPath = '/root/second';
    document.body.append(first, second);
    let target = first;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => target,
    });
    vi.stubGlobal('devicePixelRatio', 2);
    mocks.movePath.mockReset();
    mocks.movePath
      .mockResolvedValueOnce({ path: '/root/first/a.txt', id: 'entry-id' })
      .mockResolvedValueOnce({ path: '/root/second/b.txt', id: 'entry-id' })
      .mockResolvedValueOnce({ path: '/root/b.txt', id: 'entry-id' })
      .mockResolvedValueOnce({ path: '/root/a.txt', id: 'entry-id' });

    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    await dragAndDrop('/root/a.txt', new PhysicalPosition(100, 108));
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/first/a.txt'));
    target = second;
    await dragAndDrop('/root/b.txt', new PhysicalPosition(100, 108));
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/second/b.txt'));

    const textInput = document.createElement('input');
    document.body.append(textInput);
    fireEvent.keyDown(textInput, { key: 'z', metaKey: true });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(mocks.movePath).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => {
      expect(mocks.movePath).toHaveBeenNthCalledWith(3, '/root/second/b.txt', '/root', 'entry-id');
      expect(mocks.removeDeletedPath).toHaveBeenCalledWith('/root/second/b.txt');
      expect(mocks.selectPath).toHaveBeenCalledWith('/root/b.txt');
    });
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => {
      expect(mocks.movePath).toHaveBeenNthCalledWith(4, '/root/first/a.txt', '/root', 'entry-id');
      expect(mocks.removeDeletedPath).toHaveBeenCalledWith('/root/first/a.txt');
      expect(mocks.loadDir).toHaveBeenCalledWith('/root/first', true, true);
      expect(mocks.loadDir).toHaveBeenCalledWith('/root', true, true);
      expect(mocks.selectPath).toHaveBeenCalledWith('/root/a.txt');
    });
  });

  it('retains a new move recorded while an earlier undo is pending', async () => {
    const target = document.createElement('div');
    target.dataset.dirdeckDropPath = '/root/target';
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => target,
    });
    let finishUndo!: (result: { path: string; id: string }) => void;
    mocks.movePath
      .mockReset()
      .mockResolvedValueOnce({ path: '/root/target/a', id: 'entry-id' })
      .mockImplementationOnce(
        () =>
          new Promise<{ path: string; id: string }>((resolve) => {
            finishUndo = resolve;
          }),
      )
      .mockResolvedValueOnce({ path: '/root/target/b', id: 'entry-id' })
      .mockResolvedValueOnce({ path: '/root/b', id: 'entry-id' });
    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    const point = new PhysicalPosition(40, 40);
    await dragAndDrop('/root/a', point);
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/target/a'));
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await dragAndDrop('/root/b', point);
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/target/b'));
    finishUndo({ path: '/root/a', id: 'entry-id' });
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/a'));
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() =>
      expect(mocks.movePath).toHaveBeenLastCalledWith('/root/target/b', '/root', 'entry-id'),
    );
  });

  it('drops a stale undo token so the previous move can be undone', async () => {
    const target = document.createElement('div');
    target.dataset.dirdeckDropPath = '/root/target';
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => target,
    });
    mocks.movePath
      .mockReset()
      .mockResolvedValueOnce({ path: '/root/target/a', id: 'token-A' })
      .mockResolvedValueOnce({ path: '/root/target/b', id: 'token-B' })
      .mockRejectedValueOnce({ code: 'stale_move', message: 'item replaced' })
      .mockResolvedValueOnce({ path: '/root/a', id: 'token-A' });
    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    const point = new PhysicalPosition(40, 40);
    await dragAndDrop('/root/a', point);
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/target/a'));
    await dragAndDrop('/root/b', point);
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/target/b'));
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => expect(mocks.reportError).toHaveBeenCalled());
    expect(mocks.movePath).toHaveBeenLastCalledWith('/root/target/b', '/root', 'token-B');
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => expect(mocks.selectPath).toHaveBeenCalledWith('/root/a'));
    expect(mocks.movePath).toHaveBeenLastCalledWith('/root/target/a', '/root', 'token-A');
  });

  it('uses Control-Z on Windows and keeps the undo record after a collision', async () => {
    mocks.platform = 'windows';
    const folder = document.createElement('div');
    folder.dataset.dirdeckDropPath = '/root/destination';
    document.body.append(folder);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => folder,
    });
    vi.stubGlobal('devicePixelRatio', 2);
    mocks.movePath.mockReset();
    mocks.movePath
      .mockResolvedValueOnce({ path: '/root/destination/file.txt', id: 'entry-id' })
      .mockRejectedValueOnce(new Error('The original name is occupied'))
      .mockResolvedValueOnce({ path: '/root/file.txt', id: 'entry-id' });

    render(<FileDragController />);
    await waitFor(() => expect(dropHandler).toBeDefined());
    await dragAndDrop('/root/file.txt', new PhysicalPosition(100, 80));
    await waitFor(() =>
      expect(mocks.selectPath).toHaveBeenCalledWith('/root/destination/file.txt'),
    );

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    const terminal = document.createElement('div');
    terminal.className = 'xterm';
    document.body.append(terminal);
    fireEvent.keyDown(terminal, { key: 'z', ctrlKey: true });
    expect(mocks.movePath).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    await waitFor(() => {
      expect(mocks.movePath).toHaveBeenNthCalledWith(
        2,
        '/root/destination/file.txt',
        '/root',
        'entry-id',
      );
      expect(mocks.reportError).toHaveBeenCalledWith('fileDrag.undoFailed', expect.any(Error));
    });
    expect(mocks.removeDeletedPath).not.toHaveBeenCalledWith('/root/destination/file.txt');

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    await waitFor(() => {
      expect(mocks.movePath).toHaveBeenNthCalledWith(
        3,
        '/root/destination/file.txt',
        '/root',
        'entry-id',
      );
      expect(mocks.removeDeletedPath).toHaveBeenCalledWith('/root/destination/file.txt');
      expect(mocks.selectPath).toHaveBeenCalledWith('/root/file.txt');
    });
  });
});

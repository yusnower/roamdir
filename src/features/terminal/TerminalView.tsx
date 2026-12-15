import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Loader, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { errorMessage, ipc } from '@/lib/ipc';
import { openUrl } from '@/lib/actions';
import { useI18n } from '@/lib/i18n';
import { useCodeTheme } from '@/themes';
import { codeFontSizeValue } from '@/lib/fonts';
import { useAppStore } from '@/stores/app-store';
import { TERMINAL_FONT_FAMILY, terminalTheme } from './terminal-theme';
import { createTerminalInput } from './terminal-input';
import { newTerminalId } from './terminal-workspace';
import {
  createOutputWriter,
  decodeBase64Chunk,
  estimateDecodedByteLength,
} from './terminal-output';
import { installCompositionCommitGuard } from './terminal-composition-guard';
import { installTerminalDomDiagnostics, terminalDiagnostics } from './terminal-diagnostics';

export interface TerminalHandlers {
  output: (data: string) => void;
  exit: (code: number | null) => void;
}

export type RegisterTerminal = (id: string, handlers: TerminalHandlers) => () => void;

const messages = {
  processExited: 'terminalView.processExited',
  processExitedWithCode: 'terminalView.processExitedWithCode',
  startingShell: 'terminalView.startingShell',
  shellStartFailed: 'terminalView.shellStartFailed',
} as const;

/**
 * When the compositor stops delivering animation frames (fully occluded or
 * hidden window), a batched write must still go out on this fallback delay so
 * the backend flow-control window keeps draining.
 */
const OUTPUT_FLUSH_FALLBACK_MS = 32;

/**
 * One xterm.js instance attached to one backend pty.
 *
 * The component owns the terminal buffer and the input stream; the panel owns
 * the tab strip and a single pair of Tauri event listeners. `register` is
 * called before the shell is spawned, so the very first prompt cannot be
 * dropped on the floor.
 */
export function TerminalView({
  id,
  cwd,
  active,
  register,
  onFailed,
  onTitleChange,
  onExited,
}: {
  id: string;
  cwd: string;
  active: boolean;
  register: RegisterTerminal;
  onFailed?: (message: string) => void;
  onTitleChange?: (title: string) => void;
  onExited?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const scheduleFitRef = useRef<() => void>(() => {});
  const activeRef = useRef(active);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const theme = useCodeTheme();
  const { t } = useI18n();
  const tRef = useRef(t);
  const codeFontSize = useAppStore((state) => state.prefs?.codeFontSize);
  const themeRef = useRef(theme);
  // The terminal host counter-zooms the interface scale (see global.css), so
  // the terminal renders at a 1:1 scale and must use the chosen code size
  // directly. With a CSS zoom ancestor, xterm measures cells on an unscaled
  // canvas but hit-tests mouse positions through getBoundingClientRect, which
  // shifts text selection by the zoom factor.
  const fontSize = codeFontSizeValue(codeFontSize);
  const fontSizeRef = useRef(fontSize);
  const callbacksRef = useRef({ onFailed, onTitleChange, onExited });
  // The external terminal callbacks need the latest committed values, without
  // tearing down the live shell when preferences or handlers change.
  useLayoutEffect(() => {
    activeRef.current = active;
    tRef.current = t;
    themeRef.current = theme;
    fontSizeRef.current = fontSize;
    callbacksRef.current = { onFailed, onTitleChange, onExited };
  }, [active, t, theme, fontSize, onFailed, onTitleChange, onExited]);

  useEffect(() => {
    const terminal = termRef.current;
    if (!terminal) return;
    terminal.options.theme = terminalTheme(theme);
  }, [theme]);

  // The size of the code follows the setting, so the terminal is drawn at
  // the same size as the source view.
  useEffect(() => {
    const terminal = termRef.current;
    if (!terminal) return;
    terminal.options.fontSize = fontSize;
    scheduleFitRef.current();
  }, [fontSize]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    // A fresh transport id isolates StrictMode replays and late spawn/close replies.
    const sessionId = newTerminalId();
    const term = new Terminal({
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: fontSizeRef.current,
      lineHeight: 1.25,
      letterSpacing: 0,
      cursorBlink: true,
      cursorStyle: 'block',
      scrollback: 5000,
      scrollOnUserInput: true,
      macOptionIsMeta: true,
      rightClickSelectsWord: true,
      theme: terminalTheme(themeRef.current),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        void openUrl(uri);
      }),
    );
    term.open(host);
    // Raw DOM event probe for the input-drop diagnostics; installed before
    // the composition guard so swallowed events are recorded too. It never
    // cancels or stops events, and each handler is a no-op while the
    // diagnostics ring is disabled.
    const domDiagnostics = installTerminalDomDiagnostics(host, sessionId);
    // WebKit reports a committed composition twice (compositionend + a
    // trailing input event); keep xterm's onData stream single-sending.
    const compositionGuard = installCompositionCommitGuard(host);
    // The panel toggle is a global shortcut. Stop xterm from also sending the
    // control character that the same chord represents.
    term.attachCustomKeyEventHandler(
      (event) => !((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j'),
    );
    termRef.current = term;
    let disposed = false;
    let ready = false;
    let started = false;
    let exited = false;
    let fitFrame = 0;
    let resizeInFlight = false;
    let wantedSize: { cols: number; rows: number } | null = null;
    let sentSize: { cols: number; rows: number } | null = null;
    let acknowledged = 0;
    let ackTimer: ReturnType<typeof setTimeout> | undefined;
    const sendToPty = (data: string): Promise<void> => {
      // Diagnostics probe around the ipc write: start carries the exact
      // payload handed to the backend, success/error carry length and error
      // so a start without a success is visible in the report.
      if (terminalDiagnostics.enabled()) {
        terminalDiagnostics.record(sessionId, 'ipc.write.start', data, { length: data.length });
      }
      let sent: Promise<void>;
      try {
        sent = ipc.writeTerminal(sessionId, data);
      } catch (error) {
        if (terminalDiagnostics.enabled()) {
          terminalDiagnostics.record(sessionId, 'ipc.write.error', data, {
            length: data.length,
            error: errorMessage(error),
          });
        }
        throw error;
      }
      return sent.then(
        () => {
          if (terminalDiagnostics.enabled()) {
            terminalDiagnostics.record(sessionId, 'ipc.write.success', null, {
              length: data.length,
            });
          }
        },
        (error: unknown) => {
          if (terminalDiagnostics.enabled()) {
            terminalDiagnostics.record(sessionId, 'ipc.write.error', null, {
              length: data.length,
              error: errorMessage(error),
            });
          }
          throw error;
        },
      );
    };
    const input = createTerminalInput(sendToPty);

    const acknowledge = () => {
      clearTimeout(ackTimer);
      ackTimer = undefined;
      if (!acknowledged || disposed) return;
      const bytes = acknowledged;
      acknowledged = 0;
      void ipc.ackTerminal(sessionId, bytes).catch(() => {});
    };

    // Acknowledge only what xterm has actually parsed, exactly like before;
    // batching only changes how many write callbacks feed this counter.
    const recordParsed = (bytes: number) => {
      if (disposed || bytes <= 0) return;
      acknowledged += bytes;
      if (acknowledged >= 64 * 1024) acknowledge();
      else if (ackTimer === undefined) ackTimer = setTimeout(acknowledge, 20);
    };

    // Interactive output arrives as many small chunks per frame; each direct
    // term.write would schedule its own parse cycle on the main thread. The
    // writer coalesces a frame's worth of chunks into one ordered write.
    // Diagnostics-only decoder for the pty echo text; the display path writes
    // raw bytes to xterm and does not go through this.
    const echoDecoder = new TextDecoder();
    const outputWriter = createOutputWriter({
      write: (bytes) => {
        const length = bytes.byteLength;
        term.write(bytes, () => recordParsed(length));
      },
      requestFlush: (flush) => {
        let settled = false;
        const run = () => {
          if (settled) return;
          settled = true;
          cancelAnimationFrame(frame);
          clearTimeout(timer);
          flush();
        };
        const frame = requestAnimationFrame(run);
        const timer = setTimeout(run, OUTPUT_FLUSH_FALLBACK_MS);
        return () => {
          if (settled) return;
          settled = true;
          cancelAnimationFrame(frame);
          clearTimeout(timer);
        };
      },
    });

    const pushSize = () => {
      const size = wantedSize;
      if (!size || !ready || exited || resizeInFlight) return;
      wantedSize = null;
      if (size.cols === sentSize?.cols && size.rows === sentSize?.rows) return;
      sentSize = size;
      resizeInFlight = true;
      void ipc
        .resizeTerminal(sessionId, size.cols, size.rows)
        .catch(() => {})
        .finally(() => {
          resizeInFlight = false;
          if (!disposed) pushSize();
        });
    };

    const unregister = register(sessionId, {
      output: (data) => {
        if (disposed) return;
        const bytes = decodeBase64Chunk(data);
        if (!bytes) {
          if (terminalDiagnostics.enabled()) {
            terminalDiagnostics.record(sessionId, 'pty.output', null, {
              base64Length: data.length,
              decoded: false,
            });
          }
          // A corrupt chunk displays nothing; acknowledging its estimated
          // length keeps the backend window balanced so the session cannot
          // stall on bytes that will never be parsed.
          recordParsed(estimateDecodedByteLength(data));
          return;
        }
        if (terminalDiagnostics.enabled()) {
          // The pty echo of what was typed travels this path; recording the
          // decoded text lets a report compare keystrokes against echo.
          // `stream: true` keeps multibyte sequences split across chunks
          // intact for the diagnostic text.
          terminalDiagnostics.record(
            sessionId,
            'pty.output',
            echoDecoder.decode(bytes, { stream: true }),
            {
              byteLength: bytes.byteLength,
            },
          );
        }
        outputWriter.push(bytes);
      },
      exit: (code) => {
        exited = true;
        callbacksRef.current.onExited?.();
        input.dispose();
        term.options.disableStdin = true;
        // Everything the backend sent must be written before the exit banner
        // so the final output keeps its order relative to the banner.
        outputWriter.flush();
        const label =
          code === null
            ? tRef.current(messages.processExited)
            : tRef.current(messages.processExitedWithCode, { code: String(code) });
        term.write(`\r\n\x1b[90m[${label}]\x1b[0m\r\n`);
      },
    });
    const dataSubscription = term.onData((data) => {
      // Record exactly the data xterm forwards, before the input batcher
      // merges or chunks it, so the report can trace each character from
      // DOM event to ipc write.
      if (terminalDiagnostics.enabled()) {
        terminalDiagnostics.record(sessionId, 'xterm.ondata', data);
      }
      input.write(data);
    });

    const titleSubscription = term.onTitleChange((title) => {
      const clean = title.trim().slice(0, 64);
      if (clean) callbacksRef.current.onTitleChange?.(clean);
    });

    const resizeSubscription = term.onResize(({ cols, rows }) => {
      wantedSize = { cols, rows };
      pushSize();
    });

    // ResizeObserver can fire repeatedly during a drag. Measure once per frame;
    // hidden sessions keep parsing output but do no layout work or focus changes.
    const fitAndStart = () => {
      fitFrame = 0;
      if (disposed || !activeRef.current || host.clientWidth <= 0 || host.clientHeight <= 0) return;
      const proposed = fit.proposeDimensions();
      if (!proposed || !Number.isFinite(proposed.cols) || !Number.isFinite(proposed.rows)) return;
      fit.fit();
      if (started) return;
      started = true;
      setStarting(true);
      setError(null);
      void ipc
        .openTerminal(sessionId, cwd, term.cols, term.rows)
        .then(() => {
          if (disposed) {
            void ipc.closeTerminal(sessionId).catch(() => {});
            return;
          }
          ready = true;
          setStarting(false);
          wantedSize = { cols: term.cols, rows: term.rows };
          pushSize();
          if (!exited) input.start();
          if (activeRef.current) term.focus();
        })
        .catch((openError) => {
          if (disposed) return;
          input.dispose();
          const message = errorMessage(openError);
          setStarting(false);
          setError(message);
          callbacksRef.current.onFailed?.(message);
        });
    };
    const scheduleFit = () => {
      if (!disposed && activeRef.current && !fitFrame)
        fitFrame = requestAnimationFrame(fitAndStart);
    };
    scheduleFitRef.current = scheduleFit;
    const renderSubscription = term.onRender(() => {
      if (!started) scheduleFit();
    });
    const observer = new ResizeObserver(scheduleFit);
    observer.observe(host);
    void document.fonts?.ready.then(scheduleFit);
    scheduleFit();

    return () => {
      disposed = true;
      scheduleFitRef.current = () => {};
      cancelAnimationFrame(fitFrame);
      clearTimeout(ackTimer);
      outputWriter.dispose();
      input.dispose();
      observer.disconnect();
      dataSubscription.dispose();
      titleSubscription.dispose();
      resizeSubscription.dispose();
      renderSubscription.dispose();
      compositionGuard.dispose();
      domDiagnostics.dispose();
      unregister();
      term.dispose();
      termRef.current = null;
      // Closing is idempotent; it also covers an open that finished after the
      // component unmounted.
      void ipc.closeTerminal(sessionId).catch(() => {});
    };
  }, [id, cwd, register]);

  useEffect(() => {
    if (!active) return;
    scheduleFitRef.current();
    const frame = requestAnimationFrame(() => termRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [active]);

  return (
    <div
      className="dd-terminal-view"
      id={`terminal-view-${id}`}
      role="tabpanel"
      aria-labelledby={`terminal-tab-${id}`}
      data-active={active || undefined}
      aria-hidden={!active}
      style={active ? undefined : { display: 'none' }}
    >
      <div ref={hostRef} className="dd-terminal-host" />
      {starting && !error && (
        <div className="dd-terminal-overlay">
          <Loader size="sm" color="indigo" />
          <Text size="xs" c="dimmed">
            {t(messages.startingShell)}
          </Text>
        </div>
      )}
      {error && (
        <div className="dd-terminal-overlay dd-terminal-overlay-error">
          <Alert
            color="red"
            variant="light"
            title={t(messages.shellStartFailed)}
            icon={<IconAlertCircle size={15} />}
          >
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {error}
            </Text>
          </Alert>
        </div>
      )}
    </div>
  );
}

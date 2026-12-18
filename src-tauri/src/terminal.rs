//! Integrated terminal sessions.
//!
//! A terminal is a real pty: the shell believes it is attached to a terminal,
//! which makes prompts, colours, `less`, `vim` and job control behave the way
//! they do in Terminal.app or iTerm. The frontend (xterm.js) owns rendering
//! and input; this module owns the process, the pty and the byte pipe.
//!
//! Sessions are addressed by an id supplied by the frontend. Output is emitted
//! as base64 chunks on `terminal://output` — JSON strings cannot carry partial
//! UTF-8 sequences reliably — and the exit notification is
//! `terminal://exit`. Both events carry the session id so several tabs can
//! share one listener.
//!
//! When keystrokes go missing, `terminal_diagnostics_set` switches on an
//! opt-in, in-memory-only capture of every input step (the `DIAGNOSTIC_*`
//! stage names below). It is off by default, costs a single atomic load per
//! step while off, and the whole log comes back in one
//! `terminal_diagnostics_snapshot` call — nothing is pushed per keystroke and
//! nothing touches disk, so a restart starts clean.

use crate::app_state::AppState;
use crate::error::{AppError, AppResult};
use crate::scope::{self, Access};
use base64::Engine;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

/// The largest single write accepted from the webview. A paste of a few
/// hundred kilobytes is normal; anything larger is almost certainly a bug.
pub const MAX_WRITE_BYTES: usize = 1024 * 1024;

/// The size of one read from the pty. A bigger buffer turns the output of a
/// fast command into fewer events, and every event is a message to the
/// webview.
const READ_BUFFER_BYTES: usize = 64 * 1024;

const MIN_COLS: u16 = 2;
const MAX_COLS: u16 = 1000;
const MIN_ROWS: u16 = 2;
const MAX_ROWS: u16 = 1000;

const OUTPUT_EVENT: &str = "terminal://output";
const EXIT_EVENT: &str = "terminal://exit";

/// Bound unread output so a fast process cannot flood the webview IPC queue.
const OUTPUT_WINDOW_BYTES: usize = 256 * 1024;

/// Pending writes per session. A child that stops reading blocks on this
/// bound (backpressure) instead of letting memory grow without limit.
const MAX_QUEUED_WRITES: usize = 8;

/// How long the exit path keeps draining while unread output is still being
/// consumed; a background grandchild can hold the pty open after the shell
/// exits, and without this the session (and its exit event) would stall.
const DRAIN_PROGRESS_WINDOW: Duration = Duration::from_secs(2);

/// Absolute cap on the exit drain, so even a webview that never acknowledges
/// output cannot pin the session forever.
const DRAIN_CAP: Duration = Duration::from_secs(30);

// ---------------------------------------------------------------------------
// Input diagnostics (opt-in, in-memory only)
//
// A capture mode for hunting lost or duplicated keystrokes: every step of the
// input pipeline appends one event to a bounded in-memory ring. It is off by
// default, costs one relaxed atomic load per step while off, never touches
// disk and dies with the process. The raw input is recorded verbatim — it is
// the only way to tell a lost keystroke from one the shell received — which
// means the log can contain passwords; the UI warns before a report leaves
// the app, and only an explicit user copy does that.
// ---------------------------------------------------------------------------

/// Stage recorded when the `terminal_write` command receives input, before
/// anything else has happened to it. This is the only stage that captures the
/// raw text.
pub const DIAGNOSTIC_WRITE_RECEIVED: &str = "write_received";
/// Stage recorded when the session's bounded input queue accepts a write.
pub const DIAGNOSTIC_INPUT_QUEUED: &str = "input_queued";
/// Stage recorded when a write cannot be queued because the writer is gone.
pub const DIAGNOSTIC_INPUT_QUEUE_FAILED: &str = "input_queue_failed";
/// Stage recorded when the pty accepted the write and the flush succeeded.
pub const DIAGNOSTIC_WRITER_OK: &str = "writer_write_ok";
/// Stage recorded when the pty write or the flush failed.
pub const DIAGNOSTIC_WRITER_FAILED: &str = "writer_write_failed";

/// The most recent events kept per ring; older events are dropped first.
const DIAGNOSTIC_RING_CAPACITY: usize = 4096;
/// Total bytes of captured `data` kept per ring, so a burst of huge pastes
/// cannot balloon memory; events beyond the budget are dropped oldest-first.
const DIAGNOSTIC_RING_DATA_BYTES: usize = 8 * 1024 * 1024;

/// One recorded step of the terminal input pipeline.
///
/// Serialized exactly as the shared contract requires: the field names are
/// camelCase and `data`/`details` serialize as `null` (never omitted) when
/// absent.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalDiagnosticEvent {
    /// Position in the single global stream of recorded events.
    pub sequence: u64,
    /// Wall clock, milliseconds since the Unix epoch.
    pub timestamp_ms: i64,
    /// Monotonic milliseconds since the recorder's origin; deltas between
    /// the stages of one input stay meaningful even when the wall clock
    /// jumps. `None` when the platform cannot provide a monotonic clock.
    pub monotonic_ms: Option<u64>,
    pub session_id: String,
    /// One of the `DIAGNOSTIC_*` stage names.
    pub stage: String,
    /// Raw input text, captured at receipt. May contain passwords.
    pub data: Option<String>,
    /// Free-form extras (byte counts, error messages), shaped by the backend.
    pub details: Option<serde_json::Value>,
}

struct DiagnosticRing {
    events: VecDeque<TerminalDiagnosticEvent>,
    data_bytes: usize,
}

impl DiagnosticRing {
    const fn new() -> Self {
        Self {
            events: VecDeque::new(),
            data_bytes: 0,
        }
    }

    fn event_data_bytes(event: &TerminalDiagnosticEvent) -> usize {
        event.data.as_ref().map_or(0, String::len)
    }

    fn push(&mut self, event: TerminalDiagnosticEvent) {
        let bytes = Self::event_data_bytes(&event);
        loop {
            let over_count = self.events.len() >= DIAGNOSTIC_RING_CAPACITY;
            let over_bytes = self.data_bytes.saturating_add(bytes) > DIAGNOSTIC_RING_DATA_BYTES;
            if !over_count && !over_bytes {
                break;
            }
            match self.events.pop_front() {
                Some(dropped) => self.data_bytes -= Self::event_data_bytes(&dropped),
                // The ring is empty and the new event alone exceeds the byte
                // budget: nothing fits, so the event is dropped.
                None => return,
            }
        }
        self.events.push_back(event);
        self.data_bytes = self.data_bytes.saturating_add(bytes);
    }

    fn clear(&mut self) {
        self.events.clear();
        self.data_bytes = 0;
    }
}

/// The diagnostics ring plus its switches. Unit-constructible so tests run
/// against private instances; production recording goes through the
/// process-wide [`DIAGNOSTICS`], so a restart naturally starts disabled and
/// empty.
struct DiagnosticLog {
    enabled: AtomicBool,
    sequence: AtomicU64,
    origin: OnceLock<Instant>,
    ring: Mutex<DiagnosticRing>,
}

impl DiagnosticLog {
    const fn new() -> Self {
        Self {
            enabled: AtomicBool::new(false),
            sequence: AtomicU64::new(0),
            origin: OnceLock::new(),
            ring: Mutex::new(DiagnosticRing::new()),
        }
    }

    fn enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    /// Switch the capture. Enabling wipes prior events so a new capture
    /// starts clean; disabling keeps them so a report can be assembled
    /// afterwards. Clearing first also means a record racing the switch is
    /// at worst skipped, never half-written into the fresh capture.
    fn set_enabled(&self, enabled: bool) {
        if enabled {
            self.clear();
        }
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    fn record(
        &self,
        session_id: &str,
        stage: &str,
        data: Option<String>,
        details: Option<serde_json::Value>,
    ) {
        // The fast path for the common "diagnostics off" case is a single
        // relaxed load; everything below runs only while capturing.
        if !self.enabled() {
            return;
        }
        let origin = *self.origin.get_or_init(Instant::now);
        let event = TerminalDiagnosticEvent {
            sequence: self.sequence.fetch_add(1, Ordering::Relaxed) + 1,
            timestamp_ms: epoch_ms(),
            monotonic_ms: Some(origin.elapsed().as_millis() as u64),
            session_id: session_id.to_string(),
            stage: stage.to_string(),
            data,
            details,
        };
        self.ring.lock().unwrap().push(event);
    }

    fn snapshot(&self) -> Vec<TerminalDiagnosticEvent> {
        self.ring.lock().unwrap().events.iter().cloned().collect()
    }

    fn clear(&self) {
        self.ring.lock().unwrap().clear();
    }
}

static DIAGNOSTICS: DiagnosticLog = DiagnosticLog::new();

fn epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

/// Whether the input diagnostics ring is capturing.
pub fn diagnostics_enabled() -> bool {
    DIAGNOSTICS.enabled()
}

/// Switch the input diagnostics capture; see [`DiagnosticLog::set_enabled`].
pub fn set_diagnostics_enabled(enabled: bool) {
    DIAGNOSTICS.set_enabled(enabled);
}

/// A copy of every captured event, oldest first. The frontend pulls the
/// whole log in one call when the user exports a report — events are never
/// streamed over IPC one by one.
pub fn diagnostics_snapshot() -> Vec<TerminalDiagnosticEvent> {
    DIAGNOSTICS.snapshot()
}

/// Drop every captured event; the sequence counter keeps running.
pub fn clear_diagnostics() {
    DIAGNOSTICS.clear();
}

/// Record one input-pipeline event; a no-op unless diagnostics are enabled.
/// Callers building nontrivial `data`/`details` should gate on
/// [`diagnostics_enabled`] first so the disabled path stays allocation-free.
pub fn record_diagnostic(
    session_id: &str,
    stage: &str,
    data: Option<String>,
    details: Option<serde_json::Value>,
) {
    DIAGNOSTICS.record(session_id, stage, data, details);
}

#[derive(Default)]
struct OutputFlow {
    state: Mutex<(usize, bool)>,
    available: Condvar,
}

impl OutputFlow {
    fn acquire(&self, bytes: usize) -> bool {
        let mut state = self.state.lock().unwrap();
        while !state.1 && state.0 + bytes > OUTPUT_WINDOW_BYTES {
            state = self.available.wait(state).unwrap();
        }
        if state.1 {
            return false;
        }
        state.0 += bytes;
        true
    }

    fn acknowledge(&self, bytes: usize) {
        let mut state = self.state.lock().unwrap();
        state.0 = state.0.saturating_sub(bytes);
        self.available.notify_one();
    }

    fn pending(&self) -> usize {
        self.state.lock().unwrap().0
    }

    fn close(&self) {
        self.state.lock().unwrap().1 = true;
        self.available.notify_all();
    }
}

pub(crate) struct WriteRequest {
    session_id: String,
    data: Vec<u8>,
    outcome: mpsc::Sender<AppResult<()>>,
    // When diagnostics are enabled, the writer waits for the queue event.
    queued_diagnostic: Option<mpsc::Receiver<()>>,
}

/// Sending end of one session's input queue.
///
/// Cloning this under the session map's lock is cheap and never blocks on
/// the pty itself, so a stalled child cannot freeze unrelated sessions. The
/// sender remembers its session id so the diagnostics ring can attribute
/// queued and written events without the caller threading the id through.
#[derive(Clone)]
pub struct InputSender {
    session_id: String,
    sender: mpsc::SyncSender<WriteRequest>,
}

impl InputSender {
    pub(crate) fn new(session_id: &str, sender: mpsc::SyncSender<WriteRequest>) -> Self {
        Self {
            session_id: session_id.to_string(),
            sender,
        }
    }

    /// Queue `data` for the session's writer thread and wait until the pty
    /// accepted it (or failed to). The size guard rejects payloads no
    /// keystroke or paste produces, and a dead writer or pty is reported as
    /// an error — never silently treated as written.
    pub fn send(&self, data: &str) -> AppResult<()> {
        if data.len() > MAX_WRITE_BYTES {
            return Err(AppError::invalid_argument(
                "That terminal input is too large",
            ));
        }
        let (outcome_tx, outcome_rx) = mpsc::channel();
        let (queued_tx, queued_rx) = if diagnostics_enabled() {
            let (tx, rx) = mpsc::channel();
            (Some(tx), Some(rx))
        } else {
            (None, None)
        };
        let request = WriteRequest {
            session_id: self.session_id.clone(),
            data: data.into(),
            outcome: outcome_tx,
            queued_diagnostic: queued_rx,
        };
        if self.sender.send(request).is_err() {
            // The writer thread is gone; log the loss too (the guard keeps
            // the disabled path free of allocations), then answer exactly as
            // before.
            if diagnostics_enabled() {
                record_diagnostic(
                    &self.session_id,
                    DIAGNOSTIC_INPUT_QUEUE_FAILED,
                    None,
                    Some(serde_json::json!({
                        "bytes": data.len(),
                        "error": "terminal_not_found",
                    })),
                );
            }
            return Err(AppError::new(
                "terminal_not_found",
                "That terminal session has ended",
            ));
        }
        if let Some(queued_tx) = queued_tx {
            record_diagnostic(
                &self.session_id,
                DIAGNOSTIC_INPUT_QUEUED,
                None,
                Some(serde_json::json!({ "bytes": data.len() })),
            );
            let _ = queued_tx.send(());
        }
        outcome_rx
            .recv()
            .map_err(|_| terminal_error("could not send input: the writer stopped"))?
    }
}

/// The only writer of the pty master.
///
/// Serving requests from the channel gives input a total order even when
/// several `terminal_write` commands overlap on the blocking thread pool,
/// and the bounded channel means a child that stopped reading applies
/// backpressure instead of unbounded memory growth. The first pty failure
/// is remembered and echoed to every remaining request: none of them may go
/// unanswered, because a caller waiting on its outcome holds a sender clone
/// and would otherwise deadlock the queue.
fn run_input_writer(mut writer: Box<dyn Write + Send>, requests: mpsc::Receiver<WriteRequest>) {
    let mut broken: Option<AppError> = None;
    for request in requests {
        if let Some(queued) = &request.queued_diagnostic {
            // Preserve event order even if the writer receives the request
            // before the sender resumes after queue admission.
            let _ = queued.recv();
        }
        let result = match &broken {
            Some(error) => Err(error.clone()),
            None => writer
                .write_all(&request.data)
                .and_then(|_| writer.flush())
                .map_err(|error| terminal_error(format!("could not send input: {error}"))),
        };
        if diagnostics_enabled() {
            let details = match &result {
                Ok(()) => serde_json::json!({ "bytes": request.data.len() }),
                Err(error) => serde_json::json!({
                    "bytes": request.data.len(),
                    "error": error.message.as_str(),
                }),
            };
            record_diagnostic(
                &request.session_id,
                if result.is_ok() {
                    DIAGNOSTIC_WRITER_OK
                } else {
                    DIAGNOSTIC_WRITER_FAILED
                },
                None,
                Some(details),
            );
        }
        if let Err(error) = &result {
            // Remember the first failure and answer every queued request
            // with it: a caller blocked on its outcome holds a sender clone,
            // so skipping a reply would deadlock the queue.
            broken = Some(error.clone());
        }
        // The caller may have gone away (tab closed); the write still
        // happened, so a lost reply loses nothing.
        let _ = request.outcome.send(result);
    }
}

/// Forward pty output to `sink` (base64 encoded chunks) until EOF or sink
/// failure.
///
/// The bounded window sits between the read and the sink so a fast child
/// cannot flood the webview. The bytes are already out of the pty when the
/// window is applied, so a window closed at teardown must not drop them:
/// the in-flight chunk is still delivered and the pump stops instead of
/// reading further.
fn pump_output(mut reader: impl Read, flow: &OutputFlow, sink: &mut dyn FnMut(&str) -> bool) {
    let mut buffer = [0u8; READ_BUFFER_BYTES];
    let mut encoded = String::with_capacity(READ_BUFFER_BYTES.div_ceil(3) * 4);
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => {
                let open = flow.acquire(count);
                encoded.clear();
                base64::engine::general_purpose::STANDARD
                    .encode_string(&buffer[..count], &mut encoded);
                if !sink(&encoded) || !open {
                    break;
                }
            }
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
}

/// Wait for the output reader to reach EOF, giving up only when no
/// consumption progress is being made.
///
/// The reader signals `done` after its last chunk went out, so this cannot
/// drop output. A background grandchild can keep the pty open after the
/// shell exits; the progress window and the absolute cap keep that from
/// pinning the session (and its exit event) forever.
fn await_reader(
    done: &mpsc::Receiver<()>,
    flow: &OutputFlow,
    progress_window: Duration,
    cap: Duration,
) {
    let started = Instant::now();
    let mut last_change = started;
    let mut last_pending = flow.pending();
    loop {
        let now = Instant::now();
        if now.saturating_duration_since(last_change) >= progress_window
            || now.saturating_duration_since(started) >= cap
        {
            return;
        }
        match done.recv_timeout(Duration::from_millis(50)) {
            Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let pending = flow.pending();
                if pending != last_pending {
                    last_pending = pending;
                    last_change = now;
                }
            }
        }
    }
}

pub struct TerminalSession {
    output_flow: Arc<OutputFlow>,
    /// The session's writer thread owns the pty writer; sending through this
    /// bounded queue keeps a write from holding the terminal map while the
    /// pty blocks, and the queue order is what preserves input order.
    input: InputSender,
    /// Kept for resizing; the reader is a clone owned by its thread.
    pub master: Box<dyn MasterPty + Send>,
    /// The child itself is owned by the wait thread, which reaps it. This
    /// handle can still terminate the process from `terminal_close`.
    pub killer: Box<dyn ChildKiller + Send + Sync>,
}

pub type TerminalSessions = Mutex<HashMap<String, TerminalSession>>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutput<'a> {
    id: &'a str,
    /// Base64 encoded bytes of terminal output.
    data: &'a str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExit {
    id: String,
    code: Option<u32>,
}

fn terminal_error(message: impl std::fmt::Display) -> AppError {
    AppError::new("terminal_error", format!("Terminal error: {message}"))
}

fn valid_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        })
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.clamp(MIN_ROWS, MAX_ROWS),
        cols: cols.clamp(MIN_COLS, MAX_COLS),
        pixel_width: 0,
        pixel_height: 0,
    }
}

#[cfg(unix)]
fn login_argument(shell: &Path) -> Option<&'static str> {
    let name = shell.file_name()?.to_string_lossy().to_ascii_lowercase();
    let supports = matches!(
        name.as_str(),
        "bash" | "zsh" | "sh" | "dash" | "fish" | "ksh" | "tcsh" | "csh"
    );
    supports.then_some("-l")
}

#[cfg(unix)]
fn shell_command() -> (PathBuf, Vec<String>) {
    // A GUI app inherits whatever SHELL its launcher happened to have, which
    // need not be the shell the account actually logs in with; on macOS the
    // directory-service record is the source of truth (it is what chsh and
    // Terminal.app consult). Everywhere else the SHELL environment stays the
    // only source, exactly as before.
    #[cfg(target_os = "macos")]
    let configured = directory_service_shell();
    #[cfg(not(target_os = "macos"))]
    let configured: Option<PathBuf> = None;
    let shell = configured
        .or_else(env_shell)
        .unwrap_or_else(|| PathBuf::from("/bin/sh"));
    let arguments = login_argument(&shell)
        .into_iter()
        .map(String::from)
        .collect();
    (shell, arguments)
}

#[cfg(unix)]
fn env_shell() -> Option<PathBuf> {
    std::env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_file())
}

/// The account's shell from the directory service (`dscl ... UserShell`).
/// Queried once per process: the record cannot change while the app runs,
/// and a new tab must not pay for a subprocess it does not need.
#[cfg(all(unix, target_os = "macos"))]
fn directory_service_shell() -> Option<PathBuf> {
    static CACHED: OnceLock<Option<PathBuf>> = OnceLock::new();
    CACHED.get_or_init(query_directory_service_shell).clone()
}

/// Runs the dscl query; separate from [`directory_service_shell`] so the
/// parsing below stays the only decision point that needs unit tests.
#[cfg(all(unix, target_os = "macos"))]
fn query_directory_service_shell() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    let output = std::process::Command::new("/usr/bin/dscl")
        .args([".", "-read"])
        .arg(home)
        .arg("UserShell")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    parse_usershell(&String::from_utf8_lossy(&output.stdout)).filter(|path| path.is_file())
}

/// Parses `UserShell: /path/to/shell` into the shell path. Purely structural:
/// the last whitespace-separated field must be an absolute path. Existence
/// is checked by the caller, which is the side that talks to the system.
#[cfg(all(unix, target_os = "macos"))]
fn parse_usershell(output: &str) -> Option<PathBuf> {
    let field = output.split_whitespace().last()?;
    let path = PathBuf::from(field);
    path.is_absolute().then_some(path)
}

#[cfg(windows)]
fn find_on_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|directory| directory.join(name))
        .find(|candidate| candidate.is_file())
}

#[cfg(windows)]
fn shell_command() -> (PathBuf, Vec<String>) {
    // Prefer PowerShell 7, then Windows PowerShell, then the command
    // interpreter. This mirrors the default profile users expect from a
    // developer terminal while still working on a bare Windows install.
    if let Some(shell) = find_on_path("pwsh.exe") {
        return (shell, Vec::new());
    }
    let system_root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let powershell = system_root
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe");
    if powershell.is_file() {
        return (powershell, Vec::new());
    }
    let shell = std::env::var_os("COMSPEC")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("cmd.exe"));
    (shell, Vec::new())
}

fn resolve_working_directory(state: &AppState, path: &str) -> AppResult<PathBuf> {
    let target = scope::resolve(state, path, Access::Read)?;
    let directory = if target.is_dir() {
        target
    } else {
        target.parent().map(Path::to_path_buf).ok_or_else(|| {
            AppError::invalid_argument("The selected path has no parent directory")
        })?
    };
    if !directory.is_dir() {
        return Err(AppError::invalid_argument(
            "The terminal working directory does not exist",
        ));
    }
    Ok(directory)
}

/// Start a shell in `cwd` and wire its pty to the webview.
pub fn open_session(
    app: &AppHandle,
    state: &AppState,
    id: &str,
    cwd: &str,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    if !valid_session_id(id) {
        return Err(AppError::invalid_argument("Invalid terminal session id"));
    }
    let directory = resolve_working_directory(state, cwd)?;
    if state.terminals.lock().unwrap().contains_key(id) {
        return Err(AppError::new(
            "terminal_exists",
            "A terminal session with that id already exists",
        ));
    }

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(pty_size(cols, rows))
        .map_err(|error| terminal_error(format!("could not open a pty: {error}")))?;

    let (program, arguments) = shell_command();
    let mut command = CommandBuilder::new(&program);
    for argument in arguments {
        command.arg(argument);
    }
    command.cwd(&directory);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    command.env("TERM_PROGRAM", "RoamDir");
    command.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
    // A GUI-launched process may have no locale at all. A UTF-8 locale keeps
    // prompts and `ls` output sensible without overriding a locale the user
    // already chose.
    if std::env::var_os("LC_ALL").is_none() && std::env::var_os("LANG").is_none() {
        #[cfg(target_os = "macos")]
        command.env("LANG", "en_US.UTF-8");
        #[cfg(target_os = "linux")]
        command.env("LANG", "C.UTF-8");
    }

    let mut child = pair.slave.spawn_command(command).map_err(|error| {
        terminal_error(format!(
            "could not start {}: {error}",
            program.to_string_lossy()
        ))
    })?;
    // The slave side belongs to the child after spawn. Dropping our handle
    // makes the pty report EOF when the child exits.
    drop(pair.slave);

    let reader = match pair.master.try_clone_reader() {
        Ok(reader) => reader,
        Err(error) => {
            let _ = child.kill();
            return Err(terminal_error(format!(
                "could not read from the pty: {error}"
            )));
        }
    };
    let writer = match pair.master.take_writer() {
        Ok(writer) => writer,
        Err(error) => {
            let _ = child.kill();
            return Err(terminal_error(format!(
                "could not write to the pty: {error}"
            )));
        }
    };
    let killer = child.clone_killer();
    let output_flow = Arc::new(OutputFlow::default());
    let (input_tx, input_rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
    let input_thread = std::thread::Builder::new()
        .name(format!("dirdeck-term-in-{id}"))
        .spawn(move || run_input_writer(writer, input_rx));
    if let Err(error) = input_thread {
        let _ = child.kill();
        return Err(terminal_error(format!(
            "could not start the input writer: {error}"
        )));
    }

    {
        let mut terminals = state.terminals.lock().unwrap();
        if terminals.contains_key(id) {
            drop(terminals);
            let _ = child.kill();
            return Err(AppError::new(
                "terminal_exists",
                "A terminal session with that id already exists",
            ));
        }
        terminals.insert(
            id.to_string(),
            TerminalSession {
                output_flow: output_flow.clone(),
                input: InputSender::new(id, input_tx),
                master: pair.master,
                killer,
            },
        );
    }

    // The reader stops when the pty is closed, and sends the exit notification
    // through `done` so the wait thread can order the final output before the
    // `terminal://exit` event.
    let (done_tx, done_rx) = mpsc::channel::<()>();
    let output_app = app.clone();
    let output_id = id.to_string();
    let reader_flow = output_flow.clone();
    let reader_thread = std::thread::Builder::new()
        .name(format!("dirdeck-term-out-{id}"))
        .spawn(move || {
            let mut sink = |chunk: &str| {
                output_app
                    .emit(
                        OUTPUT_EVENT,
                        TerminalOutput {
                            id: &output_id,
                            data: chunk,
                        },
                    )
                    .is_ok()
            };
            pump_output(reader, &reader_flow, &mut sink);
            let _ = done_tx.send(());
        });

    if let Err(error) = reader_thread {
        close_session(state, id);
        return Err(terminal_error(format!(
            "could not start the output reader: {error}"
        )));
    }

    let wait_app = app.clone();
    let wait_id = id.to_string();
    let wait_thread = std::thread::Builder::new()
        .name(format!("dirdeck-term-wait-{id}"))
        .spawn(move || {
            let status = child.wait();
            // Give the reader a bounded chance to flush what is left in the
            // pty before the exit event tells the UI to print the exit line.
            await_reader(&done_rx, &output_flow, DRAIN_PROGRESS_WINDOW, DRAIN_CAP);
            output_flow.close();
            let code = status.ok().map(|status| status.exit_code());
            let _ = wait_app.emit(
                EXIT_EVENT,
                TerminalExit {
                    id: wait_id.clone(),
                    code,
                },
            );
            if let Some(state) = wait_app.try_state::<AppState>() {
                state.terminals.lock().unwrap().remove(&wait_id);
            }
        });

    if let Err(error) = wait_thread {
        close_session(state, id);
        return Err(terminal_error(format!(
            "could not start the process waiter: {error}"
        )));
    }

    Ok(())
}

pub fn write_session(state: &AppState, id: &str, data: &str) -> AppResult<()> {
    // The lookup only clones the input queue sender; the pty write itself
    // happens on the session's writer thread, so a pty with a full buffer
    // blocks this write — never the terminal map, and never another session.
    let input = state
        .terminals
        .lock()
        .unwrap()
        .get(id)
        .map(|session| session.input.clone())
        .ok_or_else(|| AppError::new("terminal_not_found", "That terminal session has ended"))?;
    input.send(data)
}

/// Called only after xterm has parsed the bytes, rather than upon receipt.
pub fn acknowledge_output(state: &AppState, id: &str, bytes: usize) {
    if let Some(session) = state.terminals.lock().unwrap().get(id) {
        session
            .output_flow
            .acknowledge(bytes.min(OUTPUT_WINDOW_BYTES));
    }
}

pub fn resize_session(state: &AppState, id: &str, cols: u16, rows: u16) -> AppResult<()> {
    let terminals = state.terminals.lock().unwrap();
    let session = terminals
        .get(id)
        .ok_or_else(|| AppError::new("terminal_not_found", "That terminal session has ended"))?;
    session
        .master
        .resize(pty_size(cols, rows))
        .map_err(|error| terminal_error(format!("could not resize the pty: {error}")))
}

pub fn close_session(state: &AppState, id: &str) {
    let session = state.terminals.lock().unwrap().remove(id);
    if let Some(mut session) = session {
        session.output_flow.close();
        let _ = session.killer.kill();
    }
}

/// Terminate every shell. Called when the application exits so quitting from
/// the tray does not leave orphaned processes behind.
pub fn close_all(state: &AppState) {
    let sessions: Vec<TerminalSession> = state
        .terminals
        .lock()
        .unwrap()
        .drain()
        .map(|(_, session)| session)
        .collect();
    for mut session in sessions {
        session.output_flow.close();
        let _ = session.killer.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // --- input diagnostics -------------------------------------------------

    /// Serializes the tests that drive the process-wide diagnostics switch
    /// so their captures cannot observe each other.
    static DIAGNOSTICS_TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn diagnostics_are_disabled_by_default_and_drop_records() {
        // A fresh log mirrors a fresh process: off, empty, and recording is
        // a cheap no-op.
        let log = DiagnosticLog::new();
        assert!(!log.enabled());
        log.record("s", DIAGNOSTIC_WRITE_RECEIVED, Some("x".into()), None);
        assert!(log.snapshot().is_empty());
    }

    #[test]
    fn enabling_diagnostics_clears_and_disabling_keeps() {
        let log = DiagnosticLog::new();
        log.set_enabled(true);
        log.record("s", DIAGNOSTIC_WRITE_RECEIVED, Some("a".into()), None);
        assert_eq!(log.snapshot().len(), 1);
        // Disabling keeps the captured events...
        log.set_enabled(false);
        assert_eq!(log.snapshot().len(), 1);
        // ...and stops recording.
        log.record("s", DIAGNOSTIC_INPUT_QUEUED, None, None);
        assert_eq!(log.snapshot().len(), 1);
        // Re-enabling starts from a clean ring.
        log.set_enabled(true);
        assert!(log.snapshot().is_empty());
    }

    #[test]
    fn diagnostics_capture_the_raw_input_with_time_and_sequence() {
        let log = DiagnosticLog::new();
        log.set_enabled(true);
        let raw = "git push origin main\npassword: hunter2 🎉";
        log.record("term_a", DIAGNOSTIC_WRITE_RECEIVED, Some(raw.into()), None);
        log.record(
            "term_a",
            DIAGNOSTIC_INPUT_QUEUED,
            None,
            Some(serde_json::json!({ "bytes": raw.len() })),
        );

        let events = log.snapshot();
        assert_eq!(events.len(), 2);
        let first = &events[0];
        assert_eq!(first.sequence, 1);
        assert_eq!(first.session_id, "term_a");
        assert_eq!(first.stage, DIAGNOSTIC_WRITE_RECEIVED);
        assert_eq!(first.data.as_deref(), Some(raw));
        assert!(first.timestamp_ms > 0);
        let first_monotonic = first.monotonic_ms.expect("a monotonic reading");
        let second = &events[1];
        assert_eq!(second.sequence, 2);
        assert_eq!(second.data, None);
        assert!(second.monotonic_ms.unwrap() >= first_monotonic);
        assert_eq!(second.details.as_ref().unwrap()["bytes"], raw.len());
    }

    #[test]
    fn diagnostics_serialize_exactly_as_the_contract() {
        let log = DiagnosticLog::new();
        log.set_enabled(true);
        log.record("s1", DIAGNOSTIC_WRITE_RECEIVED, None, None);

        let value = serde_json::to_value(&log.snapshot()[0]).unwrap();
        let object = value.as_object().unwrap();
        for key in [
            "sequence",
            "timestampMs",
            "monotonicMs",
            "sessionId",
            "stage",
            "data",
            "details",
        ] {
            assert!(object.contains_key(key), "missing key {key}");
        }
        assert_eq!(object.len(), 7);
        assert_eq!(value["sequence"], 1);
        assert_eq!(value["sessionId"], "s1");
        assert_eq!(value["stage"], DIAGNOSTIC_WRITE_RECEIVED);
        assert!(value["timestampMs"].as_i64().unwrap() > 0);
        assert!(value["monotonicMs"].as_u64().is_some());
        assert!(value["data"].is_null());
        assert!(value["details"].is_null());
    }

    #[test]
    fn the_ring_drops_oldest_events_at_capacity() {
        let log = DiagnosticLog::new();
        log.set_enabled(true);
        let total = DIAGNOSTIC_RING_CAPACITY + 100;
        for _ in 0..total {
            log.record("s", DIAGNOSTIC_INPUT_QUEUED, None, None);
        }
        let events = log.snapshot();
        assert_eq!(events.len(), DIAGNOSTIC_RING_CAPACITY);
        // The retained window is exactly the newest events.
        assert_eq!(events.first().unwrap().sequence, 101);
        assert_eq!(events.last().unwrap().sequence, total as u64);
    }

    #[test]
    fn the_ring_drops_events_past_the_data_budget() {
        let log = DiagnosticLog::new();
        log.set_enabled(true);
        let chunk = "x".repeat(DIAGNOSTIC_RING_DATA_BYTES / 4 + 1);
        for _ in 0..8 {
            log.record("s", DIAGNOSTIC_WRITE_RECEIVED, Some(chunk.clone()), None);
        }
        let events = log.snapshot();
        assert!(events.len() < 8);
        let total: usize = events
            .iter()
            .map(|event| event.data.as_ref().unwrap().len())
            .sum();
        assert!(total <= DIAGNOSTIC_RING_DATA_BYTES);
    }

    #[test]
    fn a_single_event_larger_than_the_data_budget_is_dropped() {
        let log = DiagnosticLog::new();
        log.set_enabled(true);
        let huge = "x".repeat(DIAGNOSTIC_RING_DATA_BYTES + 1);
        log.record("s", DIAGNOSTIC_WRITE_RECEIVED, Some(huge), None);
        assert!(log.snapshot().is_empty());
    }

    #[test]
    fn the_input_pipeline_records_every_stage_while_enabled() {
        let _guard = DIAGNOSTICS_TEST_LOCK.lock().unwrap();
        set_diagnostics_enabled(false);
        clear_diagnostics();
        set_diagnostics_enabled(true);

        let buffer = SharedBuffer::default();
        let received = buffer.clone();
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer = std::thread::spawn(move || run_input_writer(Box::new(buffer), rx));
        let input = InputSender::new("diag-happy", tx);

        input.send("echo one\n").unwrap();
        // Disabling mid-stream keeps what was captured and stops new events.
        set_diagnostics_enabled(false);
        input.send("echo two\n").unwrap();
        drop(input);
        writer.join().unwrap();

        let events: Vec<_> = diagnostics_snapshot()
            .into_iter()
            .filter(|event| event.session_id == "diag-happy")
            .collect();
        let stages: Vec<&str> = events.iter().map(|event| event.stage.as_str()).collect();
        assert_eq!(stages, vec![DIAGNOSTIC_INPUT_QUEUED, DIAGNOSTIC_WRITER_OK]);
        let sequences: Vec<u64> = events.iter().map(|event| event.sequence).collect();
        assert!(sequences.windows(2).all(|pair| pair[0] < pair[1]));
        let monotonic: Vec<u64> = events
            .iter()
            .map(|event| event.monotonic_ms.unwrap())
            .collect();
        assert!(monotonic.windows(2).all(|pair| pair[0] <= pair[1]));
        assert!(events.iter().all(|event| event.data.is_none()));
        assert_eq!(
            events[0].details.as_ref().unwrap()["bytes"],
            "echo one\n".len()
        );
        // The pty received exactly what was sent, unchanged.
        assert_eq!(*received.0.lock().unwrap(), b"echo one\necho two\n");
    }

    #[test]
    fn the_pipeline_records_writer_failures_with_the_error() {
        let _guard = DIAGNOSTICS_TEST_LOCK.lock().unwrap();
        set_diagnostics_enabled(false);
        clear_diagnostics();
        set_diagnostics_enabled(true);

        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer = std::thread::spawn(move || {
            run_input_writer(Box::new(FailAfter { remaining: 1 }), rx);
        });
        let input = InputSender::new("diag-failing", tx);
        assert!(input.send("first").is_ok());
        let failure = input
            .send("second")
            .expect_err("the pty failure must surface");
        drop(input);
        writer.join().unwrap();
        set_diagnostics_enabled(false);

        let events: Vec<_> = diagnostics_snapshot()
            .into_iter()
            .filter(|event| event.session_id == "diag-failing")
            .collect();
        let stages: Vec<&str> = events.iter().map(|event| event.stage.as_str()).collect();
        assert_eq!(
            stages,
            vec![
                DIAGNOSTIC_INPUT_QUEUED,
                DIAGNOSTIC_WRITER_OK,
                DIAGNOSTIC_INPUT_QUEUED,
                DIAGNOSTIC_WRITER_FAILED,
            ]
        );
        let error = events[3].details.as_ref().unwrap()["error"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(error.contains("could not send input"), "{error}");
        assert_eq!(failure.code, "terminal_error");
    }

    #[test]
    fn output_waits_for_consumption_instead_of_flooding_the_webview() {
        let flow = Arc::new(OutputFlow::default());
        assert!(flow.acquire(OUTPUT_WINDOW_BYTES));
        let (sent, received) = mpsc::channel();
        let producer = flow.clone();
        let thread = std::thread::spawn(move || {
            let allowed = producer.acquire(1);
            sent.send(allowed).unwrap();
        });
        assert!(received.recv_timeout(Duration::from_millis(20)).is_err());
        flow.acknowledge(1);
        assert!(received.recv_timeout(Duration::from_secs(1)).unwrap());
        thread.join().unwrap();
        assert_eq!(flow.pending(), OUTPUT_WINDOW_BYTES);
        flow.acknowledge(usize::MAX);
        assert_eq!(flow.pending(), 0);
    }

    #[test]
    fn closing_a_terminal_releases_a_blocked_output_reader() {
        let flow = Arc::new(OutputFlow::default());
        assert!(flow.acquire(OUTPUT_WINDOW_BYTES));
        let producer = flow.clone();
        let thread = std::thread::spawn(move || producer.acquire(1));
        flow.close();
        assert!(!thread.join().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn a_megabyte_of_pty_output_is_delivered_without_loss_with_a_bounded_window() {
        let pair = native_pty_system().openpty(pty_size(100, 30)).unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        command.args(["-c", "head -c 1048576 /dev/zero"]);
        let mut child = pair.slave.spawn_command(command).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let flow = Arc::new(OutputFlow::default());
        let producer = flow.clone();
        let (sender, receiver) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            let mut bytes = [0; READ_BUFFER_BYTES];
            while let Ok(count) = reader.read(&mut bytes) {
                if count == 0 || !producer.acquire(count) {
                    break;
                }
                sender.send(bytes[..count].to_vec()).unwrap();
            }
        });
        let mut consumed = 0;
        for chunk in receiver {
            assert!(flow.pending() <= OUTPUT_WINDOW_BYTES);
            consumed += chunk.len();
            assert!(chunk.iter().all(|byte| *byte == 0));
            flow.acknowledge(chunk.len());
        }
        thread.join().unwrap();
        assert!(child.wait().unwrap().success());
        assert_eq!(consumed, 1024 * 1024);
        assert_eq!(flow.pending(), 0);
    }

    #[test]
    fn accepts_the_frontend_session_ids() {
        assert!(valid_session_id("0f8fad5b-d9cb-469f-a165-70867728950e"));
        assert!(valid_session_id("term_1"));
        assert!(!valid_session_id(""));
        assert!(!valid_session_id("has spaces"));
        assert!(!valid_session_id("has/slash"));
        assert!(!valid_session_id(&"a".repeat(65)));
    }

    #[test]
    fn clamps_the_pty_size() {
        let tiny = pty_size(0, 0);
        assert_eq!(tiny.cols, MIN_COLS);
        assert_eq!(tiny.rows, MIN_ROWS);

        let huge = pty_size(u16::MAX, u16::MAX);
        assert_eq!(huge.cols, MAX_COLS);
        assert_eq!(huge.rows, MAX_ROWS);

        let normal = pty_size(120, 40);
        assert_eq!(normal.cols, 120);
        assert_eq!(normal.rows, 40);
    }

    #[test]
    fn a_shell_can_be_found() {
        let (shell, _arguments) = shell_command();
        assert!(!shell.as_os_str().is_empty());
        // The fallback is an absolute path everywhere except an unusual
        // Windows install where COMSPEC is missing.
        if cfg!(unix) {
            assert!(shell.is_absolute());
            assert!(shell.is_file(), "{}", shell.display());
        }
    }

    #[test]
    fn a_pty_can_run_a_command() {
        let pair = native_pty_system()
            .openpty(pty_size(80, 24))
            .expect("open a pty");
        #[cfg(unix)]
        let mut command = CommandBuilder::new("/bin/sh");
        #[cfg(unix)]
        command.args(["-c", "printf dirdeck"]);
        #[cfg(windows)]
        let mut command = CommandBuilder::new("cmd.exe");
        #[cfg(windows)]
        command.args(["/D", "/C", "echo", "dirdeck"]);

        let mut child = pair.slave.spawn_command(command).expect("spawn the shell");
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().expect("clone the reader");
        // ConPTY keeps the output pipe open until the master is dropped.
        // Drain it concurrently so the shell and console can both exit.
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut output = Vec::new();
            reader.read_to_end(&mut output).expect("read the pty");
            tx.send(output).unwrap();
        });
        // portable-pty requests the terminal's initial cursor position.
        #[cfg(windows)]
        let mut input = pair.master.take_writer().expect("take the pty writer");
        #[cfg(windows)]
        input
            .write_all(b"\x1b[1;1R")
            .expect("report cursor position");
        let status = child.wait().expect("wait for the command");
        #[cfg(windows)]
        drop(input);
        drop(pair.master);
        let output = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("drain the pty");
        assert!(status.success());
        assert!(
            String::from_utf8_lossy(&output).contains("dirdeck"),
            "unexpected pty output: {:?}",
            String::from_utf8_lossy(&output)
        );
    }

    #[cfg(unix)]
    #[test]
    fn only_login_shells_get_the_login_argument() {
        assert_eq!(login_argument(Path::new("/bin/zsh")), Some("-l"));
        assert_eq!(login_argument(Path::new("/bin/fish")), Some("-l"));
        assert_eq!(login_argument(Path::new("/usr/bin/python3")), None);
    }

    #[cfg(all(unix, target_os = "macos"))]
    #[test]
    fn parse_usershell_accepts_the_configured_path() {
        assert_eq!(
            parse_usershell("UserShell: /bin/zsh"),
            Some(PathBuf::from("/bin/zsh"))
        );
        assert_eq!(
            parse_usershell("UserShell: /opt/homebrew/bin/fish\n"),
            Some(PathBuf::from("/opt/homebrew/bin/fish"))
        );
        // Extra padding does not confuse the last-field rule.
        assert_eq!(
            parse_usershell("UserShell:   /bin/bash \r\n"),
            Some(PathBuf::from("/bin/bash"))
        );
    }

    #[cfg(all(unix, target_os = "macos"))]
    #[test]
    fn parse_usershell_rejects_garbage_missing_fields_and_relative_paths() {
        for output in [
            "",
            "   \n",
            "UserShell:",
            "eDSRecordNotFound",
            "<dscl_cmd> DS Error: -14136 (eDSRecordNotFound)",
            "UserShell: bin/zsh",
            "UserShell: zsh",
            "UserShell: ./local/bin/fish",
            // The last field is what gets parsed, so trailing noise wins and
            // must invalidate the whole line rather than guess.
            "UserShell: /bin/zsh trailing",
        ] {
            assert_eq!(parse_usershell(output), None, "input: {output:?}");
        }
    }

    #[cfg(all(unix, target_os = "macos"))]
    #[test]
    fn the_directory_service_shell_is_an_absolute_existing_file_when_present() {
        // Whatever the record says (or its absence), the resolved shell must
        // be usable: absolute and an existing file, or None so the fallback
        // chain applies.
        if let Some(shell) = directory_service_shell() {
            assert!(shell.is_absolute(), "{}", shell.display());
            assert!(shell.is_file(), "{}", shell.display());
        }
    }

    #[derive(Clone, Default)]
    struct SharedBuffer(Arc<Mutex<Vec<u8>>>);

    impl Write for SharedBuffer {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    struct FailAfter {
        remaining: usize,
    }

    impl Write for FailAfter {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            if self.remaining == 0 {
                return Err(std::io::Error::new(ErrorKind::BrokenPipe, "pty is gone"));
            }
            self.remaining -= 1;
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    struct ChunkedReader {
        data: Vec<u8>,
        cursor: usize,
        chunk: usize,
    }

    impl Read for ChunkedReader {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.cursor >= self.data.len() {
                return Ok(0);
            }
            let end = (self.cursor + self.chunk).min(self.data.len());
            let count = end - self.cursor;
            buf[..count].copy_from_slice(&self.data[self.cursor..end]);
            self.cursor = end;
            Ok(count)
        }
    }

    struct InterruptOnceReader {
        data: Vec<u8>,
        cursor: usize,
        interrupted: bool,
    }

    impl Read for InterruptOnceReader {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if !self.interrupted {
                self.interrupted = true;
                return Err(std::io::Error::new(ErrorKind::Interrupted, "retry me"));
            }
            if self.cursor >= self.data.len() {
                return Ok(0);
            }
            let count = (self.data.len() - self.cursor).min(buf.len());
            buf[..count].copy_from_slice(&self.data[self.cursor..self.cursor + count]);
            self.cursor += count;
            Ok(count)
        }
    }

    fn collect_pump(reader: impl Read, flow: &OutputFlow) -> Vec<Vec<u8>> {
        let chunks = Arc::new(Mutex::new(Vec::new()));
        let collected = chunks.clone();
        let mut sink = move |chunk: &str| {
            collected.lock().unwrap().push(
                base64::engine::general_purpose::STANDARD
                    .decode(chunk)
                    .unwrap(),
            );
            true
        };
        pump_output(reader, flow, &mut sink);
        drop(sink);
        Arc::try_unwrap(chunks).unwrap().into_inner().unwrap()
    }

    #[test]
    fn pump_output_delivers_the_chunk_in_flight_when_the_flow_closes() {
        let flow = OutputFlow::default();
        flow.close();
        // The window is closed, but bytes already read from the pty must not
        // be dropped: the in-flight chunk goes out and the pump stops.
        let chunks = collect_pump(std::io::Cursor::new(vec![b'x'; 100]), &flow);
        assert_eq!(chunks, vec![vec![b'x'; 100]]);
    }

    #[test]
    fn pump_output_stops_after_a_sink_failure_and_keeps_prior_chunks() {
        let flow = OutputFlow::default();
        let data: Vec<u8> = (0..30).map(|index| b'a' + index as u8).collect();
        let received = Arc::new(Mutex::new(Vec::new()));
        let collected = received.clone();
        let mut calls = 0;
        let mut sink = move |chunk: &str| {
            calls += 1;
            let keep = calls < 2;
            if keep {
                collected.lock().unwrap().push(
                    base64::engine::general_purpose::STANDARD
                        .decode(chunk)
                        .unwrap(),
                );
            }
            keep
        };
        pump_output(
            ChunkedReader {
                data: data.clone(),
                cursor: 0,
                chunk: 10,
            },
            &flow,
            &mut sink,
        );
        let received = received.lock().unwrap();
        assert_eq!(received.len(), 1);
        assert_eq!(received[0], data[..10]);
        // The failed chunk and everything after it is not delivered, but its
        // window capacity stays accounted for: exactly two acquires (the
        // kept chunk and the one in flight when the sink failed) and no
        // silent free.
        assert_eq!(flow.pending(), 20);
    }

    #[test]
    fn pump_output_retries_interrupted_reads_and_loses_nothing() {
        let flow = OutputFlow::default();
        let data: Vec<u8> = (0..256).map(|index| index as u8).collect();
        let chunks = collect_pump(
            InterruptOnceReader {
                data: data.clone(),
                cursor: 0,
                interrupted: false,
            },
            &flow,
        );
        let delivered: Vec<u8> = chunks.concat();
        assert_eq!(delivered, data);
        assert_eq!(flow.pending(), data.len());
    }

    #[test]
    fn await_reader_returns_as_soon_as_the_reader_finishes() {
        let flow = OutputFlow::default();
        let (done_tx, done_rx) = mpsc::channel::<()>();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            let _ = done_tx.send(());
        });
        let started = Instant::now();
        await_reader(
            &done_rx,
            &flow,
            Duration::from_secs(5),
            Duration::from_secs(60),
        );
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn await_reader_keeps_waiting_while_output_is_being_consumed() {
        let flow = Arc::new(OutputFlow::default());
        assert!(flow.acquire(OUTPUT_WINDOW_BYTES));
        // The sender stays alive, so only the progress window can end the
        // drain — continuous acknowledgements keep it alive.
        let (_done_tx, done_rx) = mpsc::channel::<()>();
        let progress_flow = flow.clone();
        let progress = std::thread::spawn(move || {
            for _ in 0..16 {
                std::thread::sleep(Duration::from_millis(20));
                progress_flow.acknowledge(OUTPUT_WINDOW_BYTES / 16);
            }
        });
        let started = Instant::now();
        await_reader(
            &done_rx,
            &flow,
            Duration::from_millis(300),
            Duration::from_secs(60),
        );
        assert!(started.elapsed() >= Duration::from_millis(450));
        progress.join().unwrap();
    }

    #[test]
    fn await_reader_without_progress_finishes_within_the_cap() {
        let flow = OutputFlow::default();
        assert!(flow.acquire(OUTPUT_WINDOW_BYTES));
        let (_done_tx, done_rx) = mpsc::channel::<()>();
        let started = Instant::now();
        await_reader(
            &done_rx,
            &flow,
            Duration::from_millis(100),
            Duration::from_secs(400),
        );
        let elapsed = started.elapsed();
        assert!(elapsed >= Duration::from_millis(100));
        assert!(elapsed < Duration::from_secs(5));
    }

    #[test]
    fn the_output_window_stays_bounded_and_recovers_under_concurrency() {
        let flow = Arc::new(OutputFlow::default());
        let mut threads = Vec::new();
        for index in 0..4u64 {
            let flow = flow.clone();
            threads.push(std::thread::spawn(move || {
                let mut seed = index + 1;
                for _ in 0..512 {
                    seed ^= seed << 13;
                    seed ^= seed >> 7;
                    seed ^= seed << 17;
                    let chunk = 1 + (seed % 8192) as usize;
                    assert!(flow.acquire(chunk));
                    assert!(flow.pending() <= OUTPUT_WINDOW_BYTES);
                    std::thread::yield_now();
                    flow.acknowledge(chunk);
                }
            }));
        }
        for thread in threads {
            thread.join().unwrap();
        }
        assert_eq!(flow.pending(), 0);
    }

    #[test]
    fn input_sender_preserves_order_and_delivers_every_chunk() {
        let buffer = SharedBuffer::default();
        let received = buffer.clone();
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer = std::thread::spawn(move || run_input_writer(Box::new(buffer), rx));
        let input = InputSender::new("test-session", tx);
        let producers: Vec<_> = (0..4)
            .map(|producer| {
                let input = input.clone();
                std::thread::spawn(move || {
                    for sequence in 0..250 {
                        input.send(&format!("p{producer}:{sequence:04};")).unwrap();
                    }
                })
            })
            .collect();
        for producer in producers {
            producer.join().unwrap();
        }
        drop(input);
        writer.join().unwrap();

        let bytes = received.0.lock().unwrap();
        assert_eq!(bytes.len(), 4 * 250 * 8);
        let mut expected_next = [0usize; 4];
        let mut offset = 0;
        while offset < bytes.len() {
            let unit = &bytes[offset..offset + 8];
            assert_eq!(&unit[0..1], b"p");
            assert_eq!(&unit[2..3], b":");
            assert_eq!(&unit[7..8], b";");
            let producer = (unit[1] - b'0') as usize;
            let sequence: usize = std::str::from_utf8(&unit[3..7]).unwrap().parse().unwrap();
            assert_eq!(sequence, expected_next[producer]);
            expected_next[producer] += 1;
            offset += 8;
        }
        assert!(expected_next.iter().all(|next| *next == 250));
    }

    #[test]
    fn input_sender_reports_pty_failures_and_never_succeeds_silently() {
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer = std::thread::spawn(move || {
            run_input_writer(Box::new(FailAfter { remaining: 1 }), rx);
        });
        let input = InputSender::new("test-session", tx);
        assert!(input.send("first").is_ok());
        let failure = input
            .send("second")
            .expect_err("the pty failure must surface");
        assert_eq!(failure.code, "terminal_error");
        assert!(
            failure.message.contains("could not send input"),
            "{failure}"
        );
        // The writer stopped after the failure; later input must fail loudly
        // instead of being queued into the void.
        assert!(input.send("third").is_err());
        drop(input);
        writer.join().unwrap();
    }

    #[test]
    fn a_failed_writer_still_answers_every_queued_request() {
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer = std::thread::spawn(move || {
            run_input_writer(Box::new(FailAfter { remaining: 0 }), rx);
        });
        let input = InputSender::new("test-session", tx);
        // A burst of concurrent sends against an already dead pty: every
        // caller must get an answer. Callers blocked on an outcome hold
        // sender clones, so a writer that stopped replying would deadlock
        // the whole queue.
        let burst: Vec<_> = (0..MAX_QUEUED_WRITES * 2)
            .map(|index| {
                let input = input.clone();
                std::thread::spawn(move || input.send(&format!("burst {index}")))
            })
            .collect();
        for caller in burst {
            let answer = caller
                .join()
                .unwrap()
                .expect_err("a dead pty answers with errors, never silence");
            assert_eq!(answer.code, "terminal_error");
        }
        drop(input);
        writer.join().unwrap();
    }

    #[test]
    fn oversized_input_is_rejected_before_it_is_queued() {
        let buffer = SharedBuffer::default();
        let received = buffer.clone();
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer = std::thread::spawn(move || run_input_writer(Box::new(buffer), rx));
        let input = InputSender::new("test-session", tx);
        let too_big = "x".repeat(MAX_WRITE_BYTES + 1);
        let error = input
            .send(&too_big)
            .expect_err("oversized input must be rejected");
        assert_eq!(error.code, "invalid_argument");
        assert!(input.send("ok").is_ok());
        drop(input);
        writer.join().unwrap();
        assert_eq!(*received.0.lock().unwrap(), b"ok");
    }

    /// Read from the master until `marker` appears, so a test never writes
    /// into the pty before the child's `stty raw` has taken effect (writing
    /// earlier would hit canonical mode, where a full line buffer makes the
    /// kernel discard input while the write still reports success).
    #[cfg(all(unix, target_os = "macos"))]
    fn read_until(reader: &mut impl Read, marker: &[u8]) {
        let mut seen = Vec::new();
        let mut byte = [0u8; 1];
        while !seen.ends_with(marker) {
            reader.read_exact(&mut byte).expect("the child starts");
            seen.push(byte[0]);
        }
    }

    /// A pty write that outruns the reader must not pin the session: once the
    /// session leader dies and the only slave handle closes, the blocked
    /// writer unblocks with an error and answers every caller. Measured on
    /// macOS: the pty input queue accepts ~512 KiB before a write blocks, so
    /// the flood must exceed that; `MAX_WRITE_BYTES` keeps it below the
    /// frontend's chunk ceiling.
    #[cfg(all(unix, target_os = "macos"))]
    #[test]
    fn a_blocked_pty_write_unblocks_when_the_leader_dies() {
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        command.args(["-c", "stty raw -echo; printf R; exec sleep 300"]);
        let mut child = pair.slave.spawn_command(command).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let writer = pair.master.take_writer().unwrap();
        read_until(&mut reader, b"R");
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let handle = std::thread::spawn(move || run_input_writer(writer, rx));
        let input = InputSender::new("test-session", tx);

        let (answer_tx, answer_rx) = mpsc::channel();
        let flood = {
            let input = input.clone();
            std::thread::spawn(move || {
                let _ = answer_tx.send(input.send(&"y".repeat(768 * 1024)));
            })
        };
        // The queue is full long before the flood finishes, so no answer yet.
        std::thread::sleep(Duration::from_millis(300));
        assert!(
            answer_rx.recv_timeout(Duration::from_millis(1)).is_err(),
            "the flood must still be blocked on the full queue"
        );
        let _ = child.kill();
        let _ = child.wait();
        match answer_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Err(error)) => assert_eq!(error.code, "terminal_error"),
            other => panic!("the blocked write must fail loudly after teardown, got {other:?}"),
        }
        flood.join().unwrap();

        // Teardown: the writer's Drop writes a final EOF marker; with the
        // slave closed that fails fast instead of blocking, so the thread
        // must exit once the channel disconnects.
        drop(input);
        drop(pair.master);
        handle.join().unwrap();
    }

    /// On macOS the controlling pty hangs up as soon as the session leader
    /// dies: pending and blocked master writes fail with EIO even when a
    /// detached background process still holds the slave open (unlike Linux,
    /// where the pty stays writable while any slave fd survives). This is the
    /// teardown guarantee the session lifecycle relies on: a frontend write
    /// can park only while the leader lives, never forever — closing a tab
    /// (kill) or a shell exit always releases it with a loud error.
    #[cfg(all(unix, target_os = "macos"))]
    #[test]
    fn leader_death_releases_writes_even_when_an_orphan_holds_the_slave() {
        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        // A uniquely-named sleep so the test can reap the orphan itself. The
        // marker proves raw mode is active before the flood starts. The
        // leader lingers briefly so the backgrounded subshell installs its
        // HUP trap before the kernel signals the foreground group on exit;
        // the trap mirrors a job-controlled background job, which outlives
        // the session leader.
        command.args([
            "-c",
            "(trap '' HUP; stty raw -echo; printf R; exec sleep 45123) & sleep 0.2; exit",
        ]);
        let mut child = pair.slave.spawn_command(command).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let writer = pair.master.take_writer().unwrap();
        read_until(&mut reader, b"R");
        // Wait for the leader to exit so only the orphan holds the pty.
        let _ = child.wait();

        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let handle = std::thread::spawn(move || run_input_writer(writer, rx));
        let input = InputSender::new("test-session", tx);

        // The first flood fills the kernel queue and blocks; the leader
        // (already dead) has hung the pty up, so the writer must fail out
        // loudly instead of parking until the orphan dies.
        let (answer_tx, answer_rx) = mpsc::channel();
        let flood = {
            let input = input.clone();
            std::thread::spawn(move || {
                let _ = answer_tx.send(input.send(&"z".repeat(768 * 1024)));
            })
        };
        match answer_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Err(error)) => assert_eq!(error.code, "terminal_error"),
            other => panic!("a hung pty must answer pending writes with an error, got {other:?}"),
        }
        flood.join().unwrap();

        // Even with the orphan still holding the slave, dropping the master
        // disconnects the writer's channel clone and the thread must exit:
        // its Drop writes a final EOF marker, which fails fast on the hung
        // pty instead of blocking.
        drop(input);
        drop(pair.master);
        handle.join().unwrap();

        let _ = std::process::Command::new("/usr/bin/pkill")
            .args(["-f", "sleep 45123"])
            .status();
    }

    #[cfg(unix)]
    #[test]
    fn concurrent_input_through_a_real_pty_stays_lossless_and_ordered() {
        const PRODUCERS: usize = 4;
        const UNITS: usize = 300;

        let pair = native_pty_system().openpty(pty_size(80, 24)).unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        command.args(["-c", "stty raw -echo; printf READY; exec cat"]);
        let mut child = pair.slave.spawn_command(command).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let writer = pair.master.take_writer().unwrap();
        let (tx, rx) = mpsc::sync_channel(MAX_QUEUED_WRITES);
        let writer_thread = std::thread::spawn(move || run_input_writer(writer, rx));
        let input = InputSender::new("test-session", tx);

        // Bytes written before the marker would be cooked by the line
        // discipline (echoed, newline-mangled); the marker proves raw mode.
        let mut ready = Vec::new();
        let mut byte = [0u8; 1];
        while !ready.ends_with(b"READY") {
            reader.read_exact(&mut byte).expect("the shell starts");
            ready.push(byte[0]);
        }

        // Drain the echo while the producers write: both pty buffers are
        // far smaller than the piped data, so if the reader started only
        // after the writes, `cat` would block on the full output buffer and
        // the writer on the full input buffer — a deadlock.
        let expected = 3 * UNITS * 8 + UNITS * 9;
        const END: &str = "ROAMDIR_TEST_END";
        let (echo_tx, echo_rx) = mpsc::channel();
        let reader_thread = std::thread::spawn(move || {
            let mut echoed = Vec::new();
            let mut chunk = [0u8; 8192];
            while !echoed.ends_with(END.as_bytes()) {
                match reader.read(&mut chunk) {
                    Ok(0) => break,
                    Ok(count) => echoed.extend_from_slice(&chunk[..count]),
                    Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            let _ = echo_tx.send(echoed);
        });

        let producers: Vec<_> = (0..PRODUCERS)
            .map(|producer| {
                let input = input.clone();
                std::thread::spawn(move || {
                    for sequence in 0..UNITS {
                        // Producer 3 pipes multi-byte UTF-8 through the whole
                        // path so Unicode input is covered under load too.
                        let unit = if producer == 3 {
                            format!("🎉{sequence:04};")
                        } else {
                            format!("p{producer}:{sequence:04};")
                        };
                        input.send(&unit).expect("the pty accepts input");
                    }
                })
            })
            .collect();
        for producer in producers {
            producer.join().unwrap();
        }
        // Read the explicit end marker before dropping the PTY writer. Its
        // destructor writes EOF bytes which raw-mode cat can echo as data.
        input.send(END).unwrap();
        let echoed = echo_rx
            .recv_timeout(Duration::from_secs(30))
            .expect("the echo of everything written must arrive");
        reader_thread.join().unwrap();
        drop(input);
        writer_thread.join().unwrap();
        let echoed = echoed.strip_suffix(END.as_bytes()).expect("end marker");
        assert_eq!(echoed.len(), expected);
        // Every unit is ASCII or the 🎉 unit, so the whole stream is UTF-8.
        assert!(std::str::from_utf8(echoed).is_ok());

        let mut expected_next = [0usize; PRODUCERS];
        let mut offset = 0;
        while offset < echoed.len() {
            let (unit, producer) = if echoed[offset] == 0xF0 {
                (&echoed[offset..offset + 9], 3)
            } else {
                (
                    &echoed[offset..offset + 8],
                    (echoed[offset + 1] - b'0') as usize,
                )
            };
            let digits = if producer == 3 {
                assert_eq!(&unit[..4], "🎉".as_bytes());
                assert_eq!(unit[8], b';');
                &unit[4..8]
            } else {
                assert_eq!(unit[0], b'p');
                assert_eq!(unit[2], b':');
                assert_eq!(unit[7], b';');
                &unit[3..7]
            };
            let sequence: usize = std::str::from_utf8(digits).unwrap().parse().unwrap();
            assert_eq!(sequence, expected_next[producer]);
            expected_next[producer] += 1;
            offset += unit.len();
        }
        assert!(expected_next.iter().all(|next| *next == UNITS));

        // Close the master before reaping: on macOS a killed session leader
        // whose controlling terminal master is still open can get stuck in
        // its exit path, which would hang a plain `wait`.
        drop(pair.master);
        let _ = child.kill();
        let (reap_tx, reap_rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = child.wait();
            let _ = reap_tx.send(());
        });
        // The test binary reaps the child at exit even on a kernel hiccup.
        let _ = reap_rx.recv_timeout(Duration::from_secs(5));
    }
}

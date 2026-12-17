//! A running session: one worker thread owns the engine, the capture, the
//! provider and the frame processor. Routes and the stream talk to it through a
//! `SessionHandle`: commands go in over a channel, frames come out of a bounded log.
//!
//! The parts are built on the worker thread (the overlay and the takeover watch
//! need not be `Send`), and `spawn` waits for that, so a refusal reaches the
//! `POST /v1/sessions` answer.

use cu_core::engine::{Engine, EngineConfig, EngineDeps, EngineEvent};
use cu_core::element_table::{self, RenderOpts, TableSpace, TableTracker};
use cu_core::geometry::FrameSpace;
use cu_core::latch::ControlLatch;
use cu_core::parser::{ParsedLine, Parser};
use cu_core::prompt::{FrameMeta, ProviderEvent, RealtimeProvider, Role, ToolResult, TranscriptRole};
use cu_core::seams::{
    AxCheck, AxScope, Capture, CaptureConfig, ElementTable, Frame, Jpeg, ProposedAction, FRAME_QUEUE,
};
use cu_protocol::{
    ActionKind, ActionSource, AppRef, ErrorKind, RuntimeBody, RuntimeFrame, RuntimePhase, ScreenPoint, SessionResult,
    SessionStatus, StartSpec, Target, Verdict,
};
use serde_json::{json, Number, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::mpsc::{channel, sync_channel, Receiver, RecvTimeoutError, Sender};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Frames kept for a late or reconnecting stream. Older ones are dropped; `lastSeq` still counts them.
pub const LOG_CAP: usize = 4096;
/// The worker's wake-up period when nothing arrives.
const POLL: Duration = Duration::from_millis(15);
/// How long `spawn` waits for the worker to build the session.
const READY_TIMEOUT: Duration = Duration::from_secs(30);
const ELEMENT_CAP: usize = 150;
/// How long the session thread waits for one blocking OS teardown call.
const TEARDOWN_BOUND: Duration = Duration::from_millis(1000);

/// Runs `f` on a detached worker and waits at most `bound` for it. `None` on a timeout:
/// the worker is left behind, but the session thread (which answers worca's `ping`) is not.
fn bounded<T: Send + 'static>(bound: Duration, f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = channel();
    std::thread::Builder::new()
        .name("session-teardown".into())
        .spawn(move || {
            let _ = tx.send(f());
        })
        .ok()?;
    rx.recv_timeout(bound).ok()
}

/// The session's input with `release_all` bounded: the other calls pass through.
struct BoundedInput(Arc<dyn cu_core::seams::Input>);

impl cu_core::seams::Input for BoundedInput {
    fn post(
        &self,
        a: &cu_core::seams::ResolvedAction,
        latch: &ControlLatch,
    ) -> Result<cu_core::seams::PostReport, cu_core::seams::CuError> {
        self.0.post(a, latch)
    }
    fn release_all(&self) -> Result<(), cu_core::seams::CuError> {
        let inner = self.0.clone();
        bounded(TEARDOWN_BOUND, move || inner.release_all()).unwrap_or_else(|| {
            Err(cu_core::seams::CuError::new(
                ErrorKind::Internal,
                format!("timed out after {} ms", TEARDOWN_BOUND.as_millis()),
            ))
        })
    }
    fn pointer(&self) -> cu_core::geometry::Point {
        self.0.pointer()
    }
}

/// Everything one session needs, built from the StartSpec by the platform.
pub struct SessionParts {
    pub deps: EngineDeps,
    pub capture: Box<dyn Capture>,
    pub capture_cfg: CaptureConfig,
    /// Masks and encodes a frame; `None` when nothing changed.
    pub frame_proc: Box<dyn FnMut(Frame) -> Option<(Jpeg, FrameMeta)>>,
    pub provider: Box<dyn RealtimeProvider>,
    /// True once the private app has quit.
    pub private_gone: Option<Box<dyn Fn() -> bool>>,
}

/// Builds the parts for a StartSpec and a sid, or refuses with a status and body
/// (an attended session whose overlay failed to show answers `412`/`500`).
pub type SessionFactory = Box<dyn Fn(&StartSpec, &str) -> Result<SessionParts, (u16, Value)> + Send + Sync>;

#[derive(Default)]
struct Inner {
    log: VecDeque<RuntimeFrame>,
    last_seq: u64,
    phase: Option<RuntimePhase>,
    result: Option<SessionResult>,
    sent: u64,
}

struct Shared {
    inner: Mutex<Inner>,
    cv: Condvar,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub struct SessionHandle {
    pub sid: String,
    started_at: u64,
    shared: Arc<Shared>,
    tx: Mutex<Sender<EngineEvent>>,
    join: Mutex<Option<JoinHandle<()>>>,
}

fn epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl SessionHandle {
    /// Starts the worker and waits until the engine is built. The latch is the
    /// engine's, so a dead-man switch can disarm it.
    pub fn spawn(
        spec: StartSpec,
        sid: String,
        factory: Arc<SessionFactory>,
        cancel: Arc<AtomicBool>,
    ) -> Result<(Arc<SessionHandle>, Arc<ControlLatch>), (u16, Value)> {
        Self::spawn_with_timeout(spec, sid, factory, cancel, READY_TIMEOUT)
    }

    /// `spawn` with an explicit build timeout (tests shorten it).
    pub fn spawn_with_timeout(
        spec: StartSpec,
        sid: String,
        factory: Arc<SessionFactory>,
        cancel: Arc<AtomicBool>,
        timeout: Duration,
    ) -> Result<(Arc<SessionHandle>, Arc<ControlLatch>), (u16, Value)> {
        let shared = Arc::new(Shared { inner: Mutex::new(Inner::default()), cv: Condvar::new() });
        let (tx, rx) = channel();
        let (ready_tx, ready_rx) = channel();
        let worker_shared = shared.clone();
        let worker_sid = sid.clone();
        let worker_cancel = cancel.clone();
        let join = std::thread::Builder::new()
            .name(format!("session-{sid}"))
            .spawn(move || run(spec, worker_sid, factory, ready_tx, worker_shared, rx, worker_cancel))
            .map_err(|_| (500, json!({"error": "internal", "message": "cannot start the session thread"})))?;
        // A slow or cancelled start still waits for its worker, so the worker is gone
        // (overlay hidden, provider closed) before the slot is reused. On a timeout the
        // worker is cancelled and awaited: it undoes its parts when the build ends, or,
        // if it just finished, is stopped here.
        let answer = match ready_rx.recv_timeout(timeout) {
            Err(RecvTimeoutError::Timeout) => {
                cancel.store(true, Ordering::SeqCst);
                match ready_rx.recv() {
                    Ok(Ok(_)) => {
                        let _ = tx.send(EngineEvent::Stop { reason: "killed".to_string() });
                    }
                    _ => {}
                }
                Err(())
            }
            Err(RecvTimeoutError::Disconnected) => Err(()),
            Ok(a) => Ok(a),
        };
        match answer {
            Ok(Ok(latch)) => {
                let h = SessionHandle {
                    sid,
                    started_at: epoch_ms(),
                    shared,
                    tx: Mutex::new(tx),
                    join: Mutex::new(Some(join)),
                };
                Ok((Arc::new(h), latch))
            }
            Ok(Err(refusal)) => {
                let _ = join.join();
                Err(refusal)
            }
            // The timed-out worker was cancelled above; wait until it is gone.
            Err(()) => {
                let _ = join.join();
                Err((500, json!({"error": "internal", "message": "the session did not start"})))
            }
        }
    }

    /// Hands an event to the engine; false when the session has already ended.
    pub fn send(&self, ev: EngineEvent) -> bool {
        self.tx.lock().unwrap_or_else(|e| e.into_inner()).send(ev).is_ok()
    }

    pub fn request_stop(&self, reason: &str) {
        self.send(EngineEvent::Stop { reason: reason.to_string() });
    }

    pub fn is_ended(&self) -> bool {
        self.shared.lock().result.is_some()
    }

    pub fn status(&self) -> SessionStatus {
        let i = self.shared.lock();
        SessionStatus {
            sid: self.sid.clone(),
            phase: i.phase.unwrap_or(RuntimePhase::Starting),
            started_at: self.started_at,
            last_seq: i.last_seq,
        }
    }

    pub fn result(&self) -> Option<SessionResult> {
        self.shared.lock().result.clone()
    }

    /// Frames with `seq > since` still in the log, and the newest `seq`.
    pub fn frames_after(&self, since: u64) -> (Vec<RuntimeFrame>, u64) {
        let i = self.shared.lock();
        (i.log.iter().filter(|f| f.seq > since).cloned().collect(), i.last_seq)
    }

    /// Like `frames_after`, but waits up to `timeout` for a newer frame first.
    pub fn wait_frames(&self, since: u64, timeout: Duration) -> (Vec<RuntimeFrame>, u64) {
        let mut i = self.shared.lock();
        if i.last_seq <= since {
            i = self.shared.cv.wait_timeout(i, timeout).unwrap_or_else(|e| e.into_inner()).0;
        }
        (i.log.iter().filter(|f| f.seq > since).cloned().collect(), i.last_seq)
    }

    /// Frames the provider was given.
    pub fn frames_sent(&self) -> u64 {
        self.shared.lock().sent
    }

    /// Waits for the worker to finish; used after a stop.
    pub fn join(&self) {
        let h = self.join.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(h) = h {
            let _ = h.join();
        }
    }
}

// ---- the worker ----

struct CallTrack {
    ids: Vec<String>,
    closed: bool,
    terminal: HashSet<String>,
    failures: Vec<String>,
    /// A line failed before it ran: the rest of the call must not run.
    stopped: bool,
}

struct Worker {
    engine: Engine,
    ax: Arc<dyn AxCheck>,
    provider: Box<dyn RealtimeProvider>,
    parser: Parser,
    calls: HashMap<String, CallTrack>,
    owner: HashMap<String, String>,
    /// Calls whose argument deltas were fed to the parser.
    fed: HashSet<String>,
    started: Instant,
    last_sent: Option<Instant>,
    goal: String,
    goal_sent: bool,
    first_call_logged: bool,
    /// A tool call or a `say` arrived since the last prompt (goal, steer or nudge).
    acted: bool,
    /// One nudge per idle episode; cleared when the model acts (act, check, reflex), not by `say`.
    nudged: bool,
    /// Notices the engine queued that must still ride a tool result.
    held_notices: Vec<String>,
    /// Geometry of the last frame handed to the provider; the model's 0–1000 x,y mean this frame.
    space: Option<FrameSpace>,
    /// The private app's id, when the session is private: the table is only sent while it is frontmost.
    private_app: Option<String>,
    tracker: TableTracker,
    /// When the table was last fetched (ms since start), to bound the ax calls.
    table_tried_ms: Option<u64>,
    /// The table the model was last shown: `@eN` resolves against it first.
    shown_table: Option<ElementTable>,
}

const NUDGE: &str =
    "Continue toward the goal: use the tools to act, or end with the act line done \"<summary>\" when you are finished.";

impl Worker {
    fn now(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    fn event(&mut self, ev: EngineEvent) {
        let now = self.now();
        let steer = match &ev {
            EngineEvent::Steer { text } => Some(text.clone()),
            _ => None,
        };
        self.engine.handle(ev, now);
        if let Some(text) = steer {
            // The model gets the text as a user turn now, so the engine's own notice
            // ("The person says: ...") must not repeat it in the next tool result.
            let echo = format!("The person says: {text}");
            let mut notices = self.engine.take_notices();
            if let Some(i) = notices.iter().position(|n| *n == echo) {
                notices.remove(i);
            }
            self.held_notices.extend(notices);
            self.acted = false;
            self.nudged = false;
            self.send_turn(&text, Role::Person);
        }
    }

    fn send_turn(&mut self, text: &str, role: Role) {
        if let Err(e) = self.provider.send_text(text, role) {
            let now = self.now();
            self.engine.report_error(e.kind, &e.message, true, now);
        }
    }

    /// `say` talks to the person; it is not progress, so it never re-arms the nudge.
    fn note_call(&mut self, name: &str, now: u64) {
        self.acted = true;
        if name != "say" {
            self.nudged = false;
        }
        if !self.first_call_logged {
            self.first_call_logged = true;
            self.engine.log(cu_protocol::LogLevel::Info, "the model's first tool call arrived", now);
        }
    }

    fn say(&mut self, text: &str, now: u64) {
        self.engine.log(cu_protocol::LogLevel::Info, &format!("say: {text}"), now);
        self.engine.say(text, now);
    }

    fn provider_event(&mut self, ev: ProviderEvent) {
        let now = self.now();
        match ev {
            ProviderEvent::ToolCallDelta { call_id, name, delta } => {
                self.note_call(&name, now);
                if name == "act" || name.is_empty() {
                    self.fed.insert(call_id.clone());
                    let lines = self.parser.feed(&call_id, &delta);
                    self.propose(&call_id, lines);
                }
            }
            ProviderEvent::ToolCallDone { call_id, name, args } => {
                self.note_call(&name, now);
                match name.as_str() {
                "act" => {
                    let mut lines = Vec::new();
                    if !self.fed.remove(&call_id) {
                        lines.extend(self.parser.feed(&call_id, &args.to_string()));
                    }
                    lines.extend(self.parser.finish(&call_id));
                    self.propose(&call_id, lines);
                    self.calls
                        .entry(call_id.clone())
                        .or_insert_with(|| CallTrack { ids: vec![], closed: false, terminal: HashSet::new(), failures: vec![], stopped: false })
                        .closed = true;
                    self.settle_call(&call_id);
                }
                "say" => {
                    let text = args.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
                    self.say(&text, now);
                    self.reply(&call_id, true, "ok".into());
                }
                other => self.reply(&call_id, false, format!("{other} is not available")),
                }
            }
            ProviderEvent::ToolCallCancelled { call_id } => {
                self.parser.finish(&call_id);
                self.fed.remove(&call_id);
            }
            ProviderEvent::Transcript { role: TranscriptRole::Model, text, final_: true } => {
                if !text.is_empty() {
                    self.say(&text, now);
                }
                // Every final model transcript, empty or not, ends a turn. A turn that made
                // no tool call, with nothing open and the session live, gets one nudge.
                let idle = self.goal_sent
                    && !self.acted
                    && !self.nudged
                    && self.calls.is_empty()
                    && self.engine.result().is_none()
                    && self.engine.phase() == RuntimePhase::Running;
                self.acted = false;
                if idle {
                    self.nudged = true;
                    self.send_turn(NUDGE, Role::System);
                }
            }
            ProviderEvent::Transcript { .. } | ProviderEvent::Interrupted | ProviderEvent::Usage(_) => {}
            ProviderEvent::GoAway { ms } => {
                self.engine.log(cu_protocol::LogLevel::Warn, &format!("the provider is going away in {ms} ms"), now);
            }
            ProviderEvent::Error { kind, message } => self.engine.report_error(kind, &message, true, now),
        }
    }

    fn propose(&mut self, call_id: &str, lines: Vec<ParsedLine>) {
        let mut actions = Vec::new();
        let mut invalid = Vec::new();
        let mut stopped = self.calls.get(call_id).map_or(false, |t| t.stopped);
        for l in lines {
            if stopped {
                if let ParsedLine::Action(a) = &l {
                    invalid.push(format!("{} did not run: an earlier line of the same call failed", a.kind));
                }
                continue;
            }
            match l {
                ParsedLine::Action(a) => {
                    // Resolve an app name to its bundle id before the gate sees it.
                    let mut app = None;
                    if a.kind == "open-app" {
                        if let Some(name) = a.args.get("app").and_then(Value::as_str) {
                            match self.ax.resolve_app(name) {
                                Ok(r) => app = Some(r),
                                Err(e) => {
                                    invalid.push(e.message);
                                    stopped = true;
                                    continue;
                                }
                            }
                        }
                    }
                    if let Some(p) = self.convert(call_id, a, app) {
                        actions.push(p);
                    }
                }
                ParsedLine::Invalid { text, why } => invalid.push(format!("invalid line `{text}`: {why}")),
            }
        }
        let track = self
            .calls
            .entry(call_id.to_string())
            .or_insert_with(|| CallTrack { ids: vec![], closed: false, terminal: HashSet::new(), failures: vec![], stopped: false });
        track.stopped |= stopped;
        track.failures.extend(invalid);
        for a in &actions {
            track.ids.push(a.action_id.clone());
            self.owner.insert(a.action_id.clone(), call_id.to_string());
        }
        if !actions.is_empty() {
            self.event(EngineEvent::Proposals(actions));
        }
    }

    /// The parser's line, with its target resolved against the element table.
    fn convert(&self, call_id: &str, a: cu_core::parser::ProposedAction, app: Option<AppRef>) -> Option<ProposedAction> {
        let kind: ActionKind = serde_json::from_value(json!(a.kind)).ok()?;
        let source: ActionSource = serde_json::from_value(json!(a.source)).ok()?;
        let mut args = a.args;
        let mut target = Target { app, point: None, element: None };
        let mut expected = None;
        if let Some(hint) = &a.target_hint {
            expected = hint.get("label").and_then(Value::as_str).map(str::to_string);
            let xy = |v: &Value| Some((v.get("x")?.as_f64()?, v.get("y")?.as_f64()?));
            if let Some((x, y)) = xy(hint) {
                // Never click raw numbers: they mean nothing before a frame was shown.
                target.point = self.space.and_then(|s| {
                    let p = s.norm_to_screen(x, y);
                    screen_point(p.x, p.y)
                });
            } else {
                let wanted = hint.get("element").and_then(Value::as_u64);
                let find = |t: ElementTable| {
                    t.entries.into_iter().find(|e| match wanted {
                        Some(id) => u64::from(e.id) == id,
                        None => expected.as_deref() == Some(e.name.as_str()),
                    })
                };
                // What the model was shown first; ids may differ in a fresh read.
                let entry = self
                    .shown_table
                    .clone()
                    .and_then(find)
                    .or_else(|| self.ax.element_table(AxScope::Frontmost, ELEMENT_CAP).ok().and_then(find));
                if let Some(e) = entry {
                    target.point = screen_point(e.frame.x + e.frame.w / 2.0, e.frame.y + e.frame.h / 2.0);
                    expected = expected.or(Some(e.name.clone()));
                }
            }
        }
        if kind == ActionKind::Drag {
            if let Some(to) = args.get("to").and_then(|t| Some((t.get("x")?.as_f64()?, t.get("y")?.as_f64()?))) {
                args = match self.space {
                    Some(s) => {
                        let p = s.norm_to_screen(to.0, to.1);
                        json!({"to": {"x": p.x, "y": p.y}})
                    }
                    None => json!({}),
                };
            }
        }
        if kind == ActionKind::OpenApp {
            if let Some(app) = args.get("app").cloned() {
                args = match &target.app {
                    Some(r) => json!({"bundleId": r.id, "name": r.name}),
                    None => json!({"name": app}),
                };
            }
        }
        Some(ProposedAction {
            action_id: a.action_id,
            call_id: call_id.to_string(),
            kind,
            source,
            args,
            target,
            expected,
            provider_latency_ms: None,
        })
    }

    /// Folds the engine's frames into per-call outcomes.
    fn track(&mut self, frames: &[RuntimeFrame]) {
        for f in frames {
            match &f.body {
                RuntimeBody::Takeover(_) => self.send_turn("The person has control; wait.", Role::System),
                RuntimeBody::Phase(p) if p.phase == RuntimePhase::Running && p.reason.as_deref() == Some("handback") => {
                    self.send_turn("The person handed control back and may have changed the screen. Do not repeat an action that was already approved or done; look at the current screen, then continue with what is still left.", Role::System)
                }
                _ => {}
            }
            let (id, failure) = match &f.body {
                RuntimeBody::ActionDone(d) => {
                    let why = d.error.as_ref().map(|e| e.message.clone()).unwrap_or_else(|| "failed".into());
                    (d.action_id.clone(), (!d.ok).then(|| format!("{}: {why}", d.action_id)))
                }
                RuntimeBody::ActionDecision(d) if d.verdict == Verdict::Deny => {
                    let why = d.reason.clone().unwrap_or_else(|| "denied".into());
                    (d.action_id.clone(), Some(format!("denied: {why}")))
                }
                _ => continue,
            };
            let tracked = self.owner.get(&id).and_then(|c| self.calls.get(c)).is_some();
            if !tracked {
                // No open call carries the outcome, so tell the model directly.
                if let Some(f) = failure {
                    self.send_turn(&f, Role::System);
                }
                continue;
            }
            let call = self.owner.get(&id).cloned().expect("owner exists");
            if let Some(t) = self.calls.get_mut(&call) {
                t.terminal.insert(id);
                t.failures.extend(failure);
            }
            self.settle_call(&call);
        }
    }

    fn settle_call(&mut self, call_id: &str) {
        let Some(t) = self.calls.get(call_id) else { return };
        if !t.closed || t.ids.iter().any(|i| !t.terminal.contains(i)) {
            return;
        }
        let t = self.calls.remove(call_id).expect("call exists");
        let mut text = if t.failures.is_empty() { "ok".to_string() } else { t.failures.join("; ") };
        let mut notices = std::mem::take(&mut self.held_notices);
        notices.extend(self.engine.take_notices());
        for n in notices {
            text.push_str("; ");
            text.push_str(&n);
        }
        self.reply(call_id, t.failures.is_empty(), text);
    }

    fn reply(&mut self, call_id: &str, ok: bool, text: String) {
        // The model's next turn answers this result: judge it afresh.
        self.acted = false;
        if let Err(e) = self.provider.send_tool_result(call_id, ToolResult { ok, text }) {
            let now = self.now();
            self.engine.report_error(e.kind, &e.message, true, now);
        }
    }

    /// The goal goes out once, after the first frame was accepted (the provider is
    /// connected). Gemini keeps its context across a resume, so a reconnect sends no second one.
    fn send_goal(&mut self) {
        if self.goal_sent {
            return;
        }
        self.goal_sent = true;
        let goal = self.goal.trim_end().trim_end_matches('.');
        let text = format!("Goal: {goal}. Look at the current screen and start now; use the tools to act.");
        let now = self.now();
        match self.provider.send_text(&text, Role::Person) {
            Ok(()) => self.engine.log(cu_protocol::LogLevel::Info, "goal turn sent", now),
            Err(e) => self.engine.report_error(e.kind, &e.message, true, now),
        }
    }

    fn send_frame(&mut self, jpeg: Jpeg, meta: FrameMeta, space: FrameSpace, shared: &Shared) {
        let policy = self.provider.frame_policy();
        if policy.max_fps > 0.0 {
            let gap = Duration::from_secs_f32(1.0 / policy.max_fps);
            if self.last_sent.map(|t| t.elapsed() < gap).unwrap_or(false) {
                return;
            }
        }
        match self.provider.send_frame(jpeg, meta) {
            Ok(()) => {
                self.space = Some(space);
                self.last_sent = Some(Instant::now());
                shared.lock().sent += 1;
                self.send_goal();
                self.send_element_table(space);
            }
            Err(e) => {
                let now = self.now();
                self.engine.report_error(e.kind, &e.message, true, now);
            }
        }
    }

    /// Sends the element table as a text turn when it changed materially. At most one
    /// ax read per `MIN_INTERVAL_MS`; an ax error just means no table. The text is never logged.
    fn send_element_table(&mut self, space: FrameSpace) {
        let now = self.now();
        if self.table_tried_ms.is_some_and(|t| now.saturating_sub(t) < element_table::MIN_INTERVAL_MS) {
            return;
        }
        self.table_tried_ms = Some(now);
        if let Some(private) = &self.private_app {
            let app = self.ax.frontmost();
            if !private.eq_ignore_ascii_case(&app.id) && !private.eq_ignore_ascii_case(&app.name) {
                return;
            }
        }
        let Ok(mut table) = self.ax.element_table(AxScope::Frontmost, ELEMENT_CAP) else { return };
        table.entries.truncate(element_table::TABLE_CAP.min(ELEMENT_CAP));
        let secure = self.ax.secure_fields(AxScope::Frontmost);
        let ts = TableSpace { origin: space.origin, px: space.px, scale: space.scale };
        let opts = RenderOpts { cap: element_table::TABLE_CAP, secure_fields: &secure, allow: None };
        let Some(text) = element_table::render(&table, &ts, &opts) else { return };
        if !self.tracker.should_send(&text, now) {
            return;
        }
        self.shown_table = Some(table);
        self.send_turn(
            &format!(
                "Element table (ids valid for the next action; coordinates 0–1000 like the screenshot):\n{text}"
            ),
            Role::System,
        );
    }
}

fn screen_point(x: f64, y: f64) -> Option<ScreenPoint> {
    Some(ScreenPoint { x: Number::from_f64(x)?, y: Number::from_f64(y)?, space: "screen-points".into() })
}

fn publish(shared: &Shared, frames: Vec<RuntimeFrame>) {
    if frames.is_empty() {
        return;
    }
    let mut i = shared.lock();
    for f in frames {
        i.last_seq = f.seq;
        match &f.body {
            RuntimeBody::Phase(p) => i.phase = Some(p.phase),
            RuntimeBody::Result(r) => i.result = Some(r.clone()),
            _ => {}
        }
        i.log.push_back(f);
        if i.log.len() > LOG_CAP {
            i.log.pop_front();
        }
    }
    drop(i);
    shared.cv.notify_all();
}

type Ready = Sender<Result<Arc<ControlLatch>, (u16, Value)>>;

fn run(
    spec: StartSpec,
    sid: String,
    factory: Arc<SessionFactory>,
    ready: Ready,
    shared: Arc<Shared>,
    rx: Receiver<EngineEvent>,
    cancel: Arc<AtomicBool>,
) {
    let parts = match factory(&spec, &sid) {
        Ok(p) => p,
        Err(refusal) => {
            let _ = ready.send(Err(refusal));
            return;
        }
    };
    let SessionParts { mut deps, mut capture, capture_cfg, mut frame_proc, mut provider, private_gone } = parts;
    // The start timed out or was cancelled while the parts were being built: undo them.
    if cancel.load(Ordering::SeqCst) {
        if let Some(o) = deps.overlay.as_ref() {
            o.hide();
        }
        provider.close();
        let _ = ready.send(Err((409, json!({"error": "cancelled", "message": "the start was cancelled"}))));
        return;
    }
    // Every release_all (Engine::end, takeover, the teardown below) is bounded.
    deps.input = Arc::new(BoundedInput(deps.input.clone()));
    let input = deps.input.clone();
    let ax = deps.ax.clone();
    let started = Instant::now();
    let cfg = EngineConfig {
        sid,
        mode: spec.mode,
        max_actions: spec.policy.max_actions,
        max_duration_ms: spec.policy.max_duration_ms,
    };
    let engine = match Engine::new(cfg, deps, 0) {
        Ok(e) => e,
        Err(e) => {
            // Engine::new hid the overlay; the provider is still open.
            provider.close();
            let status = if matches!(e.kind, ErrorKind::Policy | ErrorKind::Permission) { 412 } else { 500 };
            let _ = ready.send(Err((status, json!({"error": e.kind.as_str(), "message": e.message}))));
            return;
        }
    };
    let _ = ready.send(Ok(engine.latch()));
    let mut w = Worker {
        engine,
        ax,
        provider,
        parser: Parser::new(),
        calls: HashMap::new(),
        owner: HashMap::new(),
        fed: HashSet::new(),
        started,
        last_sent: None,
        goal: spec.goal.clone(),
        goal_sent: false,
        first_call_logged: false,
        acted: false,
        nudged: false,
        held_notices: Vec::new(),
        space: None,
        private_app: spec.policy.private_app.as_ref().map(|a| a.id.clone()),
        tracker: TableTracker::new(),
        table_tried_ms: None,
        shown_table: None,
    };
    let (ftx, frx) = sync_channel(FRAME_QUEUE);
    let mut out = w.engine.drain();
    w.track(&out);
    match capture.start(capture_cfg, ftx) {
        Ok(()) => w.event(EngineEvent::Ready),
        Err(e) => {
            let now = w.now();
            w.engine.report_error(e.kind, &e.message, true, now);
        }
    }
    loop {
        out.extend(w.engine.drain());
        if w.engine.result().is_some() {
            break;
        }
        publish(&shared, std::mem::take(&mut out));
        match rx.recv_timeout(POLL) {
            Ok(ev) => w.event(ev),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                w.event(EngineEvent::Stop { reason: "handle dropped".into() });
            }
        }
        while let Ok(ev) = rx.try_recv() {
            w.event(ev);
        }
        while let Ok(frame) = frx.try_recv() {
            let space = FrameSpace::new(frame.px, frame.scale, frame.origin);
            if let Some((jpeg, meta)) = frame_proc(frame) {
                w.send_frame(jpeg, meta, space, &shared);
            }
        }
        while let Some(ev) = w.provider.poll_event() {
            w.provider_event(ev);
        }
        if private_gone.as_ref().map(|f| f()).unwrap_or(false) {
            let now = w.now();
            w.engine.report_error(ErrorKind::Capture, "private-app-gone", true, now);
        }
        let now = w.now();
        w.engine.tick(now);
        let frames = w.engine.drain();
        w.track(&frames);
        out.extend(frames);
    }
    // Stop everything before the result is visible, so a client that has the
    // result can rely on capture and input being down.
    // Capture stop is NOT bounded: the capture layer is process-wide, so the
    // router may free the session slot only once it has fully stopped.
    capture.stop();
    w.provider.close();
    let _ = input.release_all();
    publish(&shared, out);
}

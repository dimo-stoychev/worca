//! In-memory screen, recorded posts and scripted takeover, for tests on any OS.
//! Every type is a cheap handle (`Clone`) on shared state, so a test keeps one
//! and hands the engine another.

use cu_core::engine::{Engine, EngineConfig, EngineDeps, EngineEvent};
use cu_core::geometry::{Point, Rect};
use cu_core::latch::ControlLatch;
use cu_core::seams::*;
use cu_protocol as p;
use cu_protocol::{ActionKind, ActionSource, AppRef, ErrorKind, RuntimeBody, RuntimeFrame, SessionMode};
use serde_json::{json, Number, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn num(f: f64) -> Number {
    Number::from_f64(f).unwrap_or_else(|| Number::from(0))
}

// ---- input ----

/// One OS event the fake recorded.
#[derive(Debug, Clone, PartialEq)]
pub struct PostRecord {
    pub action_id: String,
    pub kind: ActionKind,
    pub point: Option<Point>,
    pub app: Option<AppRef>,
}

#[derive(Default)]
struct InputState {
    posts: Vec<PostRecord>,
    fail: Vec<String>,
    released: u32,
    pointer: Point,
}

/// Records posts, and refuses them when the latch is disarmed.
#[derive(Clone, Default)]
pub struct FakeInput(Arc<Mutex<InputState>>);

impl FakeInput {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn posts(&self) -> Vec<PostRecord> {
        lock(&self.0).posts.clone()
    }

    /// Makes the post of this action fail.
    pub fn fail_action(&self, action_id: &str) {
        lock(&self.0).fail.push(action_id.to_string());
    }

    pub fn released(&self) -> u32 {
        lock(&self.0).released
    }

    pub fn set_pointer(&self, p: Point) {
        lock(&self.0).pointer = p;
    }
}

impl Input for FakeInput {
    fn post(&self, a: &ResolvedAction, latch: &ControlLatch) -> Result<PostReport, CuError> {
        if !latch.armed() {
            return Err(CuError::new(ErrorKind::Input, "latch disarmed"));
        }
        let mut s = lock(&self.0);
        if s.fail.contains(&a.action_id) {
            return Err(CuError::new(ErrorKind::Input, "scripted post failure"));
        }
        s.posts.push(PostRecord { action_id: a.action_id.clone(), kind: a.kind, point: a.point, app: a.app.clone() });
        Ok(PostReport { events_posted: 1 })
    }

    fn release_all(&self) -> Result<(), CuError> {
        lock(&self.0).released += 1;
        Ok(())
    }

    fn pointer(&self) -> Point {
        lock(&self.0).pointer
    }
}

// ---- the screen: accessibility ----

struct AxState {
    elements: Vec<ElementEntry>,
    frontmost: AppRef,
    stale: bool,
    apps: Vec<AppRef>,
}

/// An in-memory screen of named elements.
#[derive(Clone)]
pub struct FakeScreen(Arc<Mutex<AxState>>);

impl Default for FakeScreen {
    fn default() -> Self {
        FakeScreen(Arc::new(Mutex::new(AxState {
            elements: Vec::new(),
            frontmost: AppRef { id: "com.example.fake".into(), name: "Fake".into() },
            stale: false,
            apps: Vec::new(),
        })))
    }
}

impl FakeScreen {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add_element(&self, name: &str, frame: Rect) {
        let mut s = lock(&self.0);
        let id = s.elements.len() as u32;
        s.elements.push(ElementEntry { id, role: "button".into(), name: name.into(), frame });
    }

    /// Makes `recheck` report the target as gone.
    /// Installs an app the fake can resolve by id, name or `Name.app`.
    pub fn add_app(&self, id: &str, name: &str) {
        lock(&self.0).apps.push(AppRef { id: id.into(), name: name.into() });
    }

    pub fn go_stale(&self) {
        lock(&self.0).stale = true;
    }

    fn element_ref(e: &ElementEntry) -> p::ElementRef {
        p::ElementRef {
            role: e.role.clone(),
            name: e.name.clone(),
            frame: p::Frame { x: num(e.frame.x), y: num(e.frame.y), w: num(e.frame.w), h: num(e.frame.h) },
        }
    }
}

impl AxCheck for FakeScreen {
    fn element_table(&self, _scope: AxScope, cap: usize) -> Result<ElementTable, CuError> {
        let s = lock(&self.0);
        Ok(ElementTable { entries: s.elements.iter().take(cap).cloned().collect() })
    }

    fn check(&self, pt: Point, expected: Option<&str>, _scope: AxScope, _budget: Duration) -> AxOutcome {
        let s = lock(&self.0);
        match s.elements.iter().find(|e| e.frame.contains(pt)) {
            None => AxOutcome::Unavailable,
            Some(e) => match expected {
                Some(want) if want != e.name => AxOutcome::Mismatch { found: Some(e.name.clone()) },
                _ => AxOutcome::Match { el: Self::element_ref(e) },
            },
        }
    }

    fn recheck(&self, _e: &p::ElementRef) -> Result<(), StaleTarget> {
        if lock(&self.0).stale {
            Err(StaleTarget)
        } else {
            Ok(())
        }
    }

    fn secure_fields(&self, _scope: AxScope) -> Vec<Rect> {
        Vec::new()
    }

    fn focused_is_secure(&self) -> Option<bool> {
        Some(false)
    }

    fn frontmost(&self) -> AppRef {
        lock(&self.0).frontmost.clone()
    }

    fn app_windows(&self, _app: &AppRef) -> Vec<Rect> {
        Vec::new()
    }

    fn resolve_app(&self, query: &str) -> Result<AppRef, CuError> {
        let q = query.trim();
        let q = q.strip_suffix(".app").or_else(|| q.strip_suffix(".App")).unwrap_or(q);
        lock(&self.0)
            .apps
            .iter()
            .find(|a| a.id.eq_ignore_ascii_case(q) || a.name.eq_ignore_ascii_case(q))
            .cloned()
            .ok_or_else(|| CuError::new(ErrorKind::Input, format!("no app named \"{query}\"")))
    }
}

// ---- overlay ----

struct OverlayInner {
    shown: Mutex<Vec<OverlayState>>,
    hidden: AtomicBool,
    tx: Mutex<Sender<OverlayEvent>>,
    rx: Mutex<Option<Receiver<OverlayEvent>>>,
}

#[derive(Clone)]
pub struct FakeOverlay(Arc<OverlayInner>);

impl Default for FakeOverlay {
    fn default() -> Self {
        let (tx, rx) = channel();
        FakeOverlay(Arc::new(OverlayInner {
            shown: Mutex::new(Vec::new()),
            hidden: AtomicBool::new(false),
            tx: Mutex::new(tx),
            rx: Mutex::new(Some(rx)),
        }))
    }
}

impl FakeOverlay {
    pub fn new() -> Self {
        Self::default()
    }

    /// A click on the overlay: the event the engine will read.
    pub fn send(&self, ev: OverlayEvent) {
        let _ = lock(&self.0.tx).send(ev);
    }

    pub fn shown(&self) -> Vec<OverlayState> {
        lock(&self.0.shown).clone()
    }

    pub fn is_hidden(&self) -> bool {
        self.0.hidden.load(Ordering::SeqCst)
    }
}

impl Overlay for FakeOverlay {
    fn show(&self, s: &OverlayState) {
        self.0.hidden.store(false, Ordering::SeqCst);
        lock(&self.0.shown).push(s.clone());
    }

    fn events(&self) -> Receiver<OverlayEvent> {
        lock(&self.0.rx).take().unwrap_or_else(|| channel().1)
    }

    fn hide(&self) {
        self.0.hidden.store(true, Ordering::SeqCst);
    }
}

// ---- takeover ----

#[derive(Default)]
struct TakeoverInner {
    latch: Option<Arc<ControlLatch>>,
    tx: Option<Sender<TakeoverEvent>>,
    rearmed: Vec<Point>,
    stopped: bool,
}

/// A scripted takeover tap. `trigger` does what the real tap callback does:
/// disarm the latch first, then send the event.
#[derive(Clone, Default)]
pub struct FakeTakeover(Arc<Mutex<TakeoverInner>>);

impl FakeTakeover {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn trigger(&self, cause: TakeoverTrigger, at_ms: u64) {
        let s = lock(&self.0);
        if let Some(l) = &s.latch {
            l.disarm();
        }
        if let Some(tx) = &s.tx {
            let _ = tx.send(TakeoverEvent::Takeover { cause, at_ms });
        }
    }

    pub fn kill(&self, at_ms: u64) {
        let s = lock(&self.0);
        if let Some(l) = &s.latch {
            l.disarm();
        }
        if let Some(tx) = &s.tx {
            let _ = tx.send(TakeoverEvent::Kill { at_ms });
        }
    }

    pub fn is_started(&self) -> bool {
        lock(&self.0).tx.is_some()
    }

    pub fn is_stopped(&self) -> bool {
        lock(&self.0).stopped
    }

    pub fn rearmed(&self) -> Vec<Point> {
        lock(&self.0).rearmed.clone()
    }
}

impl TakeoverWatch for FakeTakeover {
    fn start(&mut self, latch: Arc<ControlLatch>, tx: Sender<TakeoverEvent>) -> Result<(), CuError> {
        let mut s = lock(&self.0);
        s.latch = Some(latch);
        s.tx = Some(tx);
        s.stopped = false;
        Ok(())
    }

    fn rearm(&mut self, pointer: Point) {
        lock(&self.0).rearmed.push(pointer);
    }

    fn stop(&mut self) {
        lock(&self.0).stopped = true;
    }
}

// ---- gate and judge ----

/// A gate that answers from a script, by action id, and allows everything else.
#[derive(Default)]
pub struct ScriptedGate {
    steps: HashMap<String, GateStep>,
}

impl ScriptedGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with(mut self, action_id: &str, step: GateStep) -> Self {
        self.steps.insert(action_id.to_string(), step);
        self
    }
}

impl SafetyGate for ScriptedGate {
    fn decide(&self, a: &ProposedAction, _ctx: &GateContext) -> GateStep {
        self.steps
            .get(&a.action_id)
            .cloned()
            .unwrap_or_else(|| GateStep::Final(Decision::allow(p::DecidedBy::Policy)))
    }
}

pub struct ScriptedJudge(pub JudgeAnswer);

impl BlockingJudge for ScriptedJudge {
    fn ask(&self, _q: &JudgeQuestion, _timeout: Duration) -> JudgeAnswer {
        self.0.clone()
    }
}

// ---- capture ----

#[derive(Default)]
struct CaptureInner {
    started: bool,
    target: Option<CaptureTarget>,
}

/// Capture that sends nothing on its own; a test sends frames into the sink it
/// was given with `emit`.
#[derive(Clone, Default)]
pub struct FakeCapture {
    inner: Arc<Mutex<CaptureInner>>,
    sink: Arc<Mutex<Option<FrameSink>>>,
}

impl FakeCapture {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_running(&self) -> bool {
        lock(&self.inner).started
    }

    pub fn target(&self) -> Option<CaptureTarget> {
        lock(&self.inner).target.clone()
    }

    /// Sends a frame; false when capture is stopped or the queue is full.
    pub fn emit(&self, f: Frame) -> bool {
        match lock(&self.sink).as_ref() {
            Some(s) => s.try_send(f).is_ok(),
            None => false,
        }
    }
}

impl Capture for FakeCapture {
    fn start(&mut self, cfg: CaptureConfig, sink: FrameSink) -> Result<(), CuError> {
        if !(1..=30).contains(&cfg.max_fps) {
            return Err(CuError::new(ErrorKind::Capture, "max_fps must be 1..=30"));
        }
        let mut s = lock(&self.inner);
        s.started = true;
        s.target = Some(cfg.target);
        *lock(&self.sink) = Some(sink);
        Ok(())
    }

    fn retarget(&mut self, target: CaptureTarget) -> Result<(), CuError> {
        let mut s = lock(&self.inner);
        if !s.started {
            return Err(CuError::new(ErrorKind::Capture, "capture is not running"));
        }
        s.target = Some(target);
        Ok(())
    }

    fn stop(&mut self) {
        lock(&self.inner).started = false;
        *lock(&self.sink) = None;
    }
}

// ---- a whole fake platform, and test helpers ----

/// Every fake, wired for one engine.
#[derive(Clone, Default)]
pub struct FakePlatform {
    pub input: FakeInput,
    pub screen: FakeScreen,
    pub overlay: FakeOverlay,
    pub takeover: FakeTakeover,
}

impl FakePlatform {
    pub fn new() -> Self {
        Self::default()
    }

    /// Deps with the takeover watch and the overlay, as attended mode needs.
    pub fn attended_deps(&self, gate: ScriptedGate) -> EngineDeps {
        EngineDeps {
            input: Arc::new(self.input.clone()),
            ax: Arc::new(self.screen.clone()),
            gate: Box::new(gate),
            judge: None,
            overlay: Some(Box::new(self.overlay.clone())),
            takeover: Some(Box::new(self.takeover.clone())),
        }
    }

    /// Deps without them.
    pub fn bare_deps(&self, gate: ScriptedGate) -> EngineDeps {
        EngineDeps {
            input: Arc::new(self.input.clone()),
            ax: Arc::new(self.screen.clone()),
            gate: Box::new(gate),
            judge: None,
            overlay: None,
            takeover: None,
        }
    }
}

pub fn config(mode: SessionMode) -> EngineConfig {
    EngineConfig { sid: "sid-test".into(), mode, max_actions: 100, max_duration_ms: 600_000 }
}

/// An attended engine that is already `running`, its startup frames drained.
pub fn running_engine(fp: &FakePlatform, gate: ScriptedGate) -> Engine {
    let mut e = Engine::new(config(SessionMode::Attended), fp.attended_deps(gate), 0).expect("attended engine");
    e.handle(EngineEvent::Ready, 0);
    e.drain();
    e
}

fn target_at(x: f64, y: f64) -> p::Target {
    p::Target {
        app: None,
        point: Some(p::ScreenPoint { x: num(x), y: num(y), space: "screen-points".into() }),
        element: None,
    }
}

fn proposal(id: &str, call: &str, kind: ActionKind, args: Value, target: p::Target) -> ProposedAction {
    ProposedAction {
        action_id: id.into(),
        call_id: call.into(),
        kind,
        source: ActionSource::Model,
        args,
        target,
        expected: None,
        provider_latency_ms: None,
    }
}

pub fn click(id: &str, call: &str, x: f64, y: f64) -> ProposedAction {
    proposal(id, call, ActionKind::Click, json!({ "button": "left", "count": 1 }), target_at(x, y))
}

pub fn key(id: &str, call: &str, combo: &str) -> ProposedAction {
    let t = p::Target { app: None, point: None, element: None };
    proposal(id, call, ActionKind::Key, json!({ "combo": combo }), t)
}

pub fn done(id: &str, call: &str, summary: &str) -> ProposedAction {
    let t = p::Target { app: None, point: None, element: None };
    proposal(id, call, ActionKind::Done, json!({ "summary": summary }), t)
}

/// A one-line label per frame, in order: `type` or `type:id` for the action frames.
pub fn labels(frames: &[RuntimeFrame]) -> Vec<String> {
    frames
        .iter()
        .map(|f| match &f.body {
            RuntimeBody::ActionProposed(b) => format!("proposed:{}", b.action_id),
            RuntimeBody::ActionDecision(b) => format!("decision:{}:{}", b.action_id, b.verdict.as_str()),
            RuntimeBody::ActionDone(b) => format!("done:{}:{}", b.action_id, if b.ok { "ok" } else { "failed" }),
            RuntimeBody::Phase(b) => format!("phase:{}", b.phase.as_str()),
            other => other.type_name().to_string(),
        })
        .collect()
}

/// The `seq` values must run 1, 2, 3 ... with no gap.
pub fn assert_gap_free(frames: &[RuntimeFrame], first: u64) {
    for (i, f) in frames.iter().enumerate() {
        assert_eq!(f.seq, first + i as u64, "seq gap at frame {i}: {:?}", f.body.type_name());
    }
}

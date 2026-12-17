//! The seams: every platform and provider dependency of the engine, as a trait.
//! `Rect`, `Point` and `Size` are in screen points unless a name says px.
//!
//! The realtime provider, reflex and parser seams are defined with their own
//! modules (`parser`, `reflex`) and in `cu-providers`, because their session
//! and line types live there.

use crate::geometry::{Point, Rect, Size};
use crate::latch::ControlLatch;
use cu_protocol::{
    ActionKind, ActionSource, AppRef, ElementRef, ErrorKind, RuntimePhase, SessionMode, Target,
    TimeoutChoice, Verdict, DecidedBy,
};
use serde_json::Value;
use std::fmt;
use std::sync::mpsc::{Receiver, Sender, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The error every seam returns.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CuError {
    pub kind: ErrorKind,
    pub message: String,
}

impl CuError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        CuError { kind, message: message.into() }
    }
}

impl fmt::Display for CuError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.kind.as_str(), self.message)
    }
}

impl std::error::Error for CuError {}

// ---- capture ----

#[derive(Debug, Clone, PartialEq)]
pub enum CaptureTarget {
    Display { id: u32 },
    App { pid: i32, bundle_id: String, started_at: u64 },
}

#[derive(Debug, Clone, PartialEq)]
pub struct CaptureConfig {
    pub target: CaptureTarget,
    /// 1..=30
    pub max_fps: u8,
    pub show_cursor: bool,
    /// Always true: the runtime never captures its own overlay.
    pub exclude_own_windows: bool,
}

/// A pixel buffer shared by reference, so a frame can be queued without a copy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PooledBuf(pub Arc<Vec<u8>>);

impl PooledBuf {
    pub fn from_vec(v: Vec<u8>) -> Self {
        PooledBuf(Arc::new(v))
    }

    pub fn as_slice(&self) -> &[u8] {
        &self.0
    }
}

#[derive(Debug, Clone)]
pub struct Frame {
    pub n: u64,
    pub at: Instant,
    pub px: Size,
    /// Px per point.
    pub scale: f64,
    /// Screen position, in points, of the frame's top-left corner.
    pub origin: Point,
    pub bgra: PooledBuf,
    pub complete: bool,
}

/// A bounded channel of 3 where the newest frame wins: the capture side drops
/// the oldest on a full queue.
pub type FrameSink = SyncSender<Frame>;
pub type FrameRx = Receiver<Frame>;

/// The capture channel's depth.
pub const FRAME_QUEUE: usize = 3;

pub trait Capture: Send {
    fn start(&mut self, cfg: CaptureConfig, sink: FrameSink) -> Result<(), CuError>;
    fn retarget(&mut self, target: CaptureTarget) -> Result<(), CuError>;
    fn stop(&mut self);
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Mask {
    pub keep_only: Option<Vec<Rect>>,
    pub black: Vec<Rect>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Jpeg(pub Vec<u8>);

pub trait ChangeGate {
    /// The changed region in px, or None when nothing changed.
    fn check(&mut self, f: &Frame) -> Option<Rect>;
    fn reset(&mut self);
}

pub trait Encoder {
    fn jpeg(&self, f: &Frame, mask: &Mask, max_edge: u32, quality: f32) -> Result<Jpeg, CuError>;
}

// ---- input ----

/// An action with a concrete point in screen points and a target app.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedAction {
    pub action_id: String,
    pub kind: ActionKind,
    pub args: Value,
    pub point: Option<Point>,
    pub app: Option<AppRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PostReport {
    /// OS events actually posted.
    pub events_posted: u32,
}

pub trait Input: Send + Sync {
    /// Checks `latch.armed()` immediately before every single OS event.
    fn post(&self, a: &ResolvedAction, latch: &ControlLatch) -> Result<PostReport, CuError>;
    fn release_all(&self) -> Result<(), CuError>;
    fn pointer(&self) -> Point;
}

// ---- accessibility ----

#[derive(Debug, Clone, PartialEq)]
pub enum AxScope {
    Frontmost,
    App(AppRef),
    Display,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ElementEntry {
    pub id: u32,
    pub role: String,
    pub name: String,
    pub frame: Rect,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ElementTable {
    pub entries: Vec<ElementEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StaleTarget;

/// Maps one to one onto the wire `AX_CHECK` values `match | snapped | mismatch |
/// unavailable`; `skipped` is used for non-pointer actions and never comes from here.
#[derive(Debug, Clone, PartialEq)]
pub enum AxOutcome {
    Match { el: ElementRef },
    Snapped { point: Point, el: ElementRef },
    Mismatch { found: Option<String> },
    Unavailable,
}

impl AxOutcome {
    pub fn wire(&self) -> cu_protocol::AxCheck {
        match self {
            AxOutcome::Match { .. } => cu_protocol::AxCheck::Match,
            AxOutcome::Snapped { .. } => cu_protocol::AxCheck::Snapped,
            AxOutcome::Mismatch { .. } => cu_protocol::AxCheck::Mismatch,
            AxOutcome::Unavailable => cu_protocol::AxCheck::Unavailable,
        }
    }
}

pub trait AxCheck: Send + Sync {
    /// Default cap is 150 elements.
    fn element_table(&self, scope: AxScope, cap: usize) -> Result<ElementTable, CuError>;
    fn check(&self, p: Point, expected: Option<&str>, scope: AxScope, budget: Duration) -> AxOutcome;
    fn recheck(&self, e: &ElementRef) -> Result<(), StaleTarget>;
    fn secure_fields(&self, scope: AxScope) -> Vec<Rect>;
    fn focused_is_secure(&self) -> Option<bool>;
    fn frontmost(&self) -> AppRef;
    fn app_windows(&self, app: &AppRef) -> Vec<Rect>;
    /// Resolves what the model wrote for `open app` (a name, `Name.app`, a path or a
    /// bundle id) to the app's bundle id and display name. Fails with a clear message
    /// when no installed app matches. A platform with no lookup keeps the text as is.
    fn resolve_app(&self, query: &str) -> Result<AppRef, CuError> {
        Ok(AppRef { id: query.to_string(), name: query.to_string() })
    }
}

// ---- overlay and takeover ----

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverlayCountdown {
    pub review_id: String,
    pub remaining_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct OverlayState {
    pub phase: RuntimePhase,
    pub line: String,
    pub highlight: Option<Rect>,
    pub countdown: Option<OverlayCountdown>,
    pub private_app: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OverlayEvent {
    Cancel { review_id: String },
    Proceed { review_id: String },
    HandBack,
    Stop,
}

pub trait Overlay {
    fn show(&self, s: &OverlayState);
    /// The event stream. Called once, when the session starts.
    fn events(&self) -> Receiver<OverlayEvent>;
    fn hide(&self);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TakeoverTrigger {
    Mouse,
    EscapeTwice,
    Hotkey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TakeoverEvent {
    Takeover { cause: TakeoverTrigger, at_ms: u64 },
    Kill { at_ms: u64 },
}

pub trait TakeoverWatch {
    /// The implementation calls `latch.disarm()` inside its tap callback, then sends.
    fn start(&mut self, latch: Arc<ControlLatch>, tx: Sender<TakeoverEvent>) -> Result<(), CuError>;
    fn rearm(&mut self, pointer: Point);
    fn stop(&mut self);
}

// ---- safety gate and judge ----

/// What the provider proposed, before the engine has decided anything.
#[derive(Debug, Clone, PartialEq)]
pub struct ProposedAction {
    pub action_id: String,
    /// The `act` call the line came from; a failure drops the rest of that call.
    pub call_id: String,
    pub kind: ActionKind,
    pub source: ActionSource,
    pub args: Value,
    pub target: Target,
    /// The element name the model expects under the point, for the AX check.
    pub expected: Option<String>,
    pub provider_latency_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GateContext {
    pub mode: SessionMode,
    pub frontmost: AppRef,
    pub ax: cu_protocol::AxCheck,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewSpec {
    pub countdown_ms: u64,
    pub on_timeout: TimeoutChoice,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decision {
    pub verdict: Verdict,
    pub by: DecidedBy,
    pub rule: Option<String>,
    pub reason: Option<String>,
    pub review: Option<ReviewSpec>,
}

impl Decision {
    pub fn allow(by: DecidedBy) -> Self {
        Decision { verdict: Verdict::Allow, by, rule: None, reason: None, review: None }
    }

    pub fn deny(by: DecidedBy, rule: &str, reason: &str) -> Self {
        Decision {
            verdict: Verdict::Deny,
            by,
            rule: Some(rule.to_string()),
            reason: Some(reason.to_string()),
            review: None,
        }
    }

    pub fn confirm(by: DecidedBy, rule: &str, reason: &str, review: ReviewSpec) -> Self {
        Decision {
            verdict: Verdict::Confirm,
            by,
            rule: Some(rule.to_string()),
            reason: Some(reason.to_string()),
            review: Some(review),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JudgeQuestion {
    pub action_id: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum JudgeAnswer {
    Yes { p: f64 },
    No { p: f64 },
    Unknown { why: String },
}

#[derive(Debug, Clone, PartialEq)]
pub enum GateStep {
    Final(Decision),
    /// Ask the judge; `on_unknown` applies when it cannot answer in time.
    AskJudge(JudgeQuestion, Decision),
}

pub trait SafetyGate {
    fn decide(&self, a: &ProposedAction, ctx: &GateContext) -> GateStep;
}

#[allow(async_fn_in_trait)]
pub trait Judge {
    async fn ask(&self, q: JudgeQuestion, timeout: Duration) -> JudgeAnswer;
}

/// How the engine, which runs on one thread, reaches a judge: a blocking call.
/// Providers wrap their `Judge` in one of these.
pub trait BlockingJudge {
    fn ask(&self, q: &JudgeQuestion, timeout: Duration) -> JudgeAnswer;
}

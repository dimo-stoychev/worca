//! WebSocket frames: the envelope, the payload of every frame type, and the
//! text codec. Every payload is strict (`deny_unknown_fields`), like the JS validators.

use crate::check::{self, from_value, join, present, required_nullable, Check, MAX_SAFE};
use crate::enums::*;
use crate::error::ProtocolError;
use crate::{CU_PROTOCOL_VERSION, MAX_FRAME_BYTES};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};

pub const RUNTIME_FRAMES: &[&str] = &[
    "hello", "phase", "action.proposed", "action.decision", "action.done", "review.request",
    "takeover", "say", "usage", "log", "error", "result", "pong",
];
pub const WORCA_FRAMES: &[&str] = &["review.reply", "steer", "takeover.request", "handback", "stop", "ping"];

const RUNTIME_TO_WORCA: &str = "runtime->worca";
const WORCA_TO_RUNTIME: &str = "worca->runtime";

/// The wire envelope: `{ v, type, sid, seq, ts, data }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub v: u64,
    #[serde(rename = "type")]
    pub type_: String,
    pub sid: String,
    pub seq: u64,
    pub ts: u64,
    pub data: Value,
}

impl Envelope {
    fn check(&self) -> Check {
        if self.v != CU_PROTOCOL_VERSION {
            return Err(ProtocolError::invalid("frame.v", format!("must be {CU_PROTOCOL_VERSION}")));
        }
        check::text("frame.sid", &self.sid, 1, 200)?;
        check::int("frame.seq", self.seq, 1, MAX_SAFE)?;
        check::int("frame.ts", self.ts, 0, MAX_SAFE)
    }
}

/// A payload that checks the rules serde types cannot express.
trait Validate {
    fn validate(&self, p: &str) -> Check;
}

fn payload<T: DeserializeOwned + Validate>(data: &Value) -> Result<T, ProtocolError> {
    let t: T = from_value("data", data)?;
    t.validate("data")?;
    Ok(t)
}

fn to_data<T: Serialize>(t: &T) -> Value {
    serde_json::to_value(t).expect("payloads serialize to JSON")
}

fn safe(p: &str, k: &str, v: u64) -> Check {
    check::int(&join(p, k), v, 0, MAX_SAFE)
}

// ---- shared shapes ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuntimeName {
    pub name: String,
    pub version: String,
    pub language: String,
}

impl RuntimeName {
    pub(crate) fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "name"), &self.name, 1, 100)?;
        check::text(&join(p, "version"), &self.version, 1, 100)?;
        check::text(&join(p, "language"), &self.language, 1, 50)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Point {
    pub x: Number,
    pub y: Number,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScreenPoint {
    pub x: Number,
    pub y: Number,
    pub space: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Frame {
    pub x: Number,
    pub y: Number,
    pub w: Number,
    pub h: Number,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ElementRef {
    pub role: String,
    pub name: String,
    pub frame: Frame,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    #[serde(deserialize_with = "required_nullable")]
    pub app: Option<AppRef>,
    #[serde(deserialize_with = "required_nullable")]
    pub point: Option<ScreenPoint>,
    #[serde(deserialize_with = "required_nullable")]
    pub element: Option<ElementRef>,
}

impl Target {
    fn validate(&self, p: &str) -> Check {
        if let Some(a) = &self.app {
            let ap = join(p, "app");
            check::text(&join(&ap, "id"), &a.id, 1, 256)?;
            check::text(&join(&ap, "name"), &a.name, 1, 256)?;
        }
        if let Some(pt) = &self.point {
            check::lit(&join(&join(p, "point"), "space"), &pt.space, "screen-points")?;
        }
        if let Some(e) = &self.element {
            let ep = join(p, "element");
            check::text(&join(&ep, "role"), &e.role, 1, 64)?;
            check::text(&join(&ep, "name"), &e.name, 0, 200)?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ErrorObj {
    pub kind: ErrorKind,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActionCounts {
    pub proposed: u64,
    pub allowed: u64,
    pub confirmed: u64,
    pub denied: u64,
    pub done: u64,
    pub failed: u64,
}

impl ActionCounts {
    pub(crate) fn validate(&self, p: &str) -> Check {
        for (k, v) in [
            ("proposed", self.proposed), ("allowed", self.allowed), ("confirmed", self.confirmed),
            ("denied", self.denied), ("done", self.done), ("failed", self.failed),
        ] {
            safe(p, k, v)?;
        }
        Ok(())
    }
}

/// The end-of-session result; also the body of the REST result and the `result` frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionResult {
    pub status: EndStatus,
    pub summary: String,
    pub actions: ActionCounts,
}

impl SessionResult {
    pub(crate) fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "summary"), &self.summary, 0, 4000)?;
        self.actions.validate(&join(p, "actions"))
    }
}

// ---- action args (checked per kind) ----

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClickArgs {
    #[allow(dead_code)]
    button: ButtonKind,
    count: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoArgs {}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DragArgs {
    #[allow(dead_code)]
    to: Point,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ScrollArgs {
    #[allow(dead_code)]
    dx: Number,
    #[allow(dead_code)]
    dy: Number,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TypeArgs {
    length: u64,
    #[serde(default, deserialize_with = "present")]
    text: Option<String>,
    #[serde(default, deserialize_with = "present")]
    redacted: Option<bool>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenAppArgs {
    #[serde(default, deserialize_with = "present", rename = "bundleId")]
    bundle_id: Option<String>,
    #[serde(default, deserialize_with = "present")]
    name: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyArgs {
    combo: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenUrlArgs {
    url: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WaitArgs {
    ms: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DoneArgs {
    summary: String,
}

fn validate_args(kind: ActionKind, args: &Value, p: &str) -> Check {
    match kind {
        ActionKind::Click => {
            let a: ClickArgs = from_value(p, args)?;
            check::int(&join(p, "count"), a.count, 1, 3)
        }
        ActionKind::Move => from_value::<NoArgs>(p, args).map(|_| ()),
        ActionKind::Drag => from_value::<DragArgs>(p, args).map(|_| ()),
        ActionKind::Scroll => from_value::<ScrollArgs>(p, args).map(|_| ()),
        ActionKind::Type => {
            let a: TypeArgs = from_value(p, args)?;
            safe(p, "length", a.length)?;
            if let Some(t) = &a.text {
                check::text(&join(p, "text"), t, 0, 2000)?;
            }
            match a.redacted {
                Some(false) => Err(ProtocolError::invalid(join(p, "redacted"), "must be true")),
                Some(true) if a.text.is_some() => {
                    Err(ProtocolError::invalid(p, "must not carry text when redacted is true"))
                }
                _ => Ok(()),
            }
        }
        ActionKind::OpenApp => {
            let a: OpenAppArgs = from_value(p, args)?;
            for (k, v) in [("bundleId", &a.bundle_id), ("name", &a.name)] {
                if let Some(s) = v {
                    check::text(&join(p, k), s, 1, 256)?;
                }
            }
            if a.bundle_id.is_none() && a.name.is_none() {
                return Err(ProtocolError::invalid(p, "needs bundleId or name"));
            }
            Ok(())
        }
        ActionKind::Key => {
            let a: KeyArgs = from_value(p, args)?;
            check::text(&join(p, "combo"), &a.combo, 1, 64)
        }
        ActionKind::OpenUrl => {
            let a: OpenUrlArgs = from_value(p, args)?;
            check::text(&join(p, "url"), &a.url, 1, 2048)
        }
        ActionKind::Wait => {
            let a: WaitArgs = from_value(p, args)?;
            check::int(&join(p, "ms"), a.ms, 0, 60000)
        }
        ActionKind::Done => {
            let a: DoneArgs = from_value(p, args)?;
            check::text(&join(p, "summary"), &a.summary, 0, 2000)
        }
    }
}

// ---- runtime -> worca payloads ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Hello {
    pub api_version: u64,
    pub runtime: RuntimeName,
    pub platform: Platform,
    pub capabilities: Vec<Capability>,
}
impl Validate for Hello {
    fn validate(&self, p: &str) -> Check {
        check::int(&join(p, "apiVersion"), self.api_version, 1, MAX_SAFE)?;
        self.runtime.validate(&join(p, "runtime"))?;
        check::list_len(&join(p, "capabilities"), self.capabilities.len(), 50)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhaseChange {
    pub phase: RuntimePhase,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}
impl Validate for PhaseChange {
    fn validate(&self, p: &str) -> Check {
        match &self.reason {
            Some(r) => check::text(&join(p, "reason"), r, 0, 500),
            None => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionProposed {
    pub action_id: String,
    pub kind: ActionKind,
    pub source: ActionSource,
    pub args: Value,
    pub target: Target,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub provider_latency_ms: Option<u64>,
}
impl Validate for ActionProposed {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "actionId"), &self.action_id, 1, 100)?;
        if !self.args.is_object() {
            return Err(ProtocolError::invalid(join(p, "args"), "must be an object"));
        }
        self.target.validate(&join(p, "target"))?;
        if let Some(ms) = self.provider_latency_ms {
            safe(p, "providerLatencyMs", ms)?;
        }
        validate_args(self.kind, &self.args, &join(p, "args"))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionDecision {
    pub action_id: String,
    pub verdict: Verdict,
    pub by: DecidedBy,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub rule: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}
impl Validate for ActionDecision {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "actionId"), &self.action_id, 1, 100)?;
        if let Some(r) = &self.rule {
            check::text(&join(p, "rule"), r, 0, 120)?;
        }
        match &self.reason {
            Some(r) => check::text(&join(p, "reason"), r, 0, 500),
            None => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionDone {
    pub action_id: String,
    pub ok: bool,
    pub ax_check: AxCheck,
    pub duration_ms: u64,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub error: Option<ErrorObj>,
}
impl Validate for ActionDone {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "actionId"), &self.action_id, 1, 100)?;
        safe(p, "durationMs", self.duration_ms)?;
        match &self.error {
            Some(e) => check::text(&join(&join(p, "error"), "message"), &e.message, 0, 500),
            None => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ReviewRequest {
    pub review_id: String,
    pub action_id: String,
    pub reason: String,
    pub countdown_ms: u64,
    pub on_timeout: TimeoutChoice,
}
impl Validate for ReviewRequest {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "reviewId"), &self.review_id, 1, 100)?;
        check::text(&join(p, "actionId"), &self.action_id, 1, 100)?;
        check::text(&join(p, "reason"), &self.reason, 0, 500)?;
        check::int(&join(p, "countdownMs"), self.countdown_ms, 0, 30000)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Takeover {
    pub cause: TakeoverCause,
    pub at: u64,
}
impl Validate for Takeover {
    fn validate(&self, p: &str) -> Check {
        safe(p, "at", self.at)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Say {
    pub text: String,
    pub role: SayRole,
}
impl Validate for Say {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "text"), &self.text, 0, 2000)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TokenCounts {
    pub input_text_tokens: u64,
    pub input_audio_tokens: u64,
    pub input_image_tokens: u64,
    pub output_text_tokens: u64,
    pub output_audio_tokens: u64,
    pub frames_sent: u64,
    pub audio_seconds: Number,
    pub session_seconds: Number,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct JudgeUsage {
    pub model: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub calls: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Usage {
    pub provider: RealtimeProvider,
    pub model: String,
    pub cumulative: TokenCounts,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub judge: Option<JudgeUsage>,
}
impl Validate for Usage {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "model"), &self.model, 1, 200)?;
        let c = join(p, "cumulative");
        let t = &self.cumulative;
        for (k, v) in [
            ("inputTextTokens", t.input_text_tokens), ("inputAudioTokens", t.input_audio_tokens),
            ("inputImageTokens", t.input_image_tokens), ("outputTextTokens", t.output_text_tokens),
            ("outputAudioTokens", t.output_audio_tokens), ("framesSent", t.frames_sent),
        ] {
            safe(&c, k, v)?;
        }
        check::nonneg(&join(&c, "audioSeconds"), &t.audio_seconds)?;
        check::nonneg(&join(&c, "sessionSeconds"), &t.session_seconds)?;
        if let Some(j) = &self.judge {
            let jp = join(p, "judge");
            check::text(&join(&jp, "model"), &j.model, 1, 200)?;
            for (k, v) in [("inputTokens", j.input_tokens), ("outputTokens", j.output_tokens), ("calls", j.calls)] {
                safe(&jp, k, v)?;
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LogLine {
    pub level: LogLevel,
    pub message: String,
}
impl Validate for LogLine {
    fn validate(&self, p: &str) -> Check {
        let mp = join(p, "message");
        check::text(&mp, &self.message, 0, 2000)?;
        check::no_token(&mp, &self.message)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ErrorFrame {
    pub kind: ErrorKind,
    pub message: String,
    pub fatal: bool,
}
impl Validate for ErrorFrame {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "message"), &self.message, 0, 500)
    }
}

impl Validate for SessionResult {
    fn validate(&self, p: &str) -> Check {
        SessionResult::validate(self, p)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Nonce {
    pub nonce: String,
}
impl Validate for Nonce {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "nonce"), &self.nonce, 1, 100)
    }
}

// ---- worca -> runtime payloads ----

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ReviewReply {
    pub review_id: String,
    pub decision: ReviewDecision,
}
impl Validate for ReviewReply {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "reviewId"), &self.review_id, 1, 100)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Steer {
    pub text: String,
}
impl Validate for Steer {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "text"), &self.text, 1, 2000)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TakeoverRequest {}
impl Validate for TakeoverRequest {
    fn validate(&self, _p: &str) -> Check {
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Handback {
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}
impl Validate for Handback {
    fn validate(&self, p: &str) -> Check {
        match &self.note {
            Some(n) => check::text(&join(p, "note"), n, 0, 500),
            None => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Stop {
    pub reason: String,
}
impl Validate for Stop {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "reason"), &self.reason, 0, 200)
    }
}

// ---- frames ----

#[derive(Debug, Clone, PartialEq)]
pub enum RuntimeBody {
    Hello(Hello),
    Phase(PhaseChange),
    ActionProposed(ActionProposed),
    ActionDecision(ActionDecision),
    ActionDone(ActionDone),
    ReviewRequest(ReviewRequest),
    Takeover(Takeover),
    Say(Say),
    Usage(Usage),
    Log(LogLine),
    Error(ErrorFrame),
    Result(SessionResult),
    Pong(Nonce),
}

impl RuntimeBody {
    pub fn type_name(&self) -> &'static str {
        match self {
            RuntimeBody::Hello(_) => "hello",
            RuntimeBody::Phase(_) => "phase",
            RuntimeBody::ActionProposed(_) => "action.proposed",
            RuntimeBody::ActionDecision(_) => "action.decision",
            RuntimeBody::ActionDone(_) => "action.done",
            RuntimeBody::ReviewRequest(_) => "review.request",
            RuntimeBody::Takeover(_) => "takeover",
            RuntimeBody::Say(_) => "say",
            RuntimeBody::Usage(_) => "usage",
            RuntimeBody::Log(_) => "log",
            RuntimeBody::Error(_) => "error",
            RuntimeBody::Result(_) => "result",
            RuntimeBody::Pong(_) => "pong",
        }
    }

    fn data(&self) -> Value {
        match self {
            RuntimeBody::Hello(b) => to_data(b),
            RuntimeBody::Phase(b) => to_data(b),
            RuntimeBody::ActionProposed(b) => to_data(b),
            RuntimeBody::ActionDecision(b) => to_data(b),
            RuntimeBody::ActionDone(b) => to_data(b),
            RuntimeBody::ReviewRequest(b) => to_data(b),
            RuntimeBody::Takeover(b) => to_data(b),
            RuntimeBody::Say(b) => to_data(b),
            RuntimeBody::Usage(b) => to_data(b),
            RuntimeBody::Log(b) => to_data(b),
            RuntimeBody::Error(b) => to_data(b),
            RuntimeBody::Result(b) => to_data(b),
            RuntimeBody::Pong(b) => to_data(b),
        }
    }

    fn validate(&self) -> Check {
        match self {
            RuntimeBody::Hello(b) => b.validate("data"),
            RuntimeBody::Phase(b) => b.validate("data"),
            RuntimeBody::ActionProposed(b) => b.validate("data"),
            RuntimeBody::ActionDecision(b) => b.validate("data"),
            RuntimeBody::ActionDone(b) => b.validate("data"),
            RuntimeBody::ReviewRequest(b) => b.validate("data"),
            RuntimeBody::Takeover(b) => b.validate("data"),
            RuntimeBody::Say(b) => b.validate("data"),
            RuntimeBody::Usage(b) => b.validate("data"),
            RuntimeBody::Log(b) => b.validate("data"),
            RuntimeBody::Error(b) => b.validate("data"),
            RuntimeBody::Result(b) => Validate::validate(b, "data"),
            RuntimeBody::Pong(b) => b.validate("data"),
        }
    }

    fn parse(type_: &str, data: &Value) -> Result<RuntimeBody, ProtocolError> {
        Ok(match type_ {
            "hello" => RuntimeBody::Hello(payload(data)?),
            "phase" => RuntimeBody::Phase(payload(data)?),
            "action.proposed" => RuntimeBody::ActionProposed(payload(data)?),
            "action.decision" => RuntimeBody::ActionDecision(payload(data)?),
            "action.done" => RuntimeBody::ActionDone(payload(data)?),
            "review.request" => RuntimeBody::ReviewRequest(payload(data)?),
            "takeover" => RuntimeBody::Takeover(payload(data)?),
            "say" => RuntimeBody::Say(payload(data)?),
            "usage" => RuntimeBody::Usage(payload(data)?),
            "log" => RuntimeBody::Log(payload(data)?),
            "error" => RuntimeBody::Error(payload(data)?),
            "result" => RuntimeBody::Result(payload(data)?),
            "pong" => RuntimeBody::Pong(payload(data)?),
            other => return Err(unknown_type(other, RUNTIME_TO_WORCA)),
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum WorcaBody {
    ReviewReply(ReviewReply),
    Steer(Steer),
    TakeoverRequest(TakeoverRequest),
    Handback(Handback),
    Stop(Stop),
    Ping(Nonce),
}

impl WorcaBody {
    pub fn type_name(&self) -> &'static str {
        match self {
            WorcaBody::ReviewReply(_) => "review.reply",
            WorcaBody::Steer(_) => "steer",
            WorcaBody::TakeoverRequest(_) => "takeover.request",
            WorcaBody::Handback(_) => "handback",
            WorcaBody::Stop(_) => "stop",
            WorcaBody::Ping(_) => "ping",
        }
    }

    fn data(&self) -> Value {
        match self {
            WorcaBody::ReviewReply(b) => to_data(b),
            WorcaBody::Steer(b) => to_data(b),
            WorcaBody::TakeoverRequest(b) => to_data(b),
            WorcaBody::Handback(b) => to_data(b),
            WorcaBody::Stop(b) => to_data(b),
            WorcaBody::Ping(b) => to_data(b),
        }
    }

    fn validate(&self) -> Check {
        match self {
            WorcaBody::ReviewReply(b) => b.validate("data"),
            WorcaBody::Steer(b) => b.validate("data"),
            WorcaBody::TakeoverRequest(b) => b.validate("data"),
            WorcaBody::Handback(b) => b.validate("data"),
            WorcaBody::Stop(b) => b.validate("data"),
            WorcaBody::Ping(b) => b.validate("data"),
        }
    }

    fn parse(type_: &str, data: &Value) -> Result<WorcaBody, ProtocolError> {
        Ok(match type_ {
            "review.reply" => WorcaBody::ReviewReply(payload(data)?),
            "steer" => WorcaBody::Steer(payload(data)?),
            "takeover.request" => WorcaBody::TakeoverRequest(payload(data)?),
            "handback" => WorcaBody::Handback(payload(data)?),
            "stop" => WorcaBody::Stop(payload(data)?),
            "ping" => WorcaBody::Ping(payload(data)?),
            other => return Err(unknown_type(other, WORCA_TO_RUNTIME)),
        })
    }
}

fn unknown_type(type_: &str, direction: &str) -> ProtocolError {
    ProtocolError::invalid("type", format!("unknown frame type {type_:?} for {direction}"))
}

/// A frame the runtime sends to worca.
#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeFrame {
    pub sid: String,
    pub seq: u64,
    pub ts: u64,
    pub body: RuntimeBody,
}

/// A frame worca sends to the runtime.
#[derive(Debug, Clone, PartialEq)]
pub struct WorcaFrame {
    pub sid: String,
    pub seq: u64,
    pub ts: u64,
    pub body: WorcaBody,
}

impl RuntimeFrame {
    pub fn to_envelope(&self) -> Envelope {
        Envelope {
            v: CU_PROTOCOL_VERSION,
            type_: self.body.type_name().to_string(),
            sid: self.sid.clone(),
            seq: self.seq,
            ts: self.ts,
            data: self.body.data(),
        }
    }
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self.to_envelope()).expect("envelope serializes")
    }
}

impl WorcaFrame {
    pub fn to_envelope(&self) -> Envelope {
        Envelope {
            v: CU_PROTOCOL_VERSION,
            type_: self.body.type_name().to_string(),
            sid: self.sid.clone(),
            seq: self.seq,
            ts: self.ts,
            data: self.body.data(),
        }
    }
    pub fn to_value(&self) -> Value {
        serde_json::to_value(self.to_envelope()).expect("envelope serializes")
    }
}

/// Either direction, for code that handles the fixture corpus generically.
#[derive(Debug, Clone, PartialEq)]
pub enum AnyFrame {
    Runtime(RuntimeFrame),
    Worca(WorcaFrame),
}

impl AnyFrame {
    pub fn to_value(&self) -> Value {
        match self {
            AnyFrame::Runtime(f) => f.to_value(),
            AnyFrame::Worca(f) => f.to_value(),
        }
    }
}

fn envelope_of(direction: &str, value: &Value) -> Result<Envelope, ProtocolError> {
    let table: &[&str] = match direction {
        RUNTIME_TO_WORCA => RUNTIME_FRAMES,
        WORCA_TO_RUNTIME => WORCA_FRAMES,
        other => return Err(ProtocolError::invalid("direction", format!("unknown direction {other:?}"))),
    };
    let obj = value
        .as_object()
        .ok_or_else(|| ProtocolError::invalid("frame", "must be an object"))?;
    let type_ = obj.get("type").and_then(Value::as_str).unwrap_or("");
    if !table.contains(&type_) {
        return Err(unknown_type(type_, direction));
    }
    let env: Envelope = from_value("frame", value)?;
    env.check()?;
    Ok(env)
}

/// Parse and validate one frame from a JSON value.
pub fn parse_frame_value(direction: &str, value: &Value) -> Result<AnyFrame, ProtocolError> {
    let env = envelope_of(direction, value)?;
    Ok(if direction == RUNTIME_TO_WORCA {
        AnyFrame::Runtime(RuntimeFrame {
            body: RuntimeBody::parse(&env.type_, &env.data)?,
            sid: env.sid,
            seq: env.seq,
            ts: env.ts,
        })
    } else {
        AnyFrame::Worca(WorcaFrame {
            body: WorcaBody::parse(&env.type_, &env.data)?,
            sid: env.sid,
            seq: env.seq,
            ts: env.ts,
        })
    })
}

fn parse_text(text: &str) -> Result<Value, ProtocolError> {
    if text.len() > MAX_FRAME_BYTES {
        return Err(ProtocolError::TooLarge { bytes: text.len() });
    }
    serde_json::from_str(text).map_err(|e| ProtocolError::NotJson(e.to_string()))
}

fn serialize(env: Envelope) -> Result<String, ProtocolError> {
    let text = serde_json::to_string(&env).expect("envelope serializes");
    if text.len() > MAX_FRAME_BYTES {
        return Err(ProtocolError::TooLarge { bytes: text.len() });
    }
    Ok(text)
}

/// Parse one received text frame that the runtime sent.
pub fn decode_runtime(text: &str) -> Result<RuntimeFrame, ProtocolError> {
    match parse_frame_value(RUNTIME_TO_WORCA, &parse_text(text)?)? {
        AnyFrame::Runtime(f) => Ok(f),
        AnyFrame::Worca(_) => unreachable!("direction fixes the variant"),
    }
}

/// Parse one received text frame that worca sent.
pub fn decode_worca(text: &str) -> Result<WorcaFrame, ProtocolError> {
    match parse_frame_value(WORCA_TO_RUNTIME, &parse_text(text)?)? {
        AnyFrame::Worca(f) => Ok(f),
        AnyFrame::Runtime(_) => unreachable!("direction fixes the variant"),
    }
}

/// Serialize a runtime frame; fails when invalid or above `MAX_FRAME_BYTES`.
pub fn encode(frame: &RuntimeFrame) -> Result<String, ProtocolError> {
    let env = frame.to_envelope();
    env.check()?;
    frame.body.validate()?;
    serialize(env)
}

/// Serialize a worca frame; fails when invalid or above `MAX_FRAME_BYTES`.
pub fn encode_worca(frame: &WorcaFrame) -> Result<String, ProtocolError> {
    let env = frame.to_envelope();
    env.check()?;
    frame.body.validate()?;
    serialize(env)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pong(seq: u64) -> RuntimeFrame {
        RuntimeFrame { sid: "s".into(), seq, ts: 1, body: RuntimeBody::Pong(Nonce { nonce: "n".into() }) }
    }

    #[test]
    fn encode_rejects_frames_above_the_size_limit() {
        let big = RuntimeFrame {
            sid: "s".into(),
            seq: 1,
            ts: 1,
            body: RuntimeBody::Log(LogLine { level: LogLevel::Info, message: "x".repeat(2000) }),
        };
        assert!(encode(&big).is_ok());
        let mut e = pong(1).to_envelope();
        e.sid = "s".repeat(200);
        e.data = serde_json::json!({ "nonce": "n".repeat(MAX_FRAME_BYTES) });
        assert!(matches!(serialize(e), Err(ProtocolError::TooLarge { .. })));
        assert!(matches!(decode_runtime(&"x".repeat(MAX_FRAME_BYTES + 1)), Err(ProtocolError::TooLarge { .. })));
    }

    #[test]
    fn encode_rejects_an_invalid_frame() {
        assert_eq!(encode(&pong(0)).unwrap_err().field(), Some("frame.seq"));
    }

    #[test]
    fn a_non_json_text_is_a_protocol_error() {
        assert!(matches!(decode_worca("{nope"), Err(ProtocolError::NotJson(_))));
    }
}

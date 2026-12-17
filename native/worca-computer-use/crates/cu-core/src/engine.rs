//! The session engine: the phase machine and the action executor.
//!
//! It is a deterministic state machine on one thread. Everything that happens
//! reaches it as an `EngineEvent` (or through the takeover and overlay channels it
//! owns) with the current time in ms, and everything it says comes out as
//! `RuntimeFrame`s from `drain()`. The server task owns the sockets and the clock.
//! Nothing on this path goes through worca.
//!
//! Invariants:
//! - every `action.proposed` gets exactly one `action.decision`;
//! - an `action.done` is sent only for an action whose final verdict was allowed;
//! - actions run one at a time, in the order they were parsed, and only in `running`;
//! - a failed or denied action drops the rest of its `act` call.

use crate::geometry::Point;
use crate::latch::ControlLatch;
use crate::seams::*;
use cu_protocol as p;
use cu_protocol::{
    ActionKind, DecidedBy, EndStatus, ErrorKind, FrameWriter, RuntimeBody, RuntimeFrame,
    RuntimePhase, SessionMode, TimeoutChoice, Verdict,
};
use std::collections::VecDeque;
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How long the AX check may take before it reports `unavailable`.
pub const AX_BUDGET: Duration = Duration::from_millis(60);
/// How long the engine waits for a judge before the gate's `on_unknown` applies.
pub const JUDGE_TIMEOUT: Duration = crate::gate::JUDGE_TIMEOUT;
/// After a review answer or a hand-back the person's mouse is still on the
/// worca page (clicking Approve or Hand back), so mouse input is not a takeover
/// for this long. Esc twice, the hotkey and kill are never delayed.
pub const MOUSE_GRACE_MS: u64 = 1500;

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub sid: String,
    pub mode: SessionMode,
    /// Posted actions allowed before the session ends `failed`.
    pub max_actions: u64,
    /// Session length in ms before it ends `timeout`.
    pub max_duration_ms: u64,
}

pub struct EngineDeps {
    pub input: Arc<dyn Input>,
    pub ax: Arc<dyn AxCheck>,
    pub gate: Box<dyn SafetyGate>,
    pub judge: Option<Box<dyn BlockingJudge>>,
    /// Required in attended mode, ignored in unattended mode.
    pub overlay: Option<Box<dyn Overlay>>,
    /// Required in attended mode, ignored in unattended mode.
    pub takeover: Option<Box<dyn TakeoverWatch>>,
}

/// What worca, the provider and the clock tell the engine.
#[derive(Debug, Clone, PartialEq)]
pub enum EngineEvent {
    /// The provider is connected, the first frame is sent and permissions are ok.
    Ready,
    /// The action lines of one `act` call, in the order they were parsed.
    Proposals(Vec<ProposedAction>),
    ReviewReply { review_id: String, decision: p::ReviewDecision },
    Steer { text: String },
    TakeoverRequest,
    Handback,
    Stop { reason: String },
    Ping { nonce: String },
    Tick,
}

struct PendingReview {
    review_id: String,
    action: ProposedAction,
    resolved: ResolvedAction,
    element: Option<p::ElementRef>,
    ax: p::AxCheck,
    gate: Decision,
    deadline_ms: u64,
    on_timeout: TimeoutChoice,
}

pub struct Engine {
    cfg: EngineConfig,
    input: Arc<dyn Input>,
    ax: Arc<dyn AxCheck>,
    gate: Box<dyn SafetyGate>,
    judge: Option<Box<dyn BlockingJudge>>,
    overlay: Option<Box<dyn Overlay>>,
    takeover: Option<Box<dyn TakeoverWatch>>,
    tk_rx: Option<Receiver<TakeoverEvent>>,
    ov_rx: Option<Receiver<OverlayEvent>>,
    latch: Arc<ControlLatch>,
    phase: RuntimePhase,
    writer: FrameWriter,
    out: Vec<RuntimeFrame>,
    queue: VecDeque<ProposedAction>,
    pending: Option<PendingReview>,
    counts: p::ActionCounts,
    posted: u64,
    review_seq: u64,
    start_ms: u64,
    notices: Vec<String>,
    result: Option<p::SessionResult>,
    mouse_grace_ms: u64,
    mouse_grace_until: u64,
}

fn point_of(t: &p::Target) -> Option<Point> {
    let pt = t.point.as_ref()?;
    Some(Point::new(pt.x.as_f64()?, pt.y.as_f64()?))
}

fn is_pointer_kind(k: ActionKind) -> bool {
    matches!(k, ActionKind::Click | ActionKind::Move | ActionKind::Drag | ActionKind::Scroll)
}

impl Engine {
    /// Builds the engine and emits `phase: starting`. Attended mode refuses to
    /// start without the takeover watch and the overlay; unattended mode starts
    /// without them and ignores them when given.
    pub fn new(cfg: EngineConfig, deps: EngineDeps, now_ms: u64) -> Result<Engine, CuError> {
        let EngineDeps { input, ax, gate, judge, overlay, takeover } = deps;
        let attended = cfg.mode == SessionMode::Attended;
        if attended && (overlay.is_none() || takeover.is_none()) {
            // The overlay may already be on screen: a refused engine must not leave it there.
            if let Some(o) = overlay.as_ref() {
                o.hide();
            }
            return Err(CuError::new(
                ErrorKind::Policy,
                "attended mode needs the takeover watch and the overlay",
            ));
        }
        let (overlay, takeover) = if attended { (overlay, takeover) } else { (None, None) };
        let latch = Arc::new(ControlLatch::new());
        let mut takeover = takeover;
        let mut tk_rx = None;
        if let Some(t) = takeover.as_mut() {
            let (tx, rx) = channel();
            if let Err(e) = t.start(latch.clone(), tx) {
                if let Some(o) = overlay.as_ref() {
                    o.hide();
                }
                return Err(e);
            }
            tk_rx = Some(rx);
        }
        let ov_rx = overlay.as_ref().map(|o| o.events());
        let mut e = Engine {
            cfg,
            input,
            ax,
            gate,
            judge,
            overlay,
            takeover,
            tk_rx,
            ov_rx,
            latch,
            phase: RuntimePhase::Starting,
            writer: FrameWriter::new(),
            out: Vec::new(),
            queue: VecDeque::new(),
            pending: None,
            counts: p::ActionCounts { proposed: 0, allowed: 0, confirmed: 0, denied: 0, done: 0, failed: 0 },
            posted: 0,
            review_seq: 0,
            start_ms: now_ms,
            notices: Vec::new(),
            result: None,
            mouse_grace_ms: MOUSE_GRACE_MS,
            mouse_grace_until: 0,
        };
        e.emit(now_ms, RuntimeBody::Phase(p::PhaseChange { phase: RuntimePhase::Starting, reason: None }));
        e.show_overlay("starting");
        Ok(e)
    }

    /// Sets how long mouse input is ignored after a review answer or a hand-back.
    pub fn set_mouse_grace_ms(&mut self, ms: u64) {
        self.mouse_grace_ms = ms;
    }

    pub fn phase(&self) -> RuntimePhase {
        self.phase
    }

    pub fn latch(&self) -> Arc<ControlLatch> {
        self.latch.clone()
    }

    pub fn result(&self) -> Option<&p::SessionResult> {
        self.result.as_ref()
    }

    /// Actions posted so far; this is what `maxActions` counts.
    pub fn posted(&self) -> u64 {
        self.posted
    }

    /// Actions waiting behind the one being worked on.
    pub fn queued(&self) -> usize {
        self.queue.len()
    }

    /// The frames to send, in `seq` order.
    pub fn drain(&mut self) -> Vec<RuntimeFrame> {
        std::mem::take(&mut self.out)
    }

    /// Lines for the model: which actions did not run, and the person's steers.
    pub fn take_notices(&mut self) -> Vec<String> {
        std::mem::take(&mut self.notices)
    }

    pub fn handle(&mut self, ev: EngineEvent, now_ms: u64) {
        if self.phase == RuntimePhase::Ended {
            return;
        }
        // Takeover and overlay first: a stop outranks whatever else arrived.
        self.poll_sources(now_ms);
        if self.phase != RuntimePhase::Ended {
            self.apply(ev, now_ms);
        }
        self.settle(now_ms);
    }

    pub fn tick(&mut self, now_ms: u64) {
        self.handle(EngineEvent::Tick, now_ms);
    }

    pub fn say(&mut self, text: &str, now_ms: u64) {
        self.emit(now_ms, RuntimeBody::Say(p::Say { text: text.to_string(), role: p::SayRole::Model }));
    }

    pub fn log(&mut self, level: p::LogLevel, message: &str, now_ms: u64) {
        self.emit(now_ms, RuntimeBody::Log(p::LogLine { level, message: message.to_string() }));
    }

    pub fn usage(&mut self, u: p::Usage, now_ms: u64) {
        self.emit(now_ms, RuntimeBody::Usage(u));
    }

    /// An error frame; a fatal one ends the session `failed`.
    pub fn report_error(&mut self, kind: ErrorKind, message: &str, fatal: bool, now_ms: u64) {
        if self.phase == RuntimePhase::Ended {
            return;
        }
        self.emit(
            now_ms,
            RuntimeBody::Error(p::ErrorFrame { kind, message: message.to_string(), fatal }),
        );
        if fatal {
            self.end(EndStatus::Failed, message, now_ms);
        }
    }

    // ---- events ----

    fn apply(&mut self, ev: EngineEvent, now: u64) {
        match ev {
            EngineEvent::Ready => {
                if self.phase == RuntimePhase::Starting {
                    self.set_phase(RuntimePhase::Running, None, now);
                }
            }
            EngineEvent::Proposals(actions) => {
                for a in actions {
                    self.enqueue(a, now);
                }
            }
            EngineEvent::ReviewReply { review_id, decision } => {
                let matches = self.pending.as_ref().map(|r| r.review_id == review_id).unwrap_or(false);
                if matches {
                    self.resolve_review(DecidedBy::Person, decision == p::ReviewDecision::Proceed, now);
                } else {
                    self.log(p::LogLevel::Warn, "review.reply for a review that is not open", now);
                }
            }
            EngineEvent::Steer { text } => {
                self.emit(now, RuntimeBody::Say(p::Say { text: text.clone(), role: p::SayRole::Person }));
                self.notices.push(format!("The person says: {text}"));
            }
            EngineEvent::TakeoverRequest => self.begin_takeover(p::TakeoverCause::Worca, now, now),
            EngineEvent::Handback => self.handback(now),
            EngineEvent::Stop { reason } => {
                let status = if reason == "budget" { EndStatus::Budget } else { EndStatus::Stopped };
                self.end(status, &format!("stopped: {reason}"), now);
            }
            EngineEvent::Ping { nonce } => {
                self.emit(now, RuntimeBody::Pong(p::Nonce { nonce }));
            }
            EngineEvent::Tick => {}
        }
    }

    fn poll_sources(&mut self, now: u64) {
        let mut tk = Vec::new();
        if let Some(rx) = &self.tk_rx {
            while let Ok(ev) = rx.try_recv() {
                tk.push(ev);
            }
        }
        let mut ov = Vec::new();
        if let Some(rx) = &self.ov_rx {
            while let Ok(ev) = rx.try_recv() {
                ov.push(ev);
            }
        }
        for ev in tk {
            match ev {
                TakeoverEvent::Kill { .. } => {
                    self.end(EndStatus::Killed, "killed", now);
                }
                TakeoverEvent::Takeover { cause, at_ms } => {
                    let c = match cause {
                        TakeoverTrigger::Mouse => p::TakeoverCause::Mouse,
                        TakeoverTrigger::EscapeTwice => p::TakeoverCause::EscapeTwice,
                        TakeoverTrigger::Hotkey => p::TakeoverCause::Hotkey,
                    };
                    if cause == TakeoverTrigger::Mouse && self.mouse_is_ignored(at_ms) {
                        self.drop_mouse_takeover();
                    } else {
                        self.begin_takeover(c, at_ms, now);
                    }
                }
            }
        }
        for ev in ov {
            if self.phase == RuntimePhase::Ended {
                return;
            }
            match ev {
                OverlayEvent::Cancel { review_id } => self.overlay_review(review_id, false, now),
                OverlayEvent::Proceed { review_id } => self.overlay_review(review_id, true, now),
                OverlayEvent::HandBack => self.handback(now),
                OverlayEvent::Stop => self.end(EndStatus::Stopped, "stopped from the overlay", now),
            }
        }
    }

    /// While a review is open the agent is not acting, and just after an answer
    /// or a hand-back the pointer is on its way back from the worca page.
    fn mouse_is_ignored(&self, at_ms: u64) -> bool {
        self.pending.is_some() || self.phase == RuntimePhase::Review || at_ms < self.mouse_grace_until
    }

    /// The tap already disarmed the latch and the detector marked itself taken
    /// before the event reached here: undo both so the session carries on.
    fn drop_mouse_takeover(&mut self) {
        if self.phase != RuntimePhase::Running && self.phase != RuntimePhase::Review {
            return;
        }
        // In a review too: the latch must be armed when the review resolves.
        self.latch.arm();
        let pointer = self.input.pointer();
        if let Some(t) = self.takeover.as_mut() {
            t.rearm(pointer);
        }
    }

    fn overlay_review(&mut self, review_id: String, proceed: bool, now: u64) {
        let open = self.pending.as_ref().map(|r| r.review_id == review_id).unwrap_or(false);
        if open {
            self.resolve_review(DecidedBy::Person, proceed, now);
        }
    }

    /// Limits, review timeout, then the queue.
    fn settle(&mut self, now: u64) {
        if self.phase == RuntimePhase::Ended {
            return;
        }
        if self.cfg.max_duration_ms > 0 && now.saturating_sub(self.start_ms) >= self.cfg.max_duration_ms {
            self.end(EndStatus::Timeout, "time limit", now);
            return;
        }
        let expired = self.pending.as_ref().map(|r| now >= r.deadline_ms).unwrap_or(false);
        if expired {
            let proceed = self.pending.as_ref().map(|r| r.on_timeout == TimeoutChoice::Proceed).unwrap_or(false);
            self.resolve_review(DecidedBy::Timeout, proceed, now);
        }
        self.pump(now);
    }

    // ---- the action queue ----

    fn enqueue(&mut self, a: ProposedAction, now: u64) {
        self.emit(
            now,
            RuntimeBody::ActionProposed(p::ActionProposed {
                action_id: a.action_id.clone(),
                kind: a.kind,
                source: a.source,
                args: a.args.clone(),
                target: a.target.clone(),
                provider_latency_ms: a.provider_latency_ms,
            }),
        );
        self.counts.proposed += 1;
        match self.phase {
            RuntimePhase::Starting | RuntimePhase::Running | RuntimePhase::Review => self.queue.push_back(a),
            _ => self.deny_dropped(&a, "dropped", "the session is not accepting actions", now),
        }
    }

    fn pump(&mut self, now: u64) {
        while self.phase == RuntimePhase::Running && self.pending.is_none() {
            let Some(a) = self.queue.pop_front() else { break };
            self.run_action(a, now);
        }
    }

    fn run_action(&mut self, a: ProposedAction, now: u64) {
        if a.kind != ActionKind::Done && self.posted >= self.cfg.max_actions {
            self.emit_decision(&a, Verdict::Deny, DecidedBy::Policy, Some("action-limit"), Some("action limit"), now);
            self.counts.denied += 1;
            self.end(EndStatus::Failed, "action limit", now);
            return;
        }
        let mut point = point_of(&a.target);
        let mut ax = p::AxCheck::Skipped;
        let mut element = a.target.element.clone();
        if is_pointer_kind(a.kind) {
            if let Some(pt) = point {
                let out = self.ax.check(pt, a.expected.as_deref(), AxScope::Frontmost, AX_BUDGET);
                ax = out.wire();
                match out {
                    AxOutcome::Match { el } => element = Some(el),
                    AxOutcome::Snapped { point: sp, el } => {
                        point = Some(sp);
                        element = Some(el);
                    }
                    AxOutcome::Mismatch { .. } | AxOutcome::Unavailable => {}
                }
            }
        }
        let resolved = ResolvedAction {
            action_id: a.action_id.clone(),
            kind: a.kind,
            args: a.args.clone(),
            point,
            app: a.target.app.clone(),
        };
        let ctx = GateContext { mode: self.cfg.mode, frontmost: self.ax.frontmost(), ax };
        let decision = match self.gate.decide(&a, &ctx) {
            GateStep::Final(d) => d,
            GateStep::AskJudge(q, on_unknown) => match self.judge.as_ref() {
                None => on_unknown,
                Some(j) => match j.ask(&q, JUDGE_TIMEOUT) {
                    // The question is "could this be risky": Yes makes it stricter,
                    // No never weakens `on_unknown` (only a person allows).
                    JudgeAnswer::Yes { p } if p >= 0.5 => Decision::confirm(
                        DecidedBy::Judge,
                        "judge-risk",
                        "The judge thinks this is risky.",
                        ReviewSpec { countdown_ms: crate::gate::LONG_COUNTDOWN_MS, on_timeout: TimeoutChoice::Cancel },
                    ),
                    JudgeAnswer::Yes { .. } | JudgeAnswer::No { .. } | JudgeAnswer::Unknown { .. } => on_unknown,
                },
            },
        };
        match decision.verdict {
            Verdict::Deny => {
                self.emit_decision(&a, Verdict::Deny, decision.by, decision.rule.as_deref(), decision.reason.as_deref(), now);
                self.counts.denied += 1;
                self.drop_rest_of_call(&a, now);
            }
            Verdict::Allow => {
                self.emit_decision(&a, Verdict::Allow, decision.by, decision.rule.as_deref(), decision.reason.as_deref(), now);
                self.counts.allowed += 1;
                self.execute(&a, &resolved, element.as_ref(), ax, false, now);
            }
            Verdict::Confirm => {
                let spec = decision
                    .review
                    .clone()
                    .unwrap_or(ReviewSpec { countdown_ms: 0, on_timeout: TimeoutChoice::Cancel });
                self.review_seq += 1;
                let review_id = format!("review-{}", self.review_seq);
                self.set_phase(RuntimePhase::Review, Some("confirm"), now);
                // The gate's decision goes out first; the person's (or the timeout's) is the second and final one.
                self.emit_decision(&a, Verdict::Confirm, decision.by, decision.rule.as_deref(), decision.reason.as_deref(), now);
                self.emit(
                    now,
                    RuntimeBody::ReviewRequest(p::ReviewRequest {
                        review_id: review_id.clone(),
                        action_id: a.action_id.clone(),
                        reason: decision.reason.clone().unwrap_or_default(),
                        countdown_ms: spec.countdown_ms,
                        on_timeout: spec.on_timeout,
                    }),
                );
                if let Some(o) = &self.overlay {
                    o.show(&OverlayState {
                        phase: RuntimePhase::Review,
                        line: decision.reason.clone().unwrap_or_default(),
                        highlight: None,
                        countdown: Some(OverlayCountdown {
                            review_id: review_id.clone(),
                            remaining_ms: spec.countdown_ms,
                            text: decision.reason.clone().unwrap_or_default(),
                        }),
                        private_app: None,
                    });
                }
                self.pending = Some(PendingReview {
                    review_id,
                    action: a,
                    resolved,
                    element,
                    ax,
                    gate: decision,
                    deadline_ms: now.saturating_add(spec.countdown_ms),
                    on_timeout: spec.on_timeout,
                });
            }
        }
    }

    fn resolve_review(&mut self, by: DecidedBy, proceed: bool, now: u64) {
        let Some(r) = self.pending.take() else { return };
        self.start_mouse_grace(now);
        self.set_phase(RuntimePhase::Running, Some("review resolved"), now);
        if proceed {
            self.emit_decision(&r.action, Verdict::Allow, by, r.gate.rule.as_deref(), r.gate.reason.as_deref(), now);
            self.counts.confirmed += 1;
            self.execute(&r.action, &r.resolved, r.element.as_ref(), r.ax, true, now);
        } else {
            self.emit_decision(&r.action, Verdict::Deny, by, Some("review-cancelled"), Some("the review was cancelled"), now);
            self.counts.denied += 1;
            self.drop_rest_of_call(&r.action, now);
        }
    }

    /// Recheck (after a review), post, report. The decision is already sent.
    fn execute(
        &mut self,
        a: &ProposedAction,
        r: &ResolvedAction,
        element: Option<&p::ElementRef>,
        ax: p::AxCheck,
        reviewed: bool,
        now: u64,
    ) {
        let started = Instant::now();
        if a.kind == ActionKind::Done {
            let summary = a.args.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string();
            self.emit_done(a, true, ax, 0, None, now);
            self.counts.done += 1;
            self.end(EndStatus::Done, &summary, now);
            return;
        }
        if reviewed {
            if let Some(el) = element {
                if self.ax.recheck(el).is_err() {
                    let err = p::ErrorObj { kind: ErrorKind::Input, message: "the target changed during the review".into() };
                    self.fail(a, ax, 0, err, now);
                    return;
                }
            }
        }
        match self.input.post(r, &self.latch) {
            Ok(_) => {
                self.posted += 1;
                let ms = started.elapsed().as_millis() as u64;
                self.emit_done(a, true, ax, ms, None, now);
                self.counts.done += 1;
            }
            Err(e) => {
                let ms = started.elapsed().as_millis() as u64;
                let err = p::ErrorObj { kind: e.kind, message: e.message };
                self.fail(a, ax, ms, err, now);
            }
        }
    }

    fn fail(&mut self, a: &ProposedAction, ax: p::AxCheck, ms: u64, err: p::ErrorObj, now: u64) {
        self.emit_done(a, false, ax, ms, Some(err), now);
        self.counts.failed += 1;
        self.drop_rest_of_call(a, now);
    }

    /// Drops the lines of `a`'s call that have not run, and tells the model.
    fn drop_rest_of_call(&mut self, a: &ProposedAction, now: u64) {
        let queue = std::mem::take(&mut self.queue);
        let mut dropped = Vec::new();
        for q in queue {
            if q.call_id == a.call_id {
                dropped.push(q);
            } else {
                self.queue.push_back(q);
            }
        }
        if dropped.is_empty() {
            return;
        }
        let names: Vec<&str> = dropped.iter().map(|d| d.kind.as_str()).collect();
        self.notices.push(format!(
            "Action {} did not complete, so these lines of the same call did not run: {}",
            a.action_id,
            names.join(", ")
        ));
        for d in &dropped {
            self.deny_dropped(d, "dropped-after-failure", "an earlier line of the call did not run", now);
        }
    }

    // ---- takeover, handback, end ----

    fn begin_takeover(&mut self, cause: p::TakeoverCause, at: u64, now: u64) {
        if self.phase != RuntimePhase::Running && self.phase != RuntimePhase::Review {
            return;
        }
        self.latch.disarm();
        if let Some(r) = self.pending.take() {
            self.emit_decision(&r.action, Verdict::Deny, DecidedBy::Person, Some("takeover"), Some("the person took over"), now);
            self.counts.denied += 1;
        }
        let queue = std::mem::take(&mut self.queue);
        for q in &queue {
            self.deny_dropped(q, "takeover", "the person took over", now);
        }
        if let Err(e) = self.input.release_all() {
            self.log(p::LogLevel::Warn, &format!("release_all failed: {e}"), now);
        }
        self.emit(now, RuntimeBody::Takeover(p::Takeover { cause, at }));
        self.set_phase(RuntimePhase::TakenOver, Some("takeover"), now);
    }

    /// Starts the mouse grace and re-arms the watch, whose own detector keeps
    /// the same window.
    fn start_mouse_grace(&mut self, now: u64) {
        self.mouse_grace_until = now.saturating_add(self.mouse_grace_ms);
        let pointer = self.input.pointer();
        if let Some(t) = self.takeover.as_mut() {
            t.rearm(pointer);
        }
    }

    fn handback(&mut self, now: u64) {
        if self.phase != RuntimePhase::TakenOver {
            return;
        }
        self.latch.arm();
        self.start_mouse_grace(now);
        self.set_phase(RuntimePhase::Running, Some("handback"), now);
    }

    fn end(&mut self, status: EndStatus, summary: &str, now: u64) {
        if self.phase == RuntimePhase::Stopping || self.phase == RuntimePhase::Ended {
            return;
        }
        self.latch.disarm();
        if let Some(r) = self.pending.take() {
            self.emit_decision(&r.action, Verdict::Deny, DecidedBy::Policy, Some("ended"), Some("the session ended"), now);
            self.counts.denied += 1;
        }
        let queue = std::mem::take(&mut self.queue);
        for q in &queue {
            self.deny_dropped(q, "ended", "the session ended", now);
        }
        self.set_phase(RuntimePhase::Stopping, Some(summary), now);
        // Why the session ended, before the result, so worca's run log carries it.
        let level = match status {
            EndStatus::Done => p::LogLevel::Info,
            EndStatus::Failed => p::LogLevel::Error,
            _ => p::LogLevel::Warn,
        };
        let shown: String = summary.chars().take(1500).collect();
        self.log(level, &format!("session ended: {}: {shown}", status.as_str()), now);
        if let Err(e) = self.input.release_all() {
            self.log(p::LogLevel::Warn, &format!("release_all failed: {e}"), now);
        }
        if let Some(t) = self.takeover.as_mut() {
            t.stop();
        }
        if let Some(o) = &self.overlay {
            o.hide();
        }
        self.set_phase(RuntimePhase::Ended, Some(summary), now);
        let result = p::SessionResult { status, summary: summary.to_string(), actions: self.counts.clone() };
        self.emit(now, RuntimeBody::Result(result.clone()));
        self.result = Some(result);
    }

    // ---- frames ----

    fn emit(&mut self, now: u64, body: RuntimeBody) {
        let seq = self.writer.next();
        self.out.push(RuntimeFrame { sid: self.cfg.sid.clone(), seq, ts: now, body });
    }

    fn set_phase(&mut self, phase: RuntimePhase, reason: Option<&str>, now: u64) {
        self.phase = phase;
        self.emit(
            now,
            RuntimeBody::Phase(p::PhaseChange { phase, reason: reason.map(|s| s.to_string()) }),
        );
        if phase == RuntimePhase::Ended {
            // The pill is shown in every phase except ended.
            if let Some(o) = &self.overlay {
                o.hide();
            }
        } else {
            self.show_overlay(reason.unwrap_or(""));
        }
    }

    fn show_overlay(&self, line: &str) {
        if let Some(o) = &self.overlay {
            o.show(&OverlayState {
                phase: self.phase,
                line: line.to_string(),
                highlight: None,
                countdown: None,
                private_app: None,
            });
        }
    }

    fn emit_decision(
        &mut self,
        a: &ProposedAction,
        verdict: Verdict,
        by: DecidedBy,
        rule: Option<&str>,
        reason: Option<&str>,
        now: u64,
    ) {
        self.emit(
            now,
            RuntimeBody::ActionDecision(p::ActionDecision {
                action_id: a.action_id.clone(),
                verdict,
                by,
                rule: rule.map(|s| s.to_string()),
                reason: reason.map(|s| s.to_string()),
            }),
        );
    }

    fn deny_dropped(&mut self, a: &ProposedAction, rule: &str, reason: &str, now: u64) {
        self.emit_decision(a, Verdict::Deny, DecidedBy::Policy, Some(rule), Some(reason), now);
        self.counts.denied += 1;
    }

    fn emit_done(
        &mut self,
        a: &ProposedAction,
        ok: bool,
        ax: p::AxCheck,
        duration_ms: u64,
        error: Option<p::ErrorObj>,
        now: u64,
    ) {
        self.emit(
            now,
            RuntimeBody::ActionDone(p::ActionDone {
                action_id: a.action_id.clone(),
                ok,
                ax_check: ax,
                duration_ms,
                error,
            }),
        );
    }
}

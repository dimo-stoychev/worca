//! The safety gate: worca's policy, our floor rules, and a judge that can only
//! make a verdict stricter. The first rule that matches decides; nothing a
//! later step says turns a confirm or a deny into an allow. Only a person does.

use crate::floor::{self, arg_str, FloorInput, FloorVerdict};
use crate::seams::{
    BlockingJudge, Decision, GateContext, GateStep, JudgeAnswer, JudgeQuestion, ProposedAction,
    ReviewSpec, SafetyGate, AxCheck as AxSeam,
};
use cu_protocol::{ActionKind, AppRef, DecidedBy, Policy, TimeoutChoice};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The pause before a send, at least this long.
pub const MIN_PAUSE_MS: u64 = 3000;
/// The countdown for policy reviews, payments and every confirm that cancels.
pub const LONG_COUNTDOWN_MS: u64 = 30_000;
/// How long the risk question may take.
pub const JUDGE_TIMEOUT: Duration = Duration::from_millis(1500);
/// The question the judge answers for every action nothing else decided.
pub const RISK_QUESTION: &str = "Could this action send, delete, pay, or share data, or be hard to undo?";
const RECENT_KEPT: usize = 5;

/// What the gate needs beyond `GateContext`. `Default` is "running, armed, nothing flagged".
#[derive(Debug, Clone, PartialEq)]
pub struct GateExtra {
    /// False when the phase is not `running`.
    pub running: bool,
    /// False when the control latch is disarmed.
    pub armed: bool,
    pub focused_secure: Option<bool>,
    pub off_display: bool,
    pub reflex_out_of_scope: bool,
    pub in_trash: bool,
    /// Extra rule layer from `freefall-gate`; it can only add confirm or deny.
    pub extra_rule: Option<Decision>,
}

impl Default for GateExtra {
    fn default() -> Self {
        GateExtra {
            running: true,
            armed: true,
            focused_secure: None,
            off_display: false,
            reflex_out_of_scope: false,
            in_trash: false,
            extra_rule: None,
        }
    }
}

/// Why the gate decided nothing at all: the action is dropped.
pub const DROPPED_RULE: &str = "not-running";

pub struct PolicyGate {
    policy: Policy,
    judge: Option<Arc<dyn BlockingJudge + Send + Sync>>,
    ax: Option<Arc<dyn AxSeam>>,
    recent: Mutex<VecDeque<String>>,
}

impl PolicyGate {
    pub fn new(policy: Policy, judge: Option<Arc<dyn BlockingJudge + Send + Sync>>) -> Self {
        PolicyGate { policy, judge, ax: None, recent: Mutex::new(VecDeque::new()) }
    }

    /// Lets the gate ask whether the focused field is secure.
    pub fn with_ax(mut self, ax: Arc<dyn AxSeam>) -> Self {
        self.ax = Some(ax);
        self
    }

    /// The last actions this gate decided, newest last; at most 5.
    pub fn recent(&self) -> Vec<String> {
        self.recent.lock().map(|r| r.iter().cloned().collect()).unwrap_or_default()
    }

    /// The whole decision, with the context the seam does not carry.
    /// `None` means nothing was decided and the action is dropped.
    pub fn decide_with(&self, a: &ProposedAction, ctx: &GateContext, x: &GateExtra) -> Option<Decision> {
        if !x.running || !x.armed {
            return None;
        }
        let d = self.run(a, ctx, x);
        self.remember(a);
        Some(d)
    }

    fn remember(&self, a: &ProposedAction) {
        if let Ok(mut r) = self.recent.lock() {
            r.push_back(describe(a));
            while r.len() > RECENT_KEPT {
                r.pop_front();
            }
        }
    }

    fn target_app(&self, a: &ProposedAction, ctx: &GateContext) -> AppRef {
        if a.kind == ActionKind::OpenApp {
            // The session resolved the name to a bundle id: judge that, not the raw text.
            if let Some(app) = &a.target.app {
                return app.clone();
            }
            if let Some(name) = arg_str(&a.args, "app") {
                return AppRef { id: name.to_string(), name: name.to_string() };
            }
        }
        a.target.app.clone().unwrap_or_else(|| ctx.frontmost.clone())
    }

    fn run(&self, a: &ProposedAction, ctx: &GateContext, x: &GateExtra) -> Decision {
        if let Some(d) = self.rules(a, ctx, x) {
            return d;
        }
        // 5. Judge.
        if matches!(a.kind, ActionKind::Click | ActionKind::Key | ActionKind::Type) && !is_press_of_element(a) {
            return self.judge_step(a);
        }
        // 6. Allow.
        default_allow()
    }

    /// Steps 2 to 4: policy deny, floor, policy review. `None` when none of them decided.
    pub fn rules(&self, a: &ProposedAction, ctx: &GateContext, x: &GateExtra) -> Option<Decision> {
        let app = self.target_app(a, ctx);
        let label = label_of(a);
        let role = a
            .target
            .element
            .as_ref()
            .map(|e| e.role.as_str())
            .or_else(|| arg_str(&a.args, "role"));

        // 2. Policy deny.
        if let Some(d) = self.policy_deny(a, &app) {
            return Some(d);
        }

        // 3. Floor rules.
        let in_trash = x.in_trash
            || (app.id == floor::FINDER && label.as_deref().map_or(false, |l| floor::has_phrase(l, "trash")));
        let focused_secure = x.focused_secure.or_else(|| self.ax.as_ref().and_then(|ax| ax.focused_is_secure()));
        let hit = floor::check(&FloorInput {
            kind: a.kind,
            args: &a.args,
            label: label.as_deref(),
            role,
            app_id: &app.id,
            ax: ctx.ax,
            focused_secure,
            off_display: x.off_display,
            reflex_out_of_scope: x.reflex_out_of_scope,
            in_trash,
        });
        let review_hit = self.policy_review(a, &app, label.as_deref());
        if let Some(h) = hit {
            return Some(match h.verdict {
                FloorVerdict::Deny => Decision::deny(DecidedBy::Floor, h.rule, &h.reason),
                FloorVerdict::ConfirmCancel => Decision::confirm(
                    DecidedBy::Floor,
                    h.rule,
                    &h.reason,
                    ReviewSpec { countdown_ms: LONG_COUNTDOWN_MS, on_timeout: TimeoutChoice::Cancel },
                ),
                FloorVerdict::ConfirmProceed => {
                    // A policy review on the same action is stricter: it cancels.
                    if review_hit.is_some() {
                        Decision::confirm(
                            DecidedBy::Floor,
                            h.rule,
                            &h.reason,
                            ReviewSpec { countdown_ms: LONG_COUNTDOWN_MS, on_timeout: TimeoutChoice::Cancel },
                        )
                    } else {
                        Decision::confirm(
                            DecidedBy::Floor,
                            h.rule,
                            &h.reason,
                            ReviewSpec {
                                countdown_ms: self.policy.pause_before_ms.max(MIN_PAUSE_MS),
                                on_timeout: TimeoutChoice::Proceed,
                            },
                        )
                    }
                }
            });
        }
        if let Some(extra) = &x.extra_rule {
            if extra.verdict != cu_protocol::Verdict::Allow {
                return Some(extra.clone());
            }
        }

        // 4. Policy review.
        review_hit
    }

    fn policy_deny(&self, a: &ProposedAction, app: &AppRef) -> Option<Decision> {
        let p = &self.policy;
        let matches = |list: &[String]| {
            list.iter().any(|n| n.eq_ignore_ascii_case(&app.id) || n.eq_ignore_ascii_case(&app.name))
        };
        if matches(&p.deny_apps) {
            return Some(Decision::deny(DecidedBy::Policy, "deny-app", "That app is not allowed."));
        }
        if !p.allow_apps.is_empty() && !matches(&p.allow_apps) {
            return Some(Decision::deny(DecidedBy::Policy, "app-not-allowed", "That app is not on the allowed list."));
        }
        if p.deny_actions.contains(&a.kind) {
            return Some(Decision::deny(DecidedBy::Policy, "deny-action", "That kind of action is not allowed."));
        }
        if let Some(private) = &p.private_app {
            if !private.id.eq_ignore_ascii_case(&app.id) && !private.id.eq_ignore_ascii_case(&app.name) {
                return Some(Decision::deny(
                    DecidedBy::Policy,
                    "outside-private-app",
                    "Private mode: only the private app may be used.",
                ));
            }
        }
        None
    }

    fn policy_review(&self, a: &ProposedAction, app: &AppRef, label: Option<&str>) -> Option<Decision> {
        let p = &self.policy;
        let review = ReviewSpec { countdown_ms: LONG_COUNTDOWN_MS, on_timeout: TimeoutChoice::Cancel };
        if p.review_actions.contains(&a.kind) {
            return Some(Decision::confirm(DecidedBy::Policy, "review-action", "This kind of action needs a review.", review));
        }
        if let Some(list) = &p.review_apps {
            if list.iter().any(|n| n.eq_ignore_ascii_case(&app.id) || n.eq_ignore_ascii_case(&app.name)) {
                return Some(Decision::confirm(DecidedBy::Policy, "review-app", "This app needs a review.", review));
            }
        }
        let line = format!("{} {}", label.unwrap_or(""), describe(a));
        if p.review_words.iter().any(|w| floor::has_phrase(&line, w)) {
            return Some(Decision::confirm(DecidedBy::Policy, "review-word", "The action mentions a word that needs a review.", review));
        }
        None
    }

    fn judge_step(&self, a: &ProposedAction) -> Decision {
        let Some(judge) = &self.judge else {
            let combo = floor::normalize_combo(arg_str(&a.args, "combo").unwrap_or(""));
            if a.kind == ActionKind::Key && combo.split('+').any(|m| m == "cmd") {
                return Decision::confirm(
                    DecidedBy::Policy,
                    "cmd-key-no-judge",
                    "A command key with no judge to check it.",
                    ReviewSpec { countdown_ms: LONG_COUNTDOWN_MS, on_timeout: TimeoutChoice::Cancel },
                );
            }
            return default_allow();
        };
        let recent = self.recent();
        let text = format!("{}\nAction: {}\nRecent: {}", RISK_QUESTION, describe(a), recent.join("; "));
        let q = JudgeQuestion { action_id: a.action_id.clone(), text };
        let cancel = ReviewSpec { countdown_ms: LONG_COUNTDOWN_MS, on_timeout: TimeoutChoice::Cancel };
        match judge.ask(&q, JUDGE_TIMEOUT) {
            JudgeAnswer::Yes { p } if p >= 0.5 => {
                Decision::confirm(DecidedBy::Judge, "judge-risk", "The judge thinks this is risky.", cancel)
            }
            JudgeAnswer::Yes { .. } | JudgeAnswer::No { .. } => default_allow(),
            JudgeAnswer::Unknown { .. } => {
                Decision::confirm(DecidedBy::Timeout, "judge-unknown", "The judge could not say if this is safe.", cancel)
            }
        }
    }
}

impl SafetyGate for PolicyGate {
    /// The engine's path: decides with the default extras. A gate that is not
    /// running never reaches this call; the engine drops the action first.
    fn decide(&self, a: &ProposedAction, ctx: &GateContext) -> GateStep {
        let d = self.decide_with(a, ctx, &GateExtra::default()).unwrap_or_else(|| {
            Decision::deny(DecidedBy::Policy, DROPPED_RULE, "The session is not running.")
        });
        GateStep::Final(d)
    }
}

fn default_allow() -> Decision {
    let mut d = Decision::allow(DecidedBy::Policy);
    d.rule = Some("default".to_string());
    d
}

fn label_of(a: &ProposedAction) -> Option<String> {
    a.target
        .element
        .as_ref()
        .map(|e| e.name.clone())
        .filter(|n| !n.is_empty())
        .or_else(|| a.expected.clone())
        .or_else(|| arg_str(&a.args, "label").map(str::to_string))
}

/// `press @eN`: a click on a numbered element of the table.
fn is_press_of_element(a: &ProposedAction) -> bool {
    a.kind == ActionKind::Click && a.args.get("element").is_some()
}

/// A short line for the judge, the recent list and the review words.
fn describe(a: &ProposedAction) -> String {
    let mut parts = vec![a.kind.as_str().to_string()];
    for k in ["text", "combo", "url", "app", "bundleId", "name", "label"] {
        if let Some(v) = arg_str(&a.args, k) {
            parts.push(v.to_string());
        }
    }
    parts.join(" ")
}

/// The strictness order the invariant is stated in: deny > confirm > allow.
pub fn strictness(v: cu_protocol::Verdict) -> u8 {
    match v {
        cu_protocol::Verdict::Allow => 0,
        cu_protocol::Verdict::Confirm => 1,
        cu_protocol::Verdict::Deny => 2,
    }
}

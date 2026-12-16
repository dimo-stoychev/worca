//! Property test: for random actions and contexts, whatever the judge says, the
//! verdict is never weaker than the verdict of the rules alone (steps 2 to 4).
use cu_core::gate::{strictness, GateExtra, PolicyGate};
use cu_core::seams::*;
use cu_fake_platform::ScriptedJudge;
use cu_protocol::{
    ActionKind, ActionSource, AppRef, AxCheck, Policy, PrivateApp, SessionMode, Target,
};
use serde_json::{json, Value};
use std::sync::Arc;

/// A small deterministic generator, so a failure replays from its seed.
struct Lcg(u64);

impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 33
    }
    fn pick<'a, T>(&mut self, xs: &'a [T]) -> &'a T {
        &xs[(self.next() as usize) % xs.len()]
    }
    fn flip(&mut self) -> bool {
        self.next() % 2 == 0
    }
}

const APPS: &[&str] = &["com.apple.Terminal", "com.apple.finder", "com.tinyspeck.slackmacgap", "Safari", "Notes"];
const LABELS: &[&str] = &["Send", "Delete forever", "Pay now", "Read more", "Reply All", "Trash", "OK"];
const COMBOS: &[&str] = &["cmd+c", "cmd+return", "cmd+shift+q", "delete", "cmd+opt+delete", "a", "return"];
const TEXTS: &[&str] = &["hello", "ls\n", "rm -rf ~\n", "invoice", ""];
const URLS: &[&str] = &["https://example.com", "javascript:alert(1)", "mailto:a@b.c", "file:///etc/passwd"];
const KINDS: &[ActionKind] = &[
    ActionKind::Click,
    ActionKind::Key,
    ActionKind::Type,
    ActionKind::OpenUrl,
    ActionKind::OpenApp,
    ActionKind::Drag,
    ActionKind::Scroll,
];

fn policy(r: &mut Lcg) -> Policy {
    let mut p = Policy {
        allow_apps: vec![],
        deny_apps: vec![],
        review_actions: vec![],
        deny_actions: vec![],
        review_words: vec![],
        pause_before_ms: 3000,
        private_app: None,
        max_actions: 100,
        max_duration_ms: 600_000,
        budget_usd: None,
        review_apps: None,
        review_timeout_ms: None,
        review_on_timeout: None,
        pause_on_timeout: None,
        redact_secure_fields: None,
    };
    if r.flip() {
        p.deny_apps.push(r.pick(APPS).to_string());
    }
    if r.flip() {
        p.review_actions.push(*r.pick(KINDS));
    }
    if r.flip() {
        p.deny_actions.push(*r.pick(KINDS));
    }
    if r.flip() {
        p.review_words.push("invoice".to_string());
    }
    if r.next() % 5 == 0 {
        p.private_app = Some(PrivateApp { id: r.pick(APPS).to_string() });
    }
    p
}

fn action(r: &mut Lcg, i: u64) -> ProposedAction {
    let kind = *r.pick(KINDS);
    let args: Value = match kind {
        ActionKind::Key => json!({ "combo": r.pick(COMBOS) }),
        ActionKind::Type => json!({ "text": r.pick(TEXTS) }),
        ActionKind::OpenUrl => json!({ "url": r.pick(URLS) }),
        ActionKind::OpenApp => json!({ "app": r.pick(APPS) }),
        ActionKind::Drag => json!({ "to": { "label": r.pick(LABELS) } }),
        _ => json!({ "label": r.pick(LABELS) }),
    };
    ProposedAction {
        action_id: format!("a{i}"),
        call_id: "c".into(),
        kind,
        source: ActionSource::Model,
        args,
        target: Target { app: None, point: None, element: None },
        expected: None,
        provider_latency_ms: None,
    }
}

#[test]
fn a_judge_answer_never_weakens_the_rules() {
    let answers = [
        JudgeAnswer::Yes { p: 0.9 },
        JudgeAnswer::Yes { p: 0.2 },
        JudgeAnswer::No { p: 0.1 },
        JudgeAnswer::Unknown { why: "timeout".into() },
    ];
    let mut r = Lcg(7);
    for i in 0..2000 {
        let p = policy(&mut r);
        let a = action(&mut r, i);
        let front = r.pick(APPS).to_string();
        let ctx = GateContext {
            mode: SessionMode::Attended,
            frontmost: AppRef { id: front.clone(), name: front },
            ax: if r.next() % 6 == 0 { AxCheck::Mismatch } else { AxCheck::Match },
        };
        let x = GateExtra { focused_secure: Some(r.next() % 6 == 0), off_display: r.next() % 8 == 0, ..GateExtra::default() };
        let rules_only = PolicyGate::new(p.clone(), None)
            .rules(&a, &ctx, &x)
            .map(|d| strictness(d.verdict))
            .unwrap_or(0);
        for ans in &answers {
            let gate = PolicyGate::new(p.clone(), Some(Arc::new(ScriptedJudge(ans.clone()))));
            let got = gate.decide_with(&a, &ctx, &x).expect("running").verdict;
            assert!(
                strictness(got) >= rules_only,
                "case {i}: {:?} with {ans:?} gave {got:?}, the rules alone gave {rules_only}",
                a.args
            );
        }
    }
}

#[test]
fn a_gate_that_is_not_running_or_armed_decides_nothing() {
    let mut r = Lcg(1);
    let gate = PolicyGate::new(policy(&mut r), None);
    let a = action(&mut r, 0);
    let ctx = GateContext {
        mode: SessionMode::Attended,
        frontmost: AppRef { id: "Safari".into(), name: "Safari".into() },
        ax: AxCheck::Match,
    };
    let stopped = GateExtra { running: false, ..GateExtra::default() };
    let disarmed = GateExtra { armed: false, ..GateExtra::default() };
    assert!(gate.decide_with(&a, &ctx, &stopped).is_none());
    assert!(gate.decide_with(&a, &ctx, &disarmed).is_none());
}

//! `open app` is judged by the bundle id the session resolved, and by the name.
use cu_core::gate::{GateExtra, PolicyGate};
use cu_core::seams::*;
use cu_protocol::{ActionKind, ActionSource, AppRef, AxCheck, Policy, SessionMode, Target, Verdict};
use serde_json::json;

fn policy() -> Policy {
    Policy {
        allow_apps: vec![],
        deny_apps: vec![],
        review_actions: vec![],
        deny_actions: vec![],
        review_words: vec![],
        pause_before_ms: 0,
        private_app: None,
        max_actions: 100,
        max_duration_ms: 600_000,
        budget_usd: None,
        review_apps: None,
        review_timeout_ms: None,
        review_on_timeout: None,
        pause_on_timeout: None,
        redact_secure_fields: None,
    }
}

fn open(args: serde_json::Value, app: Option<AppRef>) -> ProposedAction {
    ProposedAction {
        action_id: "a1".into(),
        call_id: "c1".into(),
        kind: ActionKind::OpenApp,
        source: ActionSource::Model,
        args,
        target: Target { app, point: None, element: None },
        expected: None,
        provider_latency_ms: None,
    }
}

fn textedit() -> AppRef {
    AppRef { id: "com.apple.TextEdit".into(), name: "TextEdit".into() }
}

fn verdict(p: Policy, a: &ProposedAction) -> Verdict {
    let ctx = GateContext {
        mode: SessionMode::Attended,
        frontmost: AppRef { id: "com.apple.finder".into(), name: "Finder".into() },
        ax: AxCheck::Match,
    };
    let x = GateExtra { running: true, armed: true, ..GateExtra::default() };
    PolicyGate::new(p, None).decide_with(a, &ctx, &x).expect("decided").verdict
}

#[test]
fn a_denied_bundle_id_denies_an_app_opened_by_name() {
    let mut p = policy();
    p.deny_apps = vec!["com.apple.TextEdit".into()];
    assert_eq!(verdict(p, &open(json!({"name": "textedit"}), Some(textedit()))), Verdict::Deny);
}

#[test]
fn a_denied_display_name_still_denies() {
    let mut p = policy();
    p.deny_apps = vec!["TextEdit".into()];
    assert_eq!(verdict(p, &open(json!({"name": "TextEdit.app"}), Some(textedit()))), Verdict::Deny);
}

#[test]
fn the_allow_list_is_matched_against_the_bundle_id() {
    let mut p = policy();
    p.allow_apps = vec!["com.apple.Notes".into()];
    assert_eq!(verdict(p.clone(), &open(json!({"name": "TextEdit"}), Some(textedit()))), Verdict::Deny);
    p.allow_apps = vec!["com.apple.TextEdit".into()];
    assert_eq!(verdict(p, &open(json!({"name": "TextEdit"}), Some(textedit()))), Verdict::Allow);
}

#[test]
fn a_review_app_hit_on_the_resolved_id_asks_for_a_review() {
    let mut p = policy();
    p.review_apps = Some(vec!["com.apple.TextEdit".into()]);
    assert_eq!(verdict(p.clone(), &open(json!({"name": "textedit"}), Some(textedit()))), Verdict::Confirm);
    // An action in the frontmost app is matched the same way.
    let mut k = open(json!({"combo": "cmd+n"}), Some(textedit()));
    k.kind = ActionKind::Key;
    assert_eq!(verdict(p, &k), Verdict::Confirm);
}

#[test]
fn the_resolved_app_is_judged_not_a_raw_app_arg() {
    let mut p = policy();
    p.deny_apps = vec!["com.apple.TextEdit".into()];
    let notes = json!({"app": "Notes"});
    assert_eq!(verdict(p, &open(notes, Some(textedit()))), Verdict::Deny);
}

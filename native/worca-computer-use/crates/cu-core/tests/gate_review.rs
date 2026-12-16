//! The review flow with the real gate and a paused clock: every time is the
//! `now_ms` the test passes in.
use cu_core::engine::{Engine, EngineEvent};
use cu_core::gate::PolicyGate;
use cu_core::seams::*;
use cu_fake_platform::*;
use cu_protocol::{
    DecidedBy, Policy, ReviewDecision, RuntimeBody, RuntimeFrame, RuntimePhase, SessionMode,
    TimeoutChoice, Verdict,
};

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

fn engine(fp: &FakePlatform) -> Engine {
    let mut deps = fp.attended_deps(ScriptedGate::new());
    deps.gate = Box::new(PolicyGate::new(policy(), None));
    let mut e = Engine::new(config(SessionMode::Attended), deps, 0).expect("engine");
    e.handle(EngineEvent::Ready, 0);
    e.drain();
    e
}

/// Proposes one key and returns the engine, the review id and the request frame.
fn held(combo: &str) -> (FakePlatform, Engine, String, Vec<RuntimeFrame>) {
    let fp = FakePlatform::new();
    let mut e = engine(&fp);
    e.handle(EngineEvent::Proposals(vec![key("a1", "c1", combo)]), 100);
    let frames = e.drain();
    assert_eq!(e.phase(), RuntimePhase::Review);
    let id = frames
        .iter()
        .find_map(|f| match &f.body {
            RuntimeBody::ReviewRequest(r) => Some(r.review_id.clone()),
            _ => None,
        })
        .expect("a review.request");
    (fp, e, id, frames)
}

fn decisions(frames: &[RuntimeFrame]) -> Vec<(Verdict, DecidedBy)> {
    frames
        .iter()
        .filter_map(|f| match &f.body {
            RuntimeBody::ActionDecision(d) => Some((d.verdict, d.by)),
            _ => None,
        })
        .collect()
}

#[test]
fn a_send_confirm_with_no_reply_proceeds_after_3000_ms_by_timeout() {
    let (fp, mut e, _id, frames) = held("cmd+return");
    let req = frames
        .iter()
        .find_map(|f| match &f.body {
            RuntimeBody::ReviewRequest(r) => Some(r.clone()),
            _ => None,
        })
        .unwrap();
    assert_eq!(req.countdown_ms, 3000);
    assert_eq!(req.on_timeout, TimeoutChoice::Proceed);
    e.tick(3099);
    assert_eq!(e.phase(), RuntimePhase::Review, "not yet");
    e.tick(3100);
    let out = e.drain();
    assert_eq!(decisions(&out), vec![(Verdict::Allow, DecidedBy::Timeout)]);
    assert_eq!(fp.input.posts().len(), 1);
}

#[test]
fn a_delete_confirm_cancels_on_timeout() {
    let (fp, mut e, _id, _) = held("cmd+opt+delete");
    e.tick(100 + 30_000);
    let out = e.drain();
    assert_eq!(decisions(&out), vec![(Verdict::Deny, DecidedBy::Timeout)]);
    assert!(fp.input.posts().is_empty());
}

#[test]
fn a_reply_before_the_overlay_button_wins() {
    let (fp, mut e, id, _) = held("cmd+return");
    e.handle(EngineEvent::ReviewReply { review_id: id.clone(), decision: ReviewDecision::Proceed }, 200);
    fp.overlay.send(OverlayEvent::Cancel { review_id: id });
    e.tick(250);
    assert_eq!(fp.input.posts().len(), 1, "the late cancel changed nothing");
    assert_eq!(e.phase(), RuntimePhase::Running);
}

#[test]
fn two_decisions_are_emitted_and_the_second_is_final() {
    let (_fp, mut e, id, first) = held("cmd+return");
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Cancel }, 200);
    let mut all = first;
    all.extend(e.drain());
    let d = decisions(&all);
    assert_eq!(d, vec![(Verdict::Confirm, DecidedBy::Floor), (Verdict::Deny, DecidedBy::Person)]);
}

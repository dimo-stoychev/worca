//! A review answer or a hand-back starts a mouse grace; a review open ignores the mouse.
use cu_core::engine::{EngineEvent, MOUSE_GRACE_MS};
use cu_core::seams::*;
use cu_fake_platform::*;
use cu_protocol::{DecidedBy, ReviewDecision, RuntimePhase, TimeoutChoice};

fn review_gate() -> ScriptedGate {
    ScriptedGate::new().with(
        "a1",
        GateStep::Final(Decision::confirm(
            DecidedBy::Policy,
            "r",
            "why",
            ReviewSpec { countdown_ms: 90_000, on_timeout: TimeoutChoice::Cancel },
        )),
    )
}

fn open_review(fp: &FakePlatform) -> (cu_core::engine::Engine, String) {
    let mut e = running_engine(fp, review_gate());
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 1.0, 1.0)]), 10);
    assert_eq!(e.phase(), RuntimePhase::Review);
    let id = e
        .drain()
        .iter()
        .find_map(|f| match &f.body {
            cu_protocol::RuntimeBody::ReviewRequest(r) => Some(r.review_id.clone()),
            _ => None,
        })
        .expect("a review frame");
    (e, id)
}

#[test]
fn a_mouse_event_while_a_review_is_open_is_ignored() {
    let fp = FakePlatform::new();
    let (mut e, _) = open_review(&fp);
    fp.takeover.trigger(TakeoverTrigger::Mouse, 20);
    e.tick(21);
    assert_eq!(e.phase(), RuntimePhase::Review);
    assert!(e.latch().armed(), "a mouse move during a review leaves the latch armed");
}

#[test]
fn mouse_in_review_then_approve_posts_the_action() {
    let fp = FakePlatform::new();
    let (mut e, id) = open_review(&fp);
    fp.takeover.trigger(TakeoverTrigger::Mouse, 20);
    e.tick(21);
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Proceed }, 100);
    assert!(e.latch().armed());
    let out = e.drain();
    assert!(
        !out.iter().any(|m| format!("{m:?}").contains("latch disarmed")),
        "the approved action must not fail on a disarmed latch: {out:?}"
    );
}

#[test]
fn approve_then_a_mouse_event_within_grace_is_no_takeover() {
    let fp = FakePlatform::new();
    let (mut e, id) = open_review(&fp);
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Proceed }, 100);
    e.drain();
    fp.takeover.trigger(TakeoverTrigger::Mouse, 100 + MOUSE_GRACE_MS - 1);
    e.tick(100 + MOUSE_GRACE_MS);
    assert_eq!(e.phase(), RuntimePhase::Running);
    assert!(e.latch().armed(), "a dropped mouse event leaves the latch armed");
    assert!(!fp.takeover.rearmed().is_empty());
}

#[test]
fn a_mouse_event_outside_any_grace_takes_over() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    fp.takeover.trigger(TakeoverTrigger::Mouse, 5);
    e.tick(6);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
}

#[test]
fn after_a_mouse_takeover_in_review_grace_a_later_mouse_event_takes_over() {
    let fp = FakePlatform::new();
    let (mut e, id) = open_review(&fp);
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Cancel }, 100);
    fp.takeover.trigger(TakeoverTrigger::Mouse, 100 + MOUSE_GRACE_MS + 1);
    e.tick(100 + MOUSE_GRACE_MS + 2);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
}

#[test]
fn handback_then_an_immediate_mouse_event_is_no_retakeover() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(EngineEvent::TakeoverRequest, 5);
    e.handle(EngineEvent::Handback, 1000);
    fp.takeover.trigger(TakeoverTrigger::Mouse, 1200);
    e.tick(1201);
    assert_eq!(e.phase(), RuntimePhase::Running);
    fp.takeover.trigger(TakeoverTrigger::Mouse, 1000 + MOUSE_GRACE_MS + 1);
    e.tick(1000 + MOUSE_GRACE_MS + 2);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
}

#[test]
fn escape_twice_and_hotkey_stay_active_in_review_and_grace() {
    let fp = FakePlatform::new();
    let (mut e, _) = open_review(&fp);
    fp.takeover.trigger(TakeoverTrigger::EscapeTwice, 20);
    e.tick(21);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
    e.handle(EngineEvent::Handback, 100);
    fp.takeover.trigger(TakeoverTrigger::Hotkey, 150);
    e.tick(151);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
}

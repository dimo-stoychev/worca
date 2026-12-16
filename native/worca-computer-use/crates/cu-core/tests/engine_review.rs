//! A review holds the action: proceed, cancel, and the countdown's default.
use cu_core::engine::EngineEvent;
use cu_core::seams::*;
use cu_fake_platform::*;
use cu_protocol::{DecidedBy, ReviewDecision, RuntimeBody, RuntimePhase, TimeoutChoice};

fn confirm(on_timeout: TimeoutChoice) -> GateStep {
    GateStep::Final(Decision::confirm(
        DecidedBy::Policy,
        "send-mail",
        "sends an email",
        ReviewSpec { countdown_ms: 5000, on_timeout },
    ))
}

fn review_id(frames: &[cu_protocol::RuntimeFrame]) -> String {
    frames
        .iter()
        .find_map(|f| match &f.body {
            RuntimeBody::ReviewRequest(r) => Some(r.review_id.clone()),
            _ => None,
        })
        .expect("a review.request")
}

fn held(on_timeout: TimeoutChoice) -> (FakePlatform, cu_core::engine::Engine, String) {
    let fp = FakePlatform::new();
    let gate = ScriptedGate::new().with("a1", confirm(on_timeout));
    let mut e = running_engine(&fp, gate);
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 5.0, 5.0), key("a2", "c1", "x")]), 100);
    let frames = e.drain();
    assert_eq!(e.phase(), RuntimePhase::Review);
    assert!(fp.input.posts().is_empty(), "nothing posts while the review is open");
    let id = review_id(&frames);
    (fp, e, id)
}

#[test]
fn proceed_posts_the_held_action_then_the_next_line() {
    let (fp, mut e, id) = held(TimeoutChoice::Cancel);
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Proceed }, 200);
    let l = labels(&e.drain());
    assert_eq!(
        l,
        vec!["phase:running", "decision:a1:allow", "done:a1:ok", "decision:a2:allow", "done:a2:ok"]
    );
    assert_eq!(fp.input.posts().len(), 2);
}

#[test]
fn cancel_denies_and_drops_the_rest_of_the_call() {
    let (fp, mut e, id) = held(TimeoutChoice::Proceed);
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Cancel }, 200);
    let l = labels(&e.drain());
    assert_eq!(l, vec!["phase:running", "decision:a1:deny", "decision:a2:deny"]);
    assert!(fp.input.posts().is_empty());
    assert_eq!(e.phase(), RuntimePhase::Running);
}

#[test]
fn timeout_applies_the_default_choice() {
    let (fp, mut e, _id) = held(TimeoutChoice::Proceed);
    e.tick(5099);
    assert_eq!(e.phase(), RuntimePhase::Review, "not yet");
    e.tick(5100);
    let frames = e.drain();
    assert!(labels(&frames).contains(&"done:a1:ok".to_string()));
    let by_timeout = frames.iter().any(|f| matches!(&f.body, RuntimeBody::ActionDecision(d) if d.by == DecidedBy::Timeout));
    assert!(by_timeout);
    assert_eq!(fp.input.posts().len(), 2);

    let (fp2, mut e2, _) = held(TimeoutChoice::Cancel);
    e2.tick(6000);
    assert!(fp2.input.posts().is_empty());
}

#[test]
fn a_reply_for_another_review_is_ignored() {
    let (fp, mut e, _id) = held(TimeoutChoice::Cancel);
    e.handle(EngineEvent::ReviewReply { review_id: "nope".into(), decision: ReviewDecision::Proceed }, 150);
    assert_eq!(e.phase(), RuntimePhase::Review);
    assert!(fp.input.posts().is_empty());
}

#[test]
fn a_stale_target_after_the_review_fails_the_action() {
    let fp = FakePlatform::new();
    fp.screen.add_element("Send", cu_core::geometry::Rect::new(0.0, 0.0, 10.0, 10.0));
    let gate = ScriptedGate::new().with("a1", confirm(TimeoutChoice::Cancel));
    let mut e = running_engine(&fp, gate);
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 5.0, 5.0)]), 1);
    let id = review_id(&e.drain());
    fp.screen.go_stale();
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Proceed }, 2);
    let l = labels(&e.drain());
    assert!(l.contains(&"done:a1:failed".to_string()), "{l:?}");
    assert!(fp.input.posts().is_empty());
}

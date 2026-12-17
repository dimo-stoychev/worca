//! While the agent is acting (no review open, grace over) a person's mouse takes over.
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

#[test]
fn mouse_takes_over_while_acting_and_disarms_the_latch() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 1.0, 1.0), click("a2", "c2", 2.0, 2.0)]), 10);
    fp.takeover.trigger(TakeoverTrigger::Mouse, 20);
    e.tick(21);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
    assert!(!e.latch().armed(), "a real takeover leaves the latch disarmed");
    assert_eq!(e.queued(), 0, "the queue is dropped");
}

#[test]
fn mouse_takes_over_with_actions_queued_behind_a_review_once_grace_is_over() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, review_gate());
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 1.0, 1.0), click("a2", "c2", 2.0, 2.0)]), 10);
    assert_eq!(e.phase(), RuntimePhase::Review);
    let id = e
        .drain()
        .iter()
        .find_map(|f| match &f.body {
            cu_protocol::RuntimeBody::ReviewRequest(r) => Some(r.review_id.clone()),
            _ => None,
        })
        .expect("a review frame");
    e.handle(EngineEvent::ReviewReply { review_id: id, decision: ReviewDecision::Proceed }, 100);
    e.drain();
    let at = 100 + MOUSE_GRACE_MS;
    fp.takeover.trigger(TakeoverTrigger::Mouse, at);
    e.tick(at + 1);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
    assert!(!e.latch().armed());
    assert_eq!(e.queued(), 0);
}

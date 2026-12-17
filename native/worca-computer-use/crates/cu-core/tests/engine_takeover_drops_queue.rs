//! A takeover drops the queue, disarms the latch, and nothing posts until handback.
use cu_core::engine::EngineEvent;
use cu_core::geometry::Point;
use cu_core::seams::*;
use cu_fake_platform::*;
use cu_protocol::{DecidedBy, RuntimeBody, RuntimePhase, TakeoverCause, TimeoutChoice};

fn review_gate() -> ScriptedGate {
    ScriptedGate::new().with(
        "a1",
        GateStep::Final(Decision::confirm(
            DecidedBy::Policy,
            "r",
            "why",
            ReviewSpec { countdown_ms: 9000, on_timeout: TimeoutChoice::Proceed },
        )),
    )
}

#[test]
fn an_escape_takeover_drops_the_review_and_the_queue() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, review_gate());
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 1.0, 1.0), key("a2", "c1", "x")]), 10);
    e.drain();
    fp.takeover.trigger(TakeoverTrigger::EscapeTwice, 20);
    assert!(!e.latch().armed(), "the tap disarms before the engine sees the event");
    e.tick(21);
    let frames = e.drain();
    let l = labels(&frames);
    assert_eq!(
        l,
        vec!["decision:a1:deny", "decision:a2:deny", "takeover", "phase:taken-over"]
    );
    let cause = frames.iter().find_map(|f| match &f.body {
        RuntimeBody::Takeover(t) => Some((t.cause, t.at)),
        _ => None,
    });
    assert_eq!(cause, Some((TakeoverCause::EscapeTwice, 20)));
    assert_eq!(e.queued(), 0);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
    assert!(fp.input.posts().is_empty());
}

#[test]
fn proposals_during_a_takeover_are_denied_not_posted() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    fp.takeover.trigger(TakeoverTrigger::EscapeTwice, 5);
    e.tick(6);
    e.drain();
    e.handle(EngineEvent::Proposals(vec![click("a9", "c9", 1.0, 1.0)]), 7);
    assert_eq!(labels(&e.drain()), vec!["proposed:a9", "decision:a9:deny"]);
    assert!(fp.input.posts().is_empty());
}

#[test]
fn handback_rearms_the_latch_and_the_watch() {
    let fp = FakePlatform::new();
    fp.input.set_pointer(Point::new(40.0, 50.0));
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(EngineEvent::TakeoverRequest, 5);
    assert_eq!(e.phase(), RuntimePhase::TakenOver);
    assert!(!e.latch().armed());
    e.handle(EngineEvent::Handback, 9);
    assert_eq!(e.phase(), RuntimePhase::Running);
    assert!(e.latch().armed());
    assert_eq!(fp.takeover.rearmed(), vec![Point::new(40.0, 50.0)]);
    e.drain();
    e.handle(EngineEvent::Proposals(vec![key("b1", "c2", "x")]), 10);
    assert_eq!(fp.input.posts().len(), 1);
}

#[test]
fn a_kill_ends_the_session_killed_and_posts_nothing_after() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    fp.takeover.kill(3);
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 1.0, 1.0)]), 4);
    assert_eq!(e.phase(), RuntimePhase::Ended);
    assert!(fp.input.posts().is_empty());
    assert_eq!(e.result().map(|r| r.status), Some(cu_protocol::EndStatus::Killed));
    assert!(fp.takeover.is_stopped() && fp.overlay.is_hidden());
}

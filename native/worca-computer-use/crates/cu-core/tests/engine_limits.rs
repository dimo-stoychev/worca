//! `maxActions` and `maxDurationMs`.
use cu_core::engine::{Engine, EngineEvent};
use cu_fake_platform::*;
use cu_protocol::{EndStatus, RuntimePhase, SessionMode};

#[test]
fn the_action_limit_ends_the_session_failed() {
    let fp = FakePlatform::new();
    let mut cfg = config(SessionMode::Attended);
    cfg.max_actions = 2;
    let mut e = Engine::new(cfg, fp.attended_deps(ScriptedGate::new()), 0).unwrap();
    e.handle(EngineEvent::Ready, 0);
    e.drain();
    e.handle(
        EngineEvent::Proposals(vec![key("a1", "c", "a"), key("a2", "c", "b"), key("a3", "c", "c")]),
        1,
    );
    assert_eq!(e.phase(), RuntimePhase::Ended);
    assert_eq!(fp.input.posts().len(), 2, "the third never posts");
    let r = e.result().unwrap();
    assert_eq!(r.status, EndStatus::Failed);
    assert_eq!(r.summary, "action limit");
    assert_eq!(r.actions.proposed, 3);
    assert_eq!(r.actions.done, 2);
    assert_eq!(r.actions.denied, 1);
}

#[test]
fn reaching_the_limit_exactly_and_then_done_is_not_a_failure() {
    let fp = FakePlatform::new();
    let mut cfg = config(SessionMode::Attended);
    cfg.max_actions = 1;
    let mut e = Engine::new(cfg, fp.attended_deps(ScriptedGate::new()), 0).unwrap();
    e.handle(EngineEvent::Ready, 0);
    e.handle(EngineEvent::Proposals(vec![key("a1", "c", "a"), done("a2", "c", "finished")]), 1);
    assert_eq!(e.result().unwrap().status, EndStatus::Done);
}

#[test]
fn the_duration_limit_ends_the_session_timeout() {
    let fp = FakePlatform::new();
    let mut cfg = config(SessionMode::Attended);
    cfg.max_duration_ms = 1000;
    let mut e = Engine::new(cfg, fp.attended_deps(ScriptedGate::new()), 500).unwrap();
    e.handle(EngineEvent::Ready, 500);
    e.tick(1499);
    assert_eq!(e.phase(), RuntimePhase::Running);
    e.tick(1500);
    assert_eq!(e.phase(), RuntimePhase::Ended);
    assert_eq!(e.result().unwrap().status, EndStatus::Timeout);
    // frames after the end are ignored
    e.drain();
    e.handle(EngineEvent::Proposals(vec![key("a1", "c", "a")]), 1600);
    assert!(e.drain().is_empty());
    assert!(fp.input.posts().is_empty());
}

#[test]
fn the_end_frames_are_stopping_ended_result_and_seq_has_no_gap() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(EngineEvent::Stop { reason: "user".into() }, 3);
    let frames = e.drain();
    assert_eq!(labels(&frames), vec!["phase:stopping", "log", "phase:ended", "result"]);
    assert_gap_free(&frames, 3);
    assert_eq!(fp.input.released(), 1);
}

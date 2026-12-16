//! Unattended starts without the takeover watch and the overlay; attended refuses.
use cu_core::engine::{Engine, EngineEvent};
use cu_fake_platform::*;
use cu_protocol::{ErrorKind, RuntimePhase, SessionMode};

#[test]
fn unattended_runs_without_takeover_and_overlay() {
    let fp = FakePlatform::new();
    let mut e = Engine::new(config(SessionMode::Unattended), fp.bare_deps(ScriptedGate::new()), 0).unwrap();
    e.handle(EngineEvent::Ready, 0);
    e.handle(EngineEvent::Proposals(vec![click("a1", "c", 1.0, 1.0)]), 1);
    assert_eq!(e.phase(), RuntimePhase::Running);
    assert_eq!(fp.input.posts().len(), 1);
}

#[test]
fn unattended_ignores_a_takeover_watch_it_is_given() {
    let fp = FakePlatform::new();
    let e = Engine::new(config(SessionMode::Unattended), fp.attended_deps(ScriptedGate::new()), 0).unwrap();
    assert!(!fp.takeover.is_started());
    drop(e);
}

#[test]
fn attended_refuses_to_start_without_them() {
    let fp = FakePlatform::new();
    let err = Engine::new(config(SessionMode::Attended), fp.bare_deps(ScriptedGate::new()), 0).err().unwrap();
    assert_eq!(err.kind, ErrorKind::Policy);

    let mut deps = fp.attended_deps(ScriptedGate::new());
    deps.overlay = None;
    assert!(Engine::new(config(SessionMode::Attended), deps, 0).is_err());
    let mut deps = fp.attended_deps(ScriptedGate::new());
    deps.takeover = None;
    assert!(Engine::new(config(SessionMode::Attended), deps, 0).is_err());
}

#[test]
fn attended_starts_the_watch() {
    let fp = FakePlatform::new();
    let _e = Engine::new(config(SessionMode::Attended), fp.attended_deps(ScriptedGate::new()), 0).unwrap();
    assert!(fp.takeover.is_started());
}

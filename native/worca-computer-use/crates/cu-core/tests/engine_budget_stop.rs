//! A worca `stop` whose reason is exactly `budget` ends `budget`; any other ends `stopped`.
use cu_core::engine::EngineEvent;
use cu_fake_platform::*;
use cu_protocol::EndStatus;

fn stop(reason: &str) -> EndStatus {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(EngineEvent::Stop { reason: reason.into() }, 1);
    e.result().expect("ended").status
}

#[test]
fn budget_is_budget() {
    assert_eq!(stop("budget"), EndStatus::Budget);
}

#[test]
fn anything_else_is_stopped() {
    for r in ["", "user", "Budget", "budget ", "budget exceeded"] {
        assert_eq!(stop(r), EndStatus::Stopped, "reason {r:?}");
    }
}

//! The judge can only tighten `on_unknown`, never loosen it.
use cu_core::engine::{Engine, EngineEvent};
use cu_core::seams::*;
use cu_fake_platform::*;
use cu_protocol::{DecidedBy, SessionMode, TimeoutChoice};

fn on_unknown(verdict_allow: bool) -> Decision {
    if verdict_allow {
        Decision::allow(DecidedBy::Policy)
    } else {
        Decision::confirm(
            DecidedBy::Policy,
            "unknown",
            "not sure",
            ReviewSpec { countdown_ms: 5000, on_timeout: TimeoutChoice::Cancel },
        )
    }
}

fn question(allow: bool) -> GateStep {
    GateStep::AskJudge(JudgeQuestion { action_id: "a1".into(), text: "risky?".into() }, on_unknown(allow))
}

fn run(judge: Option<JudgeAnswer>, allow_on_unknown: bool) -> (FakePlatform, Vec<String>) {
    let fp = FakePlatform::new();
    let gate = ScriptedGate::new().with("a1", question(allow_on_unknown));
    let mut deps = fp.attended_deps(gate);
    deps.judge = judge.map(|a| Box::new(ScriptedJudge(a)) as Box<dyn BlockingJudge>);
    let mut e = Engine::new(config(SessionMode::Attended), deps, 0).expect("engine");
    e.handle(EngineEvent::Ready, 0);
    e.drain();
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 5.0, 5.0)]), 1);
    let l = labels(&e.drain());
    (fp, l)
}

fn held(l: &[String]) -> bool {
    l.iter().any(|x| x == "phase:review")
}

#[test]
fn yes_at_or_above_half_holds_for_review_even_when_on_unknown_allows() {
    let (fp, l) = run(Some(JudgeAnswer::Yes { p: 0.9 }), true);
    assert!(held(&l), "{l:?}");
    assert!(fp.input.posts().is_empty());
}

#[test]
fn a_weak_yes_leaves_on_unknown_alone() {
    let (fp, l) = run(Some(JudgeAnswer::Yes { p: 0.4 }), true);
    assert!(!held(&l), "{l:?}");
    assert_eq!(fp.input.posts().len(), 1);
}

#[test]
fn no_never_loosens_a_confirming_on_unknown() {
    let (fp, l) = run(Some(JudgeAnswer::No { p: 0.05 }), false);
    assert!(held(&l), "{l:?}");
    assert!(fp.input.posts().is_empty());
}

#[test]
fn unknown_and_no_judge_apply_on_unknown() {
    let (_, l) = run(Some(JudgeAnswer::Unknown { why: "timeout".into() }), false);
    assert!(held(&l), "{l:?}");
    let (_, l) = run(None, false);
    assert!(held(&l), "{l:?}");
    let (fp, l) = run(None, true);
    assert!(!held(&l), "{l:?}");
    assert_eq!(fp.input.posts().len(), 1);
}

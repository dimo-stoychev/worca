//! Proposals, decisions and dones come out in order, with gap-free `seq`.
use cu_core::engine::EngineEvent;
use cu_fake_platform::*;

#[test]
fn proposals_then_decisions_then_done_in_order() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(
        EngineEvent::Proposals(vec![click("a1", "c1", 10.0, 10.0), key("a2", "c1", "cmd+s")]),
        10,
    );
    let frames = e.drain();
    assert_eq!(
        labels(&frames),
        vec![
            "proposed:a1",
            "proposed:a2",
            "decision:a1:allow",
            "done:a1:ok",
            "decision:a2:allow",
            "done:a2:ok"
        ]
    );
    assert_gap_free(&frames, 3); // phase starting, phase running came first
    let posts: Vec<String> = fp.input.posts().into_iter().map(|p| p.action_id).collect();
    assert_eq!(posts, vec!["a1", "a2"]);
}

#[test]
fn a_failed_action_drops_the_rest_of_its_call_and_tells_the_model() {
    let fp = FakePlatform::new();
    fp.input.fail_action("a1");
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(
        EngineEvent::Proposals(vec![
            click("a1", "c1", 1.0, 1.0),
            key("a2", "c1", "a"),
            key("b1", "c2", "b"),
        ]),
        10,
    );
    let l = labels(&e.drain());
    assert!(l.contains(&"done:a1:failed".to_string()));
    assert!(l.contains(&"decision:a2:deny".to_string()));
    assert!(!l.iter().any(|x| x.starts_with("done:a2")));
    assert!(l.contains(&"done:b1:ok".to_string()), "another call still runs: {l:?}");
    let notices = e.take_notices();
    assert_eq!(notices.len(), 1);
    assert!(notices[0].contains("key"), "{notices:?}");
}

#[test]
fn every_proposal_gets_exactly_one_decision() {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    e.handle(EngineEvent::Proposals(vec![click("a1", "c1", 0.0, 0.0), done("a2", "c1", "ok")]), 1);
    let l = labels(&e.drain());
    for id in ["a1", "a2"] {
        let n = l.iter().filter(|x| x.starts_with(&format!("decision:{id}:"))).count();
        assert_eq!(n, 1, "{id}: {l:?}");
    }
    assert_eq!(e.result().map(|r| r.status), Some(cu_protocol::EndStatus::Done));
}

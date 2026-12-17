//! A session end says why: a `log` frame precedes the `result`, and a fatal error is both an
//! `error` frame and the failed summary.
use cu_core::engine::EngineEvent;
use cu_fake_platform::*;
use cu_protocol::{ErrorKind, EndStatus, RuntimeBody};

fn ended(f: impl FnOnce(&mut cu_core::engine::Engine)) -> Vec<cu_protocol::RuntimeFrame> {
    let fp = FakePlatform::new();
    let mut e = running_engine(&fp, ScriptedGate::new());
    f(&mut e);
    let frames = e.drain();
    assert_gap_free(&frames, 3);
    frames
}

fn reason_log(frames: &[cu_protocol::RuntimeFrame]) -> (String, String) {
    let log = frames.iter().position(|f| matches!(f.body, RuntimeBody::Log(_))).expect("a log frame");
    let result = frames.iter().position(|f| matches!(f.body, RuntimeBody::Result(_))).expect("a result");
    assert!(log < result, "log must precede result: {:?}", labels(frames));
    match &frames[log].body {
        RuntimeBody::Log(l) => (l.level.as_str().to_string(), l.message.clone()),
        _ => unreachable!(),
    }
}

#[test]
fn stop_logs_reason() {
    let frames = ended(|e| e.handle(EngineEvent::Stop { reason: "user".into() }, 5));
    let (level, msg) = reason_log(&frames);
    assert_eq!(level, "warn");
    assert!(msg.contains("session ended: stopped"), "{msg}");
}

#[test]
fn fatal_error_is_an_error_frame_and_the_summary() {
    let frames = ended(|e| e.report_error(ErrorKind::Provider, "boom", true, 5));
    let err = frames.iter().find_map(|f| match &f.body {
        RuntimeBody::Error(x) => Some(x.clone()),
        _ => None,
    });
    let err = err.expect("an error frame");
    assert_eq!(err.kind, ErrorKind::Provider);
    assert_eq!(err.message, "boom");
    assert!(err.fatal);
    let (level, msg) = reason_log(&frames);
    assert_eq!(level, "error");
    assert!(msg.contains("failed") && msg.contains("boom"), "{msg}");
    match &frames.last().unwrap().body {
        RuntimeBody::Result(r) => {
            assert_eq!(r.status, EndStatus::Failed);
            assert_eq!(r.summary, "boom");
        }
        other => panic!("last frame {other:?}"),
    }
}

#[test]
fn done_logs_info() {
    let frames = ended(|e| {
        e.handle(EngineEvent::Proposals(vec![done("d1", "c1", "all finished")]), 5);
    });
    let (level, msg) = reason_log(&frames);
    assert_eq!(level, "info");
    assert!(msg.contains("session ended: done: all finished"), "{msg}");
}

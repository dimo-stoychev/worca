//! The session sends the goal as a user turn, forwards Steer, and nudges an idle model.

use cu_core::engine::EngineEvent;
use cu_core::geometry::{Point, Size};
use cu_core::prompt::FrameMeta;
use cu_core::seams::{CaptureConfig, CaptureTarget, Frame, Jpeg, PooledBuf};
use cu_fake_platform::{FakeCapture, FakePlatform, ScriptedGate};
use cu_protocol::{Permission, PermissionState};
use cu_providers::scripted::{ScriptedProvider, Sent, SentLog};
use cu_server::rest::{PermissionProbe, Request, Router};
use cu_server::session::{SessionFactory, SessionParts};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

const SECRET: &str = "0123456789abcdef0123456789abcdef";

struct AllGranted;
impl PermissionProbe for AllGranted {
    fn state(&self, _p: Permission) -> PermissionState {
        PermissionState::Granted
    }
}

fn req(method: &str, path: &str, body: Value) -> Request {
    Request { method: method.into(), path: path.into(), authorization: Some(format!("Bearer {SECRET}")), body }
}

fn spec() -> Value {
    json!({
        "goal": "open the pod bay doors", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

fn router(fp: &FakePlatform, cap: &FakeCapture, script: &'static str, log: &SentLog) -> Router {
    let (fp2, cap2, log2) = (fp.clone(), cap.clone(), log.clone());
    let f: SessionFactory = Box::new(move |_spec, _sid| {
        Ok(SessionParts {
            deps: fp2.attended_deps(ScriptedGate::new()),
            capture: Box::new(cap2.clone()),
            capture_cfg: CaptureConfig {
                target: CaptureTarget::Display { id: 1 },
                max_fps: 5,
                show_cursor: false,
                exclude_own_windows: true,
            },
            frame_proc: Box::new(|_f: Frame| {
                Some((Jpeg(vec![1, 2, 3]), FrameMeta { width_px: 10, height_px: 10, changed: None, is_crop: false }))
            }),
            provider: Box::new(ScriptedProvider::from_script(script).unwrap().with_log(log2.clone())),
            private_gone: None,
        })
    });
    Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f)
}

fn wait_for<T>(mut f: impl FnMut() -> Option<T>) -> T {
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(v) = f() {
            return v;
        }
        assert!(Instant::now() < end, "timed out");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn frame() -> Frame {
    Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(10.0, 10.0),
        scale: 1.0,
        origin: Point::new(0.0, 0.0),
        bgra: PooledBuf::from_vec(vec![0; 400]),
        complete: true,
    }
}

/// Starts a session and feeds one frame, so the goal turn goes out.
fn start(script: &'static str) -> (Router, FakePlatform, SentLog, String) {
    let (r, fp, log, sid, _cap) = start_with_capture(script, true);
    (r, fp, log, sid)
}

fn start_with_capture(script: &'static str, first_frame: bool) -> (Router, FakePlatform, SentLog, String, FakeCapture) {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let log = SentLog::default();
    let r = router(&fp, &cap, script, &log);
    let resp = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    wait_for(|| cap.is_running().then_some(()));
    if first_frame {
        assert!(cap.emit(frame()));
    }
    (r, fp, log, sid, cap)
}

fn texts(log: &SentLog) -> Vec<String> {
    log.lock().unwrap().iter().filter_map(|s| if let Sent::Text(t) = s { Some(t.clone()) } else { None }).collect()
}

fn systems(log: &SentLog) -> Vec<String> {
    log.lock().unwrap().iter().filter_map(|s| if let Sent::System(t) = s { Some(t.clone()) } else { None }).collect()
}

#[test]
fn the_goal_turn_is_sent_once() {
    let (r, _fp, log, sid, cap) = start_with_capture(r#"{"events":[]}"#, true);
    wait_for(|| (!texts(&log).is_empty()).then_some(()));
    // Further frames do not repeat it.
    let h = r.session(&sid).unwrap();
    let before = h.frames_sent();
    for _ in 0..5 {
        cap.emit(frame());
        std::thread::sleep(Duration::from_millis(250));
    }
    assert!(h.frames_sent() > before, "later frames must have been sent");
    let t = texts(&log);
    assert_eq!(t.len(), 1, "{t:?}");
    assert!(t[0].contains("open the pod bay doors"), "{}", t[0]);
    assert!(h.frames_sent() >= 1);
}

#[test]
fn steer_reaches_the_provider() {
    let (r, _fp, log, sid) = start(r#"{"events":[]}"#);
    wait_for(|| (!texts(&log).is_empty()).then_some(()));
    assert!(r.session(&sid).unwrap().send(EngineEvent::Steer { text: "use the left door".into() }));
    wait_for(|| texts(&log).iter().any(|t| t == "use the left door").then_some(()));
}

#[test]
fn a_tool_call_answering_the_goal_turn_is_performed() {
    let (_r, fp, _log, _sid) = start(
        r#"{"events":[],"onText":[
          {"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click at 10,10"}}]}"#,
    );
    wait_for(|| fp.input.posts().iter().any(|p| p.kind.as_str() == "click").then_some(()));
}

#[test]
fn an_idle_model_is_nudged_once() {
    let (_r, _fp, log, _sid) = start(
        r#"{"events":[],"onText":[
          {"type":"transcript","role":"model","text":"hmm","final":true},
          {"type":"transcript","role":"model","text":"hmm again","final":true}]}"#,
    );
    wait_for(|| (!systems(&log).is_empty()).then_some(()));
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(systems(&log).len(), 1, "{:?}", systems(&log));
}

const NUDGE_PREFIX: &str = "Continue toward the goal";

#[test]
fn a_model_that_acted_then_ends_a_turn_with_words_is_nudged() {
    // `say` is answered at once, so the turn that follows its result is judged afresh.
    let (_r, _fp, log, _sid) = start(
        r#"{"events":[],"onText":[
          {"type":"tool_call_done","call_id":"c1","name":"say","args":{"text":"looking"}},
          {"type":"transcript","role":"model","text":"I clicked it.","final":true}]}"#,
    );
    wait_for(|| systems(&log).iter().any(|t| t.starts_with(NUDGE_PREFIX)).then_some(()));
}

#[test]
fn saying_finished_does_not_re_arm_the_nudge() {
    let (_r, _fp, log, _sid) = start(
        r#"{"events":[],"onText":[
          {"type":"transcript","role":"model","text":"","final":true},
          {"type":"tool_call_done","call_id":"c1","name":"say","args":{"text":"I am finished"}},
          {"type":"transcript","role":"model","text":"","final":true}]}"#,
    );
    wait_for(|| systems(&log).iter().any(|t| t.starts_with(NUDGE_PREFIX)).then_some(()));
    std::thread::sleep(std::time::Duration::from_millis(800));
    let n = systems(&log).iter().filter(|t| t.starts_with(NUDGE_PREFIX)).count();
    assert_eq!(n, 1, "one nudge only");
}

#[test]
fn an_empty_turn_complete_is_nudged() {
    let (_r, _fp, log, _sid) = start(
        r#"{"events":[],"onText":[{"type":"transcript","role":"model","text":"","final":true}]}"#,
    );
    wait_for(|| systems(&log).iter().any(|t| t.starts_with(NUDGE_PREFIX)).then_some(()));
}

#[test]
fn takeover_and_handback_reach_the_model() {
    let (r, _fp, log, sid) = start(r#"{"events":[]}"#);
    wait_for(|| (!texts(&log).is_empty()).then_some(()));
    let h = r.session(&sid).unwrap();
    assert!(h.send(EngineEvent::TakeoverRequest));
    wait_for(|| systems(&log).iter().any(|t| t == "The person has control; wait.").then_some(()));
    assert!(h.send(EngineEvent::Handback));
    wait_for(|| systems(&log).iter().any(|t| t.contains("handed control back")).then_some(()));
    // No nudge ever fired while the person had control.
    assert!(!systems(&log).iter().any(|t| t.starts_with(NUDGE_PREFIX)));
}

#[test]
fn the_steer_echo_is_not_repeated_in_a_tool_result() {
    let (r, _fp, log, sid, cap) = start_with_capture(
        r#"{"events":[],"onText":[
          {"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click at 10,10"}}]}"#,
        false,
    );
    assert!(r.session(&sid).unwrap().send(EngineEvent::Steer { text: "use the left door".into() }));
    wait_for(|| texts(&log).iter().any(|t| t == "use the left door").then_some(()));
    assert!(cap.emit(frame()));
    let result = wait_for(|| {
        log.lock().unwrap().iter().find_map(|s| match s {
            Sent::ToolResult { text, .. } => Some(text.clone()),
            _ => None,
        })
    });
    assert!(!result.contains("The person says"), "{result}");
}

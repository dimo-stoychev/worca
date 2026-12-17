//! A whole session through `Router::handle`, with the fakes and a scripted provider.

use cu_core::prompt::FrameMeta;
use cu_core::seams::{CaptureConfig, CaptureTarget, Frame, Jpeg, PooledBuf};
use cu_core::geometry::{Point, Size};
use cu_fake_platform::{assert_gap_free, FakeCapture, FakePlatform, ScriptedGate};
use cu_protocol::{parse_result, parse_status, Permission, PermissionState, RuntimeFrame};
use cu_providers::scripted::ScriptedProvider;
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
        "goal": "click it", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

fn parts(fp: &FakePlatform, cap: FakeCapture, script: &str) -> SessionParts {
    SessionParts {
        deps: fp.attended_deps(ScriptedGate::new()),
        capture: Box::new(cap),
        capture_cfg: CaptureConfig {
            target: CaptureTarget::Display { id: 1 },
            max_fps: 5,
            show_cursor: false,
            exclude_own_windows: true,
        },
        frame_proc: Box::new(|_f: Frame| {
            Some((Jpeg(vec![1, 2, 3]), FrameMeta { width_px: 10, height_px: 10, changed: None, is_crop: false }))
        }),
        provider: Box::new(ScriptedProvider::from_script(script).unwrap()),
        private_gone: None,
    }
}

fn router(fp: &FakePlatform, cap: &FakeCapture, script: &'static str) -> Router {
    let (fp2, cap2) = (fp.clone(), cap.clone());
    let f: SessionFactory = Box::new(move |_spec, _sid| Ok(parts(&fp2, cap2.clone(), script)));
    Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f)
}

const CLICK_THEN_DONE: &str = r#"{"events":[
  {"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click at 10,10\ndone \"all set\""}}
]}"#;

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

fn start(r: &Router) -> String {
    let resp = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    assert_eq!(resp.body["streamPath"], format!("/v1/sessions/{sid}/stream"));
    sid
}

#[test]
fn a_session_clicks_then_ends_done() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let r = router(&fp, &cap, CLICK_THEN_DONE);
    let sid = start(&r);

    let result = wait_for(|| {
        let resp = r.handle(&req("GET", &format!("/v1/sessions/{sid}/result"), Value::Null));
        (resp.status == 200).then_some(resp.body)
    });
    let result = parse_result(&result).unwrap();
    assert_eq!(result.status.as_str(), "done");
    assert_eq!(result.actions.done, 2);

    let posts = fp.input.posts();
    assert!(posts.iter().any(|p| p.kind.as_str() == "click"), "{posts:?}");

    let status = r.handle(&req("GET", &format!("/v1/sessions/{sid}"), Value::Null));
    assert_eq!(status.status, 200);
    let status = parse_status(&status.body).unwrap();
    assert_eq!(status.phase.as_str(), "ended");
    let alias = r.handle(&req("GET", &format!("/v1/sessions/{sid}/status"), Value::Null));
    assert_eq!(alias.body, serde_json::to_value(&status).unwrap());

    // The log is gap free and ends with the result frame.
    let h = r.session(&sid).unwrap();
    let frames: Vec<RuntimeFrame> = h.frames_after(0).0;
    assert_gap_free(&frames, 1);
    assert_eq!(frames.last().unwrap().body.type_name(), "result");
    assert_eq!(status.last_seq, frames.last().unwrap().seq);
    assert!(!cap.is_running());
    assert!(fp.input.released() >= 1);

    // An ended session frees the slot.
    let again = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(again.status, 201);
}

#[test]
fn result_is_409_before_the_end_and_404_for_an_unknown_sid() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let r = router(&fp, &cap, r#"{"events":[]}"#);
    let sid = start(&r);
    let early = r.handle(&req("GET", &format!("/v1/sessions/{sid}/result"), Value::Null));
    assert_eq!((early.status, early.body["error"].as_str()), (409, Some("not-ended")));
    assert_eq!(r.handle(&req("GET", "/v1/sessions/nope/result", Value::Null)).status, 404);
    assert_eq!(r.handle(&req("GET", "/v1/sessions/nope", Value::Null)).status, 404);
}

#[test]
fn frames_from_capture_reach_the_provider() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let r = router(&fp, &cap, r#"{"events":[]}"#);
    let sid = start(&r);
    wait_for(|| cap.is_running().then_some(()));
    let frame = Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(10.0, 10.0),
        scale: 1.0,
        origin: Point::new(0.0, 0.0),
        bgra: PooledBuf::from_vec(vec![0; 400]),
        complete: true,
    };
    assert!(cap.emit(frame));
    let h = r.session(&sid).unwrap();
    wait_for(|| (h.frames_sent() >= 1).then_some(()));
}

#[test]
fn stop_frees_the_slot_and_ends_the_session() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let r = router(&fp, &cap, r#"{"events":[]}"#);
    let sid = start(&r);
    assert_eq!(r.handle(&req("POST", "/v1/sessions", spec())).status, 409);
    let stop = r.handle(&req("POST", &format!("/v1/sessions/{sid}/stop"), json!({"reason": "bye"})));
    assert_eq!(stop.status, 200);
    let result = wait_for(|| {
        let resp = r.handle(&req("GET", &format!("/v1/sessions/{sid}/result"), Value::Null));
        (resp.status == 200).then_some(resp.body)
    });
    assert_eq!(result["status"], "stopped");
    assert_eq!(r.handle(&req("POST", "/v1/sessions", spec())).status, 201);
}

#[test]
fn kill_releases_input_and_stops_the_thread() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let r = router(&fp, &cap, r#"{"events":[]}"#);
    let sid = start(&r);
    let before = fp.input.released();
    let kill = r.handle(&req("POST", "/v1/kill", json!({})));
    assert_eq!(kill.status, 200);
    assert!(fp.input.released() > before);
    wait_for(|| r.session(&sid).unwrap().is_ended().then_some(()));
    assert!(!cap.is_running());
    assert_eq!(r.handle(&req("POST", "/v1/sessions", spec())).status, 201);
}

#[test]
fn a_failing_factory_refuses_the_start_and_keeps_the_slot_free() {
    let fp = FakePlatform::new();
    let f: SessionFactory = Box::new(|_s, _sid| Err((412, json!({"error": "overlay", "message": "no panel"}))));
    let r = Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f);
    let resp = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!((resp.status, resp.body["error"].as_str()), (412, Some("overlay")));
    let again = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(again.status, 412, "the slot is not held");
}

#[test]
fn private_app_gone_ends_the_session_failed() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let gone = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let g2 = gone.clone();
    let (fp2, cap2) = (fp.clone(), cap.clone());
    let f: SessionFactory = Box::new(move |_s, _sid| {
        let g = g2.clone();
        let mut p = parts(&fp2, cap2.clone(), r#"{"events":[]}"#);
        p.private_gone = Some(Box::new(move || g.load(std::sync::atomic::Ordering::SeqCst)));
        Ok(p)
    });
    let r = Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f);
    let sid = start(&r);
    gone.store(true, std::sync::atomic::Ordering::SeqCst);
    let result = wait_for(|| {
        let resp = r.handle(&req("GET", &format!("/v1/sessions/{sid}/result"), Value::Null));
        (resp.status == 200).then_some(resp.body)
    });
    assert_eq!(result["status"], "failed");
    assert!(result["summary"].as_str().unwrap().contains("private-app-gone"));
}

struct RefusingTakeover;
impl cu_core::seams::TakeoverWatch for RefusingTakeover {
    fn start(
        &mut self,
        _l: Arc<cu_core::latch::ControlLatch>,
        _tx: std::sync::mpsc::Sender<cu_core::seams::TakeoverEvent>,
    ) -> Result<(), cu_core::seams::CuError> {
        Err(cu_core::seams::CuError::new(cu_protocol::ErrorKind::Permission, "the event tap was refused"))
    }
    fn rearm(&mut self, _p: Point) {}
    fn stop(&mut self) {}
}

#[test]
fn an_engine_that_cannot_be_built_hides_the_overlay_and_closes_the_provider() {
    let fp = FakePlatform::new();
    let closed = Arc::new(std::sync::atomic::AtomicBool::new(false));
    struct Spy(Box<dyn cu_core::prompt::RealtimeProvider>, Arc<std::sync::atomic::AtomicBool>);
    impl cu_core::prompt::RealtimeProvider for Spy {
        fn send_frame(&mut self, j: Jpeg, m: FrameMeta) -> Result<(), cu_core::seams::CuError> {
            self.0.send_frame(j, m)
        }
        fn send_tool_result(&mut self, id: &str, r: cu_core::prompt::ToolResult) -> Result<(), cu_core::seams::CuError> {
            self.0.send_tool_result(id, r)
        }
        fn send_audio(&mut self, p: &[i16], rate: u32) -> Result<(), cu_core::seams::CuError> {
            self.0.send_audio(p, rate)
        }
        fn send_text(&mut self, t: &str, role: cu_core::prompt::Role) -> Result<(), cu_core::seams::CuError> {
            self.0.send_text(t, role)
        }
        fn poll_event(&mut self) -> Option<cu_core::prompt::ProviderEvent> {
            self.0.poll_event()
        }
        fn frame_policy(&self) -> cu_core::prompt::FramePolicy {
            self.0.frame_policy()
        }
        fn close(&mut self) {
            self.1.store(true, std::sync::atomic::Ordering::SeqCst);
            self.0.close()
        }
    }
    let (fp2, c2) = (fp.clone(), closed.clone());
    let f: SessionFactory = Box::new(move |_s, _sid| {
        let mut p = parts(&fp2, FakeCapture::new(), r#"{"events":[]}"#);
        p.deps.takeover = Some(Box::new(RefusingTakeover));
        p.provider = Box::new(Spy(p.provider, c2.clone()));
        Ok(p)
    });
    let r = Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f);
    let resp = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(resp.status, 412, "{:?}", resp.body);
    assert!(fp.overlay.is_hidden(), "the overlay must not stay on screen");
    assert!(closed.load(std::sync::atomic::Ordering::SeqCst), "the provider must be closed");
}

#[test]
fn a_kill_is_answered_while_a_start_is_still_connecting_and_cancels_it() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let fp = FakePlatform::new();
    let release = Arc::new(AtomicBool::new(false));
    let entered = Arc::new(AtomicBool::new(false));
    let (fp2, rel, ent) = (fp.clone(), release.clone(), entered.clone());
    let f: SessionFactory = Box::new(move |_s, _sid| {
        ent.store(true, Ordering::SeqCst);
        while !rel.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(5));
        }
        Ok(parts(&fp2, FakeCapture::new(), r#"{"events":[]}"#))
    });
    let r = Arc::new(Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f));
    let r2 = r.clone();
    let starter = std::thread::spawn(move || r2.handle(&req("POST", "/v1/sessions", spec())));
    wait_for(|| entered.load(Ordering::SeqCst).then_some(()));

    let t = Instant::now();
    let killed = r.handle(&req("POST", "/v1/kill", Value::Null));
    assert_eq!(killed.status, 200);
    assert!(t.elapsed() < Duration::from_secs(2), "a kill must not wait for the provider connect");
    // The slot stays taken until the cancelled build has been torn down.
    assert_eq!(r.handle(&req("POST", "/v1/sessions", spec())).status, 409);

    release.store(true, Ordering::SeqCst);
    let first = starter.join().unwrap();
    assert_eq!((first.status, first.body["error"].as_str()), (409, Some("cancelled")));
    assert!(fp.overlay.is_hidden());
    // Now the slot is free again.
    let f2 = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(f2.status, 201, "{:?}", f2.body);
}

#[test]
fn a_stop_returns_only_after_the_old_worker_has_torn_down() {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let r = router(&fp, &cap, r#"{"events":[]}"#);
    let sid = start(&r);
    let stopped = r.handle(&req("POST", &format!("/v1/sessions/{sid}/stop"), json!({})));
    assert_eq!(stopped.status, 200);
    assert!(fp.overlay.is_hidden(), "teardown finished before the stop answered");
    assert!(!cap.is_running());
    let next = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(next.status, 201);
}

#[test]
fn a_start_that_times_out_returns_only_after_its_worker_has_torn_down() {
    use cu_protocol::parse_start_spec;
    use cu_server::session::SessionHandle;
    use std::sync::atomic::{AtomicBool, Ordering};
    let fp = FakePlatform::new();
    let fp2 = fp.clone();
    let f: Arc<SessionFactory> = Arc::new(Box::new(move |_s, _sid| {
        std::thread::sleep(Duration::from_millis(400));
        Ok(parts(&fp2, FakeCapture::new(), r#"{"events":[]}"#))
    }));
    let spec = parse_start_spec(&spec()).unwrap();
    let cancel = Arc::new(AtomicBool::new(false));
    let t = Instant::now();
    let out = SessionHandle::spawn_with_timeout(spec, "s1".into(), f, cancel.clone(), Duration::from_millis(50));
    assert!(out.is_err());
    assert!(cancel.load(Ordering::SeqCst));
    assert!(t.elapsed() >= Duration::from_millis(400), "the slot must not free before the worker is gone");
    assert!(fp.overlay.is_hidden(), "the old worker hid its overlay before the slot freed");
}

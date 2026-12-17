//! `build_session` through a `Router`, with the fake platform and a scripted provider.
//! The live pieces (real capture, overlay, provider key) are the `#[ignore]` tests at the end.

#[path = "../src/session.rs"]
#[allow(dead_code)]
mod session;

use cu_core::geometry::{Point, Rect, Size};
use cu_core::prompt::{ProviderConfig, RealtimeProvider};
use cu_core::seams::{
    AxCheck, CaptureTarget, ChangeGate, CuError, Encoder, Frame, Input, Jpeg, Mask, Overlay, PooledBuf,
    TakeoverWatch,
};
use cu_fake_platform::{FakeCapture, FakePlatform};
use cu_protocol::{ErrorKind, JudgeSpec, Permission, PermissionState};
use cu_providers::judge::JudgeTransport;
use cu_providers::scripted::ScriptedProvider;
use cu_server::rest::{PermissionProbe, Request, Router};
use cu_server::session::SessionFactory;
use serde_json::{json, Value};
use session::{build_session, CaptureKit, Platform};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const SECRET: &str = "0123456789abcdef0123456789abcdef";
const TOKEN: &str = "sk-very-secret-token-123";

struct AllGranted;
impl PermissionProbe for AllGranted {
    fn state(&self, _p: Permission) -> PermissionState {
        PermissionState::Granted
    }
}

struct EveryChange;
impl ChangeGate for EveryChange {
    fn check(&mut self, f: &Frame) -> Option<Rect> {
        Some(Rect::new(0.0, 0.0, f.px.w, f.px.h))
    }
    fn reset(&mut self) {}
}

struct TinyEncoder;
impl Encoder for TinyEncoder {
    fn jpeg(&self, _f: &Frame, _m: &Mask, _e: u32, _q: f32) -> Result<Jpeg, CuError> {
        Ok(Jpeg(vec![1, 2, 3]))
    }
}

#[derive(Clone)]
struct TestPlatform {
    fp: FakePlatform,
    cap: FakeCapture,
    script: &'static str,
    overlay_fails: bool,
    gone: Arc<AtomicBool>,
    seen: Arc<Mutex<Vec<ProviderConfig>>>,
    overlays: Arc<Mutex<u32>>,
    takeovers: Arc<Mutex<u32>>,
}

impl TestPlatform {
    fn new(script: &'static str) -> Self {
        TestPlatform {
            fp: FakePlatform::new(),
            cap: FakeCapture::new(),
            script,
            overlay_fails: false,
            gone: Arc::new(AtomicBool::new(false)),
            seen: Arc::new(Mutex::new(Vec::new())),
            overlays: Arc::new(Mutex::new(0)),
            takeovers: Arc::new(Mutex::new(0)),
        }
    }
}

impl Platform for TestPlatform {
    fn ax(&self) -> Arc<dyn AxCheck> {
        Arc::new(self.fp.screen.clone())
    }
    fn input(&self) -> Arc<dyn Input> {
        Arc::new(self.fp.input.clone())
    }
    fn capture(&self, _target: &CaptureTarget) -> CaptureKit {
        let gone = self.gone.clone();
        CaptureKit {
            capture: Box::new(self.cap.clone()),
            private_gone: Some(Box::new(move || gone.load(Ordering::SeqCst))),
            keep_only: None,
        }
    }
    fn gate(&self) -> Box<dyn ChangeGate> {
        Box::new(EveryChange)
    }
    fn encoder(&self) -> Box<dyn Encoder> {
        Box::new(TinyEncoder)
    }
    fn overlay(&self, initial: &cu_core::seams::OverlayState) -> Result<Box<dyn Overlay>, CuError> {
        *self.overlays.lock().unwrap() += 1;
        if self.overlay_fails {
            return Err(CuError::new(ErrorKind::Internal, "no main run loop"));
        }
        let o = self.fp.overlay.clone();
        o.show(initial);
        Ok(Box::new(o))
    }
    fn takeover(&self) -> Box<dyn TakeoverWatch> {
        *self.takeovers.lock().unwrap() += 1;
        Box::new(self.fp.takeover.clone())
    }
    fn provider(&self, cfg: ProviderConfig) -> Result<Box<dyn RealtimeProvider>, CuError> {
        self.seen.lock().unwrap().push(cfg);
        Ok(Box::new(ScriptedProvider::from_script(self.script)?))
    }
    fn judge_transport(&self, _spec: &JudgeSpec) -> Option<Arc<dyn JudgeTransport>> {
        None
    }
}

fn spec(mode: &str, private: Value) -> Value {
    json!({
        "goal": "click it", "mode": mode,
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": TOKEN}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": private,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

fn req(method: &str, path: &str, body: Value) -> Request {
    Request { method: method.into(), path: path.into(), authorization: Some(format!("Bearer {SECRET}")), body }
}

fn router(p: &TestPlatform) -> Router {
    let p2 = p.clone();
    let f: SessionFactory = Box::new(move |spec, sid| build_session(spec, sid, &p2));
    Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(p.fp.input.clone())).with_session_factory(f)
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

fn result_of(r: &Router, sid: &str) -> Value {
    wait_for(|| {
        let resp = r.handle(&req("GET", &format!("/v1/sessions/{sid}/result"), Value::Null));
        (resp.status == 200).then_some(resp.body)
    })
}

const CLICK_THEN_DONE: &str = r#"{"events":[
  {"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click at 10,10\ndone \"all set\""}}
]}"#;

fn one_frame() -> Frame {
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

#[test]
fn an_attended_session_runs_end_to_end_with_overlay_and_takeover() {
    let p = TestPlatform::new(CLICK_THEN_DONE);
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", spec("attended", Value::Null)));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    let sid = resp.body["sid"].as_str().unwrap().to_string();

    let result = result_of(&r, &sid);
    assert_eq!(result["status"], "done");
    assert!(p.fp.input.posts().iter().any(|x| x.kind.as_str() == "click"));
    assert_eq!(*p.overlays.lock().unwrap(), 1);
    assert_eq!(*p.takeovers.lock().unwrap(), 1);
    assert!(p.fp.takeover.is_started());
    let shown = p.fp.overlay.shown();
    assert!(!shown.is_empty(), "the overlay got its first state");
    assert!(!p.cap.is_running());

    let status = r.handle(&req("GET", &format!("/v1/sessions/{sid}"), Value::Null));
    assert_eq!(status.status, 200);
    assert_eq!(status.body["phase"], "ended");
    let h = r.session(&sid).unwrap();
    let (frames, last) = h.frames_after(0);
    assert_eq!(frames.last().unwrap().body.type_name(), "result");
    assert_eq!(last, frames.last().unwrap().seq);
}

#[test]
fn capture_frames_go_through_the_pipeline_to_the_provider() {
    let p = TestPlatform::new(r#"{"events":[]}"#);
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", spec("attended", Value::Null)));
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    wait_for(|| p.cap.is_running().then_some(()));
    assert!(p.cap.emit(one_frame()));
    let h = r.session(&sid).unwrap();
    wait_for(|| (h.frames_sent() >= 1).then_some(()));
    // The capture was asked not to see worca-cu's own windows.
    assert!(matches!(p.cap.target(), Some(CaptureTarget::Display { .. })));
}

#[test]
fn a_failed_overlay_refuses_an_attended_start_and_frees_the_slot() {
    let mut p = TestPlatform::new(CLICK_THEN_DONE);
    p.overlay_fails = true;
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", spec("attended", Value::Null)));
    assert!(matches!(resp.status, 412 | 500), "{resp:?}");
    assert_eq!(resp.body["error"], "overlay");
    assert!(p.fp.input.posts().is_empty(), "no engine ran");
    assert!(p.seen.lock().unwrap().is_empty(), "the provider was never connected");
    assert!(!p.cap.is_running());
    let again = r.handle(&req("POST", "/v1/sessions", spec("attended", Value::Null)));
    assert_eq!(again.body["error"], "overlay", "the slot is not held");
}

#[test]
fn the_token_reaches_only_the_provider_and_never_a_debug_or_a_frame() {
    let p = TestPlatform::new(CLICK_THEN_DONE);
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", spec("attended", Value::Null)));
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    result_of(&r, &sid);
    let seen = p.seen.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].token.expose(), TOKEN);
    assert_eq!(seen[0].id, "gemini-live");
    assert_eq!(seen[0].model, "m");
    assert!(!format!("{:?}", seen[0]).contains(TOKEN));
    let (frames, _) = r.session(&sid).unwrap().frames_after(0);
    for f in frames {
        assert!(!format!("{f:?}").contains(TOKEN));
    }
    assert!(!resp.body.to_string().contains(TOKEN));
}

#[test]
fn a_refusal_from_the_provider_does_not_carry_the_token() {
    struct Failing(TestPlatform);
    impl Platform for Failing {
        fn ax(&self) -> Arc<dyn AxCheck> { self.0.ax() }
        fn input(&self) -> Arc<dyn Input> { self.0.input() }
        fn capture(&self, t: &CaptureTarget) -> CaptureKit { self.0.capture(t) }
        fn gate(&self) -> Box<dyn ChangeGate> { self.0.gate() }
        fn encoder(&self) -> Box<dyn Encoder> { self.0.encoder() }
        fn overlay(&self, s: &cu_core::seams::OverlayState) -> Result<Box<dyn Overlay>, CuError> { self.0.overlay(s) }
        fn takeover(&self) -> Box<dyn TakeoverWatch> { self.0.takeover() }
        fn provider(&self, _cfg: ProviderConfig) -> Result<Box<dyn RealtimeProvider>, CuError> {
            Err(CuError::new(ErrorKind::Provider, "Model authentication failed: the API key was refused."))
        }
        fn judge_transport(&self, s: &JudgeSpec) -> Option<Arc<dyn JudgeTransport>> { self.0.judge_transport(s) }
    }
    let base = TestPlatform::new(CLICK_THEN_DONE);
    let f = Failing(base.clone());
    let s: cu_protocol::StartSpec = cu_protocol::parse_start_spec(&spec("attended", Value::Null)).unwrap();
    let err = build_session(&s, "s1", &f).err().expect("refused");
    assert!(!err.1.to_string().contains(TOKEN));
    assert_eq!(err.1["error"], "provider");
    assert!(base.fp.overlay.is_hidden(), "the overlay is taken down again");
}

#[test]
fn an_unattended_session_starts_without_overlay_or_takeover() {
    let p = TestPlatform::new(CLICK_THEN_DONE);
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", spec("unattended", Value::Null)));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    assert_eq!(result_of(&r, &sid)["status"], "done");
    assert_eq!(*p.overlays.lock().unwrap(), 0);
    assert_eq!(*p.takeovers.lock().unwrap(), 0);
}

#[test]
fn a_private_app_spec_targets_that_app_and_its_exit_ends_the_session() {
    let p = TestPlatform::new(r#"{"events":[]}"#);
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", spec("attended", json!({"id": "com.example.Notes"}))));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    wait_for(|| p.cap.is_running().then_some(()));
    match p.cap.target() {
        Some(CaptureTarget::App { bundle_id, .. }) => assert_eq!(bundle_id, "com.example.Notes"),
        other => panic!("expected an app target, got {other:?}"),
    }
    p.gone.store(true, Ordering::SeqCst);
    let result = result_of(&r, &sid);
    assert_eq!(result["status"], "failed");
    assert!(result["summary"].as_str().unwrap().contains("private-app-gone"));
}

#[test]
fn a_requested_judge_without_a_transport_refuses_the_start_and_hides_the_overlay() {
    let p = TestPlatform::new(CLICK_THEN_DONE);
    let mut v = spec("attended", Value::Null);
    v["judge"] = json!({"provider": "gemini-live", "model": "j", "auth": {"kind": "bearer", "token": "jt"}});
    let r = router(&p);
    let resp = r.handle(&req("POST", "/v1/sessions", v));
    assert_eq!((resp.status, resp.body["error"].as_str()), (412, Some("judge")), "{:?}", resp.body);
    assert!(p.fp.overlay.is_hidden(), "the overlay shown first is taken down again");
    let again = r.handle(&req("POST", "/v1/sessions", spec("attended", Value::Null)));
    assert_eq!(again.status, 201, "the slot is free");
}

// ---- live, run by hand: see docs/computer-use-macos.md, "Manual checks" ----

#[cfg(target_os = "macos")]
#[test]
#[ignore = "needs Screen Recording, a display and the AppKit main thread (docs/computer-use-macos.md)"]
fn live_mac_platform_builds_capture_and_ax() {
    let p = session::MacPlatform::new();
    let _ = p.ax();
    let kit = p.capture(&CaptureTarget::Display { id: 0 });
    assert!(kit.private_gone.is_some());
}

#[cfg(target_os = "macos")]
#[test]
#[ignore = "needs a real provider key in WORCA_CU_LIVE_KEY (docs/computer-use-macos.md)"]
fn live_gemini_connects_with_a_real_key() {
    let key = std::env::var("WORCA_CU_LIVE_KEY").expect("WORCA_CU_LIVE_KEY");
    let p = session::MacPlatform::new();
    let cfg = ProviderConfig {
        id: "gemini-live".into(),
        model: "gemini-2.0-flash-live-001".into(),
        token: cu_core::prompt::Secret::new(key),
        goal: "say hello".into(),
        locale: None,
        tools: cu_core::prompt::tool_decls(),
        voice: false,
        system: cu_core::prompt::system_prompt("say hello", None),
    };
    assert!(p.provider(cfg).is_ok());
}

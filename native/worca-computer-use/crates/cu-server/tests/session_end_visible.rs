//! Why a session ended is visible as frames, and a blocking OS call at the end
//! cannot stall the session thread.

use cu_core::geometry::Point;
use cu_core::latch::ControlLatch;
use cu_core::prompt::FrameMeta;
use cu_core::seams::{CaptureConfig, CaptureTarget, CuError, Frame, Input, Jpeg, PostReport, ResolvedAction};
use cu_fake_platform::{FakeCapture, FakePlatform, ScriptedGate};
use cu_protocol::{Permission, PermissionState, RuntimeBody};
use cu_providers::scripted::ScriptedProvider;
use cu_server::rest::{PermissionProbe, Router};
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

/// An input whose `release_all` blocks for a long time, like the OS call that hung.
struct StuckInput(FakePlatform);
impl Input for StuckInput {
    fn post(&self, a: &ResolvedAction, l: &ControlLatch) -> Result<PostReport, CuError> {
        self.0.input.post(a, l)
    }
    fn release_all(&self) -> Result<(), CuError> {
        std::thread::sleep(Duration::from_secs(6));
        Ok(())
    }
    fn pointer(&self) -> Point {
        self.0.input.pointer()
    }
}

fn spec() -> Value {
    json!({
        "goal": "x", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

fn router(stuck: bool, script: &'static str) -> Router {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let fp2 = fp.clone();
    let f: SessionFactory = Box::new(move |_s, _sid| {
        let mut deps = fp2.attended_deps(ScriptedGate::new());
        if stuck {
            deps.input = Arc::new(StuckInput(fp2.clone()));
        }
        Ok(SessionParts {
            deps,
            capture: Box::new(cap.clone()),
            capture_cfg: CaptureConfig {
                target: CaptureTarget::Display { id: 1 },
                max_fps: 5,
                show_cursor: false,
                exclude_own_windows: true,
            },
            frame_proc: Box::new(|_f: Frame| {
                Some((Jpeg(vec![1]), FrameMeta { width_px: 1, height_px: 1, changed: None, is_crop: false }))
            }),
            provider: Box::new(ScriptedProvider::from_script(script).unwrap()),
            private_gone: None,
        })
    });
    Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f)
}

fn start(r: &Router) -> Arc<cu_server::session::SessionHandle> {
    let resp = r.handle(&cu_server::rest::Request {
        method: "POST".into(),
        path: "/v1/sessions".into(),
        authorization: Some(format!("Bearer {SECRET}")),
        body: spec(),
    });
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    r.session(resp.body["sid"].as_str().unwrap()).unwrap()
}

const ERR_NOW: &str = r#"{"events":[{"type":"error","message":"provider said no"}]}"#;

#[test]
fn an_immediate_provider_error_ends_failed_with_visible_frames() {
    let r = router(false, ERR_NOW);
    let h = start(&r);
    let end = Instant::now() + Duration::from_secs(3);
    while !h.is_ended() {
        assert!(Instant::now() < end, "the session hung");
        std::thread::sleep(Duration::from_millis(10));
    }
    let frames = h.frames_after(0).0;
    assert!(
        frames.iter().any(|f| matches!(&f.body, RuntimeBody::Error(e) if e.message == "provider said no" && e.fatal)),
        "{frames:?}"
    );
    assert!(
        frames.iter().any(|f| matches!(&f.body, RuntimeBody::Log(l) if l.message.contains("session ended: failed") && l.message.contains("provider said no"))),
        "{frames:?}"
    );
    assert_eq!(h.result().unwrap().status.as_str(), "failed");
}

#[test]
fn a_stuck_release_all_neither_stalls_status_nor_withholds_the_result() {
    let r = router(true, ERR_NOW);
    let h = start(&r);
    let began = Instant::now();
    while !h.is_ended() {
        // status stays answerable the whole time.
        let t = Instant::now();
        let _ = h.status();
        assert!(t.elapsed() < Duration::from_millis(300));
        assert!(began.elapsed() < Duration::from_secs(4), "the result waited for the stuck call");
        std::thread::sleep(Duration::from_millis(10));
    }
    let frames = h.frames_after(0).0;
    assert!(
        frames.iter().any(|f| matches!(&f.body, RuntimeBody::Log(l) if l.message.contains("release_all"))),
        "a timeout is logged: {frames:?}"
    );
    assert_eq!(frames.last().unwrap().body.type_name(), "result");
}

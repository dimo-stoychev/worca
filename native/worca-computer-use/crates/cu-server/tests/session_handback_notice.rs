//! After a hand-back the model is told so, and not to repeat what is done.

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

fn frame_with(px: (f64, f64), scale: f64, origin: (f64, f64)) -> Frame {
    Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(px.0, px.1),
        scale,
        origin: Point::new(origin.0, origin.1),
        bgra: PooledBuf::from_vec(vec![0; 400]),
        complete: true,
    }
}

fn systems(log: &SentLog) -> Vec<String> {
    log.lock().unwrap().iter().filter_map(|s| if let Sent::System(t) = s { Some(t.clone()) } else { None }).collect()
}

fn begin(script: &'static str) -> (Router, FakePlatform, SentLog, String, FakeCapture) {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let log = SentLog::default();
    let r = router(&fp, &cap, script, &log);
    let resp = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    let sid = resp.body["sid"].as_str().unwrap().to_string();
    wait_for(|| cap.is_running().then_some(()));
    (r, fp, log, sid, cap)
}

fn frame() -> Frame {
    frame_with((10.0, 10.0), 1.0, (0.0, 0.0))
}

#[test]
fn the_handback_notice_tells_the_model_not_to_repeat() {
    let (r, _fp, log, sid, cap) = begin(r#"{"events":[]}"#);
    assert!(cap.emit(frame()));
    let h = r.session(&sid).unwrap();
    wait_for(|| (h.frames_sent() > 0).then_some(()));
    assert!(h.send(EngineEvent::TakeoverRequest));
    wait_for(|| systems(&log).iter().any(|t| t.contains("has control")).then_some(()));
    assert!(h.send(EngineEvent::Handback));
    let t = wait_for(|| systems(&log).into_iter().find(|t| t.contains("handed")));
    assert!(t.contains("Do not repeat"), "{t}");
    assert!(t.contains("changed the screen"), "{t}");
}

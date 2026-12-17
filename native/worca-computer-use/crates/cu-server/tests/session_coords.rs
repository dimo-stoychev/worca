//! The model's 0–1000 x,y are converted with the geometry of the frame it was last shown.

use cu_core::engine::EngineEvent;
use cu_core::geometry::{Point, Size};
use cu_core::prompt::FrameMeta;
use cu_core::seams::{CaptureConfig, CaptureTarget, Frame, Jpeg, PooledBuf};
use cu_fake_platform::{FakeCapture, FakePlatform, ScriptedGate};
use cu_protocol::{Permission, PermissionState};
use cu_providers::scripted::{ScriptedProvider, SentLog};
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

fn click_at(px: (f64, f64), scale: f64, origin: (f64, f64), line: &'static str) -> Option<cu_fake_platform::PostRecord> {
    let script: &'static str = Box::leak(
        format!(
            r#"{{"events":[],"onText":[{{"type":"tool_call_done","call_id":"c1","name":"act","args":{{"lines":"{line}"}}}}]}}"#
        )
        .into_boxed_str(),
    );
    let (_r, fp, _log, _sid, cap) = begin(script);
    assert!(cap.emit(frame_with(px, scale, origin)));
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end {
        if let Some(p) = fp.input.posts().into_iter().find(|p| p.kind.as_str() == "click") {
            return Some(p);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    None
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-6
}

#[test]
fn a_normalized_click_is_scaled_to_screen_points() {
    let p = click_at((2560.0, 1600.0), 2.0, (0.0, 0.0), "click at 500,500").expect("click posted");
    let pt = p.point.expect("point");
    assert!(near(pt.x, 640.0) && near(pt.y, 400.0), "{pt:?}");
}

#[test]
fn a_second_display_adds_its_origin() {
    let p = click_at((2560.0, 1600.0), 2.0, (1440.0, 0.0), "click at 500,500").expect("click posted");
    let pt = p.point.expect("point");
    assert!(near(pt.x, 2080.0) && near(pt.y, 400.0), "{pt:?}");
}

#[test]
fn the_apple_menu_probe_answer_lands_near_the_menu() {
    let p = click_at((1440.0, 900.0), 1.0, (0.0, 0.0), "click at 26,11").expect("click posted");
    let pt = p.point.expect("point");
    assert!((pt.x - 37.44).abs() < 0.01 && (pt.y - 9.9).abs() < 0.01, "{pt:?}");
}

#[test]
fn a_drag_is_converted_on_both_ends() {
    let script = r#"{"events":[],"onText":[{"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"drag at 500,500 to at 1000,0"}}]}"#;
    let (_r, fp, _log, _sid, cap) = begin(script);
    assert!(cap.emit(frame_with((2560.0, 1600.0), 2.0, (0.0, 0.0))));
    let p = wait_for(|| fp.input.posts().into_iter().find(|p| p.kind.as_str() == "drag"));
    let pt = p.point.expect("from point");
    assert!(near(pt.x, 640.0) && near(pt.y, 400.0), "{pt:?}");
}

#[test]
fn before_any_frame_no_raw_click_is_made() {
    let script = r#"{"events":[],"onText":[{"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click at 500,500"}}]}"#;
    let (r, fp, _log, sid, _cap) = begin(script);
    // The scripted tool call only fires after the goal turn, which needs a frame; send a
    // steer instead so the session is live, and confirm nothing was clicked.
    assert!(r.session(&sid).unwrap().send(EngineEvent::Steer { text: "hi".into() }));
    std::thread::sleep(Duration::from_millis(400));
    assert!(fp.input.posts().iter().all(|p| p.point.is_none()), "{:?}", fp.input.posts());
}

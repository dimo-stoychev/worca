//! `open app "Name"` is resolved to a bundle id before the gate and the post.
use cu_core::geometry::{Point, Size};
use cu_core::seams::{CaptureConfig, CaptureTarget, Frame, Jpeg, PooledBuf};
use cu_core::prompt::FrameMeta;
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
        "goal": "open an app", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

fn run(line: &str) -> (FakePlatform, SentLog) {
    let script: &'static str = Box::leak(
        format!(
            r#"{{"events":[],"onText":[{{"type":"tool_call_done","call_id":"c1","name":"act","args":{{"lines":"{}"}}}}]}}"#,
            line.replace('"', "\\\"").replace('\n', "\\n")
        )
        .into_boxed_str(),
    );
    let fp = FakePlatform::new();
    fp.screen.add_app("com.apple.TextEdit", "TextEdit");
    let cap = FakeCapture::new();
    let log = SentLog::default();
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
                Some((Jpeg(vec![1]), FrameMeta { width_px: 10, height_px: 10, changed: None, is_crop: false }))
            }),
            provider: Box::new(ScriptedProvider::from_script(script).unwrap().with_log(log2.clone())),
            private_gone: None,
        })
    });
    let r = Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f);
    let resp = r.handle(&req("POST", "/v1/sessions", spec()));
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    // The router stays alive for the session's life.
    std::mem::forget(r);
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end && !cap.is_running() {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(cap.emit(Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(100.0, 100.0),
        scale: 1.0,
        origin: Point::new(0.0, 0.0),
        bgra: PooledBuf::from_vec(vec![0; 400]),
        complete: true,
    }));
    (fp, log)
}

fn wait_posts(fp: &FakePlatform) -> Vec<cu_fake_platform::PostRecord> {
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end {
        let p = fp.input.posts();
        if !p.is_empty() {
            return p;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    vec![]
}

#[test]
fn an_app_name_is_posted_with_the_resolved_bundle_id() {
    for line in ["open app \"TextEdit\"", "open app \"TextEdit.app\""] {
        let (fp, _log) = run(line);
        let posts = wait_posts(&fp);
        let app = posts[0].app.clone().expect("the post carries the app");
        assert_eq!((app.id.as_str(), app.name.as_str()), ("com.apple.TextEdit", "TextEdit"), "{line}");
    }
}

#[test]
fn an_unknown_app_name_is_a_tool_error_and_nothing_is_posted() {
    let (fp, log) = run("open app \"NoSuchThing\"");
    let end = Instant::now() + Duration::from_secs(3);
    let mut text = None;
    while Instant::now() < end && text.is_none() {
        text = format!("{:?}", log.lock().unwrap()).contains("no app named").then_some(());
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(text.is_some(), "the model must hear: no app named; sent: {:?}", log.lock().unwrap());
    assert!(fp.input.posts().is_empty());
}

#[test]
fn a_failed_app_lookup_drops_the_rest_of_the_call() {
    let (fp, log) = run("open app \"NoSuchThing\"\nkey cmd+n");
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end && !format!("{:?}", log.lock().unwrap()).contains("no app named") {
        std::thread::sleep(Duration::from_millis(10));
    }
    std::thread::sleep(Duration::from_millis(200));
    assert!(fp.input.posts().is_empty(), "{:?}", fp.input.posts());
    assert!(format!("{:?}", log.lock().unwrap()).contains("did not run"));
}

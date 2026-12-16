use cu_fake_platform::FakeInput;
use cu_protocol::{Permission, PermissionState};
use cu_server::rest::{PermissionProbe, Request, Router};
use serde_json::{json, Value};
use std::sync::Arc;

const SECRET: &str = "0123456789abcdef0123456789abcdef";

struct Probe(Vec<Permission>);
impl PermissionProbe for Probe {
    fn state(&self, p: Permission) -> PermissionState {
        if self.0.contains(&p) { PermissionState::Denied } else { PermissionState::Granted }
    }
}

fn router(missing: Vec<Permission>) -> Router {
    Router::new(SECRET.to_string(), Arc::new(Probe(missing)), Arc::new(FakeInput::new()))
}

fn req(method: &str, path: &str, token: Option<&str>, body: Value) -> Request {
    Request {
        method: method.into(),
        path: path.into(),
        authorization: token.map(|t| format!("Bearer {t}")),
        body,
    }
}

fn spec() -> Value {
    json!({
        "goal": "open notes", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

#[test]
fn only_healthz_is_open() {
    let r = router(vec![]);
    assert_eq!(r.handle(&req("GET", "/healthz", None, Value::Null)).status, 200);
    assert_eq!(r.handle(&req("GET", "/v1/info", None, Value::Null)).status, 401);
    assert_eq!(r.handle(&req("GET", "/v1/info", Some("wrong"), Value::Null)).status, 401);
    assert_eq!(r.handle(&req("GET", "/v1/info", Some(SECRET), Value::Null)).status, 200);
}

#[test]
fn second_live_session_is_busy() {
    let r = router(vec![]);
    assert_eq!(r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec())).status, 201);
    let second = r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec()));
    assert_eq!(second.status, 409);
    assert_eq!(second.body["error"], "busy");
}

#[test]
fn missing_permission_gives_412() {
    let r = router(vec![Permission::Accessibility]);
    let res = r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec()));
    assert_eq!(res.status, 412);
    assert_eq!(res.body["error"], "permission");
    assert_eq!(res.body["missing"], json!(["accessibility"]));
}

#[test]
fn bad_spec_gives_400() {
    let r = router(vec![]);
    let mut s = spec();
    s["goal"] = json!("");
    let res = r.handle(&req("POST", "/v1/sessions", Some(SECRET), s));
    assert_eq!(res.status, 400);
    assert_eq!(res.body["error"], "spec");
    assert!(res.body["message"].is_string());
}

#[test]
fn kill_releases_input_and_frees_the_slot_and_sids_differ() {
    let input = FakeInput::new();
    let r = Router::new(SECRET.to_string(), Arc::new(Probe(vec![])), Arc::new(input.clone()));
    let first = r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec()));
    assert_eq!(first.status, 201);
    let killed = r.handle(&req("POST", "/v1/kill", Some(SECRET), Value::Null));
    assert_eq!(killed.status, 200);
    assert_eq!(input.released(), 1);
    let second = r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec()));
    assert_eq!(second.status, 201);
    assert_ne!(first.body["sid"], second.body["sid"]);
}

#[test]
fn kill_clears_the_latch_before_the_release() {
    use cu_core::latch::ControlLatch;
    use cu_server::deadman::Deadman;
    use std::time::Duration;
    let latch = Arc::new(ControlLatch::new());
    let input = FakeInput::new();
    let r = Router::new(SECRET.to_string(), Arc::new(Probe(vec![])), Arc::new(input.clone()));
    r.attach_deadman(Arc::new(Deadman::new(latch.clone(), Arc::new(input.clone()), Duration::ZERO)));
    assert_eq!(r.handle(&req("POST", "/v1/kill", Some(SECRET), Value::Null)).status, 200);
    assert!(!latch.armed());
}

#[test]
fn stopping_a_session_frees_the_slot() {
    let r = router(vec![]);
    let sid = r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec())).body["sid"].as_str().unwrap().to_string();
    let other = r.handle(&req("POST", &format!("/v1/sessions/{sid}x/stop"), Some(SECRET), Value::Null));
    assert_eq!(other.status, 404);
    let stop = r.handle(&req("POST", &format!("/v1/sessions/{sid}/stop"), Some(SECRET), Value::Null));
    assert_eq!(stop.status, 200);
    assert_eq!(r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec())).status, 201);
}

#[test]
fn a_platform_refusal_ends_start_before_the_permission_check() {
    let r = router(vec![Permission::Accessibility]).with_start_refusal(Box::new(|b| {
        (b["mode"] == "attended").then(|| (400, json!({"error": "spec", "message": "nope"})))
    }));
    let res = r.handle(&req("POST", "/v1/sessions", Some(SECRET), spec()));
    assert_eq!(res.status, 400);
    assert_eq!(res.body["message"], "nope");
    let mut un = spec();
    un["mode"] = json!("unattended");
    assert_eq!(r.handle(&req("POST", "/v1/sessions", Some(SECRET), un)).status, 201);
}

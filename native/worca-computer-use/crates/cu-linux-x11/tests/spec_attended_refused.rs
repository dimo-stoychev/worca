//! A StartSpec with `mode:"attended"` on Linux is refused by the server with the contract's 400, before any permission check.

use cu_fake_platform::FakeInput;
use cu_linux_x11::permissions::{attended_refusal, state};
use cu_protocol::{Permission, PermissionState};
use cu_server::rest::{PermissionProbe, Request, Router};
use serde_json::{json, Value};
use std::sync::Arc;

const SECRET: &str = "0123456789abcdef0123456789abcdef";

struct LinuxProbe;
impl PermissionProbe for LinuxProbe {
    fn state(&self, p: Permission) -> PermissionState {
        state(p)
    }
}

fn post(r: &Router, mode: &str) -> (u16, Value) {
    let body = json!({
        "goal": "g", "mode": mode,
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {"allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [], "reviewWords": [],
                   "pauseBeforeMs": 0, "privateApp": null, "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null}
    });
    let res = r.handle(&Request { method: "POST".into(), path: "/v1/sessions".into(), authorization: Some(format!("Bearer {SECRET}")), body });
    (res.status, res.body)
}

#[test]
fn attended_spec_gets_a_400_spec_error_from_the_server() {
    let r = Router::new(SECRET.into(), Arc::new(LinuxProbe), Arc::new(FakeInput::new())).with_start_refusal(Box::new(attended_refusal));
    let (status, body) = post(&r, "attended");
    assert_eq!(status, 400);
    assert_eq!(body["error"], "spec");
    assert_eq!(body["message"], "attended mode is not supported on linux");
    assert_eq!(post(&r, "unattended").0, 201);
}

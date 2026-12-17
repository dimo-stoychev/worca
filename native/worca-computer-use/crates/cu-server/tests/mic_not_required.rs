//! The StartSpec carries no voice request, so a session never needs Microphone.
use cu_fake_platform::FakeInput;
use cu_protocol::{Permission, PermissionState};
use cu_server::rest::{PermissionProbe, Request, Router};
use serde_json::{json, Value};
use std::sync::Arc;

const SECRET: &str = "0123456789abcdef0123456789abcdef";

/// Everything granted except the listed permissions.
struct Probe(Vec<Permission>);
impl PermissionProbe for Probe {
    fn state(&self, p: Permission) -> PermissionState {
        if self.0.contains(&p) { PermissionState::Denied } else { PermissionState::Granted }
    }
}

fn start(denied: Vec<Permission>, mode: &str) -> (u16, Value) {
    let r = Router::new(SECRET.to_string(), Arc::new(Probe(denied)), Arc::new(FakeInput::new()));
    let body = json!({
        "goal": "open notes", "mode": mode,
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    });
    let res = r.handle(&Request {
        method: "POST".into(),
        path: "/v1/sessions".into(),
        authorization: Some(format!("Bearer {SECRET}")),
        body,
    });
    (res.status, res.body)
}

#[test]
fn attended_start_ignores_a_denied_microphone() {
    assert_eq!(start(vec![Permission::Microphone], "attended").0, 201);
}

#[test]
fn unattended_start_ignores_a_denied_microphone() {
    assert_eq!(start(vec![Permission::Microphone], "unattended").0, 201);
}

#[test]
fn the_412_missing_list_never_names_microphone() {
    let (status, body) = start(
        vec![Permission::Microphone, Permission::ScreenRecording, Permission::Accessibility, Permission::InputMonitoring],
        "attended",
    );
    assert_eq!(status, 412);
    assert_eq!(body["missing"], json!(["screen-recording", "accessibility", "input-monitoring"]));
}

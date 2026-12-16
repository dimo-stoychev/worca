//! What the Linux runtime advertises. There is no OS permission to ask for in a
//! sandbox, and no attended mode.

use cu_protocol::{Capability, Permission, PermissionState};
use serde_json::{json, Value};
use std::time::Duration;

/// `hello.capabilities` on Linux: no overlay, no takeover.
pub const CAPABILITIES: &[Capability] = &[
    Capability::AxCheck,
    Capability::Reflex,
    Capability::Judge,
    Capability::PrivateApp,
    Capability::GeminiLive,
    Capability::OpenaiRealtime,
];

/// The AX click-check budget on Linux (25 ms on macOS).
pub const AX_BUDGET: Duration = Duration::from_millis(50);

/// Every permission is `not-applicable` in the sandbox.
pub fn state(_p: Permission) -> PermissionState {
    PermissionState::NotApplicable
}

/// The `400` answer to a StartSpec with `mode:"attended"`, or `None` for any other body.
pub fn attended_refusal(body: &Value) -> Option<(u16, Value)> {
    if body.get("mode").and_then(Value::as_str) == Some("attended") {
        Some((400, json!({"error": "spec", "message": "attended mode is not supported on linux"})))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_permission_is_not_applicable() {
        for p in Permission::ALL {
            assert_eq!(state(*p), PermissionState::NotApplicable);
        }
    }

    #[test]
    fn capabilities_have_no_overlay_or_takeover() {
        let ids: Vec<&str> = CAPABILITIES.iter().map(|c| c.as_str()).collect();
        assert_eq!(ids, ["ax-check", "reflex", "judge", "private-app", "gemini-live", "openai-realtime"]);
    }

    #[test]
    fn attended_is_refused_with_the_contract_message() {
        let (status, body) = attended_refusal(&json!({"mode": "attended"})).unwrap();
        assert_eq!(status, 400);
        assert_eq!(body, json!({"error": "spec", "message": "attended mode is not supported on linux"}));
        assert!(attended_refusal(&json!({"mode": "unattended"})).is_none());
    }
}

//! String enums, spelled exactly as in `protocol.mjs`.

use serde::{Deserialize, Serialize};

macro_rules! string_enum {
    ($(#[$meta:meta])* $name:ident { $($var:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum $name {
            $(#[serde(rename = $text)] $var),+
        }

        impl $name {
            /// Every value, in the order `protocol.mjs` lists them.
            pub const ALL: &'static [$name] = &[$($name::$var),+];

            /// The wire spelling.
            pub fn as_str(self) -> &'static str {
                match self {
                    $($name::$var => $text),+
                }
            }
        }
    };
}

string_enum!(RealtimeProvider { GeminiLive => "gemini-live", OpenaiRealtime => "openai-realtime" });
string_enum!(SessionMode { Attended => "attended", Unattended => "unattended" });
string_enum!(RuntimePhase {
    Starting => "starting", Running => "running", Review => "review",
    TakenOver => "taken-over", Stopping => "stopping", Ended => "ended",
});
string_enum!(EndStatus {
    Done => "done", Failed => "failed", Stopped => "stopped", Killed => "killed",
    Timeout => "timeout", Budget => "budget", LostControlPlane => "lost-control-plane",
});
string_enum!(ActionKind {
    Click => "click", Move => "move", Drag => "drag", Scroll => "scroll", Type => "type",
    Key => "key", OpenApp => "open-app", OpenUrl => "open-url", Wait => "wait", Done => "done",
});
string_enum!(ActionSource { Model => "model", Reflex => "reflex", Instant => "instant" });
string_enum!(Verdict { Allow => "allow", Confirm => "confirm", Deny => "deny" });
string_enum!(DecidedBy {
    Policy => "policy", Floor => "floor", Judge => "judge", Person => "person", Timeout => "timeout",
});
string_enum!(AxCheck {
    Match => "match", Snapped => "snapped", Mismatch => "mismatch",
    Unavailable => "unavailable", Skipped => "skipped",
});
string_enum!(TakeoverCause {
    Mouse => "mouse", EscapeTwice => "escape-twice", Hotkey => "hotkey", Worca => "worca",
});
string_enum!(ErrorKind {
    Permission => "permission", Provider => "provider", Protocol => "protocol", Capture => "capture",
    Input => "input", Policy => "policy", Budget => "budget", Internal => "internal",
});
string_enum!(Permission {
    ScreenRecording => "screen-recording", Accessibility => "accessibility",
    InputMonitoring => "input-monitoring", Microphone => "microphone",
});
string_enum!(PermissionState {
    Granted => "granted", Denied => "denied", NotDetermined => "not-determined",
    NotApplicable => "not-applicable",
});
string_enum!(Platform { Macos => "macos", Windows => "windows", Linux => "linux" });
string_enum!(Capability {
    AxCheck => "ax-check", Reflex => "reflex", Judge => "judge", Overlay => "overlay",
    PrivateApp => "private-app", TakeoverMouse => "takeover-mouse",
    TakeoverEscape => "takeover-escape", Voice => "voice", GeminiLive => "gemini-live",
    OpenaiRealtime => "openai-realtime",
});
string_enum!(LogLevel { Debug => "debug", Info => "info", Warn => "warn", Error => "error" });
string_enum!(TimeoutChoice { Cancel => "cancel", Proceed => "proceed" });
string_enum!(ReviewDecision { Proceed => "proceed", Cancel => "cancel" });
string_enum!(SayRole { Model => "model", Person => "person" });
string_enum!(ButtonKind { Left => "left", Right => "right", Middle => "middle" });

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_spelling_matches_protocol_mjs() {
        assert_eq!(RuntimePhase::TakenOver.as_str(), "taken-over");
        assert_eq!(EndStatus::LostControlPlane.as_str(), "lost-control-plane");
        assert_eq!(ActionKind::ALL.len(), 10);
        assert_eq!(serde_json::to_string(&TakeoverCause::EscapeTwice).unwrap(), "\"escape-twice\"");
        let p: Permission = serde_json::from_str("\"screen-recording\"").unwrap();
        assert_eq!(p, Permission::ScreenRecording);
    }
}

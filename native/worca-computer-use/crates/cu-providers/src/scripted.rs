//! A `RealtimeProvider` driven by a JSON script. Compiled only with `test-hooks`.
//! The provider id stays as the script gives it.
#![cfg(feature = "test-hooks")]

use cu_core::prompt::{
    FrameMeta, FramePolicy, ProviderEvent, RealtimeProvider, Role, ToolResult, TranscriptRole,
    UsageDelta,
};
use cu_core::seams::{CuError, Jpeg};
use cu_protocol::ErrorKind;
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// A send log shared with the test, which cannot reach the provider once the worker owns it.
pub type SentLog = Arc<Mutex<Vec<Sent>>>;

/// What the provider was asked to send, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum Sent {
    Frame(usize),
    Audio(usize),
    Text(String),
    System(String),
    ToolResult { call_id: String, ok: bool, text: String },
}

pub struct ScriptedProvider {
    pub id: String,
    policy: FramePolicy,
    events: VecDeque<ProviderEvent>,
    pub sent: Vec<Sent>,
    pub closed: bool,
    log: Option<SentLog>,
    on_text: Vec<ProviderEvent>,
}

impl ScriptedProvider {
    /// `{ "id": "...", "maxFps": 1, "events": [ { "type": "tool_call_done", ... } ] }`
    pub fn from_script(script: &str) -> Result<Self, CuError> {
        let bad = |m: &str| CuError::new(ErrorKind::Internal, m.to_string());
        let v: Value = serde_json::from_str(script).map_err(|_| bad("script is not JSON"))?;
        let mut events = VecDeque::new();
        for e in v.get("events").and_then(Value::as_array).ok_or_else(|| bad("no events"))? {
            events.push_back(event(e).ok_or_else(|| bad("unknown script event"))?);
        }
        let mut on_text = Vec::new();
        if let Some(arr) = v.get("onText") {
            for e in arr.as_array().ok_or_else(|| bad("onText is not an array"))? {
                on_text.push(event(e).ok_or_else(|| bad("unknown script event"))?);
            }
        }
        Ok(ScriptedProvider {
            id: v.get("id").and_then(Value::as_str).unwrap_or("scripted").to_string(),
            policy: FramePolicy {
                max_fps: v.get("maxFps").and_then(Value::as_f64).unwrap_or(1.0) as f32,
                keep_images: 0,
                crops_ok: false,
            },
            events,
            sent: Vec::new(),
            closed: false,
            log: None,
            on_text,
        })
    }

    /// Mirror every send into `log` as well as `sent`.
    pub fn with_log(mut self, log: SentLog) -> Self {
        self.log = Some(log);
        self
    }

    fn push(&mut self, s: Sent) {
        if let Some(l) = &self.log {
            if let Ok(mut g) = l.lock() {
                g.push(s.clone());
            }
        }
        self.sent.push(s);
    }
}

fn event(e: &Value) -> Option<ProviderEvent> {
    let s = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let n = |k: &str| e.get(k).and_then(Value::as_u64).unwrap_or(0);
    Some(match e.get("type")?.as_str()? {
        "tool_call_delta" => {
            ProviderEvent::ToolCallDelta { call_id: s("call_id"), name: s("name"), delta: s("delta") }
        }
        "tool_call_done" => ProviderEvent::ToolCallDone {
            call_id: s("call_id"),
            name: s("name"),
            args: e.get("args").cloned().unwrap_or(Value::Null),
        },
        "tool_call_cancelled" => ProviderEvent::ToolCallCancelled { call_id: s("call_id") },
        "transcript" => ProviderEvent::Transcript {
            role: if s("role") == "person" { TranscriptRole::Person } else { TranscriptRole::Model },
            text: s("text"),
            final_: e.get("final").and_then(Value::as_bool).unwrap_or(true),
        },
        "interrupted" => ProviderEvent::Interrupted,
        "usage" => ProviderEvent::Usage(UsageDelta {
            input_text: n("input_text"),
            input_audio: n("input_audio"),
            input_image: n("input_image"),
            output_text: n("output_text"),
            output_audio: n("output_audio"),
        }),
        "go_away" => ProviderEvent::GoAway { ms: n("ms") },
        "error" => ProviderEvent::Error { kind: ErrorKind::Provider, message: s("message") },
        _ => return None,
    })
}

impl RealtimeProvider for ScriptedProvider {
    fn send_frame(&mut self, jpeg: Jpeg, _meta: FrameMeta) -> Result<(), CuError> {
        self.push(Sent::Frame(jpeg.0.len()));
        Ok(())
    }
    fn send_audio(&mut self, pcm16: &[i16], _rate: u32) -> Result<(), CuError> {
        self.push(Sent::Audio(pcm16.len()));
        Ok(())
    }
    fn send_text(&mut self, text: &str, role: Role) -> Result<(), CuError> {
        self.push(match role {
            Role::Person => Sent::Text(text.to_string()),
            Role::System => Sent::System(text.to_string()),
        });
        self.events.extend(std::mem::take(&mut self.on_text));
        Ok(())
    }
    fn send_tool_result(&mut self, call_id: &str, r: ToolResult) -> Result<(), CuError> {
        self.push(Sent::ToolResult { call_id: call_id.to_string(), ok: r.ok, text: r.text });
        Ok(())
    }
    fn poll_event(&mut self) -> Option<ProviderEvent> {
        self.events.pop_front()
    }
    fn frame_policy(&self) -> FramePolicy {
        self.policy
    }
    fn close(&mut self) {
        self.closed = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: &str = r#"{"events":[{"type":"usage"}],
        "onText":[{"type":"tool_call_done","call_id":"c","name":"click","args":{}}]}"#;

    #[test]
    fn roles_are_kept() {
        let mut p = ScriptedProvider::from_script(S).unwrap();
        p.send_text("a", Role::Person).unwrap();
        p.send_text("b", Role::System).unwrap();
        assert_eq!(p.sent, vec![Sent::Text("a".into()), Sent::System("b".into())]);
    }

    #[test]
    fn shared_log_mirrors_sends() {
        let log = SentLog::default();
        let mut p = ScriptedProvider::from_script(S).unwrap().with_log(log.clone());
        p.send_text("a", Role::Person).unwrap();
        p.send_audio(&[0, 1], 16000).unwrap();
        assert_eq!(*log.lock().unwrap(), vec![Sent::Text("a".into()), Sent::Audio(2)]);
        assert_eq!(p.sent.len(), 2);
    }

    #[test]
    fn on_text_released_once_after_first_text() {
        let mut p = ScriptedProvider::from_script(S).unwrap();
        assert!(matches!(p.poll_event(), Some(ProviderEvent::Usage(_))));
        assert!(p.poll_event().is_none());
        p.send_text("goal", Role::Person).unwrap();
        assert!(matches!(p.poll_event(), Some(ProviderEvent::ToolCallDone { .. })));
        p.send_text("again", Role::System).unwrap();
        assert!(p.poll_event().is_none());
    }

    #[test]
    fn bad_on_text_is_refused() {
        assert!(ScriptedProvider::from_script(r#"{"events":[],"onText":[{"type":"nope"}]}"#).is_err());
    }
}

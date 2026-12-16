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

/// What the provider was asked to send, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum Sent {
    Frame(usize),
    Audio(usize),
    Text(String),
    ToolResult { call_id: String, ok: bool, text: String },
}

pub struct ScriptedProvider {
    pub id: String,
    policy: FramePolicy,
    events: VecDeque<ProviderEvent>,
    pub sent: Vec<Sent>,
    pub closed: bool,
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
        })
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
        self.sent.push(Sent::Frame(jpeg.0.len()));
        Ok(())
    }
    fn send_audio(&mut self, pcm16: &[i16], _rate: u32) -> Result<(), CuError> {
        self.sent.push(Sent::Audio(pcm16.len()));
        Ok(())
    }
    fn send_text(&mut self, text: &str, _role: Role) -> Result<(), CuError> {
        self.sent.push(Sent::Text(text.to_string()));
        Ok(())
    }
    fn send_tool_result(&mut self, call_id: &str, r: ToolResult) -> Result<(), CuError> {
        self.sent.push(Sent::ToolResult { call_id: call_id.to_string(), ok: r.ok, text: r.text });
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

//! OpenAI Realtime over its WebSocket, sans-IO.
//! No video input: each frame is an `input_image` user item, the newest three are kept.

use cu_core::prompt::{
    base64, pcm16_bytes, resample, Connector, FrameMeta, FramePolicy, ProviderConfig,
    ProviderEvent, RealtimeProvider, Role, Secret, ToolResult, Transport, TranscriptRole, UsageDelta,
};
use cu_core::seams::{CuError, Jpeg};
use cu_protocol::ErrorKind;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::sync::Arc;

use crate::tls::{Dialer, TlsDialer};
use crate::ws::WsTransport;

const DEFAULT_ENDPOINT: &str = "wss://api.openai.com/v1/realtime";

/// Where the Realtime socket lives, without the query. Tests point it at `ws://127.0.0.1:<port>/v1/realtime`.
#[derive(Debug, Clone)]
pub struct Endpoint {
    url: String,
}

impl Endpoint {
    pub fn new(url: &str) -> Self {
        Endpoint { url: url.to_string() }
    }
}

impl Default for Endpoint {
    fn default() -> Self {
        Endpoint::new(DEFAULT_ENDPOINT)
    }
}

/// Opens the socket. The key goes out once per connect, in the `Authorization` header.
pub struct OpenAiConnector {
    dialer: Arc<dyn Dialer>,
    endpoint: Endpoint,
}

impl OpenAiConnector {
    pub fn new(dialer: Arc<dyn Dialer>, endpoint: Endpoint) -> Self {
        OpenAiConnector { dialer, endpoint }
    }
}

impl fmt::Debug for OpenAiConnector {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OpenAiConnector").finish_non_exhaustive()
    }
}

impl Connector for OpenAiConnector {
    fn connect(&mut self, token: &Secret, model: &str, _resume: Option<&str>) -> Result<Box<dyn Transport>, CuError> {
        if model.is_empty() || !model.chars().all(|c| c.is_ascii_alphanumeric() || "-._:".contains(c)) {
            return Err(CuError::new(ErrorKind::Provider, "the model name has characters a URL cannot carry"));
        }
        let url = format!("{}?model={model}", self.endpoint.url);
        let headers = vec![
            ("Authorization".to_string(), format!("Bearer {}", token.expose())),
            ("OpenAI-Beta".to_string(), "realtime=v1".to_string()),
        ];
        match WsTransport::connect(self.dialer.as_ref(), &url, headers) {
            Ok(t) => Ok(Box::new(t)),
            Err(e) if e.message.contains("status 401") || e.message.contains("status 403") => {
                Err(CuError::new(ErrorKind::Provider, "Model authentication failed: the API key was refused."))
            }
            Err(e) => Err(e),
        }
    }
}

/// An OpenAI Realtime client on the default endpoint over TLS.
pub fn live_client(cfg: ProviderConfig) -> Result<OpenAiRealtime, CuError> {
    connect_with(cfg, Arc::new(TlsDialer::new()), Endpoint::default())
}

pub fn connect_with(cfg: ProviderConfig, dialer: Arc<dyn Dialer>, endpoint: Endpoint) -> Result<OpenAiRealtime, CuError> {
    OpenAiRealtime::connect(cfg, Box::new(OpenAiConnector::new(dialer, endpoint)))
}

pub const KEEP_IMAGES: usize = 3;
const AUDIO_RATE: u32 = 24_000;

pub struct OpenAiRealtime {
    cfg: ProviderConfig,
    transport: Box<dyn Transport>,
    /// Ids of the image items still in the conversation, oldest first.
    images: VecDeque<String>,
    next_item: u64,
    /// call id -> tool name (the argument events do not always repeat it).
    names: HashMap<String, String>,
    pending: VecDeque<ProviderEvent>,
}

impl OpenAiRealtime {
    pub fn connect(cfg: ProviderConfig, mut connector: Box<dyn Connector>) -> Result<Self, CuError> {
        let transport = connector.connect(&cfg.token, &cfg.model, None)?;
        let mut s = OpenAiRealtime {
            cfg,
            transport,
            images: VecDeque::new(),
            next_item: 0,
            names: HashMap::new(),
            pending: VecDeque::new(),
        };
        s.send(Self::setup_message(&s.cfg))?;
        Ok(s)
    }

    /// The `session.update` message. It never carries the token.
    pub fn setup_message(cfg: &ProviderConfig) -> Value {
        let tools: Vec<Value> = cfg
            .tools
            .iter()
            .map(|t| json!({ "type": "function", "name": t.name,
                "description": t.description, "parameters": t.parameters }))
            .collect();
        let mut session = json!({
            "modalities": ["text"],
            "instructions": cfg.system,
            "tools": tools,
            "tool_choice": "auto",
        });
        if cfg.voice {
            session["input_audio_format"] = json!("pcm16");
            session["turn_detection"] = json!({ "type": "server_vad" });
            session["input_audio_transcription"] = json!({ "model": "whisper-1" });
        }
        json!({ "type": "session.update", "session": session })
    }

    fn send(&mut self, v: Value) -> Result<(), CuError> {
        self.transport.send(v.to_string())
    }

    fn item_id(&mut self, prefix: &str) -> String {
        self.next_item += 1;
        format!("{prefix}{}", self.next_item)
    }

    fn handle_message(&mut self, line: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            self.pending.push_back(ProviderEvent::Error {
                kind: ErrorKind::Provider,
                message: "Unreadable message from the model.".into(),
            });
            return;
        };
        let s = |p: &str| v.get(p).and_then(Value::as_str).unwrap_or_default().to_string();
        match v.get("type").and_then(Value::as_str).unwrap_or_default() {
            "response.output_item.added" => {
                let item = &v["item"];
                if item.get("type").and_then(Value::as_str) == Some("function_call") {
                    let id = item.get("call_id").and_then(Value::as_str).unwrap_or_default();
                    let name = item.get("name").and_then(Value::as_str).unwrap_or_default();
                    self.names.insert(id.to_string(), name.to_string());
                }
            }
            "response.function_call_arguments.delta" => {
                let call_id = s("call_id");
                let name = self.names.get(&call_id).cloned().unwrap_or_default();
                self.pending.push_back(ProviderEvent::ToolCallDelta { call_id, name, delta: s("delta") });
            }
            "response.function_call_arguments.done" => {
                let call_id = s("call_id");
                let name = match s("name") {
                    n if !n.is_empty() => n,
                    _ => self.names.get(&call_id).cloned().unwrap_or_default(),
                };
                match serde_json::from_str::<Value>(&s("arguments")) {
                    Ok(args) => {
                        self.pending.push_back(ProviderEvent::ToolCallDone { call_id, name, args })
                    }
                    Err(_) => self.pending.push_back(ProviderEvent::Error {
                        kind: ErrorKind::Provider,
                        message: "The model sent unreadable tool arguments.".into(),
                    }),
                }
            }
            "conversation.item.input_audio_transcription.completed" => {
                self.pending.push_back(ProviderEvent::Transcript {
                    role: TranscriptRole::Person,
                    text: s("transcript"),
                    final_: true,
                })
            }
            "response.audio_transcript.done" | "response.text.done" => {
                let text = if v.get("transcript").is_some() { s("transcript") } else { s("text") };
                self.pending.push_back(ProviderEvent::Transcript {
                    role: TranscriptRole::Model,
                    text,
                    final_: true,
                })
            }
            "input_audio_buffer.speech_started" => self.pending.push_back(ProviderEvent::Interrupted),
            "response.done" => {
                if let Some(u) = v.pointer("/response/usage") {
                    self.pending.push_back(ProviderEvent::Usage(usage(u)));
                }
            }
            "error" => self.pending.push_back(ProviderEvent::Error {
                kind: ErrorKind::Provider,
                message: v
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .unwrap_or("The model reported an error.")
                    .to_string(),
            }),
            _ => {}
        }
    }
}

/// Split `response.done.usage` by modality.
fn usage(u: &Value) -> UsageDelta {
    let n = |p: &str| u.pointer(p).and_then(Value::as_u64).unwrap_or(0);
    UsageDelta {
        input_text: n("/input_token_details/text_tokens"),
        input_audio: n("/input_token_details/audio_tokens"),
        input_image: n("/input_token_details/image_tokens"),
        output_text: n("/output_token_details/text_tokens"),
        output_audio: n("/output_token_details/audio_tokens"),
    }
}

impl RealtimeProvider for OpenAiRealtime {
    fn send_frame(&mut self, jpeg: Jpeg, meta: FrameMeta) -> Result<(), CuError> {
        let id = self.item_id("img");
        let mut content = Vec::new();
        if let (true, Some(r)) = (meta.is_crop, meta.changed) {
            content.push(json!({ "type": "input_text", "text": format!(
                "Crop of the screen at x={} y={} ({}x{} px) from a {}x{} px frame.",
                r.x, r.y, r.w, r.h, meta.width_px, meta.height_px) }));
        }
        content.push(json!({ "type": "input_image",
            "image_url": format!("data:image/jpeg;base64,{}", base64(&jpeg.0)) }));
        self.send(json!({ "type": "conversation.item.create", "item": {
            "id": id, "type": "message", "role": "user", "content": content } }))?;
        self.images.push_back(id);
        while self.images.len() > KEEP_IMAGES {
            if let Some(old) = self.images.pop_front() {
                self.send(json!({ "type": "conversation.item.delete", "item_id": old }))?;
            }
        }
        Ok(())
    }

    fn send_audio(&mut self, pcm16: &[i16], rate: u32) -> Result<(), CuError> {
        let pcm = resample(pcm16, rate, AUDIO_RATE);
        self.send(json!({ "type": "input_audio_buffer.append", "audio": base64(&pcm16_bytes(&pcm)) }))
    }

    fn send_text(&mut self, text: &str, role: Role) -> Result<(), CuError> {
        let id = self.item_id("txt");
        let role = match role {
            Role::Person => "user",
            Role::System => "system",
        };
        self.send(json!({ "type": "conversation.item.create", "item": {
            "id": id, "type": "message", "role": role,
            "content": [{ "type": "input_text", "text": text }] } }))
    }

    fn send_tool_result(&mut self, call_id: &str, result: ToolResult) -> Result<(), CuError> {
        self.names.remove(call_id);
        self.send(json!({ "type": "conversation.item.create", "item": {
            "type": "function_call_output", "call_id": call_id, "output": result.text } }))?;
        self.send(json!({ "type": "response.create" }))
    }

    fn poll_event(&mut self) -> Option<ProviderEvent> {
        loop {
            if let Some(e) = self.pending.pop_front() {
                return Some(e);
            }
            let Some(line) = self.transport.recv() else {
                // Nothing waiting: either idle, or the socket is gone.
                return self.transport.failure().map(|message| ProviderEvent::Error { kind: ErrorKind::Provider, message });
            };
            self.handle_message(&line);
        }
    }

    fn frame_policy(&self) -> FramePolicy {
        FramePolicy { max_fps: 2.0, keep_images: KEEP_IMAGES, crops_ok: true }
    }

    fn close(&mut self) {
        self.transport.close();
    }
}

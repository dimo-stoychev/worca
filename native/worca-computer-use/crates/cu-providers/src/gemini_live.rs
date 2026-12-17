//! Gemini Live over the `BidiGenerateContent` WebSocket, sans-IO.
//! Frames go out as `realtimeInput.video` at 1 fps at most; tool calls arrive whole.

use cu_core::prompt::{
    base64, pcm16_bytes, provider_error, resample, Connector, FrameMeta, FramePolicy,
    ProviderConfig, ProviderEvent, RealtimeProvider, Role, Secret, ToolResult, Transport, TranscriptRole,
    UsageDelta,
};
use cu_core::seams::{CuError, Jpeg};
use cu_protocol::ErrorKind;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::sync::Arc;

use crate::tls::{Dialer, TlsDialer};
use crate::ws::WsTransport;

const DEFAULT_ENDPOINT: &str =
    "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

/// Where the `BidiGenerateContent` socket lives. Tests point it at `ws://127.0.0.1:<port>`.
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

/// Opens the socket. The key goes out once per connect, in the `x-goog-api-key` header.
pub struct GeminiConnector {
    dialer: Arc<dyn Dialer>,
    endpoint: Endpoint,
}

impl GeminiConnector {
    pub fn new(dialer: Arc<dyn Dialer>, endpoint: Endpoint) -> Self {
        GeminiConnector { dialer, endpoint }
    }
}

impl fmt::Debug for GeminiConnector {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("GeminiConnector").finish_non_exhaustive()
    }
}

impl Connector for GeminiConnector {
    fn connect(&mut self, token: &Secret, _model: &str, _resume: Option<&str>) -> Result<Box<dyn Transport>, CuError> {
        // The resumption handle travels in the setup message, not in the URL.
        let headers = vec![("x-goog-api-key".to_string(), token.expose().to_string())];
        match WsTransport::connect(self.dialer.as_ref(), &self.endpoint.url, headers) {
            Ok(t) => Ok(Box::new(t)),
            Err(e) if e.message.contains("status 401") || e.message.contains("status 403") => {
                Err(CuError::new(ErrorKind::Provider, "Model authentication failed: the API key was refused."))
            }
            Err(e) => Err(e),
        }
    }
}

/// A Gemini Live client on the default endpoint over TLS.
pub fn live_client(cfg: ProviderConfig) -> Result<GeminiLive, CuError> {
    connect_with(cfg, Arc::new(TlsDialer::new()), Endpoint::default())
}

pub fn connect_with(cfg: ProviderConfig, dialer: Arc<dyn Dialer>, endpoint: Endpoint) -> Result<GeminiLive, CuError> {
    GeminiLive::connect(cfg, Box::new(GeminiConnector::new(dialer, endpoint)))
}

/// Reconnects on `goAway` before the session gives up.
pub const MAX_RECONNECTS: u32 = 3;
const AUDIO_RATE: u32 = 16_000;

pub struct GeminiLive {
    cfg: ProviderConfig,
    connector: Box<dyn Connector>,
    transport: Box<dyn Transport>,
    handle: Option<String>,
    reconnects: u32,
    /// call id -> tool name, for `toolResponse`.
    names: HashMap<String, String>,
    pending: VecDeque<ProviderEvent>,
    /// The model's spoken words this turn (output transcription), sent whole on `turnComplete`.
    turn_text: String,
    /// `(level, message)` lines for the engine to forward as `log` frames.
    logs: Vec<(&'static str, String)>,
}

impl fmt::Debug for GeminiLive {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("GeminiLive").field("model", &self.cfg.model).field("reconnects", &self.reconnects).finish_non_exhaustive()
    }
}

impl GeminiLive {
    pub fn connect(cfg: ProviderConfig, mut connector: Box<dyn Connector>) -> Result<Self, CuError> {
        let transport = connector.connect(&cfg.token, &cfg.model, None)?;
        let mut s = GeminiLive {
            cfg,
            connector,
            transport,
            handle: None,
            reconnects: 0,
            names: HashMap::new(),
            pending: VecDeque::new(),
            turn_text: String::new(),
            logs: Vec::new(),
        };
        s.send_setup()?;
        Ok(s)
    }

    pub fn take_logs(&mut self) -> Vec<(&'static str, String)> {
        std::mem::take(&mut self.logs)
    }

    /// The setup message. It never carries the token. The model answers in AUDIO (the live
    /// models refuse TEXT); we read its words from the output transcription and drop the audio.
    pub fn setup_message(cfg: &ProviderConfig, handle: Option<&str>) -> Value {
        let decls: Vec<Value> = cfg
            .tools
            .iter()
            .map(|t| json!({ "name": t.name, "description": t.description, "parameters": t.parameters }))
            .collect();
        let mut resumption = json!({});
        if let Some(h) = handle {
            resumption["handle"] = json!(h);
        }
        let mut setup = json!({
            "model": format!("models/{}", cfg.model),
            "generationConfig": { "responseModalities": ["AUDIO"] },
            "outputAudioTranscription": {},
            "systemInstruction": { "parts": [{ "text": cfg.system }] },
            "tools": [{ "functionDeclarations": decls }],
            "contextWindowCompression": { "slidingWindow": {} },
            "sessionResumption": resumption,
        });
        if cfg.voice {
            setup["inputAudioTranscription"] = json!({});
        }
        json!({ "setup": setup })
    }

    fn send_setup(&mut self) -> Result<(), CuError> {
        let m = Self::setup_message(&self.cfg, self.handle.as_deref());
        self.transport.send(m.to_string())
    }

    fn send(&mut self, v: Value) -> Result<(), CuError> {
        self.transport.send(v.to_string())
    }

    fn reconnect(&mut self) {
        if self.reconnects >= MAX_RECONNECTS {
            self.pending.push_back(ProviderEvent::Error {
                kind: ErrorKind::Provider,
                message: "Model connection lost.".into(),
            });
            return;
        }
        self.reconnects += 1;
        self.turn_text.clear();
        let handle = self.handle.clone();
        match self.connector.connect(&self.cfg.token, &self.cfg.model, handle.as_deref()) {
            Ok(t) => {
                self.transport.close();
                self.transport = t;
                if let Err(e) = self.send_setup() {
                    self.pending.push_back(ProviderEvent::Error { kind: e.kind, message: e.message });
                } else {
                    self.logs.push(("warn", "Model connection resumed.".into()));
                }
            }
            Err(e) => self.pending.push_back(ProviderEvent::Error { kind: e.kind, message: e.message }),
        }
    }

    fn handle_message(&mut self, line: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            self.pending.push_back(ProviderEvent::Error {
                kind: ErrorKind::Provider,
                message: "Unreadable message from the model.".into(),
            });
            return;
        };
        if let Some(u) = v.get("sessionResumptionUpdate") {
            if u.get("resumable").and_then(Value::as_bool).unwrap_or(true) {
                if let Some(h) = u.get("newHandle").and_then(Value::as_str) {
                    self.handle = Some(h.to_string());
                }
            }
        }
        if let Some(sc) = v.get("serverContent") {
            if sc.get("interrupted").and_then(Value::as_bool) == Some(true) {
                self.turn_text.clear();
                self.pending.push_back(ProviderEvent::Interrupted);
            }
            for (key, role) in [
                ("inputTranscription", TranscriptRole::Person),
                ("outputTranscription", TranscriptRole::Model),
            ] {
                if let Some(t) = sc.get(key).and_then(|t| t.get("text")).and_then(Value::as_str) {
                    if role == TranscriptRole::Model {
                        self.turn_text.push_str(t);
                    }
                    self.pending.push_back(ProviderEvent::Transcript {
                        role,
                        text: t.to_string(),
                        final_: false,
                    });
                }
            }
            if sc.get("turnComplete").and_then(Value::as_bool) == Some(true) {
                self.pending.push_back(ProviderEvent::Transcript {
                    role: TranscriptRole::Model,
                    text: std::mem::take(&mut self.turn_text),
                    final_: true,
                });
            }
        }
        if let Some(calls) = v.pointer("/toolCall/functionCalls").and_then(Value::as_array) {
            for c in calls {
                let id = c.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                let name = c.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
                self.names.insert(id.clone(), name.clone());
                self.pending.push_back(ProviderEvent::ToolCallDone {
                    call_id: id,
                    name,
                    args: c.get("args").cloned().unwrap_or_else(|| json!({})),
                });
            }
        }
        if let Some(ids) = v.pointer("/toolCallCancellation/ids").and_then(Value::as_array) {
            for id in ids.iter().filter_map(Value::as_str) {
                self.pending.push_back(ProviderEvent::ToolCallCancelled { call_id: id.to_string() });
            }
        }
        if let Some(u) = v.get("usageMetadata") {
            self.pending.push_back(ProviderEvent::Usage(usage(u)));
        }
        if let Some(g) = v.get("goAway") {
            let ms = g.get("timeLeft").and_then(Value::as_str).map(parse_duration_ms).unwrap_or(0);
            self.pending.push_back(ProviderEvent::GoAway { ms });
            self.reconnect();
        }
    }
}

/// `"5s"` or `"1.5s"` to milliseconds.
fn parse_duration_ms(s: &str) -> u64 {
    s.trim_end_matches('s').parse::<f64>().map(|x| (x * 1000.0).round() as u64).unwrap_or(0)
}

/// Split `usageMetadata` by modality. Video and image both count as image.
fn usage(u: &Value) -> UsageDelta {
    let mut d = UsageDelta::default();
    let tokens = |x: &Value| x.get("tokenCount").and_then(Value::as_u64).unwrap_or(0);
    let modality = |x: &Value| x.get("modality").and_then(Value::as_str).unwrap_or("").to_string();
    for x in u.get("promptTokensDetails").and_then(Value::as_array).into_iter().flatten() {
        match modality(x).as_str() {
            "TEXT" => d.input_text += tokens(x),
            "AUDIO" => d.input_audio += tokens(x),
            "IMAGE" | "VIDEO" => d.input_image += tokens(x),
            _ => {}
        }
    }
    for x in u.get("responseTokensDetails").and_then(Value::as_array).into_iter().flatten() {
        match modality(x).as_str() {
            "TEXT" => d.output_text += tokens(x),
            "AUDIO" => d.output_audio += tokens(x),
            _ => {}
        }
    }
    d
}

impl RealtimeProvider for GeminiLive {
    fn send_frame(&mut self, jpeg: Jpeg, _meta: FrameMeta) -> Result<(), CuError> {
        self.send(json!({ "realtimeInput": { "video": {
            "data": base64(&jpeg.0), "mimeType": "image/jpeg" } } }))
    }

    fn send_audio(&mut self, pcm16: &[i16], rate: u32) -> Result<(), CuError> {
        let pcm = resample(pcm16, rate, AUDIO_RATE);
        self.send(json!({ "realtimeInput": { "audio": {
            "data": base64(&pcm16_bytes(&pcm)), "mimeType": "audio/pcm;rate=16000" } } }))
    }

    fn send_text(&mut self, text: &str, role: Role) -> Result<(), CuError> {
        let text = match role {
            Role::Person => text.to_string(),
            Role::System => format!("[system] {text}"),
        };
        self.send(json!({ "clientContent": {
            "turns": [{ "role": "user", "parts": [{ "text": text }] }], "turnComplete": true } }))
    }

    fn send_tool_result(&mut self, call_id: &str, result: ToolResult) -> Result<(), CuError> {
        let name = self.names.remove(call_id).ok_or_else(|| provider_error("Unknown tool call."))?;
        let key = if result.ok { "output" } else { "error" };
        self.send(json!({ "toolResponse": { "functionResponses": [{
            "id": call_id, "name": name, "response": { key: result.text } }] } }))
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
        FramePolicy { max_fps: 1.0, keep_images: 0, crops_ok: false }
    }

    fn close(&mut self) {
        self.transport.close();
    }
}

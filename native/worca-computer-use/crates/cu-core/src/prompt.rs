//! The tools and system prompt given to the model, plus the types every realtime
//! provider shares (`RealtimeProvider`, `ProviderEvent`, `Secret`, `Transport`).
//!
//! The providers are sans-IO: they turn calls into wire messages and wire messages
//! into events over a `Transport`, so they replay against a mock in tests.

use crate::seams::{CuError, Jpeg};
use cu_protocol::ErrorKind;
use serde_json::{json, Value};
use std::fmt;

/// A credential. `Debug` and `Display` print `***`; it has no `Serialize`.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    pub fn new(s: impl Into<String>) -> Self {
        Secret(s.into())
    }
    /// The only way to read it: used by the connector to open the socket.
    pub fn expose(&self) -> &str {
        &self.0
    }
}
impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("***")
    }
}
impl fmt::Display for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("***")
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolDecl {
    pub name: String,
    pub description: String,
    /// JSON schema of the arguments.
    pub parameters: Value,
}

#[derive(Debug, Clone)]
pub struct ProviderConfig {
    /// `gemini-live` or `openai-realtime`.
    pub id: String,
    pub model: String,
    pub token: Secret,
    pub goal: String,
    pub locale: Option<String>,
    pub tools: Vec<ToolDecl>,
    pub voice: bool,
    pub system: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Person,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TranscriptRole {
    Model,
    Person,
}

/// A rectangle in frame pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PxRect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FrameMeta {
    /// Size of the whole frame in px.
    pub width_px: u32,
    pub height_px: u32,
    pub changed: Option<PxRect>,
    /// True when the JPEG is the crop of `changed`, not the whole frame.
    pub is_crop: bool,
}

/// True when the changed rect is under 25% of the frame, so a crop is worth sending.
pub fn should_crop(meta: &FrameMeta) -> bool {
    match meta.changed {
        Some(r) => {
            let frame = u64::from(meta.width_px) * u64::from(meta.height_px);
            frame > 0 && u64::from(r.w) * u64::from(r.h) * 4 < frame
        }
        None => false,
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FramePolicy {
    pub max_fps: f32,
    pub keep_images: usize,
    pub crops_ok: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolResult {
    pub ok: bool,
    /// `ok`, `denied: <reason>`, `cancelled by the person`, `stale target`,
    /// `ax-mismatch: you pointed at <found>`, plus the lines that did not run.
    /// Never a secret or redacted text.
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct UsageDelta {
    pub input_text: u64,
    pub input_audio: u64,
    pub input_image: u64,
    pub output_text: u64,
    pub output_audio: u64,
}

impl UsageDelta {
    pub fn add(&mut self, o: &UsageDelta) {
        self.input_text += o.input_text;
        self.input_audio += o.input_audio;
        self.input_image += o.input_image;
        self.output_text += o.output_text;
        self.output_audio += o.output_audio;
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ProviderEvent {
    ToolCallDelta { call_id: String, name: String, delta: String },
    ToolCallDone { call_id: String, name: String, args: Value },
    ToolCallCancelled { call_id: String },
    Transcript { role: TranscriptRole, text: String, final_: bool },
    Interrupted,
    Usage(UsageDelta),
    GoAway { ms: u64 },
    Error { kind: ErrorKind, message: String },
}

/// The socket under a provider. `recv` returns None when no message is waiting.
pub trait Transport {
    fn send(&mut self, text: String) -> Result<(), CuError>;
    fn recv(&mut self) -> Option<String>;
    /// Why the connection is gone (the peer closed it or a read failed), once; None while it is up.
    fn failure(&mut self) -> Option<String> {
        None
    }
    fn close(&mut self);
}

/// Opens a transport. The token is read here and nowhere else.
pub trait Connector {
    /// `resume` is the newest session-resumption handle on a reconnect.
    fn connect(
        &mut self,
        token: &Secret,
        model: &str,
        resume: Option<&str>,
    ) -> Result<Box<dyn Transport>, CuError>;
}

pub trait RealtimeProvider {
    fn send_frame(&mut self, jpeg: Jpeg, meta: FrameMeta) -> Result<(), CuError>;
    fn send_audio(&mut self, pcm16: &[i16], rate: u32) -> Result<(), CuError>;
    fn send_text(&mut self, text: &str, role: Role) -> Result<(), CuError>;
    fn send_tool_result(&mut self, call_id: &str, result: ToolResult) -> Result<(), CuError>;
    /// The next event, or None when the provider has nothing more right now.
    fn poll_event(&mut self) -> Option<ProviderEvent>;
    fn frame_policy(&self) -> FramePolicy;
    fn close(&mut self);
}

/// Standard base64 (RFC 4648, padded).
pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// PCM16 little-endian bytes.
pub fn pcm16_bytes(pcm: &[i16]) -> Vec<u8> {
    pcm.iter().flat_map(|s| s.to_le_bytes()).collect()
}

/// Linear resample of PCM16 from `from` Hz to `to` Hz.
pub fn resample(pcm: &[i16], from: u32, to: u32) -> Vec<i16> {
    if from == to || pcm.is_empty() || from == 0 {
        return pcm.to_vec();
    }
    let n = (pcm.len() as u64 * u64::from(to) / u64::from(from)) as usize;
    (0..n)
        .map(|i| {
            let pos = i as f64 * f64::from(from) / f64::from(to);
            let i0 = pos as usize;
            let i1 = (i0 + 1).min(pcm.len() - 1);
            let frac = pos - i0 as f64;
            (f64::from(pcm[i0]) * (1.0 - frac) + f64::from(pcm[i1]) * frac).round() as i16
        })
        .collect()
}

/// The four tools given to the model.
pub fn tool_decls() -> Vec<ToolDecl> {
    let one = |name: &str, description: &str, key: &str, ty: &str, what: &str| ToolDecl {
        name: name.into(),
        description: description.into(),
        parameters: json!({
            "type": "object",
            "properties": { key: { "type": ty, "description": what } },
            "required": [key],
        }),
    };
    vec![
        one(
            "act",
            "Run one or more actions on the screen. Every x,y (clicks, moves, drag `to`) is \
0–1000 normalized over the whole screenshot: (0,0) top-left, (1000,1000) bottom-right, not pixels. \
Commands: open app|open url, click, move, type, key, scroll, drag, wait, done. Launch apps with \
`open app \"Name\"`, not Spotlight or the Dock.",
            "lines",
            "string",
            "Newline-separated command lines. Any x,y in them is 0–1000 normalized, not pixels.",
        ),
        one(
            "check",
            "Ask a yes/no question about the current screen; it is answered by a judge.",
            "question",
            "string",
            "A yes/no question.",
        ),
        one(
            "reflex",
            "Start a local loop that repeats an action until a condition holds.",
            "spec",
            "object",
            "The loop specification.",
        ),
        one("say", "Say something to the person.", "text", "string", "Text for the person."),
    ]
}

/// One example line per verb the parser accepts; the prompt shows them verbatim.
pub const GRAMMAR_EXAMPLES: &[&str] = &[
    "open app \"TextEdit\"",
    "open url \"https://example.com\"",
    "click @e12",
    "click at 500,300",
    "click @e12 right x2",
    "move @e12",
    "type \"hello\"",
    "type \"hello\" into @e4",
    "key cmd+n",
    "scroll down 5",
    "drag @e3 to at 800,600",
    "wait 500",
    "done \"opened TextEdit\"",
];

/// The system prompt: the rules the model must follow.
pub fn system_prompt(goal: &str, locale: Option<&str>) -> String {
    let mut s = String::from(
        "You operate the person's computer by looking at its screen and calling tools.\n\
Rules:\n\
- Name your targets, and prefer element ids like @e12 from the latest element table over x,y points.\n\
- Coordinates: every x,y (clicks, moves, drag `to`) is 0–1000 normalized over the whole screenshot, \
(0,0) is the top-left corner and (1000,1000) the bottom-right corner. They are NOT pixels. \
Element table frames use the same 0–1000 space.\n\
- Never type passwords.\n\
- When a password or a payment is needed, ask the person with `say` and wait.\n\
Tools: act(lines) runs newline-separated command lines; check(question) asks a yes/no \
question about the current screen; reflex(spec) starts a local loop; say(text) talks to the person.\n\
When the goal is reached, finish with the act line `done \"<summary>\"`.\n\
Tool results say ok, denied: <reason>, cancelled by the person, stale target, or \
ax-mismatch: you pointed at <found>, plus the lines that did not run.\n\
act command lines, one per line, verb first (a target is `@eN` or `at x,y`, x,y in 0–1000):\n\
- open app \"Name\" | open url \"https://…\"\n\
- click <target> [right|middle] [x2|x3]; move <target>\n\
- type \"text\" [into <target>]; key <combo> such as cmd+n or cmd+shift+4\n\
- scroll up|down|left|right [lines] [<target>]; drag <target> to <target>\n\
- wait <milliseconds>; done \"<summary>\"\n\
Example act(lines):\n",
    );
    for l in GRAMMAR_EXAMPLES {
        s.push_str(l);
        s.push('\n');
    }
    s.push_str(
        "To launch or switch to an application use `open app \"Name\"`; never use Spotlight \
(cmd+space) or the Dock for that.\n",
    );
    if let Some(l) = locale {
        s.push_str(&format!("The person's locale is {l}.\n"));
    }
    if !goal.is_empty() {
        s.push_str(&format!("Goal: {goal}\n"));
    }
    s
}

pub fn provider_error(message: impl Into<String>) -> CuError {
    CuError::new(ErrorKind::Provider, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_never_prints() {
        let s = Secret::new("sk-123");
        assert_eq!(format!("{s:?}{s}"), "******");
    }

    #[test]
    fn base64_pads() {
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b""), "");
    }

    #[test]
    fn crop_under_a_quarter() {
        let m = |w, h| FrameMeta {
            width_px: 100,
            height_px: 100,
            changed: Some(PxRect { x: 0, y: 0, w, h }),
            is_crop: false,
        };
        assert!(should_crop(&m(10, 10)));
        assert!(!should_crop(&m(50, 50)));
    }

    #[test]
    fn prompt_defines_the_coordinate_space() {
        let p = system_prompt("g", None);
        assert!(p.contains("0–1000") && p.contains("(0,0)") && p.contains("(1000,1000)"));
        assert!(p.contains("Element table frames"));
        let act = &tool_decls()[0];
        assert!(act.description.contains("0–1000"));
        assert!(act.parameters.to_string().contains("0–1000"));
    }

    #[test]
    fn prompt_states_the_rules() {
        let p = system_prompt("g", None);
        assert!(p.contains("@e12") && p.contains("Never type passwords") && p.contains("`say`"));
        assert_eq!(tool_decls().len(), 4);
    }
}

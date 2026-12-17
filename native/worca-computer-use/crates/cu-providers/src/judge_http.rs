//! The judge's HTTPS transport: one request/response call per question, over a
//! `Dialer` (TLS in production, plain TCP against a loopback server in tests).
//! The key goes out once, in a header, never in the URL, and never in `Debug` or error text.

use crate::judge::{JudgeReply, JudgeRequest, JudgeTransport};
use crate::tls::{Dialer, RwStream, TlsDialer};
use cu_core::prompt::{base64, Secret};
use serde_json::{json, Value};
use std::fmt;
use std::io::{Read, Write};
use std::sync::Arc;
use std::time::{Duration, Instant};

const GEMINI_BASE: &str = "https://generativelanguage.googleapis.com";
const OPENAI_BASE: &str = "https://api.openai.com";
/// The whole call, connect to last byte. The client's own timeout is shorter.
const CALL_LIMIT: Duration = Duration::from_secs(10);
const MAX_BODY: usize = 1 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JudgeApi {
    Gemini,
    OpenAi,
}

pub struct HttpsJudge {
    api: JudgeApi,
    key: Secret,
    dialer: Arc<dyn Dialer + Send + Sync>,
    base: String,
}

impl fmt::Debug for HttpsJudge {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HttpsJudge").field("api", &self.api).finish_non_exhaustive()
    }
}

impl HttpsJudge {
    /// The provider's own endpoint over TLS.
    pub fn new(api: JudgeApi, key: &str) -> Self {
        let base = if api == JudgeApi::Gemini { GEMINI_BASE } else { OPENAI_BASE };
        Self::with(api, key, Arc::new(TlsDialer::new()), base)
    }

    /// A custom dialer and base (`http://127.0.0.1:<port>` for a scripted server).
    pub fn with(api: JudgeApi, key: &str, dialer: Arc<dyn Dialer + Send + Sync>, base: &str) -> Self {
        HttpsJudge { api, key: Secret::new(key), dialer, base: base.trim_end_matches('/').to_string() }
    }

    fn build(&self, req: &JudgeRequest) -> Result<(String, Vec<(String, String)>, Value), String> {
        if req.model.is_empty() || !req.model.chars().all(|c| c.is_ascii_alphanumeric() || "-._:".contains(c)) {
            return Err("the judge model name has characters a URL cannot carry".into());
        }
        let image = (!req.frame_jpeg.is_empty()).then(|| base64(&req.frame_jpeg));
        Ok(match self.api {
            JudgeApi::Gemini => {
                let mut parts = vec![json!({"text": req.question})];
                if let Some(b) = &image {
                    parts.push(json!({"inline_data": {"mime_type": "image/jpeg", "data": b}}));
                }
                (
                    format!("/v1beta/models/{}:generateContent", req.model),
                    vec![("x-goog-api-key".into(), self.key.expose().to_string())],
                    json!({"contents": [{"role": "user", "parts": parts}],
                           "generationConfig": {"temperature": 0, "maxOutputTokens": 16}}),
                )
            }
            JudgeApi::OpenAi => {
                let mut content = vec![json!({"type": "text", "text": req.question})];
                if let Some(b) = &image {
                    content.push(json!({"type": "image_url", "image_url": {"url": format!("data:image/jpeg;base64,{b}")}}));
                }
                (
                    "/v1/chat/completions".to_string(),
                    vec![("Authorization".into(), format!("Bearer {}", self.key.expose()))],
                    json!({"model": req.model, "max_tokens": 16, "temperature": 0,
                           "messages": [{"role": "user", "content": content}]}),
                )
            }
        })
    }

    fn parse(&self, v: &Value) -> Result<JudgeReply, String> {
        let n = |p: Option<&Value>| p.and_then(Value::as_u64).unwrap_or(0);
        match self.api {
            JudgeApi::Gemini => {
                let text = v["candidates"][0]["content"]["parts"][0]["text"].as_str().ok_or("the judge answered without text")?;
                Ok(JudgeReply {
                    text: text.to_string(),
                    input_tokens: n(v["usageMetadata"].get("promptTokenCount")),
                    output_tokens: n(v["usageMetadata"].get("candidatesTokenCount")),
                })
            }
            JudgeApi::OpenAi => {
                let text = v["choices"][0]["message"]["content"].as_str().ok_or("the judge answered without text")?;
                Ok(JudgeReply {
                    text: text.to_string(),
                    input_tokens: n(v["usage"].get("prompt_tokens")),
                    output_tokens: n(v["usage"].get("completion_tokens")),
                })
            }
        }
    }
}

impl JudgeTransport for HttpsJudge {
    fn request(&self, req: JudgeRequest) -> Result<JudgeReply, String> {
        let (path, headers, body) = self.build(&req)?;
        let (tls, host, port) = split_base(&self.base)?;
        let mut stream = self.dialer.dial(&host, port, tls).map_err(|e| e.message)?;
        let body = body.to_string();
        let mut head = format!(
            "POST {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
            body.len()
        );
        for (k, v) in &headers {
            head.push_str(&format!("{k}: {v}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).and_then(|_| stream.write_all(body.as_bytes())).map_err(|e| format!("the judge request failed: {e}"))?;
        let raw = read_all(&mut stream)?;
        let (status, payload) = split_response(&raw)?;
        if status == 401 || status == 403 {
            return Err("the judge's API key was refused".into());
        }
        if !(200..300).contains(&status) {
            return Err(format!("the judge answered with status {status}"));
        }
        let v: Value = serde_json::from_slice(&payload).map_err(|_| "the judge answered with invalid JSON".to_string())?;
        self.parse(&v)
    }
}

/// `https://host[:port]` or `http://host[:port]` -> (tls, host, port).
fn split_base(base: &str) -> Result<(bool, String, u16), String> {
    let (tls, rest) = if let Some(r) = base.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = base.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("the judge base url is not http(s)".into());
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().map_err(|_| "bad port in the judge url".to_string())?),
        None => (rest, if tls { 443 } else { 80 }),
    };
    if host.is_empty() {
        return Err("the judge url has no host".into());
    }
    Ok((tls, host.to_string(), port))
}

fn read_all(s: &mut Box<dyn RwStream>) -> Result<Vec<u8>, String> {
    let end = Instant::now() + CALL_LIMIT;
    let mut out = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        if Instant::now() > end {
            return Err("the judge call timed out".into());
        }
        match s.read(&mut chunk) {
            Ok(0) => return Ok(out),
            Ok(n) => {
                out.extend_from_slice(&chunk[..n]);
                if out.len() > MAX_BODY {
                    return Err("the judge answer is too large".into());
                }
            }
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            // rustls reports a close without close_notify as UnexpectedEof; the body is complete by Content-Length/chunking below.
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(out),
            Err(e) => return Err(format!("the judge read failed: {e}")),
        }
    }
}

/// The status code and the de-chunked body.
fn split_response(raw: &[u8]) -> Result<(u16, Vec<u8>), String> {
    let at = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("the judge answered with a truncated response")?;
    let head = String::from_utf8_lossy(&raw[..at]).to_string();
    let body = &raw[at + 4..];
    let mut lines = head.lines();
    let status = lines
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|c| c.parse::<u16>().ok())
        .ok_or("the judge answered with a bad status line")?;
    let chunked = lines.any(|l| l.to_ascii_lowercase().replace(' ', "").starts_with("transfer-encoding:chunked"));
    if !chunked {
        return Ok((status, body.to_vec()));
    }
    let mut out = Vec::new();
    let mut rest = body;
    loop {
        let eol = rest.windows(2).position(|w| w == b"\r\n").ok_or("the judge sent a bad chunk")?;
        let size = usize::from_str_radix(String::from_utf8_lossy(&rest[..eol]).split(';').next().unwrap_or("").trim(), 16)
            .map_err(|_| "the judge sent a bad chunk size".to_string())?;
        rest = &rest[eol + 2..];
        if size == 0 {
            return Ok((status, out));
        }
        if rest.len() < size + 2 {
            return Err("the judge sent a truncated chunk".into());
        }
        out.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

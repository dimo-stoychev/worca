//! A minimal RFC 6455 client over any `Read + Write` stream: the upgrade handshake,
//! masked client frames, ping/pong, the close handshake, fragmented messages, and a
//! cap on message size. The stream's read timeout is the poll interval: a read that
//! times out means "nothing waiting", and a half-read frame stays buffered.
//!
//! Credentials ride in the request path or headers. They are never printed: `Debug`
//! shows the path without its query and header names without values, and errors
//! never quote the request.

use crate::tls::{Dialer, RwStream};
use cu_core::prompt::{base64, Transport};
use cu_core::seams::CuError;
use cu_protocol::ErrorKind;
use std::fmt;
use std::io::{ErrorKind as IoKind, Read, Write};
use std::time::{Duration, Instant};

const GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
pub const DEFAULT_MAX_MESSAGE: usize = 16 * 1024 * 1024;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_HEAD: usize = 16 * 1024;

fn err(msg: impl Into<String>) -> CuError {
    CuError::new(ErrorKind::Provider, msg)
}

// ---- SHA-1 (RFC 3174), only for Sec-WebSocket-Accept ----

pub(crate) fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&((data.len() as u64) * 8).to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5A827999),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e]) {
            *x = x.wrapping_add(y);
        }
    }
    let mut out = [0u8; 20];
    for (i, v) in h.iter().enumerate() {
        out[4 * i..4 * i + 4].copy_from_slice(&v.to_be_bytes());
    }
    out
}

pub(crate) fn accept_key(key: &str) -> String {
    base64(&sha1(format!("{key}{GUID}").as_bytes()))
}

fn random_bytes<const N: usize>() -> Result<[u8; N], CuError> {
    let mut b = [0u8; N];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut b))
        .map_err(|e| err(format!("no OS randomness: {e}")))?;
    Ok(b)
}

// ---- request ----

#[derive(Clone)]
pub struct WsRequest {
    host: String,
    port: u16,
    path: String,
    headers: Vec<(String, String)>,
}

impl WsRequest {
    pub fn new(host: &str, port: u16, path: &str) -> Self {
        let path = if path.starts_with('/') { path.to_string() } else { format!("/{path}") };
        WsRequest { host: host.to_string(), port, path, headers: Vec::new() }
    }
    pub fn header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.to_string(), value.to_string()));
        self
    }
}

impl fmt::Debug for WsRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let path = self.path.split('?').next().unwrap_or("");
        let names: Vec<&str> = self.headers.iter().map(|(k, _)| k.as_str()).collect();
        f.debug_struct("WsRequest").field("host", &self.host).field("port", &self.port).field("path", &path).field("headers", &names).finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Message {
    Text(String),
    Binary(Vec<u8>),
}

/// What the peer's close frame said. No payload means no status.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PeerClose {
    pub code: Option<u16>,
    pub reason: String,
}

// ---- client ----

pub struct WsClient<S> {
    stream: S,
    buf: Vec<u8>,
    /// A fragmented message in progress: (is text, bytes so far).
    partial: Option<(bool, Vec<u8>)>,
    closed: bool,
    close_sent: bool,
    /// The status code and reason of the peer's close frame (RFC 6455 §5.5.1).
    peer_close: Option<PeerClose>,
    max_message: usize,
}

impl<S> fmt::Debug for WsClient<S> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WsClient").field("closed", &self.closed).finish()
    }
}

fn is_idle(k: IoKind) -> bool {
    matches!(k, IoKind::WouldBlock | IoKind::TimedOut | IoKind::Interrupted)
}

impl<S: Read + Write> WsClient<S> {
    /// Runs the upgrade handshake on `stream` and checks `Sec-WebSocket-Accept`.
    pub fn connect(mut stream: S, req: &WsRequest) -> Result<Self, CuError> {
        let key = base64(&random_bytes::<16>()?);
        let mut head = format!(
            "GET {} HTTP/1.1\r\nHost: {}:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n",
            req.path, req.host, req.port
        );
        for (k, v) in &req.headers {
            if k.contains(['\r', '\n', ':']) || v.contains(['\r', '\n']) {
                return Err(err("a request header holds a line break"));
            }
            head.push_str(&format!("{k}: {v}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).map_err(|e| err(format!("websocket handshake write failed: {e}")))?;
        stream.flush().ok();

        let deadline = Instant::now() + HANDSHAKE_TIMEOUT;
        let mut buf = Vec::new();
        let end = loop {
            if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break p + 4;
            }
            if buf.len() > MAX_HEAD {
                return Err(err("websocket handshake answer too long"));
            }
            if Instant::now() > deadline {
                return Err(err("websocket handshake timed out"));
            }
            let mut chunk = [0u8; 1024];
            match stream.read(&mut chunk) {
                Ok(0) => return Err(err("the server closed the connection during the websocket handshake")),
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
                Err(e) if is_idle(e.kind()) => {}
                Err(e) => return Err(err(format!("websocket handshake read failed: {e}"))),
            }
        };
        let text = String::from_utf8_lossy(&buf[..end]).into_owned();
        let mut lines = text.split("\r\n");
        let status = lines.next().unwrap_or("").split_whitespace().nth(1).unwrap_or("");
        if status != "101" {
            return Err(err(format!("websocket upgrade refused: status {status}")));
        }
        let accept = lines
            .filter_map(|l| l.split_once(':'))
            .find(|(k, _)| k.trim().eq_ignore_ascii_case("sec-websocket-accept"))
            .map(|(_, v)| v.trim().to_string());
        if accept.as_deref() != Some(accept_key(&key).as_str()) {
            return Err(err("websocket handshake failed: bad Sec-WebSocket-Accept"));
        }
        buf.drain(..end);
        Ok(WsClient { stream, buf, partial: None, closed: false, close_sent: false, peer_close: None, max_message: DEFAULT_MAX_MESSAGE })
    }

    pub fn with_max_message(mut self, max: usize) -> Self {
        self.max_message = max;
        self
    }

    pub fn is_closed(&self) -> bool {
        self.closed
    }

    /// The close frame the peer sent, if it sent one.
    pub fn peer_close(&self) -> Option<&PeerClose> {
        self.peer_close.as_ref()
    }

    pub fn send_text(&mut self, text: &str) -> Result<(), CuError> {
        if self.closed {
            return Err(err("the websocket is closed"));
        }
        self.write_frame(1, text.as_bytes())
    }

    /// Sends a close frame (once) and marks the socket closed.
    pub fn close(&mut self) {
        if !self.close_sent {
            self.write_frame(8, &1000u16.to_be_bytes()).ok();
        }
        self.closed = true;
    }

    fn write_frame(&mut self, opcode: u8, payload: &[u8]) -> Result<(), CuError> {
        if opcode == 8 {
            self.close_sent = true;
        }
        let mask = random_bytes::<4>()?;
        let mut f = vec![0x80 | opcode];
        match payload.len() {
            n if n < 126 => f.push(0x80 | n as u8),
            n if n <= 0xFFFF => {
                f.push(0x80 | 126);
                f.extend_from_slice(&(n as u16).to_be_bytes());
            }
            n => {
                f.push(0x80 | 127);
                f.extend_from_slice(&(n as u64).to_be_bytes());
            }
        }
        f.extend_from_slice(&mask);
        f.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
        self.stream.write_all(&f).and_then(|_| self.stream.flush()).map_err(|e| {
            self.closed = true;
            err(format!("websocket write failed: {e}"))
        })
    }

    fn fail(&mut self, code: u16, msg: &str) -> CuError {
        if !self.close_sent {
            self.write_frame(8, &code.to_be_bytes()).ok();
        }
        self.closed = true;
        err(msg)
    }

    /// The next complete message, `Ok(None)` when none is waiting (or the socket closed:
    /// check `is_closed`). Control frames are handled here.
    pub fn poll(&mut self) -> Result<Option<Message>, CuError> {
        loop {
            if self.closed {
                return Ok(None);
            }
            match self.parse_frame()? {
                Some((fin, op, payload)) => {
                    if let Some(m) = self.on_frame(fin, op, payload)? {
                        return Ok(Some(m));
                    }
                }
                None => {
                    let mut chunk = [0u8; 16 * 1024];
                    match self.stream.read(&mut chunk) {
                        Ok(0) => {
                            self.closed = true;
                            return Ok(None);
                        }
                        Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                        Err(e) if is_idle(e.kind()) => return Ok(None),
                        Err(e) => {
                            self.closed = true;
                            return Err(err(format!("websocket read failed: {e}")));
                        }
                    }
                }
            }
        }
    }

    /// One whole frame from the buffer, or None when more bytes are needed.
    fn parse_frame(&mut self) -> Result<Option<(bool, u8, Vec<u8>)>, CuError> {
        let b = &self.buf;
        if b.len() < 2 {
            return Ok(None);
        }
        let (fin, op, masked) = (b[0] & 0x80 != 0, b[0] & 0x0F, b[1] & 0x80 != 0);
        let (len, mut at) = match b[1] & 0x7F {
            126 if b.len() >= 4 => (u16::from_be_bytes([b[2], b[3]]) as u64, 4),
            127 if b.len() >= 10 => (u64::from_be_bytes(b[2..10].try_into().unwrap()), 10),
            126 | 127 => return Ok(None),
            n => (n as u64, 2),
        };
        if len > self.max_message as u64 {
            return Err(self.fail(1009, "websocket message too large"));
        }
        let len = len as usize;
        let mask = if masked {
            if self.buf.len() < at + 4 {
                return Ok(None);
            }
            let m = [self.buf[at], self.buf[at + 1], self.buf[at + 2], self.buf[at + 3]];
            at += 4;
            Some(m)
        } else {
            None
        };
        if self.buf.len() < at + len {
            return Ok(None);
        }
        let mut payload = self.buf[at..at + len].to_vec();
        if let Some(m) = mask {
            for (i, b) in payload.iter_mut().enumerate() {
                *b ^= m[i % 4];
            }
        }
        self.buf.drain(..at + len);
        Ok(Some((fin, op, payload)))
    }

    fn on_frame(&mut self, fin: bool, op: u8, payload: Vec<u8>) -> Result<Option<Message>, CuError> {
        match op {
            8 => {
                self.peer_close = Some(match payload.get(..2) {
                    Some(c) => PeerClose { code: Some(u16::from_be_bytes([c[0], c[1]])), reason: String::from_utf8_lossy(&payload[2..]).into_owned() },
                    None => PeerClose { code: None, reason: String::new() },
                });
                if !self.close_sent {
                    // Echo the status code and finish.
                    let code: Vec<u8> = payload.iter().take(2).copied().collect();
                    self.write_frame(8, &code).ok();
                }
                self.closed = true;
                Ok(None)
            }
            9 | 10 if !fin || payload.len() > 125 => Err(self.fail(1002, "bad websocket control frame")),
            9 => {
                self.write_frame(10, &payload)?;
                Ok(None)
            }
            10 => Ok(None),
            1 | 2 => {
                if self.partial.is_some() {
                    return Err(self.fail(1002, "websocket data frame inside a fragmented message"));
                }
                self.accumulate(op == 1, payload, fin)
            }
            0 => match self.partial.take() {
                Some((text, mut bytes)) => {
                    if bytes.len() + payload.len() > self.max_message {
                        return Err(self.fail(1009, "websocket message too large"));
                    }
                    bytes.extend_from_slice(&payload);
                    self.partial = Some((text, bytes));
                    let (text, bytes) = self.partial.take().unwrap();
                    self.accumulate(text, bytes, fin)
                }
                None => Err(self.fail(1002, "websocket continuation without a start")),
            },
            _ => Err(self.fail(1002, "unknown websocket opcode")),
        }
    }

    fn accumulate(&mut self, text: bool, bytes: Vec<u8>, fin: bool) -> Result<Option<Message>, CuError> {
        if !fin {
            self.partial = Some((text, bytes));
            return Ok(None);
        }
        if text {
            match String::from_utf8(bytes) {
                Ok(s) => Ok(Some(Message::Text(s))),
                Err(_) => Err(self.fail(1007, "websocket text frame is not UTF-8")),
            }
        } else {
            Ok(Some(Message::Binary(bytes)))
        }
    }
}

// ---- URL ----

/// `ws://host[:port]/path` or `wss://...`; the port defaults to 80 / 443.
pub fn parse_ws_url(url: &str) -> Result<(bool, String, u16, String), CuError> {
    let (tls, rest) = if let Some(r) = url.strip_prefix("wss://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("ws://") {
        (false, r)
    } else {
        return Err(err("a websocket url must start with ws:// or wss://"));
    };
    let (hostport, path) = match rest.find(['/', '?']) {
        Some(i) if rest.as_bytes()[i] == b'/' => (&rest[..i], rest[i..].to_string()),
        Some(i) => (&rest[..i], format!("/{}", &rest[i..])),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match hostport.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().map_err(|_| err("bad port in the websocket url"))?),
        None => (hostport, if tls { 443 } else { 80 }),
    };
    if host.is_empty() {
        return Err(err("the websocket url has no host"));
    }
    Ok((tls, host.to_string(), port, path))
}

// ---- transport ----

/// The provider-facing socket: `send`, a `recv` that returns None when nothing is
/// waiting, and `close`. Binary frames that hold UTF-8 (Gemini Live sends JSON that
/// way) come out as text; others are dropped.
pub struct WsTransport {
    client: WsClient<Box<dyn RwStream>>,
    /// The read error that ended the connection, until `failure` has reported it.
    last_error: Option<String>,
    reported: bool,
    /// Header values and the URL's `key=` value: redacted from anything we report.
    secrets: Vec<String>,
}

impl fmt::Debug for WsTransport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WsTransport").field("closed", &self.client.closed).finish()
    }
}

impl WsTransport {
    /// Opens `url` through `dialer`; `headers` are sent on the upgrade request.
    pub fn connect(dialer: &dyn Dialer, url: &str, headers: Vec<(String, String)>) -> Result<Self, CuError> {
        let (tls, host, port, path) = parse_ws_url(url)?;
        let stream = dialer.dial(&host, port, tls)?;
        let mut req = WsRequest::new(&host, port, &path);
        let mut secrets: Vec<String> = headers.iter().map(|(_, v)| v.clone()).collect();
        secrets.extend(query_values(&path));
        for (k, v) in headers {
            req = req.header(&k, &v);
        }
        let mut t = Self::from_client(WsClient::connect(stream, &req)?);
        t.secrets = secrets;
        Ok(t)
    }

    pub fn from_client(client: WsClient<Box<dyn RwStream>>) -> Self {
        WsTransport { client, last_error: None, reported: false, secrets: Vec::new() }
    }

    pub fn is_closed(&self) -> bool {
        self.client.is_closed()
    }
}

impl Transport for WsTransport {
    fn send(&mut self, text: String) -> Result<(), CuError> {
        self.client.send_text(&text)
    }

    fn recv(&mut self) -> Option<String> {
        loop {
            match self.client.poll() {
                Ok(Some(Message::Text(t))) => return Some(t),
                Ok(Some(Message::Binary(b))) => {
                    if let Ok(t) = String::from_utf8(b) {
                        return Some(t);
                    }
                }
                Ok(None) => return None,
                Err(e) => {
                    self.last_error = Some(e.message);
                    return None;
                }
            }
        }
    }

    fn failure(&mut self) -> Option<String> {
        if self.reported || !self.client.is_closed() {
            return None;
        }
        self.reported = true;
        if let Some(e) = self.last_error.take() {
            return Some(e);
        }
        let mut msg = "the provider closed the connection".to_string();
        if let Some(PeerClose { code: Some(code), reason }) = self.client.peer_close() {
            let reason = scrub_reason(reason, &self.secrets);
            msg.push_str(&if reason.is_empty() { format!(" (code {code})") } else { format!(" (code {code}: {reason})") });
        }
        Some(msg)
    }

    fn close(&mut self) {
        self.reported = true;
        self.client.close();
    }
}

const MAX_REASON: usize = 200;

/// The values of the query parameters in `path`.
fn query_values(path: &str) -> Vec<String> {
    let q = path.split_once('?').map(|(_, q)| q).unwrap_or("");
    q.split('&').filter_map(|kv| kv.split_once('=')).map(|(_, v)| v.to_string()).filter(|v| v.len() >= 4).collect()
}

/// A close reason made safe to print: known secrets, `key=` values and Google API
/// keys redacted, control characters dropped, at most 200 characters.
fn scrub_reason(reason: &str, secrets: &[String]) -> String {
    let mut s: String = reason.chars().filter(|c| !c.is_control()).collect();
    for sec in secrets.iter().filter(|x| x.len() >= 4) {
        s = s.replace(sec.as_str(), "[redacted]");
    }
    let mut out = String::new();
    let mut rest = s.as_str();
    while !rest.is_empty() {
        let lower = rest.to_ascii_lowercase();
        let hit = ["key=", "key:", "key\": \"", "bearer ", "aiza"].iter().filter_map(|p| lower.find(p).map(|i| (i, *p))).min_by_key(|(i, _)| *i);
        let Some((i, p)) = hit else {
            out.push_str(rest);
            break;
        };
        let keep = if p == "aiza" { i } else { i + p.len() };
        out.push_str(&rest[..keep]);
        let after = &rest[keep..];
        let skip = after.trim_start_matches(' ');
        let n = skip.find(|c: char| c.is_whitespace() || matches!(c, '&' | '"' | '\'' | ',' | ')')).unwrap_or(skip.len());
        out.push_str("[redacted]");
        rest = &skip[n..];
    }
    out.chars().take(MAX_REASON).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    /// A stream that serves canned bytes and swallows writes.
    struct Canned(Cursor<Vec<u8>>);
    impl Read for Canned {
        fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
            self.0.read(b)
        }
    }
    impl Write for Canned {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn closed_transport(payload: &[u8], secrets: &[&str]) -> WsTransport {
        let mut bytes = vec![0x88, payload.len() as u8];
        bytes.extend_from_slice(payload);
        let stream: Box<dyn RwStream> = Box::new(Canned(Cursor::new(bytes)));
        let client = WsClient { stream, buf: Vec::new(), partial: None, closed: false, close_sent: false, peer_close: None, max_message: DEFAULT_MAX_MESSAGE };
        let mut t = WsTransport::from_client(client);
        t.secrets = secrets.iter().map(|s| s.to_string()).collect();
        assert!(t.recv().is_none());
        t
    }

    fn close_payload(code: u16, reason: &str) -> Vec<u8> {
        let mut p = code.to_be_bytes().to_vec();
        p.extend_from_slice(reason.as_bytes());
        p
    }

    #[test]
    fn close_code_and_reason_reach_failure() {
        let mut t = closed_transport(&close_payload(1007, "modalities (TEXT) not supported"), &[]);
        let f = t.failure().unwrap();
        assert!(f.contains("1007") && f.contains("modalities (TEXT) not supported"), "{f}");
        assert!(t.failure().is_none());
    }

    #[test]
    fn close_without_payload_stays_generic() {
        let mut t = closed_transport(&[], &[]);
        assert_eq!(t.failure().unwrap(), "the provider closed the connection");
    }

    #[test]
    fn close_reason_is_scrubbed() {
        let mut t = closed_transport(&close_payload(1008, "bad key=AIzaSyABC123 for x-goog-api-key: sekret-value-9"), &["sekret-value-9"]);
        let f = t.failure().unwrap();
        assert!(f.contains("1008"), "{f}");
        assert!(!f.contains("AIzaSyABC123") && !f.contains("sekret-value-9"), "{f}");
        let mut t = closed_transport(&close_payload(1008, "token tok-123456789 denied"), &["tok-123456789"]);
        assert!(!t.failure().unwrap().contains("tok-123456789"));
    }

    #[test]
    fn close_reason_is_truncated_and_stripped() {
        let mut t = closed_transport(&close_payload(1011, &format!("a\nb{}", "x".repeat(300))), &[]);
        let f = t.failure().unwrap();
        assert!(!f.contains('\n'));
        assert!(f.len() < 300, "{f}");
    }

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn sha1_matches_the_rfc_vectors() {
        assert_eq!(hex(&sha1(b"abc")), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(hex(&sha1(b"")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(
            hex(&sha1(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")),
            "84983e441c3bd26ebaae4aa1f95129e5e54670f1"
        );
    }

    #[test]
    fn accept_key_matches_rfc_6455_section_1_3() {
        assert_eq!(accept_key("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn urls_parse_with_default_ports_and_queries() {
        assert_eq!(parse_ws_url("wss://a.test/x?k=1").unwrap(), (true, "a.test".into(), 443, "/x?k=1".into()));
        assert_eq!(parse_ws_url("ws://127.0.0.1:9").unwrap(), (false, "127.0.0.1".into(), 9, "/".into()));
        assert_eq!(parse_ws_url("ws://h?k=1").unwrap().3, "/?k=1");
        assert!(parse_ws_url("http://h").is_err());
        assert!(parse_ws_url("ws://:80/").is_err());
    }
}

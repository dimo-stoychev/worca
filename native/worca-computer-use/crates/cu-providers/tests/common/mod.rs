//! A scripted WebSocket server for provider tests: std only, one connection.
//! It binds 127.0.0.1:0, does the server side of the handshake, records the request
//! line and headers, then plays the script step by step. A step that does not hold
//! (an expectation that fails, a read that times out) is recorded in `errors()`.
#![allow(dead_code)]

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

pub enum Step {
    /// The next client text frame must satisfy the predicate.
    ExpectText(Box<dyn Fn(&str) -> bool + Send>),
    SendText(String),
    /// A binary frame (Gemini Live sends JSON this way).
    SendBinary(Vec<u8>),
    /// One message split over a text frame and continuation frames, a ping in the middle.
    SendFragmented(Vec<String>),
    SendPing(Vec<u8>),
    /// The next client frame must be a pong with this payload.
    ExpectPong(Vec<u8>),
    /// Sends a close frame and waits for the client's.
    Close,
    /// The next client frame must be a close frame.
    ExpectClose,
}

pub fn expect_text(pred: impl Fn(&str) -> bool + Send + 'static) -> Step {
    Step::ExpectText(Box::new(pred))
}
pub fn send_text(s: &str) -> Step {
    Step::SendText(s.to_string())
}
pub fn send_ping(payload: &[u8]) -> Step {
    Step::SendPing(payload.to_vec())
}

#[derive(Default, Clone)]
pub struct Options {
    /// Answers the handshake with a wrong `Sec-WebSocket-Accept`.
    pub bad_accept: bool,
}

#[derive(Default)]
struct Shared {
    request_line: String,
    headers: Vec<(String, String)>,
    received: Vec<String>,
    errors: Vec<String>,
}

pub struct ScriptedWs {
    shared: Arc<Mutex<Shared>>,
    thread: Option<JoinHandle<()>>,
}

impl ScriptedWs {
    pub fn start(script: Vec<Step>) -> (String, ScriptedWs) {
        Self::start_with(Options::default(), script)
    }

    /// The URL is `ws://127.0.0.1:<port>`; callers append the path they want.
    pub fn start_with(opts: Options, script: Vec<Step>) -> (String, ScriptedWs) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}", listener.local_addr().unwrap());
        let shared = Arc::new(Mutex::new(Shared::default()));
        let s2 = shared.clone();
        let thread = std::thread::spawn(move || {
            let (stream, _) = match listener.accept() {
                Ok(c) => c,
                Err(_) => return,
            };
            stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
            if let Err(e) = serve(stream, &opts, script, &s2) {
                s2.lock().unwrap().errors.push(e);
            }
        });
        (url, ScriptedWs { shared, thread: Some(thread) })
    }

    pub fn request_line(&self) -> String {
        self.shared.lock().unwrap().request_line.clone()
    }
    pub fn headers(&self) -> Vec<(String, String)> {
        self.shared.lock().unwrap().headers.clone()
    }
    pub fn received(&self) -> Vec<String> {
        self.shared.lock().unwrap().received.clone()
    }
    /// Waits for the script to end; returns the failed expectations.
    pub fn finish(mut self) -> Vec<String> {
        if let Some(t) = self.thread.take() {
            t.join().ok();
        }
        self.shared.lock().unwrap().errors.clone()
    }
}

/// SHA-1 of `data` (the test side keeps its own copy so it can catch a wrong client one).
fn sha1(data: &[u8]) -> [u8; 20] {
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
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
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

fn b64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

fn read_head(s: &mut TcpStream) -> Result<String, String> {
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match s.read(&mut b) {
            Ok(1) => head.push(b[0]),
            Ok(_) => return Err("client closed during the handshake".into()),
            Err(e) => return Err(format!("handshake read failed: {e}")),
        }
    }
    Ok(String::from_utf8_lossy(&head).into_owned())
}

fn frame(opcode: u8, fin: bool, payload: &[u8]) -> Vec<u8> {
    let mut f = vec![(if fin { 0x80 } else { 0 }) | opcode];
    match payload.len() {
        n if n < 126 => f.push(n as u8),
        n if n <= 0xFFFF => {
            f.push(126);
            f.extend_from_slice(&(n as u16).to_be_bytes());
        }
        n => {
            f.push(127);
            f.extend_from_slice(&(n as u64).to_be_bytes());
        }
    }
    f.extend_from_slice(payload);
    f
}

/// One client frame: (fin, opcode, unmasked payload). Errors if the client did not mask.
fn read_frame(s: &mut TcpStream) -> Result<(bool, u8, Vec<u8>), String> {
    let mut h = [0u8; 2];
    s.read_exact(&mut h).map_err(|e| format!("frame read failed: {e}"))?;
    if h[1] & 0x80 == 0 {
        return Err("client frame was not masked".into());
    }
    let len = match h[1] & 0x7F {
        126 => {
            let mut b = [0u8; 2];
            s.read_exact(&mut b).map_err(|e| e.to_string())?;
            u16::from_be_bytes(b) as usize
        }
        127 => {
            let mut b = [0u8; 8];
            s.read_exact(&mut b).map_err(|e| e.to_string())?;
            u64::from_be_bytes(b) as usize
        }
        n => n as usize,
    };
    let mut mask = [0u8; 4];
    s.read_exact(&mut mask).map_err(|e| e.to_string())?;
    let mut payload = vec![0u8; len];
    s.read_exact(&mut payload).map_err(|e| format!("frame read failed: {e}"))?;
    for (i, b) in payload.iter_mut().enumerate() {
        *b ^= mask[i % 4];
    }
    Ok((h[0] & 0x80 != 0, h[0] & 0x0F, payload))
}

fn serve(mut s: TcpStream, opts: &Options, script: Vec<Step>, shared: &Arc<Mutex<Shared>>) -> Result<(), String> {
    let head = read_head(&mut s)?;
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("").to_string();
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect();
    let key = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("sec-websocket-key")).map(|(_, v)| v.clone()).ok_or("no Sec-WebSocket-Key")?;
    {
        let mut g = shared.lock().unwrap();
        g.request_line = request_line;
        g.headers = headers;
    }
    let accept = if opts.bad_accept { b64(&sha1(b"wrong")) } else { b64(&sha1(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11").as_bytes())) };
    let resp = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n");
    s.write_all(resp.as_bytes()).map_err(|e| e.to_string())?;

    for step in script {
        match step {
            Step::ExpectText(pred) => {
                let (_, op, p) = read_frame(&mut s)?;
                let text = String::from_utf8_lossy(&p).into_owned();
                if op != 1 {
                    return Err(format!("expected a text frame, got opcode {op}"));
                }
                shared.lock().unwrap().received.push(text.clone());
                if !pred(&text) {
                    return Err(format!("unexpected client text: {text}"));
                }
            }
            Step::SendText(t) => s.write_all(&frame(1, true, t.as_bytes())).map_err(|e| e.to_string())?,
            Step::SendBinary(b) => s.write_all(&frame(2, true, &b)).map_err(|e| e.to_string())?,
            Step::SendFragmented(parts) => {
                for (i, p) in parts.iter().enumerate() {
                    let first = i == 0;
                    let last = i + 1 == parts.len();
                    s.write_all(&frame(if first { 1 } else { 0 }, last, p.as_bytes())).map_err(|e| e.to_string())?;
                    if first && !last {
                        // A control frame may sit between fragments.
                        s.write_all(&frame(9, true, b"mid")).map_err(|e| e.to_string())?;
                    }
                }
            }
            Step::SendPing(p) => s.write_all(&frame(9, true, &p)).map_err(|e| e.to_string())?,
            Step::ExpectPong(want) => {
                let (_, op, p) = read_frame(&mut s)?;
                if op != 10 || p != want {
                    return Err(format!("expected pong {want:?}, got opcode {op} payload {p:?}"));
                }
            }
            Step::Close => {
                s.write_all(&frame(8, true, &1000u16.to_be_bytes())).map_err(|e| e.to_string())?;
                // The client answers with its own close frame.
                let (_, op, _) = read_frame(&mut s)?;
                if op != 8 {
                    return Err(format!("expected the client's close frame, got opcode {op}"));
                }
            }
            Step::ExpectClose => {
                let (_, op, _) = read_frame(&mut s)?;
                if op != 8 {
                    return Err(format!("expected a close frame, got opcode {op}"));
                }
            }
        }
    }
    // Half-close, then drain what the client still sends so the close is not a reset.
    s.shutdown(std::net::Shutdown::Write).ok();
    s.set_read_timeout(Some(Duration::from_millis(500))).ok();
    let mut sink = [0u8; 256];
    while matches!(s.read(&mut sink), Ok(n) if n > 0) {}
    Ok(())
}

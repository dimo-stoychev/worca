//! Stream WS rules: the subprotocol and how a close is treated.

use crate::deadman::Deadman;
use cu_protocol::CU_WS_SUBPROTOCOL;
use std::time::Duration;

/// The subprotocol to answer with, when the client offered ours.
pub fn negotiate(offered: &[&str]) -> Option<&'static str> {
    offered.iter().any(|p| *p == CU_WS_SUBPROTOCOL).then_some(CU_WS_SUBPROTOCOL)
}

/// A close with no `stop` starts the dead-man window; a clean stop does not.
pub fn on_close(deadman: &Deadman, stopped: bool, now: Duration) {
    if !stopped {
        deadman.stream_closed(now);
    }
}

// ---- RFC 6455 framing, server side ----

use crate::rest::Router;
use crate::session::SessionHandle;
use cu_core::engine::EngineEvent;
use cu_core::prompt::base64;
use cu_protocol::{decode_worca, encode, WorcaBody};
use std::io::{Read, Write};
use std::net::TcpStream;

/// Largest message a client may send.
const MAX_MESSAGE: usize = 1024 * 1024;
const SLICE: Duration = Duration::from_millis(20);
const GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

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

/// The `Sec-WebSocket-Accept` value for a client's `Sec-WebSocket-Key`.
pub fn accept_key(key: &str) -> String {
    base64(&sha1(format!("{key}{GUID}").as_bytes()))
}

/// One unmasked server frame.
pub fn encode_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
    let mut f = vec![0x80 | opcode];
    match payload.len() {
        n if n < 126 => f.push(n as u8),
        n if n <= u16::MAX as usize => {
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

#[derive(Debug, PartialEq, Eq)]
pub enum Incoming {
    Text(String),
    Ping(Vec<u8>),
    Pong,
    Close,
}

/// Turns the bytes a client sent into messages. Client frames must be masked.
#[derive(Default)]
pub struct Decoder {
    buf: Vec<u8>,
    message: Vec<u8>,
    in_text: bool,
}

impl Decoder {
    pub fn push(&mut self, bytes: &[u8]) {
        self.buf.extend_from_slice(bytes);
    }

    /// The next whole message, `Ok(None)` when more bytes are needed, `Err` on a protocol violation.
    pub fn next(&mut self) -> Result<Option<Incoming>, &'static str> {
        loop {
            let b = &self.buf;
            if b.len() < 2 {
                return Ok(None);
            }
            let (fin, rsv, op) = (b[0] & 0x80 != 0, b[0] & 0x70, b[0] & 0x0f);
            if rsv != 0 {
                return Err("reserved bits set");
            }
            if b[1] & 0x80 == 0 {
                return Err("client frame is not masked");
            }
            let (len, head) = match b[1] & 0x7f {
                126 if b.len() >= 4 => (u64::from(u16::from_be_bytes([b[2], b[3]])), 4),
                127 if b.len() >= 10 => (u64::from_be_bytes(b[2..10].try_into().expect("8 bytes")), 10),
                126 | 127 => return Ok(None),
                n => (u64::from(n), 2),
            };
            if len as usize > MAX_MESSAGE {
                return Err("message too large");
            }
            let total = head + 4 + len as usize;
            if b.len() < total {
                return Ok(None);
            }
            let mask = [b[head], b[head + 1], b[head + 2], b[head + 3]];
            let payload: Vec<u8> = b[head + 4..total].iter().enumerate().map(|(i, v)| v ^ mask[i % 4]).collect();
            self.buf.drain(..total);
            if op >= 8 {
                if !fin || len > 125 {
                    return Err("bad control frame");
                }
                return match op {
                    8 => Ok(Some(Incoming::Close)),
                    9 => Ok(Some(Incoming::Ping(payload))),
                    10 => Ok(Some(Incoming::Pong)),
                    _ => Err("unknown opcode"),
                };
            }
            match op {
                1 => {
                    self.in_text = true;
                    self.message.clear();
                }
                0 if self.in_text => {}
                2 => return Err("binary frames are not accepted"),
                _ => return Err("bad data frame"),
            }
            self.message.extend_from_slice(&payload);
            if self.message.len() > MAX_MESSAGE {
                return Err("message too large");
            }
            if fin {
                self.in_text = false;
                let text = String::from_utf8(std::mem::take(&mut self.message)).map_err(|_| "not utf-8")?;
                return Ok(Some(Incoming::Text(text)));
            }
        }
    }
}

fn close_frame(code: u16) -> Vec<u8> {
    encode_frame(8, &code.to_be_bytes())
}

fn to_event(body: WorcaBody) -> (EngineEvent, bool) {
    match body {
        WorcaBody::ReviewReply(r) => (EngineEvent::ReviewReply { review_id: r.review_id, decision: r.decision }, false),
        WorcaBody::Steer(s) => (EngineEvent::Steer { text: s.text }, false),
        WorcaBody::TakeoverRequest(_) => (EngineEvent::TakeoverRequest, false),
        WorcaBody::Handback(_) => (EngineEvent::Handback, false),
        WorcaBody::Stop(s) => (EngineEvent::Stop { reason: s.reason }, true),
        WorcaBody::Ping(n) => (EngineEvent::Ping { nonce: n.nonce }, false),
    }
}

/// Serves one upgraded stream until it closes or the session's last frame is sent.
/// `pending` holds bytes the HTTP reader had already buffered after the headers.
pub fn run_stream(router: &Router, session: &SessionHandle, mut stream: TcpStream, pending: &[u8], since: u64) {
    let _ = stream.set_read_timeout(Some(SLICE));
    let mut dec = Decoder::default();
    dec.push(pending);
    let mut cursor = since;
    let mut stopped = false;
    let mut chunk = [0u8; 4096];
    'conn: loop {
        let (frames, last) = session.wait_frames(cursor, SLICE);
        for f in frames {
            let Ok(text) = encode(&f) else { continue };
            if stream.write_all(&encode_frame(1, text.as_bytes())).is_err() {
                break 'conn;
            }
            cursor = f.seq;
        }
        if cursor >= last && session.is_ended() {
            let _ = stream.write_all(&close_frame(1000));
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => dec.push(&chunk[..n]),
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
        loop {
            match dec.next() {
                Ok(None) => break,
                Ok(Some(Incoming::Pong)) => router.touch(),
                Ok(Some(Incoming::Ping(p))) => {
                    router.touch();
                    if stream.write_all(&encode_frame(10, &p)).is_err() {
                        break 'conn;
                    }
                }
                Ok(Some(Incoming::Close)) => {
                    let _ = stream.write_all(&close_frame(1000));
                    break 'conn;
                }
                Ok(Some(Incoming::Text(t))) => {
                    router.touch();
                    match decode_worca(&t) {
                        Ok(f) if f.sid == session.sid => {
                            let (ev, is_stop) = to_event(f.body);
                            stopped |= is_stop;
                            session.send(ev);
                        }
                        _ => {
                            let _ = stream.write_all(&close_frame(1008));
                            break 'conn;
                        }
                    }
                }
                Err(_) => {
                    let _ = stream.write_all(&close_frame(1002));
                    break 'conn;
                }
            }
        }
    }
    if let Some(d) = router.deadman() {
        on_close(&d, stopped || session.is_ended(), router.elapsed());
    }
}

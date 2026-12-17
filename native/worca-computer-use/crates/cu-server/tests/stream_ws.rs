//! The `/stream` WebSocket, driven by a raw TCP client.

use cu_core::prompt::FrameMeta;
use cu_core::seams::{CaptureConfig, CaptureTarget, Jpeg};
use cu_fake_platform::{FakeCapture, FakePlatform, ScriptedGate};
use cu_protocol::{Permission, PermissionState};
use cu_providers::scripted::ScriptedProvider;
use cu_server::http::serve_connection;
use cu_server::rest::{PermissionProbe, Request, Router};
use cu_server::session::{SessionFactory, SessionParts};
use cu_server::ws::accept_key;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

const SECRET: &str = "0123456789abcdef0123456789abcdef";
const KEY: &str = "dGhlIHNhbXBsZSBub25jZQ==";

struct Granted;
impl PermissionProbe for Granted {
    fn state(&self, _p: Permission) -> PermissionState {
        PermissionState::Granted
    }
}

fn spec() -> Value {
    json!({
        "goal": "g", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

struct Rig {
    addr: std::net::SocketAddr,
    router: Arc<Router>,
    sid: String,
}

fn rig() -> Rig {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let fp2 = fp.clone();
    let f: SessionFactory = Box::new(move |_s, _sid| {
        Ok(SessionParts {
            deps: fp2.attended_deps(ScriptedGate::new()),
            capture: Box::new(cap.clone()),
            capture_cfg: CaptureConfig {
                target: CaptureTarget::Display { id: 1 },
                max_fps: 5,
                show_cursor: false,
                exclude_own_windows: true,
            },
            frame_proc: Box::new(|_| None::<(Jpeg, FrameMeta)>),
            provider: Box::new(ScriptedProvider::from_script(r#"{"events":[]}"#).unwrap()),
            private_gone: None,
        })
    });
    let router = Arc::new(
        Router::new(SECRET.into(), Arc::new(Granted), Arc::new(fp.input.clone())).with_session_factory(f),
    );
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let r2 = router.clone();
    std::thread::spawn(move || {
        for c in listener.incoming().flatten() {
            let r = r2.clone();
            std::thread::spawn(move || serve_connection(&r, c));
        }
    });
    let started = router.handle(&Request {
        method: "POST".into(),
        path: "/v1/sessions".into(),
        authorization: Some(format!("Bearer {SECRET}")),
        body: spec(),
    });
    assert_eq!(started.status, 201);
    let sid = started.body["sid"].as_str().unwrap().to_string();
    Rig { addr, router, sid }
}

fn upgrade(rig: &Rig, query: &str, token: Option<&str>, proto: Option<&str>) -> (TcpStream, String) {
    let mut s = TcpStream::connect(rig.addr).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let mut req = format!(
        "GET /v1/sessions/{}/stream{query} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {KEY}\r\n",
        rig.sid
    );
    if let Some(t) = token {
        req.push_str(&format!("Authorization: Bearer {t}\r\n"));
    }
    if let Some(p) = proto {
        req.push_str(&format!("Sec-WebSocket-Protocol: {p}\r\n"));
    }
    req.push_str("\r\n");
    s.write_all(req.as_bytes()).unwrap();
    let mut head = Vec::new();
    let mut b = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        s.read_exact(&mut b).unwrap();
        head.push(b[0]);
    }
    (s, String::from_utf8(head).unwrap())
}

fn send(s: &mut TcpStream, opcode: u8, payload: &[u8]) {
    let mask = [1u8, 2, 3, 4];
    let mut f = vec![0x80 | opcode, 0x80 | payload.len() as u8];
    assert!(payload.len() < 126);
    f.extend_from_slice(&mask);
    f.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    s.write_all(&f).unwrap();
}

/// One server frame: `(opcode, payload)`; server frames are never masked.
fn recv(s: &mut TcpStream) -> Option<(u8, Vec<u8>)> {
    let mut h = [0u8; 2];
    s.read_exact(&mut h).ok()?;
    assert_eq!(h[1] & 0x80, 0, "server frames must not be masked");
    let mut len = u64::from(h[1] & 0x7f);
    if len == 126 {
        let mut e = [0u8; 2];
        s.read_exact(&mut e).ok()?;
        len = u64::from(u16::from_be_bytes(e));
    } else if len == 127 {
        let mut e = [0u8; 8];
        s.read_exact(&mut e).ok()?;
        len = u64::from_be_bytes(e);
    }
    let mut p = vec![0u8; len as usize];
    s.read_exact(&mut p).ok()?;
    Some((h[0] & 0x0f, p))
}

fn next_text(s: &mut TcpStream) -> Value {
    loop {
        let (op, p) = recv(s).expect("stream closed");
        if op == 1 {
            return serde_json::from_slice(&p).unwrap();
        }
    }
}

fn worca_frame(rig: &Rig, type_: &str, data: Value) -> Vec<u8> {
    json!({"v": 1, "type": type_, "sid": rig.sid, "seq": 1, "ts": 0, "data": data}).to_string().into_bytes()
}

#[test]
fn accept_key_matches_rfc_6455() {
    assert_eq!(accept_key(KEY), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
}

#[test]
fn the_upgrade_needs_the_bearer_the_subprotocol_and_a_known_session() {
    let r = rig();
    let (_, head) = upgrade(&r, "", None, Some("worca-cu.v1"));
    assert!(head.starts_with("HTTP/1.1 401"), "{head}");
    let (_, head) = upgrade(&r, "", Some("wrong"), Some("worca-cu.v1"));
    assert!(head.starts_with("HTTP/1.1 401"), "{head}");
    let (_, head) = upgrade(&r, "", Some(SECRET), Some("other.v9"));
    assert!(head.starts_with("HTTP/1.1 400"), "{head}");
    let (_, head) = upgrade(&r, "", Some(SECRET), None);
    assert!(head.starts_with("HTTP/1.1 400"), "{head}");
    let bad = Rig { addr: r.addr, router: r.router.clone(), sid: "nope".into() };
    let (_, head) = upgrade(&bad, "", Some(SECRET), Some("worca-cu.v1"));
    assert!(head.starts_with("HTTP/1.1 404"), "{head}");
}

#[test]
fn the_stream_replays_from_seq_one_and_from_since() {
    let r = rig();
    let (mut s, head) = upgrade(&r, "", Some(SECRET), Some("worca-cu.v1"));
    assert!(head.starts_with("HTTP/1.1 101"), "{head}");
    assert!(head.contains("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo="), "{head}");
    assert!(head.contains("Sec-WebSocket-Protocol: worca-cu.v1"), "{head}");
    let first = next_text(&mut s);
    assert_eq!((first["type"].as_str(), first["seq"].as_u64()), (Some("phase"), Some(1)));
    assert_eq!(next_text(&mut s)["seq"], 2);

    let (mut s2, _) = upgrade(&r, "?since=1", Some(SECRET), Some("worca-cu.v1"));
    assert_eq!(next_text(&mut s2)["seq"], 2);
}

#[test]
fn ping_is_answered_and_a_stop_frame_ends_the_session() {
    let r = rig();
    let (mut s, _) = upgrade(&r, "", Some(SECRET), Some("worca-cu.v1"));
    send(&mut s, 9, b"hi");
    loop {
        let (op, p) = recv(&mut s).expect("closed");
        if op == 10 {
            assert_eq!(p, b"hi");
            break;
        }
    }
    send(&mut s, 1, &worca_frame(&r, "ping", json!({"nonce": "n1"})));
    loop {
        let f = next_text(&mut s);
        if f["type"] == "pong" {
            assert_eq!(f["data"]["nonce"], "n1");
            break;
        }
    }
    send(&mut s, 1, &worca_frame(&r, "stop", json!({"reason": "enough"})));
    let result = loop {
        let f = next_text(&mut s);
        if f["type"] == "result" {
            break f;
        }
    };
    assert_eq!(result["data"]["status"], "stopped");
    // The server closes the socket after the result.
    let mut closed = false;
    while let Some((op, _)) = recv(&mut s) {
        if op == 8 {
            closed = true;
            break;
        }
    }
    assert!(closed);
    assert!(r.router.session(&r.sid).unwrap().is_ended());
}

#[test]
fn a_bad_frame_closes_the_stream_with_1008() {
    let r = rig();
    let (mut s, _) = upgrade(&r, "", Some(SECRET), Some("worca-cu.v1"));
    send(&mut s, 1, b"not json");
    loop {
        let (op, p) = recv(&mut s).expect("closed");
        if op == 8 {
            assert_eq!(u16::from_be_bytes([p[0], p[1]]), 1008);
            break;
        }
    }
}

#[test]
fn a_close_without_stop_leaves_the_session_to_the_deadman() {
    let r = rig();
    let (mut s, _) = upgrade(&r, "", Some(SECRET), Some("worca-cu.v1"));
    send(&mut s, 8, &1000u16.to_be_bytes());
    while recv(&mut s).is_some() {}
    // No stop: the session is still running, waiting out the dead-man window.
    assert!(!r.router.session(&r.sid).unwrap().is_ended());
}


//! The WebSocket client against the scripted server. No network beyond 127.0.0.1.
mod common;

use common::*;
use cu_core::prompt::Transport;
use cu_providers::proxy::ProxyConfig;
use cu_providers::tls::{Dialer, PlainDialer};
use cu_providers::ws::{Message, WsClient, WsRequest, WsTransport};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

fn dial(url: &str) -> Box<dyn cu_providers::tls::RwStream> {
    let hp = url.trim_start_matches("ws://");
    let (h, p) = hp.rsplit_once(':').unwrap();
    PlainDialer::with_proxy(None).dial(h, p.parse().unwrap(), false).unwrap()
}

fn client(url: &str, path: &str, headers: &[(&str, &str)]) -> Result<WsClient<Box<dyn cu_providers::tls::RwStream>>, cu_core::seams::CuError> {
    let hp = url.trim_start_matches("ws://");
    let (h, p) = hp.rsplit_once(':').unwrap();
    let mut req = WsRequest::new(h, p.parse().unwrap(), path);
    for (k, v) in headers {
        req = req.header(k, v);
    }
    WsClient::connect(dial(url), &req)
}

fn wait_msg<S: Read + Write>(c: &mut WsClient<S>) -> Option<Message> {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if let Some(m) = c.poll().unwrap() {
            return Some(m);
        }
        if c.is_closed() {
            return None;
        }
    }
    panic!("no message in 5s");
}

#[test]
fn text_round_trip_and_request_line() {
    let (url, srv) = ScriptedWs::start(vec![expect_text(|t| t == "hello"), send_text("world")]);
    let mut c = client(&url, "/v1/x?alt=1", &[]).unwrap();
    c.send_text("hello").unwrap();
    assert_eq!(wait_msg(&mut c), Some(Message::Text("world".into())));
    assert_eq!(srv.request_line(), "GET /v1/x?alt=1 HTTP/1.1");
    assert_eq!(srv.received(), ["hello"]);
    assert!(srv.finish().is_empty());
}

#[test]
fn bad_accept_is_refused() {
    let (url, _srv) = ScriptedWs::start_with(Options { bad_accept: true }, vec![]);
    let e = client(&url, "/", &[]).err().expect("handshake must fail");
    assert!(e.message.contains("Sec-WebSocket-Accept"), "{e}");
}

#[test]
fn custom_headers_are_sent() {
    let (url, srv) = ScriptedWs::start(vec![send_text("x")]);
    let mut c = client(&url, "/", &[("Authorization", "Bearer sk-secret-123")]).unwrap();
    wait_msg(&mut c);
    assert!(srv.headers().iter().any(|(k, v)| k == "Authorization" && v == "Bearer sk-secret-123"));
    assert!(srv.headers().iter().any(|(k, _)| k.eq_ignore_ascii_case("sec-websocket-version")));
    srv.finish();
}

#[test]
fn ping_is_answered_with_pong() {
    let (url, srv) = ScriptedWs::start(vec![send_ping(b"abc"), Step::ExpectPong(b"abc".to_vec()), send_text("after")]);
    let mut c = client(&url, "/", &[]).unwrap();
    assert_eq!(wait_msg(&mut c), Some(Message::Text("after".into())));
    assert!(srv.finish().is_empty());
}

#[test]
fn fragments_are_reassembled_around_a_control_frame() {
    let (url, srv) = ScriptedWs::start(vec![Step::SendFragmented(vec!["he".into(), "ll".into(), "o".into()]), Step::ExpectPong(b"mid".to_vec())]);
    let mut c = client(&url, "/", &[]).unwrap();
    assert_eq!(wait_msg(&mut c), Some(Message::Text("hello".into())));
    assert!(srv.finish().is_empty());
}

#[test]
fn oversize_message_is_rejected() {
    let (url, _srv) = ScriptedWs::start(vec![send_text(&"a".repeat(2000))]);
    let mut c = client(&url, "/", &[]).unwrap().with_max_message(1000);
    let end = Instant::now() + Duration::from_secs(5);
    let err = loop {
        match c.poll() {
            Err(e) => break e,
            Ok(_) if Instant::now() > end => panic!("never rejected"),
            Ok(_) => {}
        }
    };
    assert!(err.message.contains("too large"), "{err}");
    assert!(c.is_closed());
}

#[test]
fn server_close_is_observed_and_echoed() {
    let (url, srv) = ScriptedWs::start(vec![Step::Close]);
    let mut c = client(&url, "/", &[]).unwrap();
    assert_eq!(wait_msg(&mut c), None);
    assert!(c.is_closed());
    assert!(c.send_text("late").is_err());
    assert!(srv.finish().is_empty(), "the client must answer the close frame");
}

#[test]
fn client_close_sends_a_close_frame() {
    let (url, srv) = ScriptedWs::start(vec![Step::ExpectClose]);
    let mut c = client(&url, "/", &[]).unwrap();
    c.close();
    assert!(c.is_closed());
    assert!(srv.finish().is_empty());
}

#[test]
fn binary_frames_carrying_utf8_surface_as_transport_text() {
    let (url, _srv) = ScriptedWs::start(vec![Step::SendBinary(br#"{"a":1}"#.to_vec())]);
    let mut t = WsTransport::connect(&PlainDialer::with_proxy(None), &format!("{url}/p"), vec![]).unwrap();
    let end = Instant::now() + Duration::from_secs(5);
    let got = loop {
        if let Some(m) = t.recv() {
            break m;
        }
        assert!(Instant::now() < end);
    };
    assert_eq!(got, r#"{"a":1}"#);
    assert!(t.recv().is_none(), "nothing waiting returns None");
    t.close();
}

#[test]
fn transport_recv_returns_none_after_close() {
    let (url, _srv) = ScriptedWs::start(vec![Step::Close]);
    let mut t = WsTransport::connect(&PlainDialer::with_proxy(None), &url, vec![]).unwrap();
    let end = Instant::now() + Duration::from_secs(5);
    while !t.is_closed() {
        assert!(t.recv().is_none());
        assert!(Instant::now() < end);
    }
    assert!(t.send("x".into()).is_err());
}

#[test]
fn keys_never_show_in_debug_or_errors() {
    let key = "sk-very-secret";
    let req = WsRequest::new("h.test", 443, &format!("/ws?key={key}")).header("Authorization", &format!("Bearer {key}"));
    assert!(!format!("{req:?}").contains(key));
    let (url, _srv) = ScriptedWs::start_with(Options { bad_accept: true }, vec![]);
    let hp = url.trim_start_matches("ws://");
    let (h, p) = hp.rsplit_once(':').unwrap();
    let req = WsRequest::new(h, p.parse().unwrap(), &format!("/ws?key={key}")).header("Authorization", &format!("Bearer {key}"));
    let e = WsClient::connect(dial(&url), &req).err().unwrap();
    assert!(!format!("{e} {e:?}").contains(key));
    // A transport built from a URL carrying the key: Debug stays clean.
    let (url, _srv) = ScriptedWs::start(vec![]);
    let t = WsTransport::connect(&PlainDialer::with_proxy(None), &format!("{url}/ws?key={key}"), vec![("x-api-key".into(), key.into())]).unwrap();
    assert!(!format!("{t:?}").contains(key));
}

#[test]
fn connect_proxy_path_tunnels_to_the_server() {
    let (url, srv) = ScriptedWs::start(vec![expect_text(|t| t == "via proxy"), send_text("ok")]);
    let target = url.trim_start_matches("ws://").to_string();
    let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
    let paddr = proxy.local_addr().unwrap();
    let connect_line = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let cl = connect_line.clone();
    std::thread::spawn(move || {
        let (mut c, _) = proxy.accept().unwrap();
        let mut head = Vec::new();
        let mut b = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            c.read_exact(&mut b).unwrap();
            head.push(b[0]);
        }
        *cl.lock().unwrap() = String::from_utf8_lossy(&head).lines().next().unwrap().to_string();
        let up = TcpStream::connect(&target).unwrap();
        c.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").unwrap();
        let (mut c2, mut up2) = (c.try_clone().unwrap(), up.try_clone().unwrap());
        std::thread::spawn(move || {
            std::io::copy(&mut up2, &mut c2).ok();
        });
        let (mut c3, mut up3) = (c, up);
        std::io::copy(&mut c3, &mut up3).ok();
    });
    let env = format!("http://{paddr}");
    let cfg = ProxyConfig::from_lookup(&|k| (k == "HTTPS_PROXY").then(|| env.clone())).unwrap();
    let d = PlainDialer::with_proxy(Some(cfg));
    let mut t = WsTransport::connect(&d, "ws://ws.example.test:9/p", vec![]).unwrap();
    t.send("via proxy".into()).unwrap();
    let end = Instant::now() + Duration::from_secs(5);
    let got = loop {
        if let Some(m) = t.recv() {
            break m;
        }
        assert!(Instant::now() < end);
    };
    assert_eq!(got, "ok");
    assert_eq!(connect_line.lock().unwrap().as_str(), "CONNECT ws.example.test:9 HTTP/1.1");
    assert!(srv.finish().is_empty());
}

#[test]
#[ignore = "needs the internet: wss handshake to a public echo host"]
fn live_tls_handshake_verifies_certificates() {
    let d = cu_providers::tls::TlsDialer::new();
    assert!(d.dial("example.com", 443, true).is_ok());
}

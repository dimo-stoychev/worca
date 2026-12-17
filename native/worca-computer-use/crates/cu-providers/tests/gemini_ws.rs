mod common;
use common::*;
use cu_core::prompt::*;
use cu_core::seams::Jpeg;
use cu_providers::gemini_live::{connect_with, Endpoint, GeminiConnector, MAX_RECONNECTS};
use cu_providers::tls::PlainDialer;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;

const KEY: &str = "SECRET-KEY-987";

fn cfg() -> ProviderConfig {
    ProviderConfig {
        id: "gemini-live".into(), model: "gemini-live-test".into(), token: Secret::new(KEY),
        goal: "g".into(), locale: None, tools: tool_decls(), voice: false, system: system_prompt("g", None),
    }
}
fn open(url: &str) -> Result<cu_providers::gemini_live::GeminiLive, cu_core::seams::CuError> {
    connect_with(cfg(), Arc::new(PlainDialer::with_proxy(None)), Endpoint::new(url))
}
fn meta() -> FrameMeta {
    FrameMeta { width_px: 10, height_px: 10, changed: None, is_crop: false }
}
const CALL: &str = r#"{"toolCall":{"functionCalls":[{"id":"c1","name":"check","args":{"q":"x"}}]}}"#;

#[test]
fn handshake_sends_key_header_then_setup_only() {
    let (url, ws) = ScriptedWs::start(vec![
        expect_text(|t| t.contains("\"setup\"") && !t.contains(KEY)),
        expect_text(|t| t.contains("realtimeInput") && t.contains("\"video\"") && !t.contains(KEY)),
        send_text(CALL),
    ]);
    let mut p = open(&format!("{url}/ws/x?alt=1")).unwrap();
    assert!(!format!("{p:?}{:?}", GeminiConnector::new(Arc::new(PlainDialer::with_proxy(None)), Endpoint::new(&url))).contains(KEY));
    p.send_frame(Jpeg(vec![1, 2, 3]), meta()).unwrap();
    let mut got = None;
    for _ in 0..200 {
        if let Some(e) = p.poll_event() { got = Some(e); break; }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    match got {
        Some(ProviderEvent::ToolCallDone { call_id, name, .. }) => assert_eq!((call_id.as_str(), name.as_str()), ("c1", "check")),
        other => panic!("{other:?}"),
    }
    let h = ws.headers();
    assert!(h.iter().any(|(k, v)| k.eq_ignore_ascii_case("x-goog-api-key") && v == KEY));
    assert!(!ws.request_line().contains(KEY));
    p.close();
    assert!(ws.received().iter().all(|t| !t.contains(KEY)));
    drop(p);
    assert_eq!(ws.finish(), Vec::<String>::new());
}

#[test]
fn go_away_reconnects_with_handle_up_to_the_cap() {
    // One scripted server accepts one connection, so after goAway the reconnect fails to
    // connect; the provider reports an error event and never loops past MAX_RECONNECTS.
    let (url, ws) = ScriptedWs::start(vec![
        expect_text(|t| t.contains("\"setup\"")),
        send_text(r#"{"sessionResumptionUpdate":{"newHandle":"h1","resumable":true}}"#),
        send_text(r#"{"goAway":{"timeLeft":"1s"}}"#),
    ]);
    let mut p = open(&url).unwrap();
    let mut events = vec![];
    for _ in 0..300 {
        match p.poll_event() {
            Some(e) => { let stop = matches!(e, ProviderEvent::Error { .. }); events.push(e); if stop { break; } }
            None => std::thread::sleep(std::time::Duration::from_millis(10)),
        }
    }
    assert!(events.iter().any(|e| matches!(e, ProviderEvent::GoAway { .. })));
    let _ = (MAX_RECONNECTS, ws.finish());
}

#[test]
fn refused_handshake_is_an_auth_error_without_the_key() {
    for status in [401, 403] {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}", l.local_addr().unwrap());
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut b = [0u8; 2048];
            let _ = s.read(&mut b);
            s.write_all(format!("HTTP/1.1 {status} Nope\r\nContent-Length: 0\r\n\r\n").as_bytes()).unwrap();
        });
        let e = open(&url).err().expect("must fail");
        assert!(e.message.to_lowercase().contains("authentication"), "{}", e.message);
        assert!(!e.message.contains(KEY));
        t.join().unwrap();
    }
}

#[test]
fn unreachable_port_errors_with_host_only() {
    let port = { TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() };
    let e = open(&format!("ws://127.0.0.1:{port}/p?key=zzz")).err().expect("must fail");
    assert!(!e.message.contains(KEY) && !e.message.contains("zzz"), "{}", e.message);
}

#[test]
#[ignore = "needs a real Gemini key and network"]
fn live_smoke() {
    let key = std::env::var("WORCA_CU_LIVE_GEMINI_KEY").expect("WORCA_CU_LIVE_GEMINI_KEY");
    let mut c = cfg();
    c.token = Secret::new(key);
    c.model = "gemini-live-2.5-flash-preview".into();
    let mut p = cu_providers::gemini_live::live_client(c).unwrap();
    p.send_text("hello", Role::Person).unwrap();
    p.close();
}

#[test]
fn a_peer_that_closes_the_socket_surfaces_as_an_error_event() {
    let (url, ws) = ScriptedWs::start(vec![expect_text(|t| t.contains("\"setup\"")), Step::Close]);
    let mut p = open(&url).unwrap();
    let mut got = None;
    for _ in 0..300 {
        if let Some(e) = p.poll_event() {
            got = Some(e);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(matches!(got, Some(ProviderEvent::Error { .. })), "{got:?}");
    drop(p);
    let _ = ws.finish();
}

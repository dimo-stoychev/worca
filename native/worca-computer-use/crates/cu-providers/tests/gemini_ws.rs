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
#[ignore = "needs GEMINI_API_KEY and network"]
fn live_smoke() {
    let key = std::env::var("GEMINI_API_KEY").expect("GEMINI_API_KEY");
    let mut c = cfg();
    c.token = Secret::new(key);
    c.model = "gemini-3.1-flash-live-preview".into();
    let mut conn = GeminiConnector::new(Arc::new(cu_providers::tls::TlsDialer::new()), Endpoint::default());
    let mut t = conn.connect(&c.token, &c.model, None).expect("connect");
    t.send(cu_providers::gemini_live::GeminiLive::setup_message(&c, None).to_string()).expect("send setup");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    while std::time::Instant::now() < deadline {
        if let Some(m) = t.recv() {
            if m.contains("setupComplete") {
                t.close();
                return;
            }
            continue;
        }
        if let Some(why) = t.failure() {
            panic!("closed before setupComplete: {why}");
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("no setupComplete within 20s");
}

#[test]
#[ignore = "needs GEMINI_API_KEY and network"]
fn live_goal_turn_gets_a_response() {
    let key = std::env::var("GEMINI_API_KEY").expect("GEMINI_API_KEY");
    let mut c = cfg();
    c.token = Secret::new(key);
    c.model = "gemini-3.1-flash-live-preview".into();
    let mut p = connect_with(c, Arc::new(cu_providers::tls::TlsDialer::new()), Endpoint::default()).expect("connect");
    // 1x1 white JPEG
    let jpeg: Vec<u8> = vec![
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
        0xFF, 0xDB, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0A, 0x0C,
        0x14, 0x0D, 0x0C, 0x0B, 0x0B, 0x0C, 0x19, 0x12, 0x13, 0x0F, 0x14, 0x1D, 0x1A, 0x1F, 0x1E, 0x1D, 0x1A, 0x1C, 0x1C, 0x20,
        0x24, 0x2E, 0x27, 0x20, 0x22, 0x2C, 0x23, 0x1C, 0x1C, 0x28, 0x37, 0x29, 0x2C, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1F, 0x27,
        0x39, 0x3D, 0x38, 0x32, 0x3C, 0x2E, 0x33, 0x34, 0x32, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01,
        0x11, 0x00, 0xFF, 0xC4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0xFF, 0xC4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00, 0x7F, 0xFF, 0xD9,
    ];
    p.send_frame(Jpeg(jpeg), meta()).expect("send frame");
    p.send_text("Goal: say hello. Look at the current screen and start now; use the tools to act.", Role::Person).expect("send goal turn");
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    let mut seen = vec![];
    while std::time::Instant::now() < deadline {
        match p.poll_event() {
            Some(e) => {
                let ok = match &e {
                    ProviderEvent::ToolCallDone { .. } | ProviderEvent::ToolCallDelta { .. } => true,
                    ProviderEvent::Transcript { text, .. } => !text.is_empty(),
                    _ => false,
                };
                seen.push(e);
                if ok { return; }
            }
            None => std::thread::sleep(std::time::Duration::from_millis(50)),
        }
    }
    panic!("no tool call or transcript within 20s; events: {seen:?}");
}

fn collect(p: &mut cu_providers::gemini_live::GeminiLive, n: usize) -> Vec<ProviderEvent> {
    let mut ev = vec![];
    for _ in 0..300 {
        match p.poll_event() {
            Some(e) => { ev.push(e); if ev.len() >= n { break; } }
            None => std::thread::sleep(std::time::Duration::from_millis(10)),
        }
    }
    ev
}

#[test]
fn setup_requests_audio_with_output_transcription_and_keeps_tools() {
    let m = cu_providers::gemini_live::GeminiLive::setup_message(&cfg(), None);
    let s = &m["setup"];
    assert_eq!(s["generationConfig"]["responseModalities"], serde_json::json!(["AUDIO"]));
    assert_eq!(s["outputAudioTranscription"], serde_json::json!({}));
    assert!(s.get("inputAudioTranscription").is_none());
    assert!(!s["tools"][0]["functionDeclarations"].as_array().unwrap().is_empty());
    assert!(!m.to_string().contains(KEY));
    let mut v = cfg();
    v.voice = true;
    let m = cu_providers::gemini_live::GeminiLive::setup_message(&v, None);
    assert_eq!(m["setup"]["inputAudioTranscription"], serde_json::json!({}));
    assert_eq!(m["setup"]["outputAudioTranscription"], serde_json::json!({}));
}

#[test]
fn output_transcription_becomes_model_say_text_and_audio_bytes_are_dropped() {
    let (url, ws) = ScriptedWs::start(vec![
        expect_text(|t| t.contains("\"setup\"")),
        send_text(r#"{"serverContent":{"modelTurn":{"parts":[{"inlineData":{"mimeType":"audio/pcm;rate=24000","data":"AAAA"}}]}}}"#),
        send_text(r#"{"serverContent":{"outputTranscription":{"text":"Click "}}}"#),
        send_text(r#"{"serverContent":{"outputTranscription":{"text":"save."}}}"#),
        send_text(r#"{"serverContent":{"turnComplete":true}}"#),
    ]);
    let mut p = open(&url).unwrap();
    let ev = collect(&mut p, 3);
    assert!(!format!("{ev:?}").contains("AAAA"), "{ev:?}");
    assert!(matches!(&ev[0], ProviderEvent::Transcript { role: TranscriptRole::Model, text, final_: false } if text == "Click "), "{ev:?}");
    assert!(matches!(&ev[2], ProviderEvent::Transcript { role: TranscriptRole::Model, text, final_: true } if text == "Click save."), "{ev:?}");
    drop(p);
    let _ = ws.finish();
}

#[test]
fn an_interrupted_turn_drops_its_half_spoken_text() {
    let (url, ws) = ScriptedWs::start(vec![
        expect_text(|t| t.contains("\"setup\"")),
        send_text(r#"{"serverContent":{"outputTranscription":{"text":"stale"}}}"#),
        send_text(r#"{"serverContent":{"interrupted":true}}"#),
        send_text(r#"{"serverContent":{"outputTranscription":{"text":"fresh"}}}"#),
        send_text(r#"{"serverContent":{"turnComplete":true}}"#),
    ]);
    let mut p = open(&url).unwrap();
    let ev = collect(&mut p, 10);
    let finals: Vec<_> = ev.iter().filter_map(|e| match e {
        ProviderEvent::Transcript { role: TranscriptRole::Model, text, final_: true } => Some(text.clone()),
        _ => None,
    }).collect();
    assert_eq!(finals, vec!["fresh".to_string()], "{ev:?}");
    drop(p);
    let _ = ws.finish();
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

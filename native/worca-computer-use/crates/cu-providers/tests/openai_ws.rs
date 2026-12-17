mod common;
use common::*;
use cu_core::prompt::*;
use cu_core::seams::Jpeg;
use cu_providers::openai_realtime::{connect_with, Endpoint, OpenAiConnector};
use cu_providers::tls::PlainDialer;
use std::sync::Arc;

const KEY: &str = "SECRET-KEY-654";

fn cfg(model: &str) -> ProviderConfig {
    ProviderConfig {
        id: "openai-realtime".into(), model: model.into(), token: Secret::new(KEY),
        goal: "g".into(), locale: None, tools: tool_decls(), voice: false, system: system_prompt("g", None),
    }
}
fn meta() -> FrameMeta {
    FrameMeta { width_px: 10, height_px: 10, changed: None, is_crop: false }
}

#[test]
fn the_socket_carries_the_model_in_the_path_and_the_key_only_in_headers() {
    let (url, ws) = ScriptedWs::start(vec![
        expect_text(|t| t.contains("session.update") && !t.contains(KEY)),
        expect_text(|t| t.contains("conversation.item.create") && t.contains("input_image") && !t.contains(KEY)),
        send_text(r#"{"type":"response.function_call_arguments.done","call_id":"c1","name":"check","arguments":"{\"q\":\"x\"}"}"#),
        expect_text(|t| t.contains("function_call_output") && t.contains("\"c1\"")),
        expect_text(|t| t.contains("response.create")),
    ]);
    let ep = Endpoint::new(&format!("{url}/v1/realtime"));
    let mut p = connect_with(cfg("gpt-realtime-test"), Arc::new(PlainDialer::with_proxy(None)), ep.clone()).unwrap();
    assert!(!format!("{:?}", OpenAiConnector::new(Arc::new(PlainDialer::with_proxy(None)), ep)).contains(KEY));
    p.send_frame(Jpeg(vec![1, 2, 3]), meta()).unwrap();
    let mut got = None;
    for _ in 0..200 {
        if let Some(e) = p.poll_event() {
            got = Some(e);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    match got {
        Some(ProviderEvent::ToolCallDone { call_id, name, .. }) => assert_eq!((call_id.as_str(), name.as_str()), ("c1", "check")),
        other => panic!("{other:?}"),
    }
    p.send_tool_result("c1", ToolResult { ok: true, text: "ok".into() }).unwrap();
    let rl = ws.request_line();
    assert!(rl.contains("/v1/realtime?model=gpt-realtime-test"), "{rl}");
    assert!(!rl.contains(KEY));
    let h = ws.headers();
    assert!(h.iter().any(|(k, v)| k.eq_ignore_ascii_case("authorization") && v == &format!("Bearer {KEY}")));
    assert!(h.iter().any(|(k, v)| k.eq_ignore_ascii_case("openai-beta") && v == "realtime=v1"));
    p.close();
    drop(p);
    assert_eq!(ws.finish(), Vec::<String>::new());
}

#[test]
fn a_model_name_that_could_break_the_url_is_refused_before_dialing() {
    let r = connect_with(cfg("m&x=1"), Arc::new(PlainDialer::with_proxy(None)), Endpoint::new("ws://127.0.0.1:1/v1/realtime"));
    assert!(r.is_err());
}

#[test]
fn a_peer_that_closes_the_socket_surfaces_as_an_error_event_once() {
    let (url, ws) = ScriptedWs::start(vec![expect_text(|t| t.contains("session.update")), Step::Close]);
    let mut p = connect_with(cfg("gpt-realtime-test"), Arc::new(PlainDialer::with_proxy(None)), Endpoint::new(&format!("{url}/v1/realtime"))).unwrap();
    let mut got = None;
    for _ in 0..300 {
        if let Some(e) = p.poll_event() {
            got = Some(e);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(matches!(got, Some(ProviderEvent::Error { .. })), "{got:?}");
    assert!(p.poll_event().is_none(), "reported once");
    drop(p);
    let _ = ws.finish();
}

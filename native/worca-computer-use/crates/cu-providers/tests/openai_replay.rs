use cu_core::prompt::*;
use cu_core::seams::{CuError, Jpeg};
use cu_providers::openai_realtime::OpenAiRealtime;
use serde_json::Value;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;

const TOKEN: &str = "SECRET-TOKEN-123";
type Sent = Rc<RefCell<Vec<String>>>;

struct Mock {
    inbox: VecDeque<String>,
    sent: Sent,
}
impl Transport for Mock {
    fn send(&mut self, t: String) -> Result<(), CuError> {
        self.sent.borrow_mut().push(t);
        Ok(())
    }
    fn recv(&mut self) -> Option<String> {
        self.inbox.pop_front()
    }
    fn close(&mut self) {}
}
struct Conn(&'static str, Sent);
impl Connector for Conn {
    fn connect(&mut self, token: &Secret, _m: &str, resume: Option<&str>) -> Result<Box<dyn Transport>, CuError> {
        assert_eq!(token.expose(), TOKEN);
        assert!(resume.is_none());
        Ok(Box::new(Mock { inbox: self.0.lines().map(String::from).collect(), sent: self.1.clone() }))
    }
}

fn open(fixture: &'static str) -> (OpenAiRealtime, Sent) {
    let sent: Sent = Default::default();
    let cfg = ProviderConfig {
        id: "openai-realtime".into(), model: "gpt-realtime-test".into(), token: Secret::new(TOKEN),
        goal: "g".into(), locale: None, tools: tool_decls(), voice: true, system: system_prompt("g", None),
    };
    (OpenAiRealtime::connect(cfg, Box::new(Conn(fixture, sent.clone()))).unwrap(), sent)
}
fn meta() -> FrameMeta {
    FrameMeta { width_px: 100, height_px: 100, changed: None, is_crop: false }
}
const BASIC: &str = include_str!("../../../fixtures/providers/openai/basic.jsonl");

fn parsed(sent: &Sent) -> Vec<Value> {
    sent.borrow().iter().map(|l| serde_json::from_str(l).unwrap()).collect()
}

#[test]
fn setup_has_tools_server_vad_and_no_token() {
    let (_p, sent) = open(BASIC);
    assert!(sent.borrow().iter().all(|l| !l.contains(TOKEN)));
    let s = &parsed(&sent)[0];
    assert_eq!(s["type"], "session.update");
    assert_eq!(s.pointer("/session/turn_detection/type").unwrap(), "server_vad");
    assert_eq!(s.pointer("/session/tools").unwrap().as_array().unwrap().len(), 4);
}

#[test]
fn frames_are_input_image_and_old_ones_are_deleted_after_the_fourth() {
    let (mut p, sent) = open(BASIC);
    for _ in 0..3 {
        p.send_frame(Jpeg(vec![1, 2, 3]), meta()).unwrap();
    }
    assert!(parsed(&sent).iter().all(|m| m["type"] != "conversation.item.delete"));
    p.send_frame(Jpeg(vec![1, 2, 3]), meta()).unwrap();
    let msgs = parsed(&sent);
    let last_two = &msgs[msgs.len() - 2..];
    assert_eq!(last_two[0].pointer("/item/content/0/type").unwrap(), "input_image");
    assert_eq!(last_two[0].pointer("/item/content/0/image_url").unwrap(), "data:image/jpeg;base64,AQID");
    assert_eq!(last_two[1]["type"], "conversation.item.delete");
    assert_eq!(last_two[1]["item_id"], "img1");
    assert_eq!(p.frame_policy().max_fps, 2.0);
    assert!(p.frame_policy().crops_ok);
}

#[test]
fn a_crop_is_sent_with_its_offset() {
    let (mut p, sent) = open(BASIC);
    let m = FrameMeta { width_px: 1000, height_px: 800, is_crop: true,
        changed: Some(PxRect { x: 40, y: 60, w: 100, h: 50 }) };
    assert!(should_crop(&m));
    p.send_frame(Jpeg(vec![9]), m).unwrap();
    let t = parsed(&sent).pop().unwrap();
    let text = t.pointer("/item/content/0/text").unwrap().as_str().unwrap().to_string();
    assert!(text.contains("x=40") && text.contains("y=60"));
}

#[test]
fn tool_arguments_stream_then_complete() {
    let (mut p, _) = open(BASIC);
    let ev: Vec<_> = std::iter::from_fn(|| p.poll_event()).collect();
    let deltas: String = ev.iter().filter_map(|e| match e {
        ProviderEvent::ToolCallDelta { delta, name, .. } => { assert_eq!(name, "act"); Some(delta.as_str()) }
        _ => None,
    }).collect();
    assert_eq!(deltas, "{\"lines\":\"click @e12\"}");
    assert!(ev.contains(&ProviderEvent::ToolCallDone {
        call_id: "c1".into(), name: "act".into(), args: serde_json::json!({"lines": "click @e12"}) }));
    assert!(ev.iter().any(|e| matches!(e, ProviderEvent::Transcript { role: TranscriptRole::Person, .. })));
}

#[test]
fn usage_is_split_by_modality() {
    let (mut p, _) = open(BASIC);
    let ev: Vec<_> = std::iter::from_fn(|| p.poll_event()).collect();
    assert!(ev.contains(&ProviderEvent::Usage(UsageDelta {
        input_text: 12, input_audio: 4, input_image: 300, output_text: 9, output_audio: 0 })));
}

#[test]
fn tool_result_is_followed_by_response_create() {
    let (mut p, sent) = open(BASIC);
    p.send_tool_result("c1", ToolResult { ok: true, text: "ok".into() }).unwrap();
    let msgs = parsed(&sent);
    let n = msgs.len();
    assert_eq!(msgs[n - 2].pointer("/item/type").unwrap(), "function_call_output");
    assert_eq!(msgs[n - 2].pointer("/item/call_id").unwrap(), "c1");
    assert_eq!(msgs[n - 1]["type"], "response.create");
}

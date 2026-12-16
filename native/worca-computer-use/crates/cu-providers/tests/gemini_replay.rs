use cu_core::prompt::*;
use cu_core::seams::{CuError, Jpeg};
use cu_providers::gemini_live::GeminiLive;
use serde_json::Value;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;

const TOKEN: &str = "SECRET-TOKEN-123";

struct Mock {
    inbox: VecDeque<String>,
    sent: Rc<RefCell<Vec<String>>>,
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
/// Hands out one fixture per connection and records the resume handle used.
struct Conn {
    fixtures: VecDeque<&'static str>,
    sent: Rc<RefCell<Vec<String>>>,
    resumes: Rc<RefCell<Vec<Option<String>>>>,
}
impl Connector for Conn {
    fn connect(&mut self, token: &Secret, _m: &str, resume: Option<&str>) -> Result<Box<dyn Transport>, CuError> {
        assert_eq!(token.expose(), TOKEN);
        self.resumes.borrow_mut().push(resume.map(String::from));
        let f = self.fixtures.pop_front().expect("no fixture left");
        Ok(Box::new(Mock { inbox: f.lines().map(String::from).collect(), sent: self.sent.clone() }))
    }
}

type Sent = Rc<RefCell<Vec<String>>>;
fn open(fixtures: &[&'static str]) -> (GeminiLive, Sent, Rc<RefCell<Vec<Option<String>>>>) {
    let sent: Sent = Default::default();
    let resumes: Rc<RefCell<Vec<Option<String>>>> = Default::default();
    let cfg = ProviderConfig {
        id: "gemini-live".into(), model: "gemini-live-test".into(), token: Secret::new(TOKEN),
        goal: "g".into(), locale: None, tools: tool_decls(), voice: true, system: system_prompt("g", None),
    };
    let conn = Conn { fixtures: fixtures.iter().copied().collect(), sent: sent.clone(), resumes: resumes.clone() };
    (GeminiLive::connect(cfg, Box::new(conn)).unwrap(), sent, resumes)
}
fn drain(p: &mut GeminiLive) -> Vec<ProviderEvent> {
    std::iter::from_fn(|| p.poll_event()).collect()
}
fn meta() -> FrameMeta {
    FrameMeta { width_px: 100, height_px: 100, changed: None, is_crop: false }
}

#[test]
fn setup_has_tools_and_no_token_and_frames_are_video() {
    let (mut p, sent, _) = open(&[include_str!("../../../fixtures/providers/gemini/basic.jsonl")]);
    p.send_frame(Jpeg(vec![1, 2, 3]), meta()).unwrap();
    let all = sent.borrow().clone();
    assert!(all.iter().all(|l| !l.contains(TOKEN)));
    let setup: Value = serde_json::from_str(&all[0]).unwrap();
    let names: Vec<&str> = setup.pointer("/setup/tools/0/functionDeclarations").unwrap()
        .as_array().unwrap().iter().map(|d| d["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["act", "check", "reflex", "say"]);
    assert!(setup.pointer("/setup/contextWindowCompression/slidingWindow").is_some());
    assert!(setup.pointer("/setup/sessionResumption").is_some());
    let frame: Value = serde_json::from_str(&all[1]).unwrap();
    assert_eq!(frame.pointer("/realtimeInput/video/mimeType").unwrap(), "image/jpeg");
    assert_eq!(frame.pointer("/realtimeInput/video/data").unwrap(), "AQID");
    assert_eq!(p.frame_policy().max_fps, 1.0);
}

#[test]
fn audio_goes_out_as_16k_pcm() {
    let (mut p, sent, _) = open(&[""]);
    p.send_audio(&[1, 2], 16_000).unwrap();
    let v: Value = serde_json::from_str(&sent.borrow()[1]).unwrap();
    assert_eq!(v.pointer("/realtimeInput/audio/mimeType").unwrap(), "audio/pcm;rate=16000");
}

#[test]
fn tool_calls_cancellation_and_usage_by_modality() {
    let (mut p, _, _) = open(&[include_str!("../../../fixtures/providers/gemini/basic.jsonl")]);
    let ev = drain(&mut p);
    assert!(ev.contains(&ProviderEvent::ToolCallDone {
        call_id: "c1".into(), name: "act".into(), args: serde_json::json!({"lines": "click @e12"}) }));
    assert!(ev.contains(&ProviderEvent::ToolCallCancelled { call_id: "c1".into() }));
    assert!(ev.contains(&ProviderEvent::Interrupted));
    assert!(ev.contains(&ProviderEvent::Usage(UsageDelta {
        input_text: 10, input_audio: 25, input_image: 258, output_text: 7, output_audio: 0 })));
    assert!(ev.iter().any(|e| matches!(e, ProviderEvent::Transcript { role: TranscriptRole::Person, .. })));
}

#[test]
fn go_away_resumes_with_the_newest_handle() {
    let (mut p, sent, resumes) = open(&[
        include_str!("../../../fixtures/providers/gemini/goaway.jsonl"),
        include_str!("../../../fixtures/providers/gemini/resumed.jsonl"),
    ]);
    let ev = drain(&mut p);
    assert!(ev.contains(&ProviderEvent::GoAway { ms: 5000 }));
    assert!(ev.iter().any(|e| matches!(e, ProviderEvent::ToolCallDone { call_id, .. } if call_id == "c2")));
    assert_eq!(*resumes.borrow(), vec![None, Some("h-2".to_string())]);
    let resumed_setup: Value = serde_json::from_str(sent.borrow().last().unwrap()).unwrap();
    assert_eq!(resumed_setup.pointer("/setup/sessionResumption/handle").unwrap(), "h-2");
    assert!(sent.borrow().iter().all(|l| !l.contains(TOKEN)));
    assert_eq!(p.take_logs(), vec![("warn", "Model connection resumed.".to_string())]);
}

#[test]
fn gives_up_after_three_reconnects() {
    let g = include_str!("../../../fixtures/providers/gemini/goaway.jsonl");
    let (mut p, _, resumes) = open(&[g, g, g, g]);
    let ev = drain(&mut p);
    assert_eq!(resumes.borrow().len(), 4);
    assert!(matches!(ev.last(), Some(ProviderEvent::Error { .. })));
}

#[test]
fn tool_result_carries_the_call_name() {
    let (mut p, sent, _) = open(&[include_str!("../../../fixtures/providers/gemini/basic.jsonl")]);
    drain(&mut p);
    p.send_tool_result("c1", ToolResult { ok: false, text: "denied: private app".into() }).unwrap();
    let v: Value = serde_json::from_str(sent.borrow().last().unwrap()).unwrap();
    assert_eq!(v.pointer("/toolResponse/functionResponses/0/name").unwrap(), "act");
    assert_eq!(v.pointer("/toolResponse/functionResponses/0/response/error").unwrap(), "denied: private app");
}

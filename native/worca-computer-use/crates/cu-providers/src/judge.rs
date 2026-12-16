//! The fast yes/no judge: one question about the newest masked frame, answered
//! over the provider's plain request/response API (not the realtime socket).
//!
//! The HTTP call itself sits behind `JudgeTransport`, so the provider that owns
//! the connection supplies it and tests supply a fake. The client adds the
//! timeout, the answer parsing and the usage count.

use cu_core::seams::{BlockingJudge, Judge, JudgeAnswer, JudgeQuestion};
use cu_protocol::JudgeUsage;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// The gate's risk question.
pub const RISK_TIMEOUT: Duration = Duration::from_millis(1500);
/// The model's own "has the expected effect happened?" question.
pub const CHECK_TIMEOUT: Duration = Duration::from_millis(3000);

/// How the judge is told to answer.
pub const ANSWER_FORMAT: &str = "Answer with exactly one line: `yes <p>` or `no <p>`, where p is your confidence from 0 to 1.";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JudgeRequest {
    pub model: String,
    pub question: String,
    /// The newest masked frame, a JPEG; empty when none has been captured.
    pub frame_jpeg: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JudgeReply {
    pub text: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
}

/// One blocking request to the judge model. An `Err` is any transport or API failure.
pub trait JudgeTransport: Send + Sync + 'static {
    fn request(&self, req: JudgeRequest) -> Result<JudgeReply, String>;
}

/// Where the newest masked frame comes from.
pub type FrameSource = Arc<dyn Fn() -> Option<Vec<u8>> + Send + Sync>;

pub struct JudgeClient {
    model: String,
    transport: Arc<dyn JudgeTransport>,
    frame: FrameSource,
    usage: Arc<Mutex<JudgeUsage>>,
}

impl JudgeClient {
    pub fn new(model: &str, transport: Arc<dyn JudgeTransport>, frame: FrameSource) -> Self {
        let usage = JudgeUsage { model: model.to_string(), input_tokens: 0, output_tokens: 0, calls: 0 };
        JudgeClient { model: model.to_string(), transport, frame, usage: Arc::new(Mutex::new(usage)) }
    }

    /// What goes into `usage.judge`.
    pub fn usage(&self) -> JudgeUsage {
        self.usage.lock().map(|u| u.clone()).unwrap_or_else(|p| p.into_inner().clone())
    }

    /// Asks one question. Anything but a clear answer inside `timeout` is `Unknown`.
    pub fn ask_within(&self, text: &str, timeout: Duration) -> JudgeAnswer {
        let req = JudgeRequest {
            model: self.model.clone(),
            question: format!("{text}\n{ANSWER_FORMAT}"),
            frame_jpeg: (self.frame)().unwrap_or_default(),
        };
        let (tx, rx) = mpsc::channel();
        let transport = Arc::clone(&self.transport);
        let usage = Arc::clone(&self.usage);
        thread::spawn(move || {
            let reply = transport.request(req);
            if let Ok(r) = &reply {
                if let Ok(mut u) = usage.lock() {
                    u.calls += 1;
                    u.input_tokens += r.input_tokens;
                    u.output_tokens += r.output_tokens;
                }
            }
            // The receiver is gone after a timeout; the answer is then dropped.
            let _ = tx.send(reply);
        });
        match rx.recv_timeout(timeout) {
            Ok(Ok(reply)) => parse_answer(&reply.text),
            Ok(Err(e)) => JudgeAnswer::Unknown { why: format!("judge request failed: {e}") },
            Err(_) => JudgeAnswer::Unknown { why: "the judge did not answer in time".to_string() },
        }
    }

    /// The model's own check question, with the longer timeout.
    pub fn check(&self, question: &str) -> JudgeAnswer {
        self.ask_within(question, CHECK_TIMEOUT)
    }
}

impl BlockingJudge for JudgeClient {
    fn ask(&self, q: &JudgeQuestion, timeout: Duration) -> JudgeAnswer {
        self.ask_within(&q.text, timeout)
    }
}

impl Judge for JudgeClient {
    async fn ask(&self, q: JudgeQuestion, timeout: Duration) -> JudgeAnswer {
        self.ask_within(&q.text, timeout)
    }
}

/// `yes 0.8` or `no 0.1`, in any case, with trailing punctuation allowed.
/// Anything else, including a probability outside 0 to 1, is `Unknown`.
pub fn parse_answer(text: &str) -> JudgeAnswer {
    let unknown = |why: &str| JudgeAnswer::Unknown { why: why.to_string() };
    let mut it = text.split_whitespace();
    let (Some(word), Some(p), None) = (it.next(), it.next(), it.next()) else {
        return unknown("the answer is not `yes <p>` or `no <p>`");
    };
    let word = word.trim_matches(|c: char| !c.is_alphabetic()).to_lowercase();
    let Ok(p) = p.trim_end_matches(|c: char| c == '.' || c == ',' || c == '`').parse::<f64>() else {
        return unknown("the probability is not a number");
    };
    if !p.is_finite() || !(0.0..=1.0).contains(&p) {
        return unknown("the probability is outside 0 to 1");
    }
    match word.as_str() {
        "yes" => JudgeAnswer::Yes { p },
        "no" => JudgeAnswer::No { p },
        _ => unknown("the first word is not yes or no"),
    }
}

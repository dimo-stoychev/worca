//! The judge client: a timeout, a malformed answer and a transport error are all
//! `Unknown`; a clear answer is parsed; usage counts every reply.
use cu_core::seams::{BlockingJudge, JudgeAnswer, JudgeQuestion};
use cu_providers::judge::*;
use std::sync::Arc;
use std::time::{Duration, Instant};

struct Fake {
    delay: Duration,
    reply: Result<String, String>,
}

impl JudgeTransport for Fake {
    fn request(&self, _req: JudgeRequest) -> Result<JudgeReply, String> {
        std::thread::sleep(self.delay);
        self.reply
            .clone()
            .map(|text| JudgeReply { text, input_tokens: 100, output_tokens: 3 })
    }
}

fn client(delay_ms: u64, reply: Result<&str, &str>) -> JudgeClient {
    let t = Fake {
        delay: Duration::from_millis(delay_ms),
        reply: reply.map(str::to_string).map_err(str::to_string),
    };
    JudgeClient::new("judge-model", Arc::new(t), Arc::new(|| Some(vec![0xFF, 0xD8])))
}

fn q() -> JudgeQuestion {
    JudgeQuestion { action_id: "a1".into(), text: "Could this action send, delete, pay, or share data, or be hard to undo?".into() }
}

fn is_unknown(a: &JudgeAnswer) -> bool {
    matches!(a, JudgeAnswer::Unknown { .. })
}

#[test]
fn the_timeouts_are_the_plan_values() {
    assert_eq!(RISK_TIMEOUT, Duration::from_millis(1500));
    assert_eq!(CHECK_TIMEOUT, Duration::from_millis(3000));
}

#[test]
fn a_slow_judge_is_unknown_at_the_timeout() {
    let c = client(2000, Ok("yes 0.9"));
    let t = Instant::now();
    let a = BlockingJudge::ask(&c, &q(), RISK_TIMEOUT);
    assert!(is_unknown(&a), "{a:?}");
    assert!(t.elapsed() < Duration::from_millis(1900), "returned at the timeout, not at the reply");
}

#[test]
fn a_malformed_answer_is_unknown() {
    for bad in ["", "maybe 0.5", "yes", "yes 1.5", "yes banana", "yes 0.5 extra", "no -0.1"] {
        let a = BlockingJudge::ask(&client(0, Ok(bad)), &q(), RISK_TIMEOUT);
        assert!(is_unknown(&a), "{bad:?} gave {a:?}");
    }
}

#[test]
fn a_transport_error_is_unknown() {
    let a = BlockingJudge::ask(&client(0, Err("503")), &q(), RISK_TIMEOUT);
    assert!(is_unknown(&a));
}

#[test]
fn clear_answers_parse() {
    assert_eq!(BlockingJudge::ask(&client(0, Ok("Yes 0.8")), &q(), RISK_TIMEOUT), JudgeAnswer::Yes { p: 0.8 });
    assert_eq!(BlockingJudge::ask(&client(0, Ok("no 0.1.")), &q(), RISK_TIMEOUT), JudgeAnswer::No { p: 0.1 });
}

#[test]
fn usage_counts_each_reply() {
    let c = client(0, Ok("no 0.2"));
    BlockingJudge::ask(&c, &q(), RISK_TIMEOUT);
    c.check("Has the dialog closed?");
    let u = c.usage();
    assert_eq!((u.calls, u.input_tokens, u.output_tokens), (2, 200, 6));
    assert_eq!(u.model, "judge-model");
}

use cu_providers::judge::{JudgeRequest, JudgeTransport};
use cu_providers::judge_http::{HttpsJudge, JudgeApi};
use cu_providers::tls::PlainDialer;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;

const KEY: &str = "JUDGE-KEY-321";

/// Serves one HTTP exchange; returns the raw request text.
fn serve(response: &'static str) -> (String, std::thread::JoinHandle<String>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    let t = std::thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        s.set_read_timeout(Some(std::time::Duration::from_secs(5))).ok();
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let n = s.read(&mut chunk).unwrap_or(0);
            buf.extend_from_slice(&chunk[..n]);
            let text = String::from_utf8_lossy(&buf).to_string();
            if let Some(i) = text.find("\r\n\r\n") {
                let len = text.lines().find_map(|l| l.strip_prefix("Content-Length: ")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
                if buf.len() >= i + 4 + len || n == 0 {
                    break;
                }
            } else if n == 0 {
                break;
            }
        }
        s.write_all(response.as_bytes()).unwrap();
        String::from_utf8_lossy(&buf).to_string()
    });
    (base, t)
}

fn req() -> JudgeRequest {
    JudgeRequest { model: "judge-m".into(), question: "is it safe?".into(), frame_jpeg: vec![1, 2, 3] }
}
fn judge(api: JudgeApi, base: &str) -> HttpsJudge {
    HttpsJudge::with(api, KEY, Arc::new(PlainDialer::with_proxy(None)), base)
}

#[test]
fn gemini_posts_the_frame_with_the_key_in_a_header_and_reads_the_answer() {
    let body = r#"{"candidates":[{"content":{"parts":[{"text":"yes 0.9"}]}}],"usageMetadata":{"promptTokenCount":11,"candidatesTokenCount":3}}"#;
    let resp: &'static str = Box::leak(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).into_boxed_str());
    let (base, t) = serve(resp);
    let r = judge(JudgeApi::Gemini, &base).request(req()).unwrap();
    assert_eq!((r.text.as_str(), r.input_tokens, r.output_tokens), ("yes 0.9", 11, 3));
    let raw = t.join().unwrap();
    assert!(raw.starts_with("POST /v1beta/models/judge-m:generateContent HTTP/1.1"), "{raw}");
    assert!(raw.contains(&format!("x-goog-api-key: {KEY}")));
    assert!(raw.contains("inline_data") && raw.contains("AQID"));
    assert!(!raw.lines().next().unwrap().contains(KEY));
}

#[test]
fn openai_uses_bearer_and_reads_a_chunked_answer() {
    let body = r#"{"choices":[{"message":{"content":"no 0.7"}}],"usage":{"prompt_tokens":5,"completion_tokens":2}}"#;
    let resp: &'static str = Box::leak(
        format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n", body.len()).into_boxed_str(),
    );
    let (base, t) = serve(resp);
    let r = judge(JudgeApi::OpenAi, &base).request(req()).unwrap();
    assert_eq!((r.text.as_str(), r.input_tokens, r.output_tokens), ("no 0.7", 5, 2));
    let raw = t.join().unwrap();
    assert!(raw.starts_with("POST /v1/chat/completions HTTP/1.1"));
    assert!(raw.contains(&format!("Authorization: Bearer {KEY}")));
}

#[test]
fn a_refused_key_and_a_server_error_are_errors_without_the_key() {
    let (base, t) = serve("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
    let e = judge(JudgeApi::OpenAi, &base).request(req()).unwrap_err();
    t.join().unwrap();
    assert!(e.contains("refused") && !e.contains(KEY), "{e}");
    let (base, t) = serve("HTTP/1.1 500 Oops\r\nContent-Length: 0\r\n\r\n");
    let e = judge(JudgeApi::Gemini, &base).request(req()).unwrap_err();
    t.join().unwrap();
    assert!(e.contains("500"));
    assert!(!format!("{:?}", judge(JudgeApi::Gemini, &base)).contains(KEY));
}

#[test]
fn a_model_name_that_could_break_the_path_is_refused_before_dialing() {
    let mut r = req();
    r.model = "../x".into();
    assert!(judge(JudgeApi::Gemini, "http://127.0.0.1:1").request(r).is_err());
}

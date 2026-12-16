use cu_fake_platform::FakeInput;
use cu_protocol::{Permission, PermissionState};
use cu_server::deadman::Deadman;
use cu_server::http::{parse_request, serve_connection, HttpError};
use cu_server::rest::{PermissionProbe, Router};
use serde_json::{json, Value};
use std::io::{Cursor, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

const SECRET: &str = "0123456789abcdef0123456789abcdef";

struct Granted;
impl PermissionProbe for Granted {
    fn state(&self, _p: Permission) -> PermissionState {
        PermissionState::Granted
    }
}

fn parse(raw: &str) -> Result<cu_server::rest::Request, HttpError> {
    parse_request(&mut Cursor::new(raw.as_bytes().to_vec()))
}

#[test]
fn a_post_with_a_body_is_parsed() {
    let body = r#"{"a":1}"#;
    let r = parse(&format!(
        "POST /v1/sessions?x=1 HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer t\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    ))
    .unwrap();
    assert_eq!((r.method.as_str(), r.path.as_str()), ("POST", "/v1/sessions"));
    assert_eq!(r.authorization.as_deref(), Some("Bearer t"));
    assert_eq!(r.body, json!({"a": 1}));
}

#[test]
fn bad_requests_are_refused_with_a_status() {
    assert_eq!(parse("").unwrap_err(), HttpError::Closed);
    assert!(matches!(parse("GARBAGE\r\n\r\n"), Err(HttpError::Bad(400, _))));
    assert!(matches!(parse("POST / HTTP/1.1\r\nContent-Length: 2000000\r\n\r\n"), Err(HttpError::Bad(413, _))));
    assert!(matches!(parse("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"), Err(HttpError::Bad(501, _))));
    assert!(matches!(parse("POST / HTTP/1.1\r\nContent-Length: 5\r\n\r\nnope"), Err(HttpError::Bad(400, _))));
    assert!(matches!(parse("POST / HTTP/1.1\r\nContent-Length: 4\r\n\r\nnope"), Err(HttpError::Bad(400, _))));
}

fn roundtrip(router: Arc<Router>, request: String) -> (u16, Value) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let t = std::thread::spawn(move || {
        let (s, _) = listener.accept().unwrap();
        serve_connection(&router, s);
    });
    let mut c = TcpStream::connect(addr).unwrap();
    c.write_all(request.as_bytes()).unwrap();
    let mut raw = String::new();
    c.read_to_string(&mut raw).unwrap();
    t.join().unwrap();
    let status: u16 = raw.split_whitespace().nth(1).unwrap().parse().unwrap();
    let body = raw.split("\r\n\r\n").nth(1).unwrap();
    (status, serde_json::from_str(body).unwrap())
}

#[test]
fn a_connection_reaches_the_router_and_info_is_the_real_info() {
    let info = json!({"apiVersion": 1, "marker": "real"});
    let router = Arc::new(Router::new(SECRET.into(), Arc::new(Granted), Arc::new(FakeInput::new())).with_info(info.clone()));
    let (status, body) = roundtrip(router.clone(), format!("GET /v1/info HTTP/1.1\r\nAuthorization: Bearer {SECRET}\r\n\r\n"));
    assert_eq!((status, body), (200, info));
    let (status, _) = roundtrip(router, "GET /v1/info HTTP/1.1\r\n\r\n".into());
    assert_eq!(status, 401);
}

fn spec() -> Value {
    json!({
        "goal": "open notes", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": null,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

#[test]
fn a_started_session_gets_a_deadman_and_stop_detaches_it() {
    let input = FakeInput::new();
    let made = Arc::new(std::sync::Mutex::new(Vec::new()));
    let sink = made.clone();
    let factory_input = input.clone();
    let router = Router::new(SECRET.into(), Arc::new(Granted), Arc::new(input.clone())).with_deadman_factory(Box::new(move |t| {
        let latch = Arc::new(cu_core::latch::ControlLatch::new());
        sink.lock().unwrap().push(latch.clone());
        Arc::new(Deadman::new(latch, Arc::new(factory_input.clone()), t))
    }));
    let post = |path: &str, body: Value| {
        router.handle(&cu_server::rest::Request {
            method: "POST".into(),
            path: path.into(),
            authorization: Some(format!("Bearer {SECRET}")),
            body,
        })
    };
    let r = post("/v1/sessions", spec());
    assert_eq!(r.status, 201);
    let sid = r.body["sid"].as_str().unwrap().to_string();
    assert_eq!(made.lock().unwrap().len(), 1);
    assert_eq!(post(&format!("/v1/sessions/{sid}/stop"), Value::Null).status, 200);
    assert!(!made.lock().unwrap()[0].armed(), "stop disarms the session's latch");
    // The next session gets its own switch; the old one cannot kill it.
    assert_eq!(post("/v1/sessions", spec()).status, 201);
    assert_eq!(made.lock().unwrap().len(), 2);
    assert!(made.lock().unwrap()[1].armed());
}

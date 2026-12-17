//! The element table goes to the model as a text turn, in the frame's 0–1000 space,
//! and `@eN` resolves against what the model was shown.

use cu_core::floor::SECURE_ROLE;
use cu_core::geometry::{Point, Rect, Size};
use cu_core::prompt::FrameMeta;
use cu_core::seams::{
    AxCheck, AxOutcome, AxScope, CaptureConfig, CaptureTarget, CuError, ElementEntry, ElementTable, Frame, Jpeg, PooledBuf, StaleTarget,
};
use cu_fake_platform::{FakeCapture, FakePlatform, ScriptedGate};
use cu_protocol::{AppRef, ElementRef, ErrorKind, Permission, PermissionState};
use cu_providers::scripted::{ScriptedProvider, Sent, SentLog};
use cu_server::rest::{PermissionProbe, Request, Router};
use cu_server::session::{SessionFactory, SessionParts};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const SECRET: &str = "0123456789abcdef0123456789abcdef";
const PREFIX: &str = "Element table (ids valid for the next action; coordinates 0–1000 like the screenshot):";

struct AllGranted;
impl PermissionProbe for AllGranted {
    fn state(&self, _p: Permission) -> PermissionState {
        PermissionState::Granted
    }
}

/// An ax whose table the test can swap or break; everything else is the fake screen's.
#[derive(Clone)]
struct TestAx {
    inner: Arc<dyn AxCheck>,
    table: Arc<Mutex<Result<Vec<ElementEntry>, ()>>>,
    secure: Arc<Mutex<Vec<Rect>>>,
    /// Replaces the table right after the first successful read.
    then: Arc<Mutex<Option<Vec<ElementEntry>>>>,
}

impl TestAx {
    fn set(&self, v: Vec<ElementEntry>) {
        *self.table.lock().unwrap() = Ok(v);
    }
}

impl AxCheck for TestAx {
    fn element_table(&self, _s: AxScope, cap: usize) -> Result<ElementTable, CuError> {
        let mut t = self.table.lock().unwrap();
        let out = match &*t {
            Ok(v) => Ok(ElementTable { entries: v.iter().take(cap).cloned().collect() }),
            Err(()) => Err(CuError::new(ErrorKind::Internal, "ax is down")),
        };
        if out.is_ok() {
            if let Some(next) = self.then.lock().unwrap().take() {
                *t = Ok(next);
            }
        }
        out
    }
    fn check(&self, p: Point, e: Option<&str>, s: AxScope, b: Duration) -> AxOutcome {
        self.inner.check(p, e, s, b)
    }
    fn recheck(&self, e: &ElementRef) -> Result<(), StaleTarget> {
        self.inner.recheck(e)
    }
    fn secure_fields(&self, _s: AxScope) -> Vec<Rect> {
        self.secure.lock().unwrap().clone()
    }
    fn focused_is_secure(&self) -> Option<bool> {
        self.inner.focused_is_secure()
    }
    fn frontmost(&self) -> AppRef {
        self.inner.frontmost()
    }
    fn app_windows(&self, a: &AppRef) -> Vec<Rect> {
        self.inner.app_windows(a)
    }
}

fn el(id: u32, role: &str, name: &str, x: f64, y: f64, w: f64, h: f64) -> ElementEntry {
    ElementEntry { id, role: role.into(), name: name.into(), frame: Rect::new(x, y, w, h) }
}

/// A 1000x500 pt screen shown as a 2000x1000 px frame (2x).
fn table_v1() -> Vec<ElementEntry> {
    vec![
        el(1, "button", "Save", 100.0, 100.0, 100.0, 50.0),
        el(2, SECURE_ROLE, "Password", 300.0, 100.0, 100.0, 50.0),
        el(3, "button", "Approve", 500.0, 250.0, 100.0, 50.0),
        el(4, "textfield", "Card number", 700.0, 400.0, 100.0, 40.0),
    ]
}

fn table_v2() -> Vec<ElementEntry> {
    (10..16).map(|i| el(i, "link", &format!("Item {i}"), 10.0 + f64::from(i) * 40.0, 20.0, 30.0, 20.0)).collect()
}

fn spec(private: Value) -> Value {
    json!({
        "goal": "open the pod bay doors", "mode": "attended",
        "provider": {"id": "gemini-live", "model": "m", "auth": {"kind": "bearer", "token": "t"}},
        "policy": {
            "allowApps": [], "denyApps": [], "reviewActions": [], "denyActions": [],
            "reviewWords": [], "pauseBeforeMs": 0, "privateApp": private,
            "maxActions": 10, "maxDurationMs": 60000, "budgetUsd": null
        }
    })
}

struct Rig {
    cap: FakeCapture,
    fp: FakePlatform,
    log: SentLog,
    ax: TestAx,
    _r: Router,
}

fn begin(script: &'static str, private: Value, table: Result<Vec<ElementEntry>, ()>) -> Rig {
    begin_then(script, private, table, None)
}

fn begin_then(
    script: &'static str,
    private: Value,
    table: Result<Vec<ElementEntry>, ()>,
    then: Option<Vec<ElementEntry>>,
) -> Rig {
    let fp = FakePlatform::new();
    let cap = FakeCapture::new();
    let log = SentLog::default();
    let ax = TestAx {
        inner: Arc::new(fp.screen.clone()),
        table: Arc::new(Mutex::new(table)),
        secure: Arc::new(Mutex::new(vec![Rect::new(690.0, 395.0, 120.0, 50.0)])),
        then: Arc::new(Mutex::new(then)),
    };
    let (fp2, cap2, log2, ax2) = (fp.clone(), cap.clone(), log.clone(), ax.clone());
    let f: SessionFactory = Box::new(move |_spec, _sid| {
        let mut deps = fp2.attended_deps(ScriptedGate::new());
        deps.ax = Arc::new(ax2.clone());
        Ok(SessionParts {
            deps,
            capture: Box::new(cap2.clone()),
            capture_cfg: CaptureConfig {
                target: CaptureTarget::Display { id: 1 },
                max_fps: 5,
                show_cursor: false,
                exclude_own_windows: true,
            },
            frame_proc: Box::new(|_f: Frame| {
                Some((Jpeg(vec![1, 2, 3]), FrameMeta { width_px: 10, height_px: 10, changed: None, is_crop: false }))
            }),
            provider: Box::new(ScriptedProvider::from_script(script).unwrap().with_log(log2.clone())),
            private_gone: None,
        })
    });
    let r = Router::new(SECRET.into(), Arc::new(AllGranted), Arc::new(fp.input.clone())).with_session_factory(f);
    let body = spec(private);
    let resp = r.handle(&Request {
        method: "POST".into(),
        path: "/v1/sessions".into(),
        authorization: Some(format!("Bearer {SECRET}")),
        body,
    });
    assert_eq!(resp.status, 201, "{:?}", resp.body);
    wait_for(|| cap.is_running().then_some(()));
    Rig { cap, fp, log, ax, _r: r }
}

fn wait_for<T>(mut f: impl FnMut() -> Option<T>) -> T {
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(v) = f() {
            return v;
        }
        assert!(Instant::now() < end, "timed out");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn frame() -> Frame {
    Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(2000.0, 1000.0),
        scale: 2.0,
        origin: Point::new(0.0, 0.0),
        bgra: PooledBuf::from_vec(vec![0; 400]),
        complete: true,
    }
}

const IDLE: &str = r#"{"events":[]}"#;

fn tables(log: &SentLog) -> Vec<String> {
    log.lock()
        .unwrap()
        .iter()
        .filter_map(|s| match s {
            Sent::System(t) if t.starts_with("Element table") => Some(t.clone()),
            _ => None,
        })
        .collect()
}

/// Emits frames until `n` have been sent.
fn pump_until(rig: &Rig, mut done: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(8);
    while !done() {
        assert!(Instant::now() < end, "timed out");
        rig.cap.emit(frame());
        std::thread::sleep(Duration::from_millis(120));
    }
}

#[test]
fn a_table_turn_is_sent_normalized_and_without_secrets() {
    let rig = begin(IDLE, Value::Null, Ok(table_v1()));
    pump_until(&rig, || !tables(&rig.log).is_empty());
    let t = tables(&rig.log);
    assert_eq!(t.len(), 1);
    assert!(t[0].starts_with(PREFIX), "{}", t[0]);
    assert!(t[0].contains("@e1 button \"Save\" [100,200,100,100]"), "{}", t[0]);
    assert!(t[0].contains("@e3 button \"Approve\" [500,500,100,100]"), "{}", t[0]);
    assert!(!t[0].contains("Password") && !t[0].contains("@e2"), "secure role leaked: {}", t[0]);
    assert!(!t[0].contains("Card number"), "secure-rect element leaked: {}", t[0]);
}

#[test]
fn an_unchanged_table_is_not_resent_but_a_changed_one_is() {
    let rig = begin(IDLE, Value::Null, Ok(table_v1()));
    pump_until(&rig, || !tables(&rig.log).is_empty());
    // Several more frames, past the minimum interval: still the same table.
    let until = Instant::now() + Duration::from_millis(2600);
    while Instant::now() < until {
        rig.cap.emit(frame());
        std::thread::sleep(Duration::from_millis(120));
    }
    assert_eq!(tables(&rig.log).len(), 1);
    rig.ax.set(table_v2());
    pump_until(&rig, || tables(&rig.log).len() >= 2);
    assert!(tables(&rig.log)[1].contains("Item 10"));
}

#[test]
fn an_at_e3_click_resolves_to_the_element_center_in_screen_points() {
    let script = r#"{"events":[],"onText":[{"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click @e3"}}]}"#;
    let rig = begin(script, Value::Null, Ok(table_v1()));
    rig.cap.emit(frame());
    let p = wait_for(|| rig.fp.input.posts().into_iter().find(|p| p.kind.as_str() == "click"));
    let pt = p.point.expect("point");
    assert!((pt.x - 550.0).abs() < 1e-6 && (pt.y - 275.0).abs() < 1e-6, "{pt:?}");
}

#[test]
fn at_e_resolves_against_the_table_the_model_was_shown() {
    let script = r#"{"events":[],"onText":[{"type":"tool_call_done","call_id":"c1","name":"act","args":{"lines":"click @e3"}}]}"#;
    // The screen changes right after the table went out; @e3 still means what was shown.
    let other = vec![el(3, "button", "Other", 0.0, 0.0, 10.0, 10.0)];
    let rig = begin_then(script, Value::Null, Ok(table_v1()), Some(other));
    rig.cap.emit(frame());
    let p = wait_for(|| rig.fp.input.posts().into_iter().find(|p| p.kind.as_str() == "click"));
    let pt = p.point.expect("point");
    assert!((pt.x - 550.0).abs() < 1e-6 && (pt.y - 275.0).abs() < 1e-6, "{pt:?}");
}

#[test]
fn an_element_table_error_sends_no_turn_and_the_session_continues() {
    let rig = begin(IDLE, Value::Null, Err(()));
    pump_until(&rig, || rig.log.lock().unwrap().iter().filter(|s| matches!(s, Sent::Frame(_))).count() >= 3);
    assert!(tables(&rig.log).is_empty());
    let sid_status = rig._r.handle(&Request {
        method: "GET".into(),
        path: "/v1/sessions".into(),
        authorization: Some(format!("Bearer {SECRET}")),
        body: Value::Null,
    });
    assert!(sid_status.status < 500, "{:?}", sid_status.body);
    assert!(rig.cap.is_running());
}

#[test]
fn outside_the_private_app_no_table_is_sent() {
    let rig = begin(IDLE, json!({"id": "com.not.the.frontmost"}), Ok(table_v1()));
    pump_until(&rig, || rig.log.lock().unwrap().iter().filter(|s| matches!(s, Sent::Frame(_))).count() >= 3);
    assert!(tables(&rig.log).is_empty());
}

#[test]
fn inside_the_private_app_the_table_is_sent() {
    let rig = begin(IDLE, json!({"id": "com.example.fake"}), Ok(table_v1()));
    pump_until(&rig, || !tables(&rig.log).is_empty());
}

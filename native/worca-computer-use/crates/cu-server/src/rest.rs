//! Route logic, independent of the HTTP transport.

use crate::deadman::Deadman;
use crate::session::{SessionFactory, SessionHandle};
use std::collections::HashMap;
use cu_core::seams::Input;
use cu_protocol::{parse_start_spec, Permission, PermissionState, SessionMode};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Builds the dead-man switch for each new session; it is given the time since the router started.
pub type DeadmanFactory = Box<dyn Fn(Duration) -> Arc<Deadman> + Send + Sync>;

/// A platform's early refusal of a StartSpec body: `Some((status, body))` ends the request before any permission check.
pub type StartRefusal = Box<dyn Fn(&Value) -> Option<(u16, Value)> + Send + Sync>;

pub trait PermissionProbe: Send + Sync {
    fn state(&self, p: Permission) -> PermissionState;
}

#[derive(Debug)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub authorization: Option<String>,
    pub body: Value,
}

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub body: Value,
}

fn reply(status: u16, body: Value) -> Response {
    Response { status, body }
}

/// Constant-time equality: every byte is visited whatever the first mismatch.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = (a.len() ^ b.len()) as u64;
    for i in 0..a.len().max(b.len()) {
        diff |= (*a.get(i).unwrap_or(&0) ^ *b.get(i).unwrap_or(&0)) as u64;
    }
    diff == 0
}

pub struct Router {
    secret: String,
    probe: Arc<dyn PermissionProbe>,
    input: Arc<dyn Input>,
    live: Mutex<Option<String>>,
    /// The start in progress: its sid and cancel flag. Its slot in `live` stays taken until it ends.
    starting: Mutex<Option<(String, Arc<AtomicBool>)>>,
    deadman: Mutex<Option<Arc<Deadman>>>,
    next_sid: AtomicU64,
    info: Option<Value>,
    factory: Option<DeadmanFactory>,
    refusal: Option<StartRefusal>,
    session_factory: Option<Arc<SessionFactory>>,
    sessions: Mutex<HashMap<String, Arc<SessionHandle>>>,
    started: Instant,
}

impl Router {
    pub fn new(secret: String, probe: Arc<dyn PermissionProbe>, input: Arc<dyn Input>) -> Self {
        Router {
            secret,
            probe,
            input,
            live: Mutex::new(None),
            starting: Mutex::new(None),
            deadman: Mutex::new(None),
            next_sid: AtomicU64::new(1),
            info: None,
            factory: None,
            refusal: None,
            session_factory: None,
            sessions: Mutex::new(HashMap::new()),
            started: Instant::now(),
        }
    }

    /// The `RuntimeInfo` body `GET /v1/info` answers with.
    pub fn with_info(mut self, info: Value) -> Self {
        self.info = Some(info);
        self
    }

    /// Refuses a StartSpec the platform cannot serve (Linux: attended mode), before the permission check.
    pub fn with_start_refusal(mut self, f: StartRefusal) -> Self {
        self.refusal = Some(f);
        self
    }

    /// Every started session gets a fresh dead-man switch from `f`.
    pub fn with_deadman_factory(mut self, f: DeadmanFactory) -> Self {
        self.factory = Some(f);
        self
    }

    /// Every started session is built by `f` and run on its own thread. Without it a start only reserves the slot.
    pub fn with_session_factory(mut self, f: SessionFactory) -> Self {
        self.session_factory = Some(Arc::new(f));
        self
    }

    /// A session this router started, running or ended.
    pub fn session(&self, sid: &str) -> Option<Arc<SessionHandle>> {
        self.sessions.lock().unwrap_or_else(|e| e.into_inner()).get(sid).cloned()
    }

    /// Time since the router started: the clock the dead-man switch uses.
    pub fn elapsed(&self) -> Duration {
        self.started.elapsed()
    }

    /// Worca is still there: pushes the dead-man window out.
    pub fn touch(&self) {
        if let Some(d) = self.deadman() {
            d.touch(self.started.elapsed());
        }
    }

    /// The live session's dead-man switch.
    pub fn deadman(&self) -> Option<Arc<Deadman>> {
        self.deadman.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Ends the live session and frees the slot once its worker is gone, so the next
    /// start cannot meet the old teardown. A start still building is cancelled instead:
    /// it frees the slot itself when its worker ends.
    fn end_live(&self, live: &mut Option<String>, reason: &str) {
        let Some(sid) = live.clone() else { return };
        if let Some(h) = self.session(&sid) {
            h.request_stop(reason);
            h.join();
            *live = None;
            return;
        }
        let starting = self.starting.lock().unwrap_or_else(|e| e.into_inner());
        match starting.as_ref() {
            Some((s, cancel)) if *s == sid => cancel.store(true, Ordering::SeqCst),
            _ => *live = None,
        }
    }

    /// Run the dead-man check. When the window has passed, the session slot is freed.
    pub fn tick(&self) {
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        let attached = self.deadman.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(d) = attached {
            if d.check(self.started.elapsed()).is_some() {
                self.deadman.lock().unwrap_or_else(|e| e.into_inner()).take();
                self.end_live(&mut live, "lost-control-plane");
            }
        }
    }

    /// The live session's dead-man switch. A kill goes through it, so the latch
    /// clears before any key is released.
    pub fn attach_deadman(&self, d: Arc<Deadman>) {
        *self.deadman.lock().unwrap_or_else(|e| e.into_inner()) = Some(d);
    }

    /// True when the request carries the bearer secret; an authorized request also shows worca is still there.
    pub fn authorized(&self, r: &Request) -> bool {
        match r.authorization.as_deref().and_then(|h| h.strip_prefix("Bearer ")) {
            Some(t) => ct_eq(t.as_bytes(), self.secret.as_bytes()),
            None => false,
        }
    }

    pub fn handle(&self, r: &Request) -> Response {
        if r.method == "GET" && r.path == "/healthz" {
            return reply(200, json!({"ok": true, "apiVersion": 1}));
        }
        if !self.authorized(r) {
            return reply(401, json!({"error": "unauthorized"}));
        }
        // Any authenticated request shows worca is still there.
        if let Some(d) = self.deadman.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            d.touch(self.started.elapsed());
        }
        match (r.method.as_str(), r.path.as_str()) {
            ("GET", "/v1/info") => reply(
                200,
                self.info
                    .clone()
                    .unwrap_or_else(|| json!({"apiVersion": 1, "version": env!("CARGO_PKG_VERSION")})),
            ),
            ("POST", "/v1/sessions") => self.start(&r.body),
            ("POST", "/v1/kill") => {
                // Answer only after every held key and button is up. A failed
                // release is an error, never a "killed".
                // Hold the slot for the whole kill, so a start cannot slip in between.
                let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
                let attached = self.deadman.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(d) = attached {
                    d.kill();
                }
                let released = self.input.release_all();
                self.end_live(&mut live, "killed");
                match released {
                    Ok(()) => reply(200, json!({"killed": true})),
                    Err(_) => reply(500, json!({"error": "release-failed"})),
                }
            }
            ("POST", p) if p.starts_with("/v1/sessions/") && p.ends_with("/stop") => {
                let sid = &p["/v1/sessions/".len()..p.len() - "/stop".len()];
                let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
                if live.as_deref() == Some(sid) {
                    // The session's dead-man switch goes with it: stop posting, release, detach.
                    let attached = self.deadman.lock().unwrap_or_else(|e| e.into_inner()).take();
                    if let Some(d) = attached {
                        d.kill();
                    }
                    let reason = r.body.get("reason").and_then(Value::as_str).unwrap_or("stopped");
                    self.end_live(&mut live, reason);
                    reply(200, json!({"stopped": true}))
                } else {
                    reply(404, json!({"error": "not-found"}))
                }
            }
            ("GET", p) if p.starts_with("/v1/sessions/") => self.session_get(&p["/v1/sessions/".len()..]),
            _ => reply(404, json!({"error": "not-found"})),
        }
    }

    /// `GET /v1/sessions/{sid}` (also `/status`) and `/result`.
    fn session_get(&self, rest: &str) -> Response {
        let (sid, what) = match rest.split_once('/') {
            None => (rest, "status"),
            Some((sid, w @ ("status" | "result"))) => (sid, w),
            Some(_) => return reply(404, json!({"error": "not-found"})),
        };
        let Some(h) = self.session(sid) else { return reply(404, json!({"error": "not-found"})) };
        if what == "status" {
            return reply(200, serde_json::to_value(h.status()).unwrap_or(Value::Null));
        }
        match h.result() {
            Some(r) => reply(200, serde_json::to_value(r).unwrap_or(Value::Null)),
            None => reply(409, json!({"error": "not-ended"})),
        }
    }

    fn start(&self, body: &Value) -> Response {
        if let Some((status, refusal)) = self.refusal.as_ref().and_then(|f| f(body)) {
            return reply(status, refusal);
        }
        let spec = match parse_start_spec(body) {
            Ok(s) => s,
            Err(e) => return reply(400, json!({"error": "spec", "message": e.to_string()})),
        };
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        // A session that has ended on its own no longer holds the slot.
        if let Some(h) = live.as_deref().and_then(|sid| self.session(sid)) {
            if h.is_ended() {
                self.deadman.lock().unwrap_or_else(|e| e.into_inner()).take();
                *live = None;
            }
        }
        if live.is_some() {
            return reply(409, json!({"error": "busy"}));
        }
        if spec.mode == SessionMode::Attended {
            let missing: Vec<&str> = [Permission::ScreenRecording, Permission::Accessibility, Permission::InputMonitoring]
                .into_iter()
                .filter(|p| self.probe.state(*p) != PermissionState::Granted)
                .map(Permission::as_str)
                .collect();
            if !missing.is_empty() {
                return reply(412, json!({"error": "permission", "missing": missing}));
            }
        }
        let sid = format!("s{}-{}", std::process::id(), self.next_sid.fetch_add(1, Ordering::SeqCst));
        if let Some(f) = &self.session_factory {
            // Reserve the slot, then build without holding the lock: a kill, a stop and
            // the dead-man tick must stay answerable while the provider connects.
            let cancel = Arc::new(AtomicBool::new(false));
            *live = Some(sid.clone());
            *self.starting.lock().unwrap_or_else(|e| e.into_inner()) = Some((sid.clone(), cancel.clone()));
            drop(live);
            let built = SessionHandle::spawn(spec, sid.clone(), f.clone(), cancel.clone());
            let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
            self.starting.lock().unwrap_or_else(|e| e.into_inner()).take();
            let (handle, latch) = match built {
                Ok(v) => v,
                Err((status, body)) => {
                    if live.as_deref() == Some(sid.as_str()) {
                        *live = None;
                    }
                    return reply(status, body);
                }
            };
            if cancel.load(Ordering::SeqCst) {
                handle.request_stop("killed");
                handle.join();
                if live.as_deref() == Some(sid.as_str()) {
                    *live = None;
                }
                return reply(409, json!({"error": "cancelled", "message": "the start was cancelled"}));
            }
            self.attach_deadman(Arc::new(Deadman::new(latch, self.input.clone(), self.started.elapsed())));
            let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            sessions.retain(|_, h| !h.is_ended());
            sessions.insert(sid.clone(), handle);
            drop(sessions);
            *live = Some(sid.clone());
            return reply(201, json!({"sid": sid, "streamPath": format!("/v1/sessions/{sid}/stream")}));
        } else if let Some(f) = &self.factory {
            self.attach_deadman(f(self.started.elapsed()));
        }
        *live = Some(sid.clone());
        reply(201, json!({"sid": sid, "streamPath": format!("/v1/sessions/{sid}/stream")}))
    }
}

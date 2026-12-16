//! Route logic, independent of the HTTP transport.

use crate::deadman::Deadman;
use cu_core::seams::Input;
use cu_protocol::{parse_start_spec, Permission, PermissionState, SessionMode};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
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
    deadman: Mutex<Option<Arc<Deadman>>>,
    next_sid: AtomicU64,
    info: Option<Value>,
    factory: Option<DeadmanFactory>,
    refusal: Option<StartRefusal>,
    started: Instant,
}

impl Router {
    pub fn new(secret: String, probe: Arc<dyn PermissionProbe>, input: Arc<dyn Input>) -> Self {
        Router {
            secret,
            probe,
            input,
            live: Mutex::new(None),
            deadman: Mutex::new(None),
            next_sid: AtomicU64::new(1),
            info: None,
            factory: None,
            refusal: None,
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

    /// Run the dead-man check. When the window has passed, the session slot is freed.
    pub fn tick(&self) {
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        let attached = self.deadman.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(d) = attached {
            if d.check(self.started.elapsed()).is_some() {
                self.deadman.lock().unwrap_or_else(|e| e.into_inner()).take();
                *live = None;
            }
        }
    }

    /// The live session's dead-man switch. A kill goes through it, so the latch
    /// clears before any key is released.
    pub fn attach_deadman(&self, d: Arc<Deadman>) {
        *self.deadman.lock().unwrap_or_else(|e| e.into_inner()) = Some(d);
    }

    fn authorized(&self, r: &Request) -> bool {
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
                *live = None;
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
                    *live = None;
                    reply(200, json!({"stopped": true}))
                } else {
                    reply(404, json!({"error": "not-found"}))
                }
            }
            _ => reply(404, json!({"error": "not-found"})),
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
        *live = Some(sid.clone());
        if let Some(f) = &self.factory {
            self.attach_deadman(f(self.started.elapsed()));
        }
        reply(201, json!({"sid": sid}))
    }
}

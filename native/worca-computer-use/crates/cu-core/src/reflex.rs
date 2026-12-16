//! The local reflex loop: a model-free reaction to what the raw capture frames
//! (or, for an element, the accessibility tree) show.
//!
//! Colour blobs are found on the raw BGRA frame, with no scaling and no JPEG.
//! Every click is a full action: it is proposed with `source: reflex`, goes
//! through the same `SafetyGate` and is posted through `Input`, whose latch check
//! is the last word. The judge is never asked: a `GateStep::AskJudge` is treated
//! as its `on_unknown`, and a reflex never takes an `allow` from that.
//!
//! Floor rule `reflex-scope`: a reflex acts only in the app that was frontmost
//! when it started, and only with click, double-click and move.

use crate::geometry::{Point, Rect, Space};
use crate::latch::ControlLatch;
use crate::seams::*;
use cu_protocol::{ActionKind, ActionSource, AppRef, ErrorKind, RuntimePhase, SessionMode, Target, Verdict};
use serde_json::{json, Number};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// A blob still present this long after a click is clicked again.
pub const RETRY_AFTER: Duration = Duration::from_millis(450);
/// Retries per blob, after the first click.
pub const MAX_RETRIES: u32 = 3;
/// How often an `Element` target is looked up.
pub const AX_POLL: Duration = Duration::from_millis(100);
pub const MAX_TOL: u8 = 64;
pub const MAX_HITS: u32 = 50;
pub const MAX_MS: u64 = 30_000;
const AX_CAP: usize = 150;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Until {
    Gone,
    Present,
    Count,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Look {
    Color { rgb: [u8; 3], tol: u8, min_px: u32 },
    Element { label: String },
    /// A rectangle in screen points whose pixels are watched for change.
    Changed { rect: Rect },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Then {
    Click,
    DoubleClick,
    Move,
    None,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReflexSpec {
    pub until: Until,
    pub look: Look,
    /// Screen points. Limits where a colour or change is looked for. For
    /// `until: gone` it is also where `then` lands, when set.
    pub region: Option<Rect>,
    pub then: Then,
    pub max_hits: u32,
    pub max_ms: u64,
}

impl ReflexSpec {
    pub fn validate(&self) -> Result<(), CuError> {
        let bad = |m: &str| Err(CuError::new(ErrorKind::Protocol, m));
        if self.max_hits == 0 || self.max_hits > MAX_HITS {
            return bad("max_hits must be 1..=50");
        }
        if self.max_ms == 0 || self.max_ms > MAX_MS {
            return bad("max_ms must be 1..=30000");
        }
        match &self.look {
            Look::Color { tol, min_px, .. } => {
                if *tol > MAX_TOL {
                    return bad("tol must be at most 64");
                }
                if *min_px == 0 {
                    return bad("min_px must be at least 1");
                }
            }
            Look::Element { label } if label.is_empty() => return bad("label must not be empty"),
            Look::Changed { rect } if rect.is_empty() => return bad("rect must not be empty"),
            _ => {}
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    Until,
    MaxHits,
    MaxMs,
    Stopped,
    Denied,
}

impl Ended {
    pub fn as_str(self) -> &'static str {
        match self {
            Ended::Until => "until",
            Ended::MaxHits => "max_hits",
            Ended::MaxMs => "max_ms",
            Ended::Stopped => "stopped",
            Ended::Denied => "denied",
        }
    }
}

/// Milliseconds, summarised. All zero when `count` is zero.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Summary {
    pub count: u32,
    pub p50: f64,
    pub p95: f64,
    pub max: f64,
}

impl Summary {
    pub fn of(samples: &[f64]) -> Summary {
        if samples.is_empty() {
            return Summary::default();
        }
        let mut v = samples.to_vec();
        v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let rank = |q: f64| v[((q * v.len() as f64).ceil() as usize).clamp(1, v.len()) - 1];
        Summary { count: v.len() as u32, p50: rank(0.5), p95: rank(0.95), max: v[v.len() - 1] }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReflexReport {
    pub hits: u32,
    pub ended: Ended,
    pub frame_to_post_ms: Summary,
}

/// What the loop tells the engine, so it can emit the frames.
#[derive(Debug, Clone, PartialEq)]
pub enum ReflexEvent {
    Proposed(ProposedAction),
    Decided(String, Decision),
    Done { action_id: String, ok: bool },
}

pub struct ReflexDeps<'a> {
    pub input: Arc<dyn Input>,
    pub ax: Arc<dyn AxCheck>,
    pub gate: &'a dyn SafetyGate,
    pub latch: Arc<ControlLatch>,
    pub stop: Arc<AtomicBool>,
    /// The session phase; anything but `running` ends the reflex.
    pub phase: Box<dyn Fn() -> RuntimePhase + 'a>,
    pub mode: SessionMode,
    pub on_event: Box<dyn FnMut(ReflexEvent) + 'a>,
}

/// A place the look matched: its centre in screen points and its size in px.
struct Sighting {
    at: Point,
    size_px: f64,
}

struct Tracked {
    at: Point,
    last_click: Instant,
    retries: u32,
    seen: bool,
}

pub struct Reflex {
    spec: ReflexSpec,
}

enum Flow {
    Go,
    End(Ended),
}

impl Reflex {
    pub fn new(spec: ReflexSpec) -> Result<Reflex, CuError> {
        spec.validate()?;
        Ok(Reflex { spec })
    }

    pub fn run(&self, frames: &FrameRx, d: &mut ReflexDeps) -> Result<ReflexReport, CuError> {
        let mut st = RunState {
            spec: &self.spec,
            app: d.ax.frontmost(),
            tracked: Vec::new(),
            hits: 0,
            posted: 0,
            timings: Vec::new(),
            prev: None,
            last_seen: None,
        };
        let wall_start = Instant::now();
        let mut clock_start: Option<Instant> = None;
        let element = matches!(self.spec.look, Look::Element { .. });
        let budget = Duration::from_millis(self.spec.max_ms);
        let mut next_poll = wall_start;

        let ended = loop {
            if let Flow::End(e) = check_stop(d) {
                break e;
            }
            let wall = wall_start.elapsed();
            if wall >= budget && clock_start.is_none() {
                break Ended::MaxMs;
            }
            let wait = if element {
                next_poll.saturating_duration_since(Instant::now())
            } else {
                Duration::from_millis(50)
            };
            let frame = match frames.recv_timeout(wait.min(budget.saturating_sub(wall).max(Duration::from_millis(1)))) {
                Ok(f) => Some(f),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) if element => {
                    std::thread::sleep(wait.min(AX_POLL));
                    None
                }
                Err(RecvTimeoutError::Disconnected) => break Ended::Stopped,
            };
            if element {
                if Instant::now() < next_poll {
                    continue;
                }
                next_poll = Instant::now() + AX_POLL;
                let now = Instant::now();
                if now.duration_since(wall_start) >= budget {
                    break Ended::MaxMs;
                }
                let sightings = st.look_element(d);
                match st.step(sightings, now, None, d)? {
                    Flow::End(e) => break e,
                    Flow::Go => {}
                }
                continue;
            }
            let Some(f) = frame else {
                if clock_start.is_none() && wall_start.elapsed() >= budget {
                    break Ended::MaxMs;
                }
                continue;
            };
            let start = *clock_start.get_or_insert(f.at);
            if f.at.saturating_duration_since(start) >= budget {
                break Ended::MaxMs;
            }
            let sightings = st.look_frame(&f);
            match st.step(sightings, f.at, Some(&f), d)? {
                Flow::End(e) => break e,
                Flow::Go => {}
            }
        };
        Ok(ReflexReport { hits: st.hits, ended, frame_to_post_ms: Summary::of(&st.timings) })
    }
}

fn check_stop(d: &ReflexDeps) -> Flow {
    if d.stop.load(Ordering::SeqCst) || !d.latch.armed() || (d.phase)() != RuntimePhase::Running {
        Flow::End(Ended::Stopped)
    } else {
        Flow::Go
    }
}

struct RunState<'a> {
    spec: &'a ReflexSpec,
    app: AppRef,
    tracked: Vec<Tracked>,
    hits: u32,
    posted: u32,
    timings: Vec<f64>,
    prev: Option<Vec<u8>>,
    last_seen: Option<Point>,
}

impl RunState<'_> {
    fn look_element(&self, d: &ReflexDeps) -> Vec<Sighting> {
        let Look::Element { label } = &self.spec.look else { return Vec::new() };
        let Ok(table) = d.ax.element_table(AxScope::Frontmost, AX_CAP) else { return Vec::new() };
        table
            .entries
            .iter()
            .filter(|e| &e.name == label)
            .filter(|e| self.spec.region.map_or(true, |r| r.contains(e.frame.center())))
            .map(|e| Sighting { at: e.frame.center(), size_px: e.frame.w.max(e.frame.h) })
            .collect()
    }

    fn look_frame(&mut self, f: &Frame) -> Vec<Sighting> {
        let w = f.px.w as usize;
        let h = f.px.h as usize;
        let buf = f.bgra.as_slice();
        if w == 0 || h == 0 || buf.len() < w * h * 4 {
            return Vec::new();
        }
        let space = Space::new(f.scale, f.origin);
        let area = match self.spec.region {
            Some(r) => clamp_px(space.rect_to_px(&r), w, h),
            None => (0, 0, w, h),
        };
        match &self.spec.look {
            Look::Color { rgb, tol, min_px } => blobs(buf, w, area, *rgb, *tol, *min_px)
                .into_iter()
                .map(|b| Sighting { at: space.px_to_point(b.0), size_px: b.1 })
                .collect(),
            Look::Changed { rect } => {
                let (x0, y0, x1, y1) = clamp_px(space.rect_to_px(rect), w, h);
                let mut cur = Vec::with_capacity((x1 - x0) * (y1 - y0) * 4);
                for y in y0..y1 {
                    cur.extend_from_slice(&buf[(y * w + x0) * 4..(y * w + x1) * 4]);
                }
                let changed = self.prev.as_ref().map_or(false, |p| p.len() == cur.len() && *p != cur);
                self.prev = Some(cur);
                if changed {
                    vec![Sighting { at: rect.center(), size_px: rect.w.max(rect.h) * f.scale }]
                } else {
                    Vec::new()
                }
            }
            Look::Element { .. } => Vec::new(),
        }
    }

    fn step(
        &mut self,
        sightings: Vec<Sighting>,
        now: Instant,
        frame: Option<&Frame>,
        d: &mut ReflexDeps,
    ) -> Result<Flow, CuError> {
        for t in &mut self.tracked {
            t.seen = false;
        }
        let mut fresh = Vec::new();
        for s in &sightings {
            let reach = s.size_px.max(8.0);
            let hit = self.tracked.iter_mut().find(|t| !t.seen && t.at.distance(s.at) <= reach);
            match hit {
                Some(t) => t.seen = true,
                None => fresh.push(s),
            }
        }
        self.tracked.retain(|t| t.seen);
        if let Some(s) = sightings.first() {
            self.last_seen = Some(s.at);
        }

        match self.spec.until {
            Until::Present => {
                if let Some(s) = sightings.first() {
                    return self.finish_once(Some(s.at), now, frame, d);
                }
            }
            Until::Gone => {
                if sightings.is_empty() {
                    let at = self.spec.region.map(|r| r.center()).or(self.last_seen);
                    return self.finish_once(at, now, frame, d);
                }
            }
            Until::Count => {
                for s in fresh {
                    if let Flow::End(e) = self.act(s.at, now, frame, d)? {
                        return Ok(Flow::End(e));
                    }
                    self.hits += 1;
                    self.tracked.push(Tracked {
                        at: s.at,
                        last_click: now,
                        retries: 0,
                        seen: true,
                    });
                    if self.hits >= self.spec.max_hits {
                        return Ok(Flow::End(Ended::MaxHits));
                    }
                }
                let due: Vec<usize> = (0..self.tracked.len())
                    .filter(|&i| {
                        let t = &self.tracked[i];
                        t.retries < MAX_RETRIES && now.saturating_duration_since(t.last_click) >= RETRY_AFTER
                    })
                    .collect();
                for i in due {
                    let at = self.tracked[i].at;
                    if let Flow::End(e) = self.act(at, now, frame, d)? {
                        return Ok(Flow::End(e));
                    }
                    self.tracked[i].retries += 1;
                    self.tracked[i].last_click = now;
                }
            }
        }
        Ok(Flow::Go)
    }

    fn finish_once(
        &mut self,
        at: Option<Point>,
        now: Instant,
        frame: Option<&Frame>,
        d: &mut ReflexDeps,
    ) -> Result<Flow, CuError> {
        if let (Some(p), true) = (at, self.spec.then != Then::None) {
            if let Flow::End(e) = self.act(p, now, frame, d)? {
                return Ok(Flow::End(e));
            }
        }
        self.hits += 1;
        Ok(Flow::End(Ended::Until))
    }

    /// One full action: propose, gate, post.
    fn act(&mut self, at: Point, _now: Instant, frame: Option<&Frame>, d: &mut ReflexDeps) -> Result<Flow, CuError> {
        if let Flow::End(e) = check_stop(d) {
            return Ok(Flow::End(e));
        }
        let (kind, count) = match self.spec.then {
            Then::Click => (ActionKind::Click, 1),
            Then::DoubleClick => (ActionKind::Click, 2),
            Then::Move => (ActionKind::Move, 0),
            Then::None => return Ok(Flow::Go),
        };
        let front = d.ax.frontmost();
        if front != self.app {
            // Floor rule `reflex-scope`: the app changed under the reflex.
            return Ok(Flow::End(Ended::Denied));
        }
        self.posted += 1;
        let action_id = format!("rf-{}", self.posted);
        let args = if kind == ActionKind::Click { json!({ "button": "left", "count": count }) } else { json!({}) };
        let num = |v: f64| Number::from_f64(v).unwrap_or_else(|| Number::from(0));
        let proposed = ProposedAction {
            action_id: action_id.clone(),
            call_id: format!("reflex-{}", action_id),
            kind,
            source: ActionSource::Reflex,
            args: args.clone(),
            target: Target {
                app: Some(self.app.clone()),
                point: Some(cu_protocol::ScreenPoint { x: num(at.x), y: num(at.y), space: "screen-points".into() }),
                element: None,
            },
            expected: None,
            provider_latency_ms: None,
        };
        (d.on_event)(ReflexEvent::Proposed(proposed.clone()));
        let ctx = GateContext { mode: d.mode, frontmost: front, ax: cu_protocol::AxCheck::Skipped };
        let decision = match d.gate.decide(&proposed, &ctx) {
            GateStep::Final(dec) => dec,
            // The judge is off for a reflex, so the answer is `on_unknown`,
            // and a reflex never takes an allow from it.
            GateStep::AskJudge(_, on_unknown) if on_unknown.verdict == Verdict::Allow => {
                Decision::deny(on_unknown.by, "reflex-no-judge", "a reflex action needs a decision, not an unknown")
            }
            GateStep::AskJudge(_, on_unknown) => on_unknown,
        };
        (d.on_event)(ReflexEvent::Decided(action_id.clone(), decision.clone()));
        if decision.verdict != Verdict::Allow {
            return Ok(Flow::End(Ended::Denied));
        }
        let resolved = ResolvedAction {
            action_id: action_id.clone(),
            kind,
            args,
            point: Some(at),
            app: Some(self.app.clone()),
        };
        match d.input.post(&resolved, &d.latch) {
            Ok(_) => {
                (d.on_event)(ReflexEvent::Done { action_id, ok: true });
                if let Some(f) = frame {
                    self.timings.push(Instant::now().saturating_duration_since(f.at).as_secs_f64() * 1000.0);
                }
                Ok(Flow::Go)
            }
            Err(e) => {
                (d.on_event)(ReflexEvent::Done { action_id, ok: false });
                if d.latch.armed() {
                    Err(e)
                } else {
                    Ok(Flow::End(Ended::Stopped))
                }
            }
        }
    }
}

/// A px rectangle clamped to the frame, as `(x0, y0, x1, y1)`.
fn clamp_px(r: Rect, w: usize, h: usize) -> (usize, usize, usize, usize) {
    let cl = |v: f64, max: usize| v.max(0.0).min(max as f64) as usize;
    let x0 = cl(r.x.floor(), w);
    let y0 = cl(r.y.floor(), h);
    let x1 = cl(r.right().ceil(), w).max(x0);
    let y1 = cl(r.bottom().ceil(), h).max(y0);
    (x0, y0, x1, y1)
}

/// Connected blobs (4-neighbour) of pixels within `tol` of `rgb` on every
/// channel, each with at least `min_px` pixels: `(centre px, longest side px)`.
fn blobs(buf: &[u8], w: usize, area: (usize, usize, usize, usize), rgb: [u8; 3], tol: u8, min_px: u32) -> Vec<(Point, f64)> {
    let (x0, y0, x1, y1) = area;
    if x1 <= x0 || y1 <= y0 {
        return Vec::new();
    }
    let aw = x1 - x0;
    let ah = y1 - y0;
    let near = |a: u8, b: u8| (a as i16 - b as i16).unsigned_abs() <= tol as u16;
    let matches = |x: usize, y: usize| {
        let i = ((y0 + y) * w + x0 + x) * 4;
        near(buf[i], rgb[2]) && near(buf[i + 1], rgb[1]) && near(buf[i + 2], rgb[0])
    };
    let mut seen = vec![false; aw * ah];
    let mut out = Vec::new();
    let mut stack = Vec::new();
    for sy in 0..ah {
        for sx in 0..aw {
            if seen[sy * aw + sx] || !matches(sx, sy) {
                continue;
            }
            seen[sy * aw + sx] = true;
            stack.push((sx, sy));
            let (mut n, mut minx, mut maxx, mut miny, mut maxy) = (0u32, sx, sx, sy, sy);
            while let Some((x, y)) = stack.pop() {
                n += 1;
                minx = minx.min(x);
                maxx = maxx.max(x);
                miny = miny.min(y);
                maxy = maxy.max(y);
                let mut push = |nx: usize, ny: usize| {
                    if !seen[ny * aw + nx] && matches(nx, ny) {
                        seen[ny * aw + nx] = true;
                        stack.push((nx, ny));
                    }
                };
                if x > 0 {
                    push(x - 1, y);
                }
                if x + 1 < aw {
                    push(x + 1, y);
                }
                if y > 0 {
                    push(x, y - 1);
                }
                if y + 1 < ah {
                    push(x, y + 1);
                }
            }
            if n >= min_px {
                let cx = x0 as f64 + (minx + maxx + 1) as f64 / 2.0;
                let cy = y0 as f64 + (miny + maxy + 1) as f64 / 2.0;
                out.push((Point::new(cx, cy), ((maxx - minx + 1).max(maxy - miny + 1)) as f64));
            }
        }
    }
    out
}

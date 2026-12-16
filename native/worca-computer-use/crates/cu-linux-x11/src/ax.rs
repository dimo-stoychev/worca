//! Accessibility through AT-SPI2 over the bus named by `WORCA_CU_A11Y_BUS`, and
//! the X11 window queries for `frontmost` and `app_windows`. Scoring, snapping and
//! the node cap are the platform-neutral ones in `cu-core`.

use crate::windows;
use cu_core::ax_score::{choose, Candidate, Choice};
use cu_core::geometry::{Point, Rect};
use cu_core::seams::{AxCheck, AxOutcome, AxScope, CuError, ElementEntry, ElementTable, StaleTarget};
use cu_protocol::{AppRef, ElementRef, ErrorKind, Frame};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::rust_connection::RustConnection;
use zbus::blocking::{Connection as Bus, ConnectionBuilder};
use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

pub const A11Y_BUS_ENV: &str = "WORCA_CU_A11Y_BUS";
const MAX_PARENT_WALK: usize = 5;
const NODE_CAP: usize = 6000;
const TABLE_KEEP: usize = 8;
const FRAME_TOLERANCE: f64 = 1.0;

const ROLE_PASSWORD_TEXT: u32 = 40;
/// check box, check menu item, combo box, menu item, text, push button, radio button,
/// radio menu item, slider, spin button, toggle button, entry, link, page tab.
const ACTIONABLE: &[u32] = &[7, 8, 11, 35, 37, 43, 44, 45, 51, 52, 61, 62, 79, 88];
/// alert, dialog, menu, popup menu.
const OVERLAY_ROLES: &[u32] = &[2, 16, 33, 41];

/// The AT-SPI role as the protocol's role string.
pub fn role_name(role: u32) -> &'static str {
    match role {
        2 => "alert",
        7 => "check box",
        8 => "check menu item",
        11 => "combo box",
        16 => "dialog",
        23 => "frame",
        29 => "label",
        33 => "menu",
        35 => "menu item",
        37 => "page tab",
        39 => "panel",
        40 => "password text",
        41 => "popup menu",
        43 => "push button",
        44 => "radio button",
        45 => "radio menu item",
        51 => "slider",
        52 => "spin button",
        61 => "text",
        62 => "toggle button",
        69 => "window",
        79 => "entry",
        82 => "document frame",
        83 => "heading",
        88 => "link",
        _ => "unknown",
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub role: u32,
    pub name: String,
    pub frame: Rect,
    pub in_overlay: bool,
}

fn rank(n: &Node) -> u8 {
    match (n.in_overlay, ACTIONABLE.contains(&n.role)) {
        (true, _) => 0,
        (_, true) => 1,
        _ => 3,
    }
}

/// Overlay content first, then actionable, then the rest, each top to bottom, left to right.
pub fn order(mut nodes: Vec<Node>) -> Vec<Node> {
    nodes.sort_by(|a, b| {
        rank(a)
            .cmp(&rank(b))
            .then(((a.frame.y / 8.0) as i64).cmp(&((b.frame.y / 8.0) as i64)))
            .then(a.frame.x.partial_cmp(&b.frame.x).unwrap_or(std::cmp::Ordering::Equal))
    });
    nodes
}

type Ref = (String, OwnedObjectPath);

const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";
const COMPONENT: &str = "org.a11y.atspi.Component";

struct Atspi {
    bus: Bus,
}

fn value_ref(v: &Value) -> Option<Ref> {
    match v {
        Value::Value(inner) => value_ref(inner),
        Value::Structure(s) => match s.fields() {
            [Value::Str(name), Value::ObjectPath(path)] => Some((name.to_string(), OwnedObjectPath::from(path.clone()))),
            _ => None,
        },
        _ => None,
    }
}

impl Atspi {
    fn connect(addr: &str) -> Result<Atspi, CuError> {
        let bus = ConnectionBuilder::address(addr)
            .and_then(|b| b.build())
            .map_err(|e| CuError::new(ErrorKind::Input, format!("cannot reach the accessibility bus: {e}")))?;
        Ok(Atspi { bus })
    }

    fn root() -> Ref {
        ("org.a11y.atspi.Registry".into(), OwnedObjectPath::try_from("/org/a11y/atspi/accessible/root").expect("a valid path"))
    }

    fn call<B>(&self, r: &Ref, iface: &'static str, method: &'static str, body: &B) -> Option<zbus::Message>
    where
        B: serde::ser::Serialize + zbus::zvariant::DynamicType,
    {
        self.bus.call_method(Some(r.0.as_str()), r.1.as_str(), Some(iface), method, body).ok()
    }

    fn children(&self, r: &Ref) -> Vec<Ref> {
        self.call(r, ACCESSIBLE, "GetChildren", &())
            .and_then(|m| m.body().deserialize::<Vec<(String, OwnedObjectPath)>>().ok())
            .unwrap_or_default()
    }

    fn role(&self, r: &Ref) -> u32 {
        self.call(r, ACCESSIBLE, "GetRole", &()).and_then(|m| m.body().deserialize::<u32>().ok()).unwrap_or(0)
    }

    fn property(&self, r: &Ref, name: &'static str) -> Option<OwnedValue> {
        self.call(r, "org.freedesktop.DBus.Properties", "Get", &(ACCESSIBLE, name)).and_then(|m| m.body().deserialize::<OwnedValue>().ok())
    }

    fn name(&self, r: &Ref) -> String {
        self.property(r, "Name").and_then(|v| String::try_from(v).ok()).unwrap_or_default()
    }

    fn parent(&self, r: &Ref) -> Option<Ref> {
        let v = self.property(r, "Parent")?;
        value_ref(&v).filter(|p| p.1.as_str() != "/org/a11y/atspi/null")
    }

    fn extents(&self, r: &Ref) -> Option<Rect> {
        let (x, y, w, h) = self.call(r, COMPONENT, "GetExtents", &(0u32,)).and_then(|m| m.body().deserialize::<(i32, i32, i32, i32)>().ok())?;
        Some(Rect::new(x as f64, y as f64, w as f64, h as f64))
    }

    fn at_point(&self, r: &Ref, p: Point) -> Option<Ref> {
        let (name, path) = self.call(r, COMPONENT, "GetAccessibleAtPoint", &(p.x as i32, p.y as i32, 0u32)).and_then(|m| m.body().deserialize::<(String, OwnedObjectPath)>().ok())?;
        (path.as_str() != "/org/a11y/atspi/null" && !name.is_empty()).then_some((name, path))
    }

    fn pid_of(&self, bus_name: &str) -> Option<u32> {
        self.bus
            .call_method(Some("org.freedesktop.DBus"), "/org/freedesktop/DBus", Some("org.freedesktop.DBus"), "GetConnectionUnixProcessID", &(bus_name,))
            .ok()
            .and_then(|m| m.body().deserialize::<u32>().ok())
    }

    /// The application root whose process is `pid`.
    fn app_for_pid(&self, pid: u32) -> Option<Ref> {
        self.children(&Self::root()).into_iter().find(|a| self.pid_of(&a.0) == Some(pid))
    }

    /// Visible nodes under `root`, breadth first, at most `cap`, until `deadline`.
    fn walk(&self, root: &Ref, cap: usize, deadline: Option<Instant>) -> Vec<Node> {
        let mut out = Vec::new();
        let mut stack = vec![(root.clone(), false)];
        let mut seen = 0;
        while let Some((el, in_overlay)) = stack.pop() {
            seen += 1;
            if seen > cap || deadline.map_or(false, |d| Instant::now() >= d) {
                break;
            }
            let role = self.role(&el);
            let overlay = in_overlay || OVERLAY_ROLES.contains(&role);
            if let Some(frame) = self.extents(&el).filter(|f| !f.is_empty()) {
                out.push(Node { role, name: self.name(&el), frame, in_overlay: overlay });
            }
            for c in self.children(&el) {
                stack.push((c, overlay));
            }
        }
        out
    }

    fn walk_secure(&self, root: &Ref) -> Vec<Rect> {
        let mut out = Vec::new();
        let mut stack = vec![root.clone()];
        let mut seen = 0;
        while let Some(el) = stack.pop() {
            seen += 1;
            if seen > NODE_CAP {
                break;
            }
            if self.role(&el) == ROLE_PASSWORD_TEXT {
                if let Some(f) = self.extents(&el) {
                    out.push(f);
                }
            }
            stack.extend(self.children(&el));
        }
        out
    }
}

/// True when the accessibility root answers on `addr`.
pub fn root_reachable(addr: &str) -> bool {
    Atspi::connect(addr).map_or(false, |a| a.call(&Atspi::root(), ACCESSIBLE, "GetChildren", &()).is_some())
}

fn num(v: f64) -> serde_json::Number {
    serde_json::Number::from_f64(v).unwrap_or_else(|| 0.into())
}

fn node_ref(n: &Node) -> ElementRef {
    ElementRef {
        role: role_name(n.role).to_string(),
        name: n.name.clone(),
        frame: Frame { x: num(n.frame.x), y: num(n.frame.y), w: num(n.frame.w), h: num(n.frame.h) },
    }
}

pub struct LinuxAx {
    atspi: Atspi,
    x: RustConnection,
    root: u32,
    tables: Mutex<Vec<Vec<ElementEntry>>>,
    secure: Mutex<(Instant, Vec<Rect>)>,
    last_pid: Mutex<Option<u32>>,
    focused_secure: Arc<Mutex<Option<bool>>>,
}

impl LinuxAx {
    /// Connects to `display` and to the bus in `WORCA_CU_A11Y_BUS`.
    pub fn new(display: &str) -> Result<Self, CuError> {
        let addr = std::env::var(A11Y_BUS_ENV).map_err(|_| CuError::new(ErrorKind::Input, format!("{A11Y_BUS_ENV} is not set")))?;
        let (x, n) = windows::connect(display)?;
        let root = x.setup().roots[n].root;
        let focused_secure = Arc::new(Mutex::new(None));
        spawn_focus_watch(addr.clone(), focused_secure.clone());
        Ok(LinuxAx {
            atspi: Atspi::connect(&addr)?,
            x,
            root,
            tables: Mutex::new(Vec::new()),
            secure: Mutex::new((Instant::now() - Duration::from_secs(60), Vec::new())),
            last_pid: Mutex::new(None),
            focused_secure,
        })
    }

    fn target_pid(&self, scope: &AxScope) -> Option<u32> {
        let win = match scope {
            AxScope::App(a) => windows::windows_of(&self.x, self.root, a).first().map(|w| w.0),
            _ => windows::frontmost(&self.x, self.root).0,
        }?;
        windows::wm_pid(&self.x, win)
    }

    fn app_root(&self, scope: &AxScope) -> Option<Ref> {
        self.atspi.app_for_pid(self.target_pid(scope)?)
    }

    /// The window of `app` that contains `p`, or the first.
    fn window_at(&self, app: &Ref, p: Point) -> Option<Ref> {
        let wins = self.atspi.children(app);
        wins.iter().find(|w| self.atspi.extents(w).map_or(false, |r| r.contains(p))).cloned().or_else(|| wins.into_iter().next())
    }
}

fn spawn_focus_watch(addr: String, out: Arc<Mutex<Option<bool>>>) {
    std::thread::spawn(move || {
        let Ok(atspi) = Atspi::connect(&addr) else { return };
        let reg: Ref = ("org.a11y.atspi.Registry".into(), OwnedObjectPath::try_from("/org/a11y/atspi/registry").expect("a valid path"));
        let _ = atspi.call(&reg, "org.a11y.atspi.Registry", "RegisterEvent", &("object:state-changed:focused",));
        let Ok(rule) = zbus::MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .interface("org.a11y.atspi.Event.Object")
            .and_then(|b| b.member("StateChanged"))
            .map(|b| b.build())
        else {
            return;
        };
        let Ok(iter) = zbus::blocking::MessageIterator::for_match_rule(rule, &atspi.bus, None) else { return };
        for msg in iter.flatten() {
            let header = msg.header();
            let (Some(sender), Some(path)) = (header.sender(), header.path()) else { continue };
            let Ok((kind, gained, ..)) = msg.body().deserialize::<(String, i32, i32, OwnedValue, HashMap<String, OwnedValue>)>() else { continue };
            if kind == "focused" && gained == 1 {
                let r: Ref = (sender.to_string(), OwnedObjectPath::from(path.clone()));
                *out.lock().unwrap_or_else(|e| e.into_inner()) = Some(atspi.role(&r) == ROLE_PASSWORD_TEXT);
            }
        }
    });
}

impl AxCheck for LinuxAx {
    fn element_table(&self, scope: AxScope, cap: usize) -> Result<ElementTable, CuError> {
        let app = self.app_root(&scope).ok_or_else(|| CuError::new(ErrorKind::Input, "No accessibility tree for the app."))?;
        *self.last_pid.lock().unwrap_or_else(|e| e.into_inner()) = self.atspi.pid_of(&app.0);
        let entries: Vec<ElementEntry> = order(self.atspi.walk(&app, NODE_CAP, None))
            .into_iter()
            .take(cap.min(150))
            .enumerate()
            .map(|(i, n)| ElementEntry { id: i as u32 + 1, role: role_name(n.role).to_string(), name: n.name, frame: n.frame })
            .collect();
        let mut t = self.tables.lock().unwrap_or_else(|e| e.into_inner());
        t.push(entries.clone());
        if t.len() > TABLE_KEEP {
            t.remove(0);
        }
        Ok(ElementTable { entries })
    }

    fn check(&self, p: Point, expected: Option<&str>, scope: AxScope, budget: Duration) -> AxOutcome {
        let deadline = Instant::now() + budget;
        let Some(app) = self.app_root(&scope) else { return AxOutcome::Unavailable };
        let Some(win) = self.window_at(&app, p) else { return AxOutcome::Unavailable };
        let Some(mut el) = self.atspi.at_point(&win, p) else { return AxOutcome::Unavailable };
        for _ in 0..MAX_PARENT_WALK {
            if ACTIONABLE.contains(&self.atspi.role(&el)) {
                break;
            }
            match self.atspi.parent(&el) {
                Some(parent) => el = parent,
                None => break,
            }
        }
        let hit = self.atspi.extents(&el).map(|f| Node { role: self.atspi.role(&el), name: self.atspi.name(&el), frame: f, in_overlay: false });
        let Some(expected) = expected else {
            return hit.map_or(AxOutcome::Unavailable, |n| AxOutcome::Match { el: node_ref(&n) });
        };
        let mut nodes = self.atspi.children(&app).iter().flat_map(|w| self.atspi.walk(w, NODE_CAP, Some(deadline))).collect::<Vec<_>>();
        nodes.extend(hit);
        if Instant::now() >= deadline || nodes.is_empty() {
            return AxOutcome::Unavailable;
        }
        let cands: Vec<Candidate> = nodes.iter().map(|n| Candidate { label: n.name.clone(), frame: n.frame }).collect();
        match choose(p, expected, &cands) {
            Choice::Match(i) => AxOutcome::Match { el: node_ref(&nodes[i]) },
            Choice::Snapped(i) => AxOutcome::Snapped { point: nodes[i].frame.center(), el: node_ref(&nodes[i]) },
            Choice::Mismatch(i) => AxOutcome::Mismatch { found: i.map(|i| nodes[i].name.clone()).filter(|s| !s.is_empty()) },
        }
    }

    fn recheck(&self, e: &ElementRef) -> Result<(), StaleTarget> {
        let want = |n: &serde_json::Number| n.as_f64().unwrap_or(f64::NAN);
        let r = Rect::new(want(&e.frame.x), want(&e.frame.y), want(&e.frame.w), want(&e.frame.h));
        let pid = (*self.last_pid.lock().unwrap_or_else(|e| e.into_inner())).ok_or(StaleTarget)?;
        let app = self.atspi.app_for_pid(pid).ok_or(StaleTarget)?;
        let c = r.center();
        let win = self.window_at(&app, c).ok_or(StaleTarget)?;
        let el = self.atspi.at_point(&win, c).ok_or(StaleTarget)?;
        let f = self.atspi.extents(&el).ok_or(StaleTarget)?;
        let same = role_name(self.atspi.role(&el)) == e.role
            && self.atspi.name(&el) == e.name
            && (f.x - r.x).abs() <= FRAME_TOLERANCE
            && (f.y - r.y).abs() <= FRAME_TOLERANCE
            && (f.w - r.w).abs() <= FRAME_TOLERANCE
            && (f.h - r.h).abs() <= FRAME_TOLERANCE;
        if same {
            Ok(())
        } else {
            Err(StaleTarget)
        }
    }

    fn secure_fields(&self, scope: AxScope) -> Vec<Rect> {
        {
            let s = self.secure.lock().unwrap_or_else(|e| e.into_inner());
            if s.0.elapsed() < Duration::from_secs(1) {
                return s.1.clone();
            }
        }
        let rects = self.app_root(&scope).map(|app| self.atspi.walk_secure(&app)).unwrap_or_default();
        *self.secure.lock().unwrap_or_else(|e| e.into_inner()) = (Instant::now(), rects.clone());
        rects
    }

    fn focused_is_secure(&self) -> Option<bool> {
        *self.focused_secure.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn frontmost(&self) -> AppRef {
        windows::frontmost(&self.x, self.root).1
    }

    fn app_windows(&self, app: &AppRef) -> Vec<Rect> {
        windows::windows_of(&self.x, self.root, app).into_iter().map(|w| w.1).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(role: u32, y: f64, overlay: bool) -> Node {
        Node { role, name: String::new(), frame: Rect::new(0.0, y, 10.0, 10.0), in_overlay: overlay }
    }

    #[test]
    fn overlay_then_actionable_then_rest() {
        let ordered = order(vec![n(29, 0.0, false), n(43, 50.0, false), n(43, 80.0, true)]);
        assert_eq!(ordered.iter().map(|x| x.role).collect::<Vec<_>>(), [43, 43, 29]);
        assert!(ordered[0].in_overlay);
    }

    #[test]
    fn password_text_is_the_secure_role() {
        assert_eq!(role_name(ROLE_PASSWORD_TEXT), "password text");
        assert!(!ACTIONABLE.contains(&ROLE_PASSWORD_TEXT));
    }
}

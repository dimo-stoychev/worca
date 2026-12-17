//! Accessibility click check, element table and secure fields (macOS).
//! Scoring and snapping live in `cu_core::ax_score`; this file reads the AX tree.
//! Secure field values are never read: only roles, subroles and frames.

#![cfg(target_os = "macos")]

use cu_core::ax_score::{choose, Candidate, Choice};
use cu_core::geometry::{Point, Rect};
use cu_core::seams::{
    AxCheck, AxOutcome, AxScope, CuError, ElementEntry, ElementTable, StaleTarget,
};
use crate::input::{classify_app_query, AppQuery};
use cu_protocol::{AppRef, ElementRef, ErrorKind, Frame};
use std::ffi::{c_void, CStr, CString};
use std::os::raw::c_char;
use std::sync::Mutex;
use std::time::{Duration, Instant};

type CFTypeRef = *const c_void;
type AXElement = *const c_void;

const MAX_PARENT_WALK: usize = 5;
const NODE_CAP: usize = 6000;
const TABLE_KEEP: usize = 8;
const FRAME_TOLERANCE: f64 = 1.0;
const AX_VALUE_CGPOINT: i32 = 1;
const AX_VALUE_CGSIZE: i32 = 2;
const UTF8: u32 = 0x0800_0100;

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct CGPoint {
    x: f64,
    y: f64,
}
#[repr(C)]
#[derive(Default, Clone, Copy)]
struct CGSize {
    w: f64,
    h: f64,
}

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXUIElementCreateApplication(pid: i32) -> AXElement;
    fn AXUIElementCreateSystemWide() -> AXElement;
    fn AXUIElementCopyElementAtPosition(app: AXElement, x: f32, y: f32, out: *mut AXElement) -> i32;
    fn AXUIElementCopyAttributeValue(el: AXElement, attr: CFTypeRef, out: *mut CFTypeRef) -> i32;
    fn AXUIElementGetPid(el: AXElement, pid: *mut i32) -> i32;
    fn AXValueGetValue(v: CFTypeRef, kind: i32, out: *mut c_void) -> bool;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFStringCreateWithCString(alloc: CFTypeRef, s: *const c_char, enc: u32) -> CFTypeRef;
    fn CFStringGetCString(s: CFTypeRef, buf: *mut c_char, len: isize, enc: u32) -> bool;
    fn CFStringGetTypeID() -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFGetTypeID(v: CFTypeRef) -> usize;
    fn CFArrayGetCount(a: CFTypeRef) -> isize;
    fn CFArrayGetValueAtIndex(a: CFTypeRef, i: isize) -> CFTypeRef;
    fn CFRetain(v: CFTypeRef) -> CFTypeRef;
    fn CFRelease(v: CFTypeRef);
}

/// An owned CF reference, released on drop.
struct Cf(CFTypeRef);
impl Cf {
    fn new(p: CFTypeRef) -> Option<Cf> {
        if p.is_null() { None } else { Some(Cf(p)) }
    }
    fn retained(p: CFTypeRef) -> Cf {
        Cf(unsafe { CFRetain(p) })
    }
}
impl Drop for Cf {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}

fn cfstr(s: &str) -> Option<Cf> {
    let c = CString::new(s).ok()?;
    Cf::new(unsafe { CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), UTF8) })
}

fn attr(el: &Cf, name: &str) -> Option<Cf> {
    let key = cfstr(name)?;
    let mut out: CFTypeRef = std::ptr::null();
    let rc = unsafe { AXUIElementCopyAttributeValue(el.0, key.0, &mut out) };
    if rc != 0 { None } else { Cf::new(out) }
}

fn as_string(v: &Cf) -> Option<String> {
    unsafe {
        if CFGetTypeID(v.0) != CFStringGetTypeID() {
            return None;
        }
        let mut buf = vec![0 as c_char; 1024];
        if !CFStringGetCString(v.0, buf.as_mut_ptr(), buf.len() as isize, UTF8) {
            return None;
        }
        Some(CStr::from_ptr(buf.as_ptr()).to_string_lossy().into_owned())
    }
}

fn str_attr(el: &Cf, name: &str) -> Option<String> {
    attr(el, name).and_then(|v| as_string(&v))
}

fn children(el: &Cf, name: &str) -> Vec<Cf> {
    let Some(arr) = attr(el, name) else { return vec![] };
    unsafe {
        if CFGetTypeID(arr.0) != CFArrayGetTypeID() {
            return vec![];
        }
        (0..CFArrayGetCount(arr.0)).map(|i| Cf::retained(CFArrayGetValueAtIndex(arr.0, i))).collect()
    }
}

fn frame_of(el: &Cf) -> Option<Rect> {
    let pos = attr(el, "AXPosition")?;
    let size = attr(el, "AXSize")?;
    let (mut p, mut s) = (CGPoint::default(), CGSize::default());
    unsafe {
        if !AXValueGetValue(pos.0, AX_VALUE_CGPOINT, &mut p as *mut _ as *mut c_void)
            || !AXValueGetValue(size.0, AX_VALUE_CGSIZE, &mut s as *mut _ as *mut c_void)
        {
            return None;
        }
    }
    Some(Rect::new(p.x, p.y, s.w, s.h))
}

/// Label: title, then description, then (non-secure) help; never the value.
fn label_of(el: &Cf) -> String {
    ["AXTitle", "AXDescription", "AXHelp"]
        .iter()
        .filter_map(|a| str_attr(el, a))
        .find(|s| !s.trim().is_empty())
        .unwrap_or_default()
}

fn is_secure(el: &Cf) -> bool {
    str_attr(el, "AXRole").as_deref() == Some("AXSecureTextField")
        || str_attr(el, "AXSubrole").as_deref() == Some("AXSecureTextField")
}

const ACTIONABLE: &[&str] = &[
    "AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXMenuItem",
    "AXMenuBarItem", "AXLink", "AXTextField", "AXTextArea", "AXComboBox", "AXSlider", "AXTab",
    "AXRow", "AXCell", "AXDisclosureTriangle", "AXSecureTextField", "AXSegmentedControl",
];
const OVERLAY_ROLES: &[&str] = &["AXMenu", "AXPopover", "AXSheet", "AXDialog"];

fn pid_of(el: &Cf) -> i32 {
    let mut pid = 0;
    unsafe { AXUIElementGetPid(el.0, &mut pid) };
    pid
}

#[derive(Clone)]
struct Node {
    role: String,
    name: String,
    frame: Rect,
    enabled: bool,
    in_overlay: bool,
}

fn walk(root: &Cf, cap: usize, deadline: Option<Instant>) -> Vec<Node> {
    let mut out = Vec::new();
    let mut stack = vec![(Cf::retained(root.0), false)];
    let mut seen = 0;
    while let Some((el, in_overlay)) = stack.pop() {
        seen += 1;
        if seen > cap || deadline.map_or(false, |d| Instant::now() >= d) {
            break;
        }
        let role = str_attr(&el, "AXRole").unwrap_or_default();
        let overlay = in_overlay || OVERLAY_ROLES.contains(&role.as_str());
        if let Some(frame) = frame_of(&el) {
            if !frame.is_empty() {
                let enabled = str_attr(&el, "AXEnabled").map_or(true, |s| s != "0");
                out.push(Node { role: role.clone(), name: label_of(&el), frame, enabled, in_overlay: overlay });
            }
        }
        for c in children(&el, "AXChildren") {
            stack.push((c, overlay));
        }
    }
    out
}

fn rank(n: &Node) -> u8 {
    let actionable = ACTIONABLE.contains(&n.role.as_str());
    match (n.in_overlay, actionable, n.enabled) {
        (true, _, _) => 0,
        (_, true, true) => 1,
        (_, true, false) => 2,
        _ => 3,
    }
}

fn order(mut nodes: Vec<Node>) -> Vec<Node> {
    nodes.sort_by(|a, b| {
        rank(a)
            .cmp(&rank(b))
            .then(((a.frame.y / 8.0) as i64).cmp(&((b.frame.y / 8.0) as i64)))
            .then(a.frame.x.partial_cmp(&b.frame.x).unwrap_or(std::cmp::Ordering::Equal))
    });
    nodes
}

fn num(v: f64) -> serde_json::Number {
    serde_json::Number::from_f64(v).unwrap_or_else(|| 0.into())
}

pub struct MacAx {
    tables: Mutex<Vec<Vec<ElementEntry>>>,
    secure: Mutex<(Instant, Vec<Rect>)>,
    last_pid: Mutex<Option<i32>>,
}

impl Default for MacAx {
    fn default() -> Self {
        MacAx::new()
    }
}

impl MacAx {
    pub fn new() -> Self {
        MacAx {
            tables: Mutex::new(Vec::new()),
            secure: Mutex::new((Instant::now() - Duration::from_secs(60), Vec::new())),
            last_pid: Mutex::new(None),
        }
    }

    fn app_element(&self, scope: &AxScope) -> Option<Cf> {
        match scope {
            AxScope::App(a) => a.id.parse::<i32>().ok().and_then(|p| Cf::new(unsafe { AXUIElementCreateApplication(p) })),
            _ => {
                let sys = Cf::new(unsafe { AXUIElementCreateSystemWide() })?;
                attr(&sys, "AXFocusedApplication")
            }
        }
    }

    fn windows(app: &Cf) -> Vec<Cf> {
        children(app, "AXWindows")
    }
}

/// Runs a tool without a shell and returns its trimmed stdout when it succeeded.
fn run_out(program: &str, args: &[&str]) -> Option<String> {
    let o = std::process::Command::new(program).args(args).output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

/// `{id, name}` of the bundle at `path`, from its Info.plist.
fn bundle_at(path: &str) -> Option<AppRef> {
    let plist = format!("{path}/Contents/Info.plist");
    let key = |k: &str| run_out("/usr/bin/plutil", &["-extract", k, "raw", "-o", "-", &plist]).filter(|v| !v.is_empty());
    let id = key("CFBundleIdentifier")?;
    let stem = std::path::Path::new(path).file_stem().map(|s| s.to_string_lossy().to_string());
    let name = stem.or_else(|| key("CFBundleDisplayName")).or_else(|| key("CFBundleName"))?;
    Some(AppRef { id, name })
}

fn first_match(query: &str) -> Option<String> {
    run_out("/usr/bin/mdfind", &[query])?.lines().find(|l| l.ends_with(".app")).map(str::to_string)
}

fn find_by_name(name: &str) -> Option<AppRef> {
    let home = std::env::var("HOME").unwrap_or_default();
    let dirs = [
        "/Applications".to_string(),
        "/System/Applications".to_string(),
        "/Applications/Utilities".to_string(),
        "/System/Applications/Utilities".to_string(),
        "/System/Library/CoreServices/Applications".to_string(),
        format!("{home}/Applications"),
    ];
    let want = format!("{name}.app");
    for d in dirs {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().eq_ignore_ascii_case(&want) {
                if let Some(a) = bundle_at(&e.path().to_string_lossy()) {
                    return Some(a);
                }
            }
        }
    }
    let q = format!("kMDItemContentType == 'com.apple.application-bundle' && kMDItemDisplayName == '{name}'c");
    first_match(&q).and_then(|p| bundle_at(&p))
}

fn resolve(query: &str) -> Option<AppRef> {
    match classify_app_query(query)? {
        AppQuery::Path(p) => bundle_at(&p),
        AppQuery::BundleId(id) => first_match(&format!("kMDItemCFBundleIdentifier == '{id}'"))
            .and_then(|p| bundle_at(&p))
            .or_else(|| find_by_name(&id)),
        AppQuery::Name(n) => find_by_name(&n),
    }
}

impl AxCheck for MacAx {
    fn resolve_app(&self, query: &str) -> Result<AppRef, CuError> {
        resolve(query).ok_or_else(|| CuError::new(ErrorKind::Input, format!("no app named \"{}\"", query.trim())))
    }

    fn element_table(&self, scope: AxScope, cap: usize) -> Result<ElementTable, CuError> {
        let app = self.app_element(&scope).ok_or_else(|| CuError::new(ErrorKind::Input, "No accessibility tree for the app."))?;
        *self.last_pid.lock().unwrap() = Some(pid_of(&app));
        let nodes = order(walk(&app, NODE_CAP, None));
        let entries: Vec<ElementEntry> = nodes
            .into_iter()
            .take(cap.min(150))
            .enumerate()
            .map(|(i, n)| ElementEntry { id: i as u32 + 1, role: n.role, name: n.name, frame: n.frame })
            .collect();
        let mut t = self.tables.lock().unwrap();
        t.push(entries.clone());
        if t.len() > TABLE_KEEP {
            t.remove(0);
        }
        Ok(ElementTable { entries })
    }

    fn check(&self, p: Point, expected: Option<&str>, scope: AxScope, budget: Duration) -> AxOutcome {
        let deadline = Instant::now() + budget;
        let Some(app) = self.app_element(&scope) else { return AxOutcome::Unavailable };
        let mut hit: AXElement = std::ptr::null();
        let rc = unsafe { AXUIElementCopyElementAtPosition(app.0, p.x as f32, p.y as f32, &mut hit) };
        let Some(mut el) = (if rc == 0 { Cf::new(hit) } else { None }) else { return AxOutcome::Unavailable };
        for _ in 0..MAX_PARENT_WALK {
            let role = str_attr(&el, "AXRole").unwrap_or_default();
            if ACTIONABLE.contains(&role.as_str()) {
                break;
            }
            match attr(&el, "AXParent") {
                Some(parent) => el = parent,
                None => break,
            }
        }
        let Some(expected) = expected else {
            return element_ref(&el).map_or(AxOutcome::Unavailable, |e| AxOutcome::Match { el: e });
        };
        let nodes: Vec<Node> = {
            let mut v = Self::windows(&app).iter().flat_map(|w| walk(w, NODE_CAP, Some(deadline))).collect::<Vec<_>>();
            if let (Some(f), Some(r)) = (frame_of(&el), str_attr(&el, "AXRole")) {
                v.push(Node { role: r, name: label_of(&el), frame: f, enabled: true, in_overlay: false });
            }
            v
        };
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
        let pid = (*self.last_pid.lock().unwrap()).ok_or(StaleTarget)?;
        let app = Cf::new(unsafe { AXUIElementCreateApplication(pid) }).ok_or(StaleTarget)?;
        let c = r.center();
        let mut hit: AXElement = std::ptr::null();
        if unsafe { AXUIElementCopyElementAtPosition(app.0, c.x as f32, c.y as f32, &mut hit) } != 0 {
            return Err(StaleTarget);
        }
        let el = Cf::new(hit).ok_or(StaleTarget)?;
        let f = frame_of(&el).ok_or(StaleTarget)?;
        let same = pid_of(&el) == pid
            && str_attr(&el, "AXRole").as_deref() == Some(e.role.as_str())
            && label_of(&el) == e.name
            && (f.x - r.x).abs() <= FRAME_TOLERANCE
            && (f.y - r.y).abs() <= FRAME_TOLERANCE
            && (f.w - r.w).abs() <= FRAME_TOLERANCE
            && (f.h - r.h).abs() <= FRAME_TOLERANCE;
        if same { Ok(()) } else { Err(StaleTarget) }
    }

    fn secure_fields(&self, scope: AxScope) -> Vec<Rect> {
        {
            let s = self.secure.lock().unwrap();
            if s.0.elapsed() < Duration::from_secs(1) {
                return s.1.clone();
            }
        }
        let rects = self
            .app_element(&scope)
            .map(|app| {
                let mut out = Vec::new();
                for w in Self::windows(&app) {
                    let mut stack = vec![w];
                    let mut seen = 0;
                    while let Some(el) = stack.pop() {
                        seen += 1;
                        if seen > NODE_CAP {
                            break;
                        }
                        if is_secure(&el) {
                            if let Some(f) = frame_of(&el) {
                                out.push(f);
                            }
                        }
                        stack.extend(children(&el, "AXChildren"));
                    }
                }
                out
            })
            .unwrap_or_default();
        *self.secure.lock().unwrap() = (Instant::now(), rects.clone());
        rects
    }

    fn focused_is_secure(&self) -> Option<bool> {
        let app = self.app_element(&AxScope::Frontmost)?;
        let mut el = attr(&app, "AXFocusedUIElement")?;
        for _ in 0..=MAX_PARENT_WALK {
            if is_secure(&el) {
                return Some(true);
            }
            match attr(&el, "AXParent") {
                Some(p) => el = p,
                None => break,
            }
        }
        Some(false)
    }

    fn frontmost(&self) -> AppRef {
        let app = self.app_element(&AxScope::Frontmost);
        let pid = app.as_ref().map(pid_of).unwrap_or(0);
        let name = app.as_ref().and_then(|a| str_attr(a, "AXTitle")).unwrap_or_default();
        AppRef { id: pid.to_string(), name }
    }

    fn app_windows(&self, app: &AppRef) -> Vec<Rect> {
        self.app_element(&AxScope::App(app.clone()))
            .map(|a| Self::windows(&a).iter().filter_map(frame_of).collect())
            .unwrap_or_default()
    }
}

fn node_ref(n: &Node) -> ElementRef {
    ElementRef {
        role: n.role.clone(),
        name: n.name.clone(),
        frame: Frame { x: num(n.frame.x), y: num(n.frame.y), w: num(n.frame.w), h: num(n.frame.h) },
    }
}

fn element_ref(el: &Cf) -> Option<ElementRef> {
    let f = frame_of(el)?;
    Some(ElementRef {
        role: str_attr(el, "AXRole").unwrap_or_default(),
        name: label_of(el),
        frame: Frame { x: num(f.x), y: num(f.y), w: num(f.w), h: num(f.h) },
    })
}

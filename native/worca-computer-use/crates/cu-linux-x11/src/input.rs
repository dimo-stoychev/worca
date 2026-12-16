//! Input through XTest `FakeInput`. Keys go through the server keymap; a character
//! with no keycode is typed through a spare keycode that is remapped for the
//! keystroke and restored. The `ControlLatch` is checked before every fake event,
//! and a held-state table lets `release_all` leave nothing down.

use crate::keys::{char_keysym, modifier_keysym, named_keysym, KeyMap, KeyPlan, XK_SHIFT_L};
use crate::windows::{self, APPS_JSON};
use cu_core::geometry::Point;
use cu_core::latch::ControlLatch;
use cu_core::seams::{CuError, Input, PostReport, ResolvedAction};
use cu_macos::input::{chunk_graphemes, parse_combo, ComboKey};
use cu_protocol::{ActionKind, ErrorKind};
use std::collections::BTreeMap;
use std::collections::HashSet;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::thread::sleep;
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{ConnectionExt as _, Window};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

const KEY_PRESS: u8 = 2;
const KEY_RELEASE: u8 = 3;
const BUTTON_PRESS: u8 = 4;
const BUTTON_RELEASE: u8 = 5;
const MOTION_NOTIFY: u8 = 6;

fn err(m: impl Into<String>) -> CuError {
    CuError::new(ErrorKind::Input, m)
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Held {
    Key(u8),
    Button(u8),
}

pub struct X11Input {
    conn: RustConnection,
    root: Window,
    display: String,
    keymap: Mutex<KeyMap>,
    held: Mutex<HashSet<Held>>,
    pointer: Mutex<Point>,
    apps: BTreeMap<String, String>,
}

impl X11Input {
    pub fn new(display: &str) -> Result<Self, CuError> {
        let apps = std::fs::read_to_string(APPS_JSON).map(|t| windows::parse_apps(&t)).unwrap_or_default();
        Self::with_apps(display, apps)
    }

    pub fn with_apps(display: &str, apps: BTreeMap<String, String>) -> Result<Self, CuError> {
        let (conn, n) = windows::connect(display).map_err(|e| err(e.message))?;
        conn.xtest_get_version(2, 2).map_err(|e| err(e.to_string()))?.reply().map_err(|e| err(format!("XTEST is not available: {e}")))?;
        let root = conn.setup().roots[n].root;
        let keymap = Self::read_keymap(&conn)?;
        Ok(X11Input { conn, root, display: display.to_string(), keymap: Mutex::new(keymap), held: Mutex::new(HashSet::new()), pointer: Mutex::new(Point::new(0.0, 0.0)), apps })
    }

    fn read_keymap(conn: &RustConnection) -> Result<KeyMap, CuError> {
        let (min, max) = (conn.setup().min_keycode, conn.setup().max_keycode);
        let m = conn
            .get_keyboard_mapping(min, max - min + 1)
            .map_err(|e| err(e.to_string()))?
            .reply()
            .map_err(|e| err(e.to_string()))?;
        Ok(KeyMap { min, per: m.keysyms_per_keycode as usize, syms: m.keysyms })
    }

    /// One fake event, only while the latch is armed. `Ok(false)` means it was refused.
    fn fake(&self, ty: u8, detail: u8, x: i16, y: i16, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
        if !latch.map_or(true, |l| l.armed()) {
            return Ok(false);
        }
        self.conn.xtest_fake_input(ty, detail, 0, self.root, x, y, 0).map_err(|e| err(e.to_string()))?;
        self.conn.flush().map_err(|e| err(e.to_string()))?;
        Ok(true)
    }

    fn motion(&self, at: Point, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
        let ok = self.fake(MOTION_NOTIFY, 0, at.x.round() as i16, at.y.round() as i16, latch)?;
        if ok {
            *self.pointer.lock().unwrap_or_else(|e| e.into_inner()) = at;
        }
        Ok(ok)
    }

    fn button(&self, b: u8, down: bool, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
        // Mark held before the press so a refused-after-press race still releases.
        if down {
            self.held.lock().unwrap_or_else(|e| e.into_inner()).insert(Held::Button(b));
        }
        let ok = self.fake(if down { BUTTON_PRESS } else { BUTTON_RELEASE }, b, 0, 0, latch)?;
        if !down && ok {
            self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(&Held::Button(b));
        }
        if down && !ok {
            self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(&Held::Button(b));
        }
        Ok(ok)
    }

    fn key(&self, code: u8, down: bool, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
        let ok = self.fake(if down { KEY_PRESS } else { KEY_RELEASE }, code, 0, 0, latch)?;
        if ok {
            let mut h = self.held.lock().unwrap_or_else(|e| e.into_inner());
            if down {
                h.insert(Held::Key(code));
            } else {
                h.remove(&Held::Key(code));
            }
        }
        Ok(ok)
    }

    /// Presses `code` and leaves it down, for tests of `release_all`.
    #[doc(hidden)]
    pub fn press_for_test(&self, code: u8, latch: &ControlLatch) -> Result<bool, CuError> {
        self.key(code, true, Some(latch))
    }

    fn keycode_for(&self, keysym: u32) -> Result<u8, CuError> {
        self.keymap.lock().unwrap_or_else(|e| e.into_inner()).keycode(keysym).ok_or_else(|| err(format!("the keyboard has no key for keysym {keysym:#x}")))
    }

    /// Types one keysym: an existing key (with Shift when needed) or the spare keycode, restored after.
    fn type_keysym(&self, keysym: u32, latch: &ControlLatch, n: &mut u32) -> Result<bool, CuError> {
        let plan = self.keymap.lock().unwrap_or_else(|e| e.into_inner()).plan(keysym).ok_or_else(|| err("no spare keycode to type this character"))?;
        match plan {
            KeyPlan::Key { keycode, shift } => {
                let shift_code = if shift { Some(self.keycode_for(XK_SHIFT_L)?) } else { None };
                if let Some(s) = shift_code {
                    if !self.key(s, true, Some(latch))? {
                        return Ok(false);
                    }
                    *n += 1;
                }
                let mut done = true;
                for down in [true, false] {
                    if !self.key(keycode, down, Some(latch))? {
                        done = false;
                        break;
                    }
                    *n += 1;
                }
                if let Some(s) = shift_code {
                    if self.key(s, false, Some(latch))? {
                        *n += 1;
                    }
                }
                Ok(done)
            }
            KeyPlan::Remap { spare } => {
                let per = self.keymap.lock().unwrap_or_else(|e| e.into_inner()).per as u8;
                let remap = |syms: &[u32]| -> Result<(), CuError> {
                    self.conn.change_keyboard_mapping(1, spare, per, syms).map_err(|e| err(e.to_string()))?;
                    self.conn.sync().map_err(|e| err(e.to_string()))?;
                    Ok(())
                };
                remap(&vec![keysym; per as usize])?;
                // Clients refresh their keymap on MappingNotify; give them a moment.
                sleep(Duration::from_millis(25));
                let mut done = true;
                for down in [true, false] {
                    match self.key(spare, down, Some(latch)) {
                        Ok(true) => *n += 1,
                        Ok(false) => {
                            done = false;
                            break;
                        }
                        Err(e) => {
                            let _ = remap(&vec![0; per as usize]);
                            return Err(e);
                        }
                    }
                }
                if !done {
                    // A refused release still leaves the spare key down; release_all clears it.
                    let _ = self.key(spare, false, None);
                }
                remap(&vec![0; per as usize])?;
                Ok(done)
            }
        }
    }

    fn click(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
        let at = a.point.ok_or_else(|| err("click needs a point"))?;
        let b = match a.args.get("button").and_then(|v| v.as_str()).unwrap_or("left") {
            "right" => 3,
            "middle" => 2,
            _ => 1,
        };
        let count = a.args.get("count").and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, 3);
        if !self.motion(at, Some(latch))? {
            return Ok(());
        }
        *n += 1;
        for i in 1..=count {
            if !self.button(b, true, Some(latch))? {
                return Ok(());
            }
            *n += 1;
            if !self.button(b, false, Some(latch))? {
                return Ok(());
            }
            *n += 1;
            if i < count {
                sleep(Duration::from_millis(60));
            }
        }
        Ok(())
    }

    fn drag(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
        let from = a.point.ok_or_else(|| err("drag needs a start point"))?;
        let to = a.args.get("to").ok_or_else(|| err("drag needs a to point"))?;
        let to = Point {
            x: to.get("x").and_then(|v| v.as_f64()).ok_or_else(|| err("drag to.x missing"))?,
            y: to.get("y").and_then(|v| v.as_f64()).ok_or_else(|| err("drag to.y missing"))?,
        };
        if !self.motion(from, Some(latch))? || !self.button(1, true, Some(latch))? {
            return Ok(());
        }
        *n += 2;
        let steps = 24;
        let t0 = Instant::now();
        for i in 1..=steps {
            let f = i as f64 / steps as f64;
            if !self.motion(Point::new(from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f), Some(latch))? {
                return Ok(());
            }
            *n += 1;
            if let Some(w) = (t0 + Duration::from_micros(16_667 * i as u64)).checked_duration_since(Instant::now()) {
                sleep(w);
            }
        }
        if self.button(1, false, Some(latch))? {
            *n += 1;
        }
        Ok(())
    }

    fn scroll(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
        let dx = a.args.get("dx").and_then(|v| v.as_f64()).unwrap_or(0.0).round() as i32;
        let dy = a.args.get("dy").and_then(|v| v.as_f64()).unwrap_or(0.0).round() as i32;
        if let Some(at) = a.point {
            if !self.motion(at, Some(latch))? {
                return Ok(());
            }
            *n += 1;
        }
        // Buttons 4/5 are up/down, 6/7 left/right; positive dy scrolls the content down (button 5).
        for (delta, neg, pos) in [(dy, 4u8, 5u8), (dx, 6, 7)] {
            for _ in 0..delta.unsigned_abs().min(50) {
                let b = if delta < 0 { neg } else { pos };
                for down in [true, false] {
                    if !self.fake(if down { BUTTON_PRESS } else { BUTTON_RELEASE }, b, 0, 0, Some(latch))? {
                        return Ok(());
                    }
                    *n += 1;
                }
            }
        }
        Ok(())
    }

    fn type_text(&self, text: &str, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
        for chunk in chunk_graphemes(text) {
            for c in chunk.chars() {
                let ks = char_keysym(c);
                if ks == 0 {
                    continue;
                }
                if !self.type_keysym(ks, latch, n)? {
                    return Ok(());
                }
            }
        }
        Ok(())
    }

    fn press_combo(&self, combo: &str, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
        let combo = parse_combo(combo).map_err(err)?;
        let key = match combo.key {
            ComboKey::Named(k) => self.keycode_for(named_keysym(k))?,
            ComboKey::Char(c) => self.keycode_for(char_keysym(c))?,
        };
        let mods: Vec<u8> = combo.mods.iter().map(|m| self.keycode_for(modifier_keysym(*m))).collect::<Result<_, _>>()?;
        for m in &mods {
            if !self.key(*m, true, Some(latch))? {
                return Ok(());
            }
            *n += 1;
        }
        for down in [true, false] {
            if !self.key(key, down, Some(latch))? {
                return Ok(());
            }
            *n += 1;
        }
        for m in mods.iter().rev() {
            if !self.key(*m, false, Some(latch))? {
                return Ok(());
            }
            *n += 1;
        }
        Ok(())
    }

    fn open_app(&self, a: &ResolvedAction) -> Result<(), CuError> {
        let name = a
            .app
            .as_ref()
            .map(|x| x.id.clone())
            .or_else(|| a.args.get("app").and_then(|v| v.as_str()).map(str::to_string))
            .ok_or_else(|| err("open-app needs an app"))?;
        let exe = windows::resolve_app(&self.apps, &name)?;
        Command::new(exe)
            .env("DISPLAY", &self.display)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|e| err(format!("{name} did not start: {e}")))
    }

    /// A new tab in the running Chromium: Ctrl+T, the address, Enter.
    fn open_url(&self, url: &str, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
        let ok = ["http://", "https://", "about:"].iter().any(|p| url.starts_with(p));
        if !ok {
            return Err(err("only http, https and about URLs can be opened"));
        }
        self.press_combo("ctrl+t", latch, n)?;
        sleep(Duration::from_millis(300));
        self.type_text(url, latch, n)?;
        self.press_combo("enter", latch, n)
    }
}

impl Input for X11Input {
    fn post(&self, a: &ResolvedAction, latch: &ControlLatch) -> Result<PostReport, CuError> {
        let mut n = 0u32;
        match a.kind {
            ActionKind::Move => {
                let at = a.point.ok_or_else(|| err("move needs a point"))?;
                if self.motion(at, Some(latch))? {
                    n += 1;
                }
            }
            ActionKind::Click => self.click(a, latch, &mut n)?,
            ActionKind::Drag => self.drag(a, latch, &mut n)?,
            ActionKind::Scroll => self.scroll(a, latch, &mut n)?,
            ActionKind::Type => {
                let text = a.args.get("text").and_then(|v| v.as_str()).ok_or_else(|| err("type needs text"))?;
                self.type_text(text, latch, &mut n)?
            }
            ActionKind::Key => {
                let s = a.args.get("combo").and_then(|v| v.as_str()).ok_or_else(|| err("key needs a combo"))?;
                self.press_combo(s, latch, &mut n)?
            }
            ActionKind::OpenApp => {
                if latch.armed() {
                    self.open_app(a)?;
                }
            }
            ActionKind::OpenUrl => {
                if latch.armed() {
                    let url = a.args.get("url").and_then(|v| v.as_str()).ok_or_else(|| err("open-url needs a url"))?;
                    self.open_url(url, latch, &mut n)?;
                }
            }
            ActionKind::Wait | ActionKind::Done => {}
        }
        Ok(PostReport { events_posted: n })
    }

    /// Releases every held key and button, with no latch: it is the one path
    /// allowed to post while the latch is disarmed.
    fn release_all(&self) -> Result<(), CuError> {
        let held: Vec<Held> = self.held.lock().unwrap_or_else(|e| e.into_inner()).iter().copied().collect();
        let mut first: Result<(), CuError> = Ok(());
        for h in held {
            let r = match h {
                Held::Key(c) => self.fake(KEY_RELEASE, c, 0, 0, None),
                Held::Button(b) => self.fake(BUTTON_RELEASE, b, 0, 0, None),
            };
            if let (Err(e), true) = (r, first.is_ok()) {
                first = Err(e);
            }
        }
        self.held.lock().unwrap_or_else(|e| e.into_inner()).clear();
        first
    }

    fn pointer(&self) -> Point {
        *self.pointer.lock().unwrap_or_else(|e| e.into_inner())
    }
}

//! Input injection.
//!
//! The first half of this file is pure (combo parser, grapheme chunking) and
//! builds everywhere. `MacInput`, below, posts real events and exists only on
//! macOS. Every event is posted to the HID tap from a private event source and
//! carries `CU_EVENT_TAG` in its user-data field, so `TakeoverWatch` can tell
//! our events from the person's.

// ---------------------------------------------------------------- pure part

/// Longest combo string accepted, in characters.
pub const MAX_COMBO_LEN: usize = 64;
/// Most characters typed in one keyboard event.
pub const MAX_TYPE_CHUNK: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Modifier {
    Cmd,
    Shift,
    Ctrl,
    Alt,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NamedKey {
    Return,
    Tab,
    Space,
    Escape,
    /// Backspace (the key labelled "delete" on a Mac).
    Delete,
    ForwardDelete,
    Up,
    Down,
    Left,
    Right,
    Home,
    End,
    PageUp,
    PageDown,
    /// F1..=F12
    F(u8),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ComboKey {
    Char(char),
    Named(NamedKey),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Combo {
    pub mods: Vec<Modifier>,
    pub key: ComboKey,
}

fn modifier_of(t: &str) -> Option<Modifier> {
    match t {
        "cmd" | "command" | "meta" | "super" => Some(Modifier::Cmd),
        "shift" => Some(Modifier::Shift),
        "ctrl" | "control" => Some(Modifier::Ctrl),
        "alt" | "option" | "opt" => Some(Modifier::Alt),
        _ => None,
    }
}

fn named_of(t: &str) -> Option<NamedKey> {
    Some(match t {
        "return" | "enter" => NamedKey::Return,
        "tab" => NamedKey::Tab,
        "space" => NamedKey::Space,
        "escape" | "esc" => NamedKey::Escape,
        "delete" | "backspace" => NamedKey::Delete,
        "forwarddelete" => NamedKey::ForwardDelete,
        "up" => NamedKey::Up,
        "down" => NamedKey::Down,
        "left" => NamedKey::Left,
        "right" => NamedKey::Right,
        "home" => NamedKey::Home,
        "end" => NamedKey::End,
        "pageup" => NamedKey::PageUp,
        "pagedown" => NamedKey::PageDown,
        _ => {
            let n: u8 = t.strip_prefix('f')?.parse().ok()?;
            if (1..=12).contains(&n) && t.len() == 1 + n.to_string().len() {
                NamedKey::F(n)
            } else {
                return None;
            }
        }
    })
}

/// Parses `cmd+shift+4`: zero or more modifiers, then exactly one key.
pub fn parse_combo(s: &str) -> Result<Combo, String> {
    if s.chars().count() > MAX_COMBO_LEN {
        return Err(format!("combo is longer than {MAX_COMBO_LEN} characters"));
    }
    if s.trim().is_empty() {
        return Err("combo is empty".into());
    }
    let tokens: Vec<String> = s.split('+').map(|t| t.trim().to_lowercase()).collect();
    if tokens.iter().any(|t| t.is_empty()) {
        return Err(format!("combo {s:?} has an empty part"));
    }
    let (last, head) = tokens.split_last().expect("non-empty");
    let mut mods = Vec::new();
    for t in head {
        let m = modifier_of(t).ok_or_else(|| format!("{t:?} is not a modifier"))?;
        if !mods.contains(&m) {
            mods.push(m);
        }
    }
    let key = if let Some(n) = named_of(last) {
        ComboKey::Named(n)
    } else if modifier_of(last).is_some() {
        return Err(format!("combo {s:?} has no key, only modifiers"));
    } else {
        let mut it = last.chars();
        match (it.next(), it.next()) {
            (Some(c), None) => ComboKey::Char(c),
            _ => return Err(format!("{last:?} is not a known key")),
        }
    };
    Ok(Combo { mods, key })
}

/// True when `c` continues the cluster before it.
fn extends(prev: char, c: char, ri_run: usize) -> bool {
    let u = c as u32;
    let mark = matches!(u,
        0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F
        | 0xFE00..=0xFE0F | 0x200D | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F | 0xE0100..=0xE01EF
        | 0x0483..=0x0489 | 0x0591..=0x05BD | 0x064B..=0x065F | 0x0900..=0x0903 | 0x093A..=0x094F);
    if mark {
        return true;
    }
    if prev == '\u{200D}' {
        return true; // the scalar after a joiner belongs to the sequence
    }
    // two regional indicators make a flag; a third starts a new one
    (0x1F1E6..=0x1F1FF).contains(&u) && ri_run % 2 == 1 && (0x1F1E6..=0x1F1FF).contains(&(prev as u32))
}

fn graphemes(s: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut ri_run = 0usize;
    let mut prev = '\0';
    for c in s.chars() {
        let is_ri = (0x1F1E6..=0x1F1FF).contains(&(c as u32));
        if !out.is_empty() && extends(prev, c, ri_run) {
            out.last_mut().expect("non-empty").push(c);
        } else {
            out.push(c.to_string());
        }
        ri_run = if is_ri { ri_run + 1 } else { 0 };
        prev = c;
    }
    out
}

/// Splits text into pieces of at most `MAX_TYPE_CHUNK` characters without
/// cutting a grapheme cluster. A single cluster longer than the cap is kept
/// whole in a chunk of its own.
pub fn chunk_graphemes(s: &str) -> Vec<String> {
    let mut chunks: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut n = 0usize;
    for g in graphemes(s) {
        let len = g.chars().count();
        if n > 0 && n + len > MAX_TYPE_CHUNK {
            chunks.push(std::mem::take(&mut cur));
            n = 0;
        }
        cur.push_str(&g);
        n += len;
    }
    if !cur.is_empty() {
        chunks.push(cur);
    }
    chunks
}

// ------------------------------------------------------- key-state query seam

/// Event-source state for key-state QUERIES (`CGEventSourceKeyState`):
/// `kCGEventSourceStateCombinedSessionState` (0). It reports what is down
/// across the physical keyboard and every event posted into the session,
/// including our own, which is what `release_all` must undo. The private
/// state (-1) is valid only for `CGEventSourceCreate`: as a query it makes
/// SkyLight's `CGSEventSourceForID` block on a mutex forever.
pub const KEY_STATE_SOURCE: i32 = 0;

/// Keycodes of every modifier key, left and right.
pub const MODIFIER_KEYCODES: [u16; 8] = [54, 55, 56, 60, 58, 61, 59, 62];

/// The modifier keycodes `query(state, keycode)` reports down, always asking
/// with [`KEY_STATE_SOURCE`].
pub fn modifiers_down_with(query: impl Fn(i32, u16) -> bool) -> Vec<u16> {
    MODIFIER_KEYCODES.into_iter().filter(|k| query(KEY_STATE_SOURCE, *k)).collect()
}

/// Runs `f` on a helper thread and waits at most `timeout`. None on timeout;
/// the helper is left detached so a stuck OS call can never block the caller.
pub fn bounded<T: Send + 'static>(timeout: std::time::Duration, f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("worca-cu.bounded".into())
        .spawn(move || {
            let _ = tx.send(f());
        })
        .ok()?;
    rx.recv_timeout(timeout).ok()
}

/// What the model wrote after `open app`, told apart without touching the OS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AppQuery {
    /// An absolute path to a `.app` bundle, without a trailing slash.
    Path(String),
    /// A reverse-DNS bundle id such as `com.apple.TextEdit`.
    BundleId(String),
    /// An app name; a `.app` suffix is already stripped.
    Name(String),
}

/// Reads an app name, `Name.app`, a path or a bundle id. `None` when the text is
/// empty or holds a character the lookup cannot take safely.
pub fn classify_app_query(text: &str) -> Option<AppQuery> {
    let t = text.trim().trim_matches('"').trim();
    if t.is_empty() || t.contains('\'') || t.contains('\\') || t.contains('\0') || t.contains('*') || t.contains('?') {
        return None;
    }
    if t.starts_with('/') {
        let p = t.trim_end_matches('/');
        return p.to_ascii_lowercase().ends_with(".app").then(|| AppQuery::Path(p.to_string()));
    }
    let lower = t.to_ascii_lowercase();
    let name = if lower.ends_with(".app") { t[..t.len() - 4].trim() } else { t };
    if name.is_empty() {
        return None;
    }
    let reverse_dns = name.len() == t.len()
        && name.contains('.')
        && !name.contains(char::is_whitespace)
        && !name.starts_with('.')
        && !name.ends_with('.');
    Some(if reverse_dns { AppQuery::BundleId(name.to_string()) } else { AppQuery::Name(name.to_string()) })
}

// ----------------------------------------------------------------- macOS part

#[cfg(target_os = "macos")]
pub use mac::{held_modifiers_down, MacInput, CU_EVENT_TAG};

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use cu_core::geometry::Point;
    use cu_core::latch::ControlLatch;
    use cu_core::seams::{CuError, Input, PostReport, ResolvedAction};
    use cu_protocol::{ActionKind, ErrorKind};
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::process::Command;
    use std::sync::Mutex;
    use std::thread::sleep;
    use std::time::{Duration, Instant};

    /// Marks every event this runtime posts ("CUWORCA1").
    pub const CU_EVENT_TAG: i64 = 0x4355_574F_5243_4131;

    type Ref = *mut c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    /// Valid ONLY for `CGEventSourceCreate`; never as a key-state query.
    const PRIVATE_STATE: i32 = -1;
    /// How long `release_all` waits for the OS modifier query.
    const MODIFIER_QUERY_TIMEOUT: Duration = Duration::from_millis(250);
    const HID_TAP: u32 = 0;
    const FIELD_CLICK_STATE: u32 = 1;
    const FIELD_USER_DATA: u32 = 42;
    const MOUSE_MOVED: u32 = 5;
    const SCROLL_UNITS_LINE: u32 = 1;
    const FLAG_SHIFT: u64 = 0x0002_0000;
    const FLAG_CTRL: u64 = 0x0004_0000;
    const FLAG_ALT: u64 = 0x0008_0000;
    const FLAG_CMD: u64 = 0x0010_0000;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceCreate(state: i32) -> Ref;
        fn CGEventSourceSetLocalEventsSuppressionInterval(src: Ref, secs: f64);
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
        fn CGEventCreateMouseEvent(src: Ref, kind: u32, at: CGPoint, button: u32) -> Ref;
        fn CGEventCreateKeyboardEvent(src: Ref, key: u16, down: bool) -> Ref;
        fn CGEventCreateScrollWheelEvent2(src: Ref, units: u32, count: u32, w1: i32, w2: i32, w3: i32) -> Ref;
        fn CGEventKeyboardSetUnicodeString(ev: Ref, len: usize, s: *const u16);
        fn CGEventSetIntegerValueField(ev: Ref, field: u32, v: i64);
        fn CGEventSetFlags(ev: Ref, flags: u64);
        fn CGEventPost(tap: u32, ev: Ref);
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(r: Ref);
        fn CFDataGetBytePtr(d: Ref) -> *const u8;
    }

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        static kTISPropertyUnicodeKeyLayoutData: Ref;
        fn TISCopyCurrentKeyboardLayoutInputSource() -> Ref;
        fn TISGetInputSourceProperty(src: Ref, key: Ref) -> Ref;
        fn LMGetKbdType() -> u8;
        fn UCKeyTranslate(
            layout: *const u8,
            key: u16,
            action: u16,
            mods: u32,
            kbd_type: u32,
            options: u32,
            dead_state: *mut u32,
            max_len: usize,
            actual_len: *mut usize,
            out: *mut u16,
        ) -> i32;
    }

    // ANSI virtual keycodes for the keys that do not depend on the layout.
    fn named_code(k: NamedKey) -> u16 {
        match k {
            NamedKey::Return => 36,
            NamedKey::Tab => 48,
            NamedKey::Space => 49,
            NamedKey::Escape => 53,
            NamedKey::Delete => 51,
            NamedKey::ForwardDelete => 117,
            NamedKey::Left => 123,
            NamedKey::Right => 124,
            NamedKey::Down => 125,
            NamedKey::Up => 126,
            NamedKey::Home => 115,
            NamedKey::End => 119,
            NamedKey::PageUp => 116,
            NamedKey::PageDown => 121,
            NamedKey::F(n) => [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111][(n as usize - 1).min(11)],
        }
    }

    fn modifier_code(m: Modifier) -> u16 {
        match m {
            Modifier::Cmd => 55,
            Modifier::Shift => 56,
            Modifier::Alt => 58,
            Modifier::Ctrl => 59,
        }
    }

    fn modifier_flag(m: Modifier) -> u64 {
        match m {
            Modifier::Cmd => FLAG_CMD,
            Modifier::Shift => FLAG_SHIFT,
            Modifier::Alt => FLAG_ALT,
            Modifier::Ctrl => FLAG_CTRL,
        }
    }

    /// Every modifier keycode (left and right) that the combined session state
    /// reports down. Never queries the private state (see `KEY_STATE_SOURCE`).
    pub fn held_modifiers_down() -> Vec<u16> {
        modifiers_down_with(|state, k| unsafe { CGEventSourceKeyState(state, k) })
    }

    /// Resolves a character to a keycode through the current keyboard layout,
    /// so `cmd+a` works on AZERTY. Returns None when the layout has no such key.
    fn layout_keycode(c: char) -> Option<u16> {
        unsafe {
            let src = TISCopyCurrentKeyboardLayoutInputSource();
            if src.is_null() {
                return None;
            }
            let data = TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData);
            let found = if data.is_null() {
                None
            } else {
                let layout = CFDataGetBytePtr(data);
                let mut wbuf = [0u16; 2];
                let want: Vec<u16> = c.to_lowercase().next().unwrap_or(c).encode_utf16(&mut wbuf).to_vec();
                (0u16..=50).find(|&code| {
                    let mut dead = 0u32;
                    let mut n = 0usize;
                    let mut buf = [0u16; 4];
                    // kUCKeyActionDown = 0, kUCKeyTranslateNoDeadKeysMask = 1
                    let st = UCKeyTranslate(layout, code, 0, 0, LMGetKbdType() as u32, 1, &mut dead, 4, &mut n, buf.as_mut_ptr());
                    st == 0 && n == want.len() && buf[..n] == want[..]
                })
            };
            CFRelease(src);
            found
        }
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash)]
    enum Held {
        Key(u16),
        Button(u32),
    }

    pub struct MacInput {
        src: Ref,
        held: Mutex<HashMap<Held, ()>>,
        pointer: Mutex<Point>,
        /// Bundle id of the private app; `open-url` always uses it when set.
        private_app: Option<String>,
    }

    // The event source is only used behind &self from the engine's one poster
    // thread and from release_all; CG event sources are thread-safe to post from.
    unsafe impl Send for MacInput {}
    unsafe impl Sync for MacInput {}

    impl Drop for MacInput {
        fn drop(&mut self) {
            unsafe { CFRelease(self.src) }
        }
    }

    fn err(m: impl Into<String>) -> CuError {
        CuError::new(ErrorKind::Input, m)
    }

    impl MacInput {
        pub fn new() -> Result<Self, CuError> {
            Self::with_private_app(None)
        }

        pub fn with_private_app(private_app: Option<String>) -> Result<Self, CuError> {
            let src = unsafe { CGEventSourceCreate(PRIVATE_STATE) };
            if src.is_null() {
                return Err(err("could not create the event source"));
            }
            unsafe { CGEventSourceSetLocalEventsSuppressionInterval(src, 0.0) };
            Ok(MacInput { src, held: Mutex::new(HashMap::new()), pointer: Mutex::new(Point { x: 0.0, y: 0.0 }), private_app })
        }

        /// Tags and posts one event. Checks the latch right before the post.
        /// Returns false (and posts nothing) when the latch is disarmed.
        fn emit(&self, ev: Ref, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
            if ev.is_null() {
                return Err(err("could not create an input event"));
            }
            let go = latch.map_or(true, |l| l.armed());
            if go {
                unsafe {
                    CGEventSetIntegerValueField(ev, FIELD_USER_DATA, CU_EVENT_TAG);
                    CGEventPost(HID_TAP, ev);
                }
            }
            unsafe { CFRelease(ev) };
            Ok(go)
        }

        fn mouse(&self, kind: u32, at: Point, button: u32, click: i64, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
            let ev = unsafe { CGEventCreateMouseEvent(self.src, kind, CGPoint { x: at.x, y: at.y }, button) };
            if !ev.is_null() {
                unsafe { CGEventSetIntegerValueField(ev, FIELD_CLICK_STATE, click) };
            }
            let ok = self.emit(ev, latch)?;
            if ok {
                *self.pointer.lock().expect("pointer") = at;
            }
            Ok(ok)
        }

        fn key(&self, code: u16, down: bool, flags: u64, latch: Option<&ControlLatch>) -> Result<bool, CuError> {
            let ev = unsafe { CGEventCreateKeyboardEvent(self.src, code, down) };
            if !ev.is_null() {
                unsafe { CGEventSetFlags(ev, flags) };
            }
            let ok = self.emit(ev, latch)?;
            if ok {
                let mut h = self.held.lock().expect("held");
                if down {
                    h.insert(Held::Key(code), ());
                } else {
                    h.remove(&Held::Key(code));
                }
            }
            Ok(ok)
        }

        /// Test hook: presses a modifier and leaves it down. Returns events posted.
        pub fn press_modifier_for_test(&self, m: Modifier, latch: &ControlLatch) -> Result<u32, CuError> {
            Ok(self.key(modifier_code(m), true, modifier_flag(m), Some(latch))? as u32)
        }

        fn click(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
            let at = a.point.ok_or_else(|| err("click needs a point"))?;
            let button = a.args.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let count = a.args.get("count").and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, 3) as i64;
            let (down, up, b) = match button {
                "right" => (3, 4, 1),
                "middle" => (25, 26, 2),
                _ => (1, 2, 0),
            };
            if !self.mouse(MOUSE_MOVED, at, 0, 0, Some(latch))? {
                return Ok(());
            }
            *n += 1;
            for i in 1..=count {
                self.held.lock().expect("held").insert(Held::Button(b), ());
                if !self.mouse(down, at, b, i, Some(latch))? {
                    return Ok(());
                }
                *n += 1;
                let up_ok = self.mouse(up, at, b, i, Some(latch))?;
                if up_ok {
                    self.held.lock().expect("held").remove(&Held::Button(b));
                    *n += 1;
                } else {
                    return Ok(());
                }
                if i < count {
                    // The system double-click interval is 500 ms by default;
                    // stay well inside it so the clicks register as one series.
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
            if !self.mouse(MOUSE_MOVED, from, 0, 0, Some(latch))? {
                return Ok(());
            }
            *n += 1;
            self.held.lock().expect("held").insert(Held::Button(0), ());
            if !self.mouse(1, from, 0, 1, Some(latch))? {
                return Ok(());
            }
            *n += 1;
            // 60 Hz, at most 400 ms: up to 24 steps.
            let steps = 24;
            let t0 = Instant::now();
            for i in 1..=steps {
                let f = i as f64 / steps as f64;
                let p = Point { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f };
                if !self.mouse(6, p, 0, 1, Some(latch))? {
                    return Ok(());
                }
                *n += 1;
                let due = t0 + Duration::from_micros(16_667 * i as u64);
                if let Some(w) = due.checked_duration_since(Instant::now()) {
                    sleep(w);
                }
            }
            if self.mouse(2, to, 0, 1, Some(latch))? {
                self.held.lock().expect("held").remove(&Held::Button(0));
                *n += 1;
            }
            Ok(())
        }

        fn scroll(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
            let dx = a.args.get("dx").and_then(|v| v.as_f64()).unwrap_or(0.0).round() as i32;
            let dy = a.args.get("dy").and_then(|v| v.as_f64()).unwrap_or(0.0).round() as i32;
            if let Some(at) = a.point {
                if self.mouse(MOUSE_MOVED, at, 0, 0, Some(latch))? {
                    *n += 1;
                } else {
                    return Ok(());
                }
            }
            let ev = unsafe { CGEventCreateScrollWheelEvent2(self.src, SCROLL_UNITS_LINE, 2, dy, dx, 0) };
            if self.emit(ev, Some(latch))? {
                *n += 1;
            }
            Ok(())
        }

        fn type_text(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
            let text = a.args.get("text").and_then(|v| v.as_str()).ok_or_else(|| err("type needs text"))?;
            for chunk in chunk_graphemes(text) {
                let units: Vec<u16> = chunk.encode_utf16().collect();
                for down in [true, false] {
                    let ev = unsafe { CGEventCreateKeyboardEvent(self.src, 0, down) };
                    if !ev.is_null() {
                        unsafe { CGEventKeyboardSetUnicodeString(ev, units.len(), units.as_ptr()) };
                    }
                    if !self.emit(ev, Some(latch))? {
                        return Ok(());
                    }
                    *n += 1;
                }
            }
            Ok(())
        }

        fn press_combo(&self, a: &ResolvedAction, latch: &ControlLatch, n: &mut u32) -> Result<(), CuError> {
            let s = a.args.get("combo").and_then(|v| v.as_str()).ok_or_else(|| err("key needs a combo"))?;
            let combo = parse_combo(s).map_err(err)?;
            let code = match combo.key {
                ComboKey::Named(k) => named_code(k),
                ComboKey::Char(c) => layout_keycode(c).ok_or_else(|| err(format!("the keyboard layout has no key for {c:?}")))?,
            };
            let mut flags = 0u64;
            for m in &combo.mods {
                flags |= modifier_flag(*m);
                if !self.key(modifier_code(*m), true, flags, Some(latch))? {
                    return Ok(());
                }
                *n += 1;
            }
            for down in [true, false] {
                if !self.key(code, down, flags, Some(latch))? {
                    return Ok(());
                }
                *n += 1;
            }
            for m in combo.mods.iter().rev() {
                flags &= !modifier_flag(*m);
                if !self.key(modifier_code(*m), false, flags, Some(latch))? {
                    return Ok(());
                }
                *n += 1;
            }
            Ok(())
        }

        fn open(&self, args: &[&str]) -> Result<(), CuError> {
            let st = Command::new("/usr/bin/open").args(args).status().map_err(|e| err(e.to_string()))?;
            if st.success() {
                Ok(())
            } else {
                Err(err(format!("open failed: {st}")))
            }
        }
    }

    impl Input for MacInput {
        fn post(&self, a: &ResolvedAction, latch: &ControlLatch) -> Result<PostReport, CuError> {
            let mut n = 0u32;
            match a.kind {
                ActionKind::Move => {
                    let at = a.point.ok_or_else(|| err("move needs a point"))?;
                    if self.mouse(MOUSE_MOVED, at, 0, 0, Some(latch))? {
                        n += 1;
                    }
                }
                ActionKind::Click => self.click(a, latch, &mut n)?,
                ActionKind::Drag => self.drag(a, latch, &mut n)?,
                ActionKind::Scroll => self.scroll(a, latch, &mut n)?,
                ActionKind::Type => self.type_text(a, latch, &mut n)?,
                ActionKind::Key => self.press_combo(a, latch, &mut n)?,
                ActionKind::OpenApp => {
                    if latch.armed() {
                        let id = a.app.as_ref().map(|x| x.id.clone()).ok_or_else(|| err("open-app needs an app"))?;
                        self.open(&["-b", &id])?;
                    }
                }
                ActionKind::OpenUrl => {
                    if latch.armed() {
                        let url = a.args.get("url").and_then(|v| v.as_str()).ok_or_else(|| err("open-url needs a url"))?;
                        match &self.private_app {
                            Some(app) => self.open(&["-b", app, url])?,
                            None => self.open(&[url])?,
                        }
                    }
                }
                ActionKind::Wait | ActionKind::Done => {}
            }
            Ok(PostReport { events_posted: n })
        }

        /// Posts the releases even when the latch is disarmed: it is the only
        /// path allowed to post then, so it passes no latch.
        fn release_all(&self) -> Result<(), CuError> {
            let held: Vec<Held> = self.held.lock().expect("held").keys().copied().collect();
            let at = *self.pointer.lock().expect("pointer");
            // Best effort: one failed release never leaves the rest held.
            let mut first: Result<(), CuError> = Ok(());
            let mut note = |r: Result<(), CuError>| {
                if first.is_ok() {
                    first = r;
                }
            };
            for h in held {
                match h {
                    Held::Key(code) => {
                        let ev = unsafe { CGEventCreateKeyboardEvent(self.src, code, false) };
                        note(self.emit(ev, None).map(|_| ()));
                    }
                    Held::Button(b) => {
                        let up = match b {
                            0 => 2,
                            1 => 4,
                            _ => 26,
                        };
                        let ev = unsafe { CGEventCreateMouseEvent(self.src, up, CGPoint { x: at.x, y: at.y }, b) };
                        note(self.emit(ev, None).map(|_| ()));
                    }
                }
            }
            // Our own key-ups are out and the table is cleared before the OS is
            // asked anything, so a stuck query can never leave state behind.
            self.held.lock().expect("held").clear();
            match bounded(MODIFIER_QUERY_TIMEOUT, held_modifiers_down) {
                Some(codes) => {
                    for code in codes {
                        let ev = unsafe { CGEventCreateKeyboardEvent(self.src, code, false) };
                        note(self.emit(ev, None).map(|_| ()));
                    }
                }
                None => eprintln!(
                    "worca-cu: warning: the key-state query did not answer within {} ms; skipped releasing other held modifiers",
                    MODIFIER_QUERY_TIMEOUT.as_millis()
                ),
            }
            first
        }

        fn pointer(&self) -> Point {
            *self.pointer.lock().expect("pointer")
        }
    }
}

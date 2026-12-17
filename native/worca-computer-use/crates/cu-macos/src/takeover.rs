//! Takeover: the person can take control at once.
//!
//! `Detector` is the pure rule set (no OS calls) and is what the unit tests
//! drive. `MacTakeoverWatch` (macOS only) feeds it from a listen-only
//! `CGEventTap` on its own thread. The callback disarms the control latch
//! first and only then sends the event, so nothing sits between the human
//! input and the stop. Key events are never stored.

use cu_core::geometry::Point;
use cu_core::latch::ControlLatch;
use cu_core::seams::{TakeoverEvent, TakeoverTrigger};
use std::collections::VecDeque;

/// Key code of Esc.
pub const KEY_ESC: u16 = 53;
/// Key code of `T` (take over, with ⌃⌥⌘).
pub const KEY_T: u16 = 17;
/// Key code of `K` (kill, with ⌃⌥⌘).
pub const KEY_K: u16 = 40;
/// Human moves that make a takeover, and the window they must fall in.
pub const MOVES_TO_TRIGGER: usize = 3;
pub const MOVE_WINDOW_MS: u64 = 250;
/// Two Esc key-downs within this window make a takeover.
pub const ESC_WINDOW_MS: u64 = 1000;
/// After hand-back or a review answer, human mouse input is ignored for this
/// long (the same as the engine's `MOUSE_GRACE_MS`). Keys are never ignored.
pub const GRACE_MS: u64 = cu_core::engine::MOUSE_GRACE_MS;
/// Time in `taken-over` before the session is stopped.
pub const IDLE_LIMIT_MS: u64 = 10 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct KeyFlags {
    pub ctrl: bool,
    pub alt: bool,
    pub cmd: bool,
    pub shift: bool,
}

impl KeyFlags {
    fn is_hotkey_chord(&self) -> bool {
        self.ctrl && self.alt && self.cmd
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RawKind {
    KeyDown { code: u16, flags: KeyFlags },
    KeyUp,
    FlagsChanged { flags: KeyFlags },
    MouseMove,
    MouseDown,
    MouseUp,
    MouseDrag,
    Scroll,
}

/// One event seen by the tap. `tagged` is true for events this runtime posted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RawEvent {
    pub kind: RawKind,
    pub tagged: bool,
    pub at_ms: u64,
}

#[derive(Debug)]
pub struct Detector {
    moves: VecDeque<u64>,
    last_esc: Option<u64>,
    flags: KeyFlags,
    grace_until: u64,
    taken: bool,
}

impl Default for Detector {
    fn default() -> Self {
        Self::new()
    }
}

impl Detector {
    pub fn new() -> Self {
        Detector { moves: VecDeque::new(), last_esc: None, flags: KeyFlags::default(), grace_until: 0, taken: false }
    }

    /// Hand-back or review answer: forget what was seen and ignore human mouse input for `GRACE_MS`.
    /// The pointer position is the new baseline, so moves are counted from here.
    pub fn rearm(&mut self, _pointer: Point, now_ms: u64) {
        self.moves.clear();
        self.last_esc = None;
        self.taken = false;
        self.grace_until = now_ms + GRACE_MS;
    }

    /// Judges one event. When it is a takeover or a kill, `latch.disarm()`
    /// runs first and `send` second.
    pub fn feed(&mut self, ev: &RawEvent, latch: &ControlLatch, send: &mut dyn FnMut(TakeoverEvent)) {
        if ev.tagged {
            return;
        }
        let chord_key = match ev.kind {
            RawKind::KeyDown { code, flags } if flags.is_hotkey_chord() && (code == KEY_K || code == KEY_T) => Some(code),
            _ => None,
        };
        if chord_key == Some(KEY_K) {
            latch.disarm();
            send(TakeoverEvent::Kill { at_ms: ev.at_ms });
            return;
        }
        let mouse = matches!(
            ev.kind,
            RawKind::MouseMove
                | RawKind::MouseDown
                | RawKind::MouseUp
                | RawKind::MouseDrag
                | RawKind::Scroll
                | RawKind::FlagsChanged { .. }
        );
        // Esc twice and the hotkey stay active in the grace; only the mouse (and the modifier changes that come with it) waits.
        if self.taken || (mouse && ev.at_ms < self.grace_until) {
            if let RawKind::FlagsChanged { flags } = ev.kind {
                self.flags = flags;
            }
            return;
        }
        let cause = match ev.kind {
            RawKind::MouseDown | RawKind::MouseDrag | RawKind::Scroll => Some(TakeoverTrigger::Mouse),
            RawKind::MouseMove => {
                self.moves.push_back(ev.at_ms);
                while self.moves.len() > MOVES_TO_TRIGGER {
                    self.moves.pop_front();
                }
                let hit = self.moves.len() == MOVES_TO_TRIGGER
                    && ev.at_ms.saturating_sub(self.moves[0]) <= MOVE_WINDOW_MS;
                hit.then_some(TakeoverTrigger::Mouse)
            }
            RawKind::KeyDown { .. } if chord_key == Some(KEY_T) => Some(TakeoverTrigger::Hotkey),
            RawKind::KeyDown { code: KEY_ESC, .. } => {
                let twice = matches!(self.last_esc, Some(t) if ev.at_ms.saturating_sub(t) <= ESC_WINDOW_MS);
                self.last_esc = if twice { None } else { Some(ev.at_ms) };
                twice.then_some(TakeoverTrigger::EscapeTwice)
            }
            RawKind::KeyDown { .. } => Some(TakeoverTrigger::Hotkey),
            RawKind::FlagsChanged { flags } => {
                let changed = flags != self.flags;
                self.flags = flags;
                changed.then_some(TakeoverTrigger::Hotkey)
            }
            RawKind::KeyUp | RawKind::MouseUp => None,
        };
        if let Some(cause) = cause {
            self.taken = true;
            latch.disarm();
            send(TakeoverEvent::Takeover { cause, at_ms: ev.at_ms });
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IdleOutcome {
    Waiting,
    Stop { reason: &'static str },
}

/// Ends a session that stays `taken-over` for ten minutes.
#[derive(Debug, Default)]
pub struct IdleTimer {
    since: Option<u64>,
}

impl IdleTimer {
    pub fn new() -> Self {
        IdleTimer { since: None }
    }
    pub fn enter_takeover(&mut self, now_ms: u64) {
        self.since = Some(now_ms);
    }
    pub fn leave_takeover(&mut self) {
        self.since = None;
    }
    pub fn check(&self, now_ms: u64) -> IdleOutcome {
        match self.since {
            Some(t) if now_ms.saturating_sub(t) >= IDLE_LIMIT_MS => {
                IdleOutcome::Stop { reason: "Taken over and not handed back." }
            }
            _ => IdleOutcome::Waiting,
        }
    }
}

#[cfg(target_os = "macos")]
pub use mac::MacTakeoverWatch;

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use crate::input::CU_EVENT_TAG;
    use cu_core::seams::{CuError, TakeoverWatch};
    use cu_protocol::ErrorKind;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicPtr, Ordering};
    use std::sync::mpsc::Sender;
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    type Ref = *mut c_void;

    const FIELD_KEYCODE: u32 = 9;
    const FIELD_USER_DATA: u32 = 42;
    const FLAG_SHIFT: u64 = 0x0002_0000;
    const FLAG_CTRL: u64 = 0x0004_0000;
    const FLAG_ALT: u64 = 0x0008_0000;
    const FLAG_CMD: u64 = 0x0010_0000;
    const TAP_DISABLED_TIMEOUT: u32 = 0xFFFF_FFFE;
    const TAP_DISABLED_USER: u32 = 0xFFFF_FFFF;
    const SESSION_TAP: u32 = 1;
    const HEAD_INSERT: u32 = 0;
    const LISTEN_ONLY: u32 = 1;
    const REENABLE_BUDGET: Duration = Duration::from_millis(100);

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventTapCreate(
            tap: u32,
            place: u32,
            options: u32,
            mask: u64,
            cb: extern "C" fn(Ref, u32, Ref, *mut c_void) -> Ref,
            user: *mut c_void,
        ) -> Ref;
        fn CGEventTapEnable(tap: Ref, enable: bool);
        fn CGEventTapIsEnabled(tap: Ref) -> bool;
        fn CGEventGetIntegerValueField(ev: Ref, field: u32) -> i64;
        fn CGEventGetFlags(ev: Ref) -> u64;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFRunLoopCommonModes: Ref;
        fn CFMachPortCreateRunLoopSource(alloc: Ref, port: Ref, order: isize) -> Ref;
        fn CFRunLoopGetCurrent() -> Ref;
        fn CFRunLoopAddSource(rl: Ref, src: Ref, mode: Ref);
        fn CFRunLoopRun();
        fn CFRunLoopStop(rl: Ref);
    }

    struct Ctx {
        det: Mutex<Detector>,
        latch: Arc<ControlLatch>,
        tx: Mutex<Sender<TakeoverEvent>>,
        t0: Instant,
        tap: AtomicPtr<c_void>,
    }

    impl Ctx {
        fn now(&self) -> u64 {
            self.t0.elapsed().as_millis() as u64
        }
        fn send(&self, e: TakeoverEvent) {
            if let Ok(tx) = self.tx.lock() {
                let _ = tx.send(e);
            }
        }
    }

    fn flags_of(raw: u64) -> KeyFlags {
        KeyFlags {
            shift: raw & FLAG_SHIFT != 0,
            ctrl: raw & FLAG_CTRL != 0,
            alt: raw & FLAG_ALT != 0,
            cmd: raw & FLAG_CMD != 0,
        }
    }

    /// The tap mask: key down/up, flagsChanged, mouse down/up/moved/dragged, scroll.
    fn mask() -> u64 {
        [10u32, 11, 12, 1, 2, 3, 4, 5, 6, 7, 22, 25, 26, 27].iter().fold(0u64, |m, t| m | (1u64 << t))
    }

    extern "C" fn callback(_proxy: Ref, ty: u32, event: Ref, user: *mut c_void) -> Ref {
        // SAFETY: `user` is the `Ctx` leaked by `start`, freed only after the thread ends.
        let ctx = unsafe { &*(user as *const Ctx) };
        if ty == TAP_DISABLED_TIMEOUT || ty == TAP_DISABLED_USER {
            reenable_or_fail_safe(ctx);
            return event;
        }
        let kind = match ty {
            10 => {
                let code = unsafe { CGEventGetIntegerValueField(event, FIELD_KEYCODE) } as u16;
                RawKind::KeyDown { code, flags: flags_of(unsafe { CGEventGetFlags(event) }) }
            }
            11 => RawKind::KeyUp,
            12 => RawKind::FlagsChanged { flags: flags_of(unsafe { CGEventGetFlags(event) }) },
            5 => RawKind::MouseMove,
            1 | 3 | 25 => RawKind::MouseDown,
            2 | 4 | 26 => RawKind::MouseUp,
            6 | 7 | 27 => RawKind::MouseDrag,
            22 => RawKind::Scroll,
            _ => return event,
        };
        let tagged = unsafe { CGEventGetIntegerValueField(event, FIELD_USER_DATA) } == CU_EVENT_TAG;
        let raw = RawEvent { kind, tagged, at_ms: ctx.now() };
        if let Ok(mut det) = ctx.det.lock() {
            det.feed(&raw, &ctx.latch, &mut |t| ctx.send(t));
        }
        event
    }

    /// Re-enables the tap; if it stays off for 100 ms the session fails safe
    /// into `taken-over`.
    fn reenable_or_fail_safe(ctx: &Ctx) {
        eprintln!("warning: takeover event tap was disabled; re-enabling");
        let tap = ctx.tap.load(Ordering::SeqCst);
        let started = Instant::now();
        loop {
            unsafe { CGEventTapEnable(tap, true) };
            if unsafe { CGEventTapIsEnabled(tap) } {
                return;
            }
            if started.elapsed() >= REENABLE_BUDGET {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        ctx.latch.disarm();
        ctx.send(TakeoverEvent::Takeover { cause: TakeoverTrigger::Hotkey, at_ms: ctx.now() });
    }

    struct Running {
        ctx: Arc<Ctx>,
        run_loop: AtomicPtr<c_void>,
        thread: Option<JoinHandle<()>>,
    }

    #[derive(Default)]
    pub struct MacTakeoverWatch {
        running: Option<Running>,
    }

    impl MacTakeoverWatch {
        pub fn new() -> Self {
            Self::default()
        }
    }

    impl TakeoverWatch for MacTakeoverWatch {
        fn start(&mut self, latch: Arc<ControlLatch>, tx: Sender<TakeoverEvent>) -> Result<(), CuError> {
            if self.running.is_some() {
                return Ok(());
            }
            let ctx = Arc::new(Ctx {
                det: Mutex::new(Detector::new()),
                latch,
                tx: Mutex::new(tx),
                t0: Instant::now(),
                tap: AtomicPtr::new(std::ptr::null_mut()),
            });
            let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<usize, String>>();
            let tctx = ctx.clone();
            let thread = std::thread::Builder::new()
                .name("cu-takeover-tap".into())
                .spawn(move || {
                    let user = Arc::as_ptr(&tctx) as *mut c_void;
                    // SAFETY: plain CoreGraphics/CoreFoundation calls; `tctx` outlives the run loop.
                    unsafe {
                        let tap = CGEventTapCreate(SESSION_TAP, HEAD_INSERT, LISTEN_ONLY, mask(), callback, user);
                        if tap.is_null() {
                            let _ = ready_tx.send(Err("could not create the event tap (Input Monitoring?)".into()));
                            return;
                        }
                        tctx.tap.store(tap, Ordering::SeqCst);
                        let src = CFMachPortCreateRunLoopSource(std::ptr::null_mut(), tap, 0);
                        let rl = CFRunLoopGetCurrent();
                        CFRunLoopAddSource(rl, src, kCFRunLoopCommonModes);
                        CGEventTapEnable(tap, true);
                        let _ = ready_tx.send(Ok(rl as usize));
                        CFRunLoopRun();
                    }
                })
                .map_err(|e| CuError::new(ErrorKind::Internal, format!("takeover thread: {e}")))?;
            match ready_rx.recv_timeout(Duration::from_secs(5)) {
                Ok(Ok(rl)) => {
                    self.running = Some(Running {
                        ctx,
                        run_loop: AtomicPtr::new(rl as *mut c_void),
                        thread: Some(thread),
                    });
                    Ok(())
                }
                Ok(Err(m)) => Err(CuError::new(ErrorKind::Permission, m)),
                Err(_) => Err(CuError::new(ErrorKind::Internal, "takeover tap did not start")),
            }
        }

        fn rearm(&mut self, pointer: Point) {
            if let Some(r) = &self.running {
                if let Ok(mut d) = r.ctx.det.lock() {
                    d.rearm(pointer, r.ctx.now());
                }
            }
        }

        fn stop(&mut self) {
            if let Some(mut r) = self.running.take() {
                // SAFETY: the run loop pointer was captured on the tap thread and is stopped before the join.
                unsafe { CFRunLoopStop(r.run_loop.load(Ordering::SeqCst)) };
                if let Some(t) = r.thread.take() {
                    let _ = t.join();
                }
            }
        }
    }

    impl Drop for MacTakeoverWatch {
        fn drop(&mut self) {
            self.stop();
        }
    }
}

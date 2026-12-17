//! Capture: target choice, private-mode binding and masking rules.
//!
//! Frames stay in memory. Screen mode excludes the runtime's own windows; private
//! mode captures one app, bound by pid *and* process start time, and masks each
//! frame to that app's on-screen window rectangles (everything else is black).
//! If the app exits, capture stops with `private-app-gone`; it never falls back
//! to the screen.

use cu_core::geometry::{Point, Rect, Size};
use cu_core::seams::{Capture, CaptureConfig, CaptureTarget, CuError, Frame, FrameSink, Mask, PooledBuf};
use cu_protocol::ErrorKind;
use std::ffi::CString;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// The frame cap for the model path; a reflex loop raises it up to 30.
pub const MODEL_FPS: u8 = 4;
pub const MAX_FPS: u8 = 30;
pub const QUEUE_DEPTH: usize = 3;
/// The review reason when the private app exits.
pub const PRIVATE_APP_GONE: &str = "private-app-gone";

/// `SCStream` minimum frame interval for a requested rate.
pub fn min_frame_interval(max_fps: u8) -> f64 {
    1.0 / f64::from(max_fps.clamp(1, MAX_FPS))
}

/// A display as the choice sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct DisplayInfo {
    pub id: u32,
    pub bounds: Rect,
    pub is_main: bool,
}

/// The display holding the private app's frontmost window, else the main display.
pub fn choose_display(displays: &[DisplayInfo], frontmost_window: Option<Rect>) -> Option<u32> {
    if let Some(w) = frontmost_window {
        let c: Point = w.center();
        if let Some(d) = displays.iter().find(|d| d.bounds.contains(c)) {
            return Some(d.id);
        }
    }
    displays.iter().find(|d| d.is_main).or(displays.first()).map(|d| d.id)
}

/// Whether a running process is the private app we bound: same pid and the same
/// process start time, so a relaunch that reuses the pid is not captured.
pub fn is_bound_app(bound: &CaptureTarget, pid: i32, started_at: u64) -> bool {
    matches!(bound, CaptureTarget::App { pid: p, started_at: s, .. } if *p == pid && *s == started_at)
}

/// The mask for a private-mode frame: keep only the app's on-screen windows.
pub fn private_mask(windows: &[Rect]) -> Mask {
    Mask { keep_only: Some(private_mask_rects(windows)), black: Vec::new() }
}

/// The app's non-empty on-screen window rectangles (layer 0), in points.
pub fn private_mask_rects(windows: &[Rect]) -> Vec<Rect> {
    windows.iter().copied().filter(|r| !r.is_empty()).collect()
}

/// An action point outside the captured display is denied (floor rule `off-display`).
pub fn on_display(display: &Rect, p: Point) -> bool {
    display.contains(p)
}

/// Repack a BGRA buffer whose rows are `stride` bytes into a tight `w*4` x `h` buffer.
/// A short source (or a stride under one row) is zero-filled for the missing rows,
/// never a panic.
pub fn repack_bgra(src: &[u8], stride: usize, w: usize, h: usize) -> Vec<u8> {
    let row = w * 4;
    let mut out = vec![0u8; row * h];
    if stride < row || row == 0 {
        return out;
    }
    for y in 0..h {
        let start = y * stride;
        match src.get(start..start + row) {
            Some(r) => out[y * row..(y + 1) * row].copy_from_slice(r),
            None => break,
        }
    }
    out
}

/// Window numbers (the overlay's NSPanel) excluded from the screen filter, in
/// addition to every window of this process.
static EXCLUDED: Mutex<Vec<u32>> = Mutex::new(Vec::new());
/// The live ScreenCaptureKit handle (as an address, 0 when none), so a registry
/// change re-applies the filter.
static ACTIVE: Mutex<usize> = Mutex::new(0);

pub fn excluded_windows() -> Vec<u32> {
    EXCLUDED.lock().map(|v| v.clone()).unwrap_or_default()
}

pub fn register_excluded_window(window_number: u32) {
    let added = EXCLUDED.lock().map(|mut v| {
        let new = !v.contains(&window_number);
        if new {
            v.push(window_number);
        }
        new
    });
    // Every overlay line registers its window; only a new id changes the filter.
    if added.unwrap_or(false) {
        apply_excluded();
    }
}

pub fn unregister_excluded_window(window_number: u32) {
    if let Ok(mut v) = EXCLUDED.lock() {
        v.retain(|w| *w != window_number);
    }
    apply_excluded();
}

fn apply_excluded() {
    #[cfg(target_os = "macos")]
    {
        // The lock is held across the call: `stop` clears the handle under it, so the
        // Swift object cannot be released while this call is inside it.
        if let Ok(h) = ACTIVE.lock() {
            if *h != 0 {
                let ids = excluded_windows();
                unsafe { ffi::cu_sck_set_excluded(*h as *mut _, ids.as_ptr(), ids.len()) };
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod ffi {
    use std::ffi::{c_char, c_void};
    pub type FrameCb = extern "C" fn(*mut c_void, *const u8, usize, usize, usize, f64, f64, f64);
    pub type EventCb = extern "C" fn(*mut c_void, i32);
    extern "C" {
        pub fn cu_sck_preflight() -> bool;
        pub fn cu_sck_request() -> bool;
        #[allow(clippy::too_many_arguments)]
        pub fn cu_sck_start(
            mode: i32, display: u32, pid: i32, started_at: u64, bundle: *const c_char, fps: i32,
            cursor: bool, excl: *const u32, nexcl: usize, fcb: FrameCb, ecb: EventCb, ctx: *mut c_void,
        ) -> *mut c_void;
        pub fn cu_sck_retarget(h: *mut c_void, mode: i32, display: u32, pid: i32, started_at: u64) -> bool;
        pub fn cu_sck_set_excluded(h: *mut c_void, ids: *const u32, n: usize) -> bool;
        pub fn cu_sck_windows(h: *mut c_void, out: *mut f64, cap: usize) -> usize;
        pub fn cu_sck_stop(h: *mut c_void);
    }
}

/// Whether Screen Recording is granted (does not prompt).
pub fn screen_recording_granted() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe { ffi::cu_sck_preflight() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// Ask for Screen Recording; true when already granted.
pub fn request_screen_recording() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe { ffi::cu_sck_request() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// State shared with the Swift callbacks.
struct Shared {
    sink: FrameSink,
    n: AtomicU64,
    gone: AtomicBool,
}

#[cfg(target_os = "macos")]
extern "C" fn on_frame(ctx: *mut std::ffi::c_void, p: *const u8, stride: usize, w: usize, h: usize, scale: f64, ox: f64, oy: f64) {
    if ctx.is_null() || p.is_null() {
        return;
    }
    let sh = unsafe { &*(ctx as *const Shared) };
    let src = unsafe { std::slice::from_raw_parts(p, stride * h) };
    let frame = Frame {
        n: sh.n.fetch_add(1, Ordering::SeqCst),
        at: Instant::now(),
        px: Size::new(w as f64, h as f64),
        scale,
        origin: Point::new(ox, oy),
        bgra: PooledBuf::from_vec(repack_bgra(src, stride, w, h)),
        complete: true,
    };
    // Never block the callback: a full queue drops this frame.
    let _ = sh.sink.try_send(frame);
}

#[cfg(target_os = "macos")]
extern "C" fn on_event(ctx: *mut std::ffi::c_void, kind: i32) {
    if !ctx.is_null() && kind == 1 {
        unsafe { &*(ctx as *const Shared) }.gone.store(true, Ordering::SeqCst);
    }
}

/// The macOS ScreenCaptureKit capture.
pub struct MacCapture {
    running: bool,
    handle: usize,
    /// The `Arc<Shared>` reference the Swift layer holds (as a raw pointer) until `stop` has returned.
    ctx: usize,
    shared: Option<Arc<Shared>>,
    target: Option<CaptureTarget>,
}

// The handle is an opaque pointer used only through the thread-safe Swift layer.
unsafe impl Send for MacCapture {}

impl MacCapture {
    pub fn new() -> Self {
        MacCapture { running: false, handle: 0, ctx: 0, shared: None, target: None }
    }

    /// True once, after the private app exited and capture stopped (`private-app-gone`).
    pub fn take_private_gone(&self) -> bool {
        self.shared.as_ref().is_some_and(|s| s.gone.swap(false, Ordering::SeqCst))
    }

    /// The mask for the current frames: in private mode, keep only the app's windows.
    pub fn current_mask(&self) -> Option<Mask> {
        #[cfg(target_os = "macos")]
        {
            if self.handle == 0 || !matches!(self.target, Some(CaptureTarget::App { .. })) {
                return None;
            }
            let mut buf = vec![0f64; 64 * 4];
            let n = unsafe { ffi::cu_sck_windows(self.handle as *mut _, buf.as_mut_ptr(), 64) };
            let rects: Vec<Rect> = buf.chunks_exact(4).take(n).map(|c| Rect::new(c[0], c[1], c[2], c[3])).collect();
            Some(private_mask(&rects))
        }
        #[cfg(not(target_os = "macos"))]
        {
            None
        }
    }
}

impl Default for MacCapture {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for MacCapture {
    fn drop(&mut self) {
        self.stop();
    }
}

fn target_parts(t: &CaptureTarget) -> (i32, u32, i32, u64, CString) {
    match t {
        CaptureTarget::Display { id } => (0, *id, 0, 0, CString::default()),
        CaptureTarget::App { pid, bundle_id, started_at } => {
            (1, 0, *pid, *started_at, CString::new(bundle_id.replace('\0', "")).unwrap_or_default())
        }
    }
}

impl Capture for MacCapture {
    fn start(&mut self, cfg: CaptureConfig, sink: FrameSink) -> Result<(), CuError> {
        if cfg.max_fps == 0 || cfg.max_fps > MAX_FPS {
            return Err(CuError::new(ErrorKind::Capture, "max_fps must be 1..=30"));
        }
        if self.running {
            return Err(CuError::new(ErrorKind::Capture, "capture already running"));
        }
        #[cfg(target_os = "macos")]
        {
            if !screen_recording_granted() {
                return Err(CuError::new(
                    ErrorKind::Permission,
                    "Screen Recording is not granted; run `worca-cu permissions request` and approve it",
                ));
            }
            let shared = Arc::new(Shared { sink, n: AtomicU64::new(0), gone: AtomicBool::new(false) });
            let (mode, display, pid, started, bundle) = target_parts(&cfg.target);
            let ids = excluded_windows();
            let ctx = Arc::into_raw(shared.clone()) as *mut std::ffi::c_void;
            let h = unsafe {
                ffi::cu_sck_start(
                    mode, display, pid, started, bundle.as_ptr(), i32::from(cfg.max_fps), cfg.show_cursor,
                    ids.as_ptr(), ids.len(), on_frame, on_event, ctx,
                )
            };
            if h.is_null() {
                // Swift started nothing, so nothing holds the context.
                drop(unsafe { Arc::from_raw(ctx as *const Shared) });
                return Err(CuError::new(ErrorKind::Capture, "could not start ScreenCaptureKit capture (target not found or stream failed)"));
            }
            self.handle = h as usize;
            self.ctx = ctx as usize;
            if let Ok(mut a) = ACTIVE.lock() {
                *a = self.handle;
            }
            self.shared = Some(shared);
            self.target = Some(cfg.target);
            self.running = true;
            Ok(())
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (sink, cfg);
            Err(CuError::new(ErrorKind::Capture, "ScreenCaptureKit is only available on macOS"))
        }
    }

    fn retarget(&mut self, target: CaptureTarget) -> Result<(), CuError> {
        if !self.running {
            return Err(CuError::new(ErrorKind::Capture, "capture is not running"));
        }
        #[cfg(target_os = "macos")]
        {
            let (mode, display, pid, started, _) = target_parts(&target);
            let ok = unsafe { ffi::cu_sck_retarget(self.handle as *mut _, mode, display, pid, started) };
            if !ok {
                return Err(CuError::new(ErrorKind::Capture, "retarget failed (target not found)"));
            }
            self.target = Some(target);
            Ok(())
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = target;
            Err(CuError::new(ErrorKind::Capture, "ScreenCaptureKit is only available on macOS"))
        }
    }

    fn stop(&mut self) {
        #[cfg(target_os = "macos")]
        if self.handle != 0 {
            if let Ok(mut a) = ACTIVE.lock() {
                if *a == self.handle {
                    *a = 0;
                }
            }
            // Swift guarantees no callback runs once `cu_sck_stop` returns; only then is the context released.
            unsafe { ffi::cu_sck_stop(self.handle as *mut _) };
            self.handle = 0;
            if self.ctx != 0 {
                drop(unsafe { Arc::from_raw(self.ctx as *const Shared) });
                self.ctx = 0;
            }
        }
        self.running = false;
        // `shared` stays so a `private-app-gone` raised just before stop is still readable.
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(id: u32, x: f64, main: bool) -> DisplayInfo {
        DisplayInfo { id, bounds: Rect::new(x, 0.0, 1000.0, 800.0), is_main: main }
    }

    #[test]
    fn display_follows_private_window_else_main() {
        let ds = [d(1, 0.0, true), d(2, 1000.0, false)];
        assert_eq!(choose_display(&ds, Some(Rect::new(1100.0, 50.0, 300.0, 200.0))), Some(2));
        assert_eq!(choose_display(&ds, None), Some(1));
    }

    #[test]
    fn reused_pid_with_new_start_time_is_not_bound() {
        let t = CaptureTarget::App { pid: 7, bundle_id: "x".into(), started_at: 100 };
        assert!(is_bound_app(&t, 7, 100));
        assert!(!is_bound_app(&t, 7, 101));
    }

    #[test]
    fn frame_interval_clamps() {
        assert_eq!(min_frame_interval(4), 0.25);
        assert_eq!(min_frame_interval(200), 1.0 / 30.0);
    }
}

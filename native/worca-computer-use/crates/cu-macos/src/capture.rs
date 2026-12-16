//! Capture: target choice, private-mode binding and masking rules.
//!
//! Frames stay in memory. Screen mode excludes the runtime's own windows; private
//! mode captures one app, bound by pid *and* process start time, and masks each
//! frame to that app's on-screen window rectangles (everything else is black).
//! If the app exits, capture stops with `private-app-gone`; it never falls back
//! to the screen.

use cu_core::geometry::{Point, Rect};
use cu_core::seams::{Capture, CaptureConfig, CaptureTarget, CuError, FrameSink, Mask};
use cu_protocol::ErrorKind;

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

/// The macOS ScreenCaptureKit capture.
pub struct MacCapture {
    running: bool,
}

impl MacCapture {
    pub fn new() -> Self {
        MacCapture { running: false }
    }
}

impl Default for MacCapture {
    fn default() -> Self {
        Self::new()
    }
}

fn unavailable() -> CuError {
    CuError::new(
        ErrorKind::Capture,
        "ScreenCaptureKit binding is not linked in this build (cu-macos needs an Objective-C bridge dependency)",
    )
}

impl Capture for MacCapture {
    fn start(&mut self, cfg: CaptureConfig, _sink: FrameSink) -> Result<(), CuError> {
        if cfg.max_fps == 0 || cfg.max_fps > MAX_FPS {
            return Err(CuError::new(ErrorKind::Capture, "max_fps must be 1..=30"));
        }
        Err(unavailable())
    }

    fn retarget(&mut self, _target: CaptureTarget) -> Result<(), CuError> {
        Err(unavailable())
    }

    fn stop(&mut self) {
        self.running = false;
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

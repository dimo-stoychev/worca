#![cfg(target_os = "linux")]
mod common;

use common::*;
use cu_core::geometry::Rect;
use cu_core::seams::{Capture, CaptureConfig, CaptureTarget, ChangeGate, Mask, FRAME_QUEUE};
use cu_linux_x11::capture::X11Capture;
use cu_macos::encode::apply_mask;
use cu_macos::gate::LumaGate;
use std::sync::mpsc::sync_channel;
use std::time::{Duration, Instant};

fn cfg() -> CaptureConfig {
    CaptureConfig { target: CaptureTarget::Display { id: 0 }, max_fps: 4, show_cursor: false, exclude_own_windows: true }
}

/// Frames from the capture for `d`, through a fresh gate: (frames seen, frames the gate called changed).
fn run_for(cap: &mut X11Capture, d: Duration) -> (usize, usize) {
    let (tx, rx) = sync_channel(FRAME_QUEUE);
    cap.start(cfg(), tx).unwrap();
    let mut gate = LumaGate::new();
    let (mut frames, mut changed) = (0, 0);
    let end = Instant::now() + d;
    while let Some(left) = end.checked_duration_since(Instant::now()) {
        if let Ok(f) = rx.recv_timeout(left) {
            frames += 1;
            changed += gate.check(&f).is_some() as usize;
        }
    }
    cap.stop();
    (frames, changed)
}

#[test]
fn an_unchanged_screen_yields_only_heartbeats() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, root) = x.connect();
    window(&c, root, (0, 0, 1280, 800), 0x000000);
    let mut cap = X11Capture::new(&x.display);
    let (frames, changed) = run_for(&mut cap, Duration::from_millis(2500));
    assert!(frames >= 2, "frames keep coming");
    assert_eq!(changed, 1, "only the first frame is a change");
}

#[test]
fn a_one_pixel_glyph_change_is_detected() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, root) = x.connect();
    let w = window(&c, root, (0, 0, 1280, 800), 0x000000);
    let (tx, rx) = sync_channel(FRAME_QUEUE);
    let mut cap = X11Capture::new(&x.display);
    cap.start(cfg(), tx).unwrap();
    let mut gate = LumaGate::new();
    let first = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(gate.check(&first).is_some());
    // Pixel (2,2) is a sample point of the 256x160 grid on a 1280x800 screen.
    pixel(&c, w, 2, 2, 0xffffff);
    let end = Instant::now() + Duration::from_secs(3);
    let mut seen = false;
    while Instant::now() < end && !seen {
        if let Ok(f) = rx.recv_timeout(Duration::from_millis(500)) {
            seen = gate.check(&f).is_some();
        }
    }
    cap.stop();
    assert!(seen, "the gate reports the 1 px change");
}

#[test]
fn keep_only_blacks_out_a_second_magenta_window() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, root) = x.connect();
    window(&c, root, (0, 0, 400, 400), 0x0000ff);
    window(&c, root, (600, 0, 400, 400), 0xff00ff);
    let (tx, rx) = sync_channel(FRAME_QUEUE);
    let mut cap = X11Capture::new(&x.display);
    cap.start(cfg(), tx).unwrap();
    std::thread::sleep(Duration::from_millis(500));
    let f = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    cap.stop();
    let mask = Mask { keep_only: Some(vec![Rect::new(0.0, 0.0, 400.0, 400.0)]), black: vec![] };
    let out = apply_mask(&f, &mask);
    let px = |x: usize, y: usize| out[(y * 1280 + x) * 4..][..3].to_vec();
    assert_eq!(px(700, 100), [0, 0, 0], "the magenta window is black");
    assert_eq!(px(100, 100), [255, 0, 0], "the kept window is blue (BGR in memory)");
}

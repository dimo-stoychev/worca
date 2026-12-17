//! Reference-Mac only: private mode must not leak a magenta window behind the test app.
#![cfg(target_os = "macos")]

use cu_macos::capture::private_mask_rects;
use cu_core::geometry::Rect;

#[test]
fn private_mask_covers_only_app_windows() {
    let windows = [Rect::new(100.0, 100.0, 300.0, 200.0)];
    let masks = private_mask_rects(&windows);
    assert_eq!(masks, vec![Rect::new(100.0, 100.0, 300.0, 200.0)]);
}

#[test]
#[ignore = "needs Screen Recording grant and testapps/ColorWindow.app on a reference Mac"]
fn private_mode_frames_have_no_magenta() {
    // Launch testapps/ColorWindow.app (blue) with a magenta window behind it,
    // start capture in private mode on the app, and scan frames for 0xFF00FF.
    // Run manually: cargo test -p cu-macos --test capture_mac -- --ignored
    use cu_core::seams::{Capture, CaptureConfig, CaptureTarget};
    let mut cap = cu_macos::capture::MacCapture::new();
    let (tx, rx) = std::sync::mpsc::sync_channel(3);
    let cfg = CaptureConfig {
        target: CaptureTarget::App { pid: 0, bundle_id: "dev.worca.ColorWindow".into(), started_at: 0 },
        max_fps: 4,
        show_cursor: true,
        exclude_own_windows: true,
    };
    cap.start(cfg, tx).unwrap();
    let f = rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    cap.stop();
    let magenta = f.bgra.as_slice().chunks_exact(4).any(|p| p[0] > 200 && p[1] < 60 && p[2] > 200);
    assert!(!magenta);
}

fn cfg(target: cu_core::seams::CaptureTarget) -> cu_core::seams::CaptureConfig {
    cu_core::seams::CaptureConfig { target, max_fps: 4, show_cursor: true, exclude_own_windows: true }
}

#[test]
#[ignore = "needs Screen Recording grant on a reference Mac"]
fn screen_capture_delivers_a_frame_matching_display_scale() {
    use cu_core::seams::{Capture, CaptureTarget};
    let mut cap = cu_macos::capture::MacCapture::new();
    let (tx, rx) = std::sync::mpsc::sync_channel(3);
    cap.start(cfg(CaptureTarget::Display { id: 0 }), tx).unwrap();
    let f = rx.recv_timeout(std::time::Duration::from_secs(5)).expect("a frame within 5 s");
    cap.stop();
    cap.stop(); // idempotent
    assert!(f.scale >= 1.0);
    assert_eq!(f.bgra.as_slice().len(), (f.px.w as usize) * (f.px.h as usize) * 4);
}

#[test]
#[ignore = "needs Screen Recording grant and a running app on a reference Mac"]
fn private_retarget_and_app_quit_report_private_app_gone() {
    use cu_core::seams::{Capture, CaptureTarget};
    // Launch the target app first (e.g. `open -a TextEdit`), then run with --ignored.
    let bundle = std::env::var("WORCA_CU_TEST_BUNDLE").unwrap_or_else(|_| "com.apple.TextEdit".into());
    let mut cap = cu_macos::capture::MacCapture::new();
    let (tx, rx) = std::sync::mpsc::sync_channel(3);
    let app = CaptureTarget::App { pid: 0, bundle_id: bundle, started_at: 0 };
    cap.start(cfg(app.clone()), tx).unwrap();
    rx.recv_timeout(std::time::Duration::from_secs(5)).expect("a private frame");
    assert!(cap.current_mask().is_some());
    cap.retarget(CaptureTarget::Display { id: 0 }).unwrap();
    cap.retarget(app).unwrap();
    // Quit the app by hand within 60 s; capture must stop with private-app-gone.
    let t = std::time::Instant::now();
    while !cap.take_private_gone() {
        assert!(t.elapsed().as_secs() < 60, "quit the private app to finish this check");
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    cap.stop();
}

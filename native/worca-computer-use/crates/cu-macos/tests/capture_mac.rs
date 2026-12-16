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

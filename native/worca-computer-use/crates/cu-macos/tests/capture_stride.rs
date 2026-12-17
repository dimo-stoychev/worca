//! Pure capture helpers: no screen needed.
use cu_macos::capture::{
    excluded_windows, min_frame_interval, register_excluded_window, repack_bgra,
    unregister_excluded_window,
};

#[test]
fn repack_identity_when_tight() {
    let src: Vec<u8> = (0..16).collect();
    assert_eq!(repack_bgra(&src, 8, 2, 2), src);
}

#[test]
fn repack_drops_row_padding() {
    // 2x2 px, stride 12 (4 bytes padding per row).
    let src = vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9, 10, 11, 12, 13, 14, 15, 16, 17, 9, 9, 9, 9];
    assert_eq!(repack_bgra(&src, 12, 2, 2), vec![1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17]);
}

#[test]
fn repack_short_buffer_is_zero_filled_not_a_panic() {
    let src = vec![1, 2, 3, 4, 5, 6, 7, 8]; // only one 2px row of a 2x2 frame
    assert_eq!(repack_bgra(&src, 8, 2, 2), vec![1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert_eq!(repack_bgra(&[], 8, 2, 1), vec![0; 8]);
}

#[test]
fn repack_one_by_one_and_bad_stride() {
    assert_eq!(repack_bgra(&[1, 2, 3, 4, 99, 99], 6, 1, 1), vec![1, 2, 3, 4]);
    // A stride smaller than a row is nonsense: zero-filled, never a panic.
    assert_eq!(repack_bgra(&[1, 2, 3, 4, 5, 6, 7, 8], 4, 2, 1), vec![0; 8]);
}

#[test]
fn excluded_registry_dedupes_and_unregisters() {
    register_excluded_window(901);
    register_excluded_window(901);
    register_excluded_window(902);
    let ids = excluded_windows();
    assert_eq!(ids.iter().filter(|i| **i == 901).count(), 1);
    assert!(ids.contains(&902));
    unregister_excluded_window(901);
    unregister_excluded_window(901);
    assert!(!excluded_windows().contains(&901));
    unregister_excluded_window(902);
    assert!(!excluded_windows().contains(&902));
}

#[test]
fn frame_interval_clamps() {
    assert_eq!(min_frame_interval(0), 1.0);
    assert_eq!(min_frame_interval(30), 1.0 / 30.0);
    assert_eq!(min_frame_interval(255), 1.0 / 30.0);
}

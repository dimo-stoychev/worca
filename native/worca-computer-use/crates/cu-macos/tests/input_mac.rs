//! Reference-Mac tests. Written, not run in CI: they need a logged-in session,
//! the Accessibility permission and `targets.html` open in the front window.
#![cfg(target_os = "macos")]

use cu_core::latch::ControlLatch;
use cu_core::seams::Input;
use cu_macos::input::{held_modifiers_down, MacInput};

#[test]
#[ignore = "reference Mac only"]
fn release_all_leaves_nothing_held() {
    let input = MacInput::new().expect("event source");
    let latch = ControlLatch::new();
    input.press_modifier_for_test(cu_macos::input::Modifier::Cmd, &latch).unwrap();
    input.release_all().unwrap();
    assert!(held_modifiers_down().is_empty());
}

#[test]
#[ignore = "reference Mac only"]
fn disarmed_latch_posts_nothing() {
    let input = MacInput::new().expect("event source");
    let latch = ControlLatch::new();
    latch.disarm();
    assert!(!latch.armed());
    let n = input.press_modifier_for_test(cu_macos::input::Modifier::Cmd, &latch).unwrap();
    assert_eq!(n, 0);
    // release_all is the one path allowed to post while disarmed.
    input.release_all().unwrap();
}

#[test]
#[ignore = "reference Mac only"]
fn release_all_returns_within_a_second() {
    let input = MacInput::new().expect("event source");
    let latch = ControlLatch::new();
    input.press_modifier_for_test(cu_macos::input::Modifier::Cmd, &latch).unwrap();
    let t = std::time::Instant::now();
    input.release_all().unwrap();
    assert!(t.elapsed() < std::time::Duration::from_secs(1), "release_all took {:?}", t.elapsed());
    assert!(held_modifiers_down().is_empty());
}

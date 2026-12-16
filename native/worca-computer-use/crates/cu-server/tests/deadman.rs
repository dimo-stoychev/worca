use cu_core::latch::ControlLatch;
use cu_fake_platform::FakeInput;
use cu_protocol::EndStatus;
use cu_server::deadman::{Deadman, DEADMAN_WINDOW};
use std::sync::Arc;
use std::time::Duration;

fn setup() -> (Deadman, Arc<ControlLatch>, FakeInput) {
    let latch = Arc::new(ControlLatch::new());
    let input = FakeInput::new();
    let d = Deadman::new(latch.clone(), Arc::new(input.clone()), Duration::ZERO);
    (d, latch, input)
}

#[test]
fn silence_for_15s_ends_lost_control_plane_and_releases_once() {
    let (d, latch, input) = setup();
    d.touch(Duration::from_secs(1));
    assert_eq!(d.check(Duration::from_secs(15)), None);
    assert!(latch.armed());
    let end = d.check(Duration::from_secs(1) + DEADMAN_WINDOW);
    assert_eq!(end, Some(EndStatus::LostControlPlane));
    assert!(!latch.armed());
    assert_eq!(d.check(Duration::from_secs(60)), None);
    assert_eq!(input.released(), 1);
}

#[test]
fn a_frame_resets_the_window() {
    let (d, latch, _input) = setup();
    d.touch(Duration::from_secs(10));
    assert_eq!(d.check(Duration::from_secs(24)), None);
    assert!(latch.armed());
}

#[test]
fn ws_close_without_stop_waits_the_same_window() {
    let (d, _latch, input) = setup();
    d.touch(Duration::from_secs(3));
    d.stream_closed(Duration::from_secs(5));
    assert_eq!(d.check(Duration::from_secs(19)), None);
    assert_eq!(d.check(Duration::from_secs(5) + DEADMAN_WINDOW), Some(EndStatus::LostControlPlane));
    assert_eq!(input.released(), 1);
}

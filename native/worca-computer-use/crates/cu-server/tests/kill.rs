use cu_core::latch::ControlLatch;
use cu_fake_platform::FakeInput;
use cu_protocol::EndStatus;
use cu_server::deadman::Deadman;
use std::sync::Arc;
use std::time::Duration;

#[test]
fn kill_stops_posting_and_releases_before_returning() {
    let latch = Arc::new(ControlLatch::new());
    let input = FakeInput::new();
    let d = Deadman::new(latch.clone(), Arc::new(input.clone()), Duration::ZERO);
    let before = input.posts().len();
    assert_eq!(d.kill(), EndStatus::Killed);
    assert!(!latch.armed());
    assert_eq!(input.released(), 1);
    assert_eq!(input.posts().len(), before, "no posts after the latch clears");
    // a second kill does not release twice
    assert_eq!(d.kill(), EndStatus::Killed);
    assert_eq!(input.released(), 1);
}

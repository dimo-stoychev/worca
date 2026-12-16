//! Reference-Mac suite: the real event tap. Run by the bench suite `takeover`.
#![cfg(target_os = "macos")]

use cu_core::latch::ControlLatch;
use cu_core::seams::{TakeoverEvent, TakeoverWatch};
use cu_macos::takeover::MacTakeoverWatch;
use std::sync::mpsc::channel;
use std::sync::Arc;
use std::time::Duration;

#[test]
#[ignore = "needs a reference Mac with Input Monitoring granted and a person to move the mouse"]
fn a_human_click_disarms_the_latch_and_sends_a_takeover() {
    let latch = Arc::new(ControlLatch::new());
    let (tx, rx) = channel();
    let mut w = MacTakeoverWatch::new();
    w.start(latch.clone(), tx).expect("tap");
    let ev = rx.recv_timeout(Duration::from_secs(30)).expect("click the mouse within 30s");
    assert!(matches!(ev, TakeoverEvent::Takeover { .. }));
    assert!(!latch.armed());
    w.stop();
}

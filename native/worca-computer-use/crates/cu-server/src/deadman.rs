//! The dead-man switch and kill. Time is passed in (monotonic offset from the
//! session start), so tests need no real clock and the poller owns the tick.

use cu_core::latch::ControlLatch;
use cu_core::seams::Input;
use cu_protocol::EndStatus;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Silence from worca that ends a session.
pub const DEADMAN_WINDOW: Duration = Duration::from_secs(15);

struct State {
    last_frame: Duration,
    ended: bool,
}

pub struct Deadman {
    latch: Arc<ControlLatch>,
    input: Arc<dyn Input>,
    state: Mutex<State>,
}

impl Deadman {
    pub fn new(latch: Arc<ControlLatch>, input: Arc<dyn Input>, started: Duration) -> Self {
        Deadman { latch, input, state: Mutex::new(State { last_frame: started, ended: false }) }
    }

    /// A frame arrived from worca.
    pub fn touch(&self, now: Duration) {
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if now > s.last_frame {
            s.last_frame = now;
        }
    }

    /// The stream WS closed without a `stop`. A reconnect is not supported in
    /// v1, so the same window runs from the close.
    pub fn stream_closed(&self, now: Duration) {
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        s.last_frame = now;
    }

    /// Returns `LostControlPlane` once, when the window has passed.
    pub fn check(&self, now: Duration) -> Option<EndStatus> {
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if s.ended || now.saturating_sub(s.last_frame) < DEADMAN_WINDOW {
            return None;
        }
        s.ended = true;
        self.stop_posting();
        Some(EndStatus::LostControlPlane)
    }

    /// Kill: clears the latch and returns only after `release_all` has returned.
    pub fn kill(&self) -> EndStatus {
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !s.ended {
            s.ended = true;
            self.stop_posting();
        }
        EndStatus::Killed
    }

    fn stop_posting(&self) {
        self.latch.disarm();
        let _ = self.input.release_all();
    }
}

//! The control latch: the one rule that makes `postsAfterStop == 0` hold.
//!
//! `Input::post` checks `armed()` immediately before every single OS event post;
//! a click re-checks between down and up, a type action before each key.
//! `disarm()` is called inside the takeover tap callback and by kill and the
//! dead-man switch, so no hop or queue sits between the cause and the stop.

use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};

const ARMED: u8 = 1;
const DISARMED: u8 = 0;

#[derive(Debug)]
pub struct ControlLatch {
    state: AtomicU8,
    generation: AtomicU64,
}

impl ControlLatch {
    /// A latch that lets input through.
    pub fn new() -> Self {
        ControlLatch { state: AtomicU8::new(ARMED), generation: AtomicU64::new(0) }
    }

    /// True while posting is allowed. Lock-free, safe from a tap callback.
    pub fn armed(&self) -> bool {
        self.state.load(Ordering::SeqCst) == ARMED
    }

    /// Stops all posting at once. Returns true when this call did it.
    pub fn disarm(&self) -> bool {
        let was = self.state.swap(DISARMED, Ordering::SeqCst);
        if was == ARMED {
            self.generation.fetch_add(1, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    /// Lets posting resume (handback). Returns true when this call did it.
    pub fn arm(&self) -> bool {
        let was = self.state.swap(ARMED, Ordering::SeqCst);
        if was == DISARMED {
            self.generation.fetch_add(1, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    /// Changes on every arm and disarm, so a poster can tell that the latch
    /// flipped and flipped back while it was working.
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }
}

impl Default for ControlLatch {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn starts_armed_and_disarm_is_idempotent() {
        let l = ControlLatch::new();
        assert!(l.armed());
        assert!(l.disarm());
        assert!(!l.disarm());
        assert!(!l.armed());
        assert_eq!(l.generation(), 1);
    }

    #[test]
    fn a_flip_and_flip_back_changes_the_generation() {
        let l = ControlLatch::new();
        let g = l.generation();
        l.disarm();
        l.arm();
        assert!(l.armed());
        assert_ne!(l.generation(), g);
    }

    #[test]
    fn disarm_is_seen_from_another_thread() {
        let l = Arc::new(ControlLatch::new());
        let l2 = l.clone();
        std::thread::spawn(move || {
            l2.disarm();
        })
        .join()
        .unwrap();
        assert!(!l.armed());
    }
}

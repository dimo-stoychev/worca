//! The frame scheduler: one slot per provider, newest frame wins, never a queue.
//! Time is passed in (a `Duration` since session start), so tests use a paused clock.

use crate::prompt::UsageDelta;
use std::time::Duration;

/// A frame goes out at least this often.
pub const HEARTBEAT: Duration = Duration::from_secs(2);

#[derive(Debug)]
pub struct FrameScheduler<F: Clone> {
    interval: Duration,
    /// The pending frame and whether it is a post-action frame.
    slot: Option<(F, bool)>,
    last_frame: Option<F>,
    last_sent: Option<Duration>,
    dropped: u64,
}

impl<F: Clone> FrameScheduler<F> {
    /// `max_fps` is the provider's `FramePolicy.max_fps`.
    pub fn new(max_fps: f32) -> Self {
        let interval = if max_fps > 0.0 {
            Duration::from_secs_f32(1.0 / max_fps)
        } else {
            HEARTBEAT
        };
        FrameScheduler { interval, slot: None, last_frame: None, last_sent: None, dropped: 0 }
    }

    /// A change-gate report. Replaces a frame still waiting in the slot.
    pub fn offer(&mut self, frame: F) {
        let urgent = self.slot.as_ref().map_or(false, |s| s.1);
        self.put(frame, urgent);
    }

    /// The frame taken right after an action settled; it keeps its priority
    /// even if a newer change frame replaces it.
    pub fn action_settled(&mut self, frame: F) {
        self.put(frame, true);
    }

    fn put(&mut self, frame: F, urgent: bool) {
        if self.slot.is_some() {
            self.dropped += 1;
        }
        self.slot = Some((frame, urgent));
    }

    /// The frame to send at `now`, if any. At most one per `1/max_fps`.
    pub fn poll(&mut self, now: Duration) -> Option<F> {
        let due = match self.last_sent {
            None => true,
            Some(t) => now >= t + self.interval,
        };
        if !due {
            return None;
        }
        if let Some((f, _)) = self.slot.take() {
            self.last_sent = Some(now);
            self.last_frame = Some(f.clone());
            return Some(f);
        }
        // Heartbeat: resend the newest frame when nothing has gone out for 2 s.
        let quiet = self.last_sent.map_or(false, |t| now >= t + HEARTBEAT);
        if quiet {
            self.last_sent = Some(now);
            return self.last_frame.clone();
        }
        None
    }

    /// Frames replaced before they were sent. A debug counter only.
    pub fn dropped(&self) -> u64 {
        self.dropped
    }
}

/// Adds up everything a `usage` frame reports. It prices nothing.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct UsageAccumulator {
    pub tokens: UsageDelta,
    pub frames_sent: u64,
    pub audio_seconds: f64,
    pub session_seconds: f64,
}

impl UsageAccumulator {
    pub fn add_delta(&mut self, d: &UsageDelta) {
        self.tokens.add(d);
    }
    pub fn frame_sent(&mut self) {
        self.frames_sent += 1;
    }
    /// `samples` of PCM16 audio at `rate` Hz.
    pub fn audio_sent(&mut self, samples: usize, rate: u32) {
        if rate > 0 {
            self.audio_seconds += samples as f64 / f64::from(rate);
        }
    }
    pub fn set_session(&mut self, now: Duration) {
        self.session_seconds = now.as_secs_f64();
    }
}

/// A cumulative `usage` frame is due every 5 s.
pub fn usage_due(last: Option<Duration>, now: Duration) -> bool {
    last.map_or(true, |t| now >= t + Duration::from_secs(5))
}

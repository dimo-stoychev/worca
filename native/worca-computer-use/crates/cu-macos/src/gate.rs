//! The change gate: a 256x160 luma grid sampled at cell centres.
//!
//! These values come from Freefall's `FrameGate.swift`, which found that a
//! 32x20 grid missed typed characters. A frame is "changed" when any sample
//! differs from the baseline by more than `THRESHOLD`. The baseline is replaced
//! only when a change is reported, so slow changes add up.

use cu_core::geometry::Rect;
use cu_core::seams::{ChangeGate, Frame};
use std::time::{Duration, Instant};

pub const GRID_W: usize = 256;
pub const GRID_H: usize = 160;
pub const THRESHOLD: i16 = 6;
/// One frame at least this often when nothing changed.
pub const HEARTBEAT: Duration = Duration::from_secs(2);

/// Luma of a BGRA pixel: `(B*29 + G*150 + R*77) >> 8`.
#[inline]
pub fn luma(b: u8, g: u8, r: u8) -> u8 {
    ((b as u32 * 29 + g as u32 * 150 + r as u32 * 77) >> 8) as u8
}

pub struct LumaGate {
    baseline: Option<Vec<u8>>,
    dims: (usize, usize),
}

impl LumaGate {
    pub fn new() -> Self {
        LumaGate { baseline: None, dims: (0, 0) }
    }

    fn sample(f: &Frame, w: usize, h: usize) -> Option<Vec<u8>> {
        let buf = f.bgra.as_slice();
        if w == 0 || h == 0 || buf.len() < w * h * 4 {
            return None;
        }
        let mut out = Vec::with_capacity(GRID_W * GRID_H);
        for gy in 0..GRID_H {
            let y = ((gy * 2 + 1) * h / (GRID_H * 2)).min(h - 1);
            for gx in 0..GRID_W {
                let x = ((gx * 2 + 1) * w / (GRID_W * 2)).min(w - 1);
                let i = (y * w + x) * 4;
                out.push(luma(buf[i], buf[i + 1], buf[i + 2]));
            }
        }
        Some(out)
    }
}

impl Default for LumaGate {
    fn default() -> Self {
        Self::new()
    }
}

impl ChangeGate for LumaGate {
    /// The first frame (or a resized one) reports the whole frame. A malformed
    /// buffer reports nothing and leaves the baseline alone.
    fn check(&mut self, f: &Frame) -> Option<Rect> {
        let (w, h) = (f.px.w as usize, f.px.h as usize);
        let cur = Self::sample(f, w, h)?;
        let whole = Rect::new(0.0, 0.0, w as f64, h as f64);
        let base = match (&self.baseline, self.dims == (w, h)) {
            (Some(b), true) => b,
            _ => {
                self.baseline = Some(cur);
                self.dims = (w, h);
                return Some(whole);
            }
        };
        let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0usize, 0usize);
        for gy in 0..GRID_H {
            for gx in 0..GRID_W {
                let i = gy * GRID_W + gx;
                if (cur[i] as i16 - base[i] as i16).abs() > THRESHOLD {
                    x0 = x0.min(gx);
                    y0 = y0.min(gy);
                    x1 = x1.max(gx);
                    y1 = y1.max(gy);
                }
            }
        }
        if x0 == usize::MAX {
            return None;
        }
        self.baseline = Some(cur);
        let px = |g: usize, n: usize, len: usize| (g * len / n) as f64;
        let left = px(x0, GRID_W, w);
        let top = px(y0, GRID_H, h);
        let right = px(x1 + 1, GRID_W, w);
        let bottom = px(y1 + 1, GRID_H, h);
        Some(Rect::new(left, top, right - left, bottom - top))
    }

    fn reset(&mut self) {
        self.baseline = None;
        self.dims = (0, 0);
    }
}

/// Tracks when a frame was last sent, so a still screen still yields a frame
/// every `HEARTBEAT`.
pub struct Heartbeat {
    last: Instant,
}

impl Heartbeat {
    pub fn new(now: Instant) -> Self {
        Heartbeat { last: now }
    }

    pub fn due(&self, now: Instant) -> bool {
        now.duration_since(self.last) >= HEARTBEAT
    }

    pub fn beat(&mut self, now: Instant) {
        self.last = now;
    }
}

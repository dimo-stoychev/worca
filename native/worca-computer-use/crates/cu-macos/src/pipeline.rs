//! Captured frames to what the provider and the judge receive:
//! change gate, then password mask, then JPEG. Nothing leaves this module
//! unmasked: the encoder is the only consumer of pixels and gets the mask with them.

use crate::gate::Heartbeat;
use cu_core::geometry::{Point, Rect, Size};
use cu_core::prompt::{should_crop, FrameMeta, PxRect};
use cu_core::seams::{AxCheck, AxScope, ChangeGate, CuError, Encoder, Frame, Jpeg, Mask, PooledBuf};
use cu_protocol::ErrorKind;
use std::sync::Arc;
use std::time::Instant;

/// Long edge of an encoded frame, and its JPEG quality.
pub const MAX_EDGE: u32 = 1280;
pub const QUALITY: f32 = 0.6;

/// One frame ready to send.
#[derive(Debug, Clone, PartialEq)]
pub struct Processed {
    pub jpeg: Jpeg,
    pub meta: FrameMeta,
    /// The changed region in frame px; None for a heartbeat frame.
    pub changed: Option<Rect>,
}

pub struct FramePipeline {
    ax: Arc<dyn AxCheck>,
    gate: Box<dyn ChangeGate>,
    encoder: Box<dyn Encoder>,
    heartbeat: Heartbeat,
    latest: Option<Vec<u8>>,
    allow_crops: bool,
}

impl FramePipeline {
    pub fn new(
        ax: Arc<dyn AxCheck>,
        gate: Box<dyn ChangeGate>,
        encoder: Box<dyn Encoder>,
        now: Instant,
    ) -> Self {
        FramePipeline { ax, gate, encoder, heartbeat: Heartbeat::new(now), latest: None, allow_crops: true }
    }

    /// Whether a small change may be sent as a crop. Off when the model's x,y
    /// are normalized over the whole screenshot, which a crop would contradict.
    pub fn set_allow_crops(&mut self, allow: bool) {
        self.allow_crops = allow;
    }

    /// `process_at` at the current time; an encode failure yields no frame.
    pub fn process(&mut self, f: &Frame, keep_only: Option<Vec<Rect>>) -> Option<Processed> {
        self.process_at(f, keep_only, Instant::now()).ok().flatten()
    }

    /// None when the gate saw no change and no heartbeat is due. A heartbeat
    /// frame carries the whole frame and `changed: None`.
    pub fn process_at(
        &mut self,
        f: &Frame,
        keep_only: Option<Vec<Rect>>,
        now: Instant,
    ) -> Result<Option<Processed>, CuError> {
        let changed = self.gate.check(f);
        if changed.is_none() && !self.heartbeat.due(now) {
            return Ok(None);
        }
        let (w, h) = (f.px.w as u32, f.px.h as u32);
        if w == 0 || h == 0 || f.bgra.as_slice().len() < w as usize * h as usize * 4 {
            return Err(CuError::new(ErrorKind::Capture, "frame buffer does not match its size"));
        }
        let px_rect = changed.map(|r| clip_px(&r, w, h));
        let mut meta = FrameMeta {
            width_px: w,
            height_px: h,
            changed: px_rect,
            is_crop: false,
        };
        meta.is_crop = self.allow_crops && should_crop(&meta);
        let mask = Mask { keep_only, black: self.ax.secure_fields(AxScope::Frontmost) };
        let sent = match (&px_rect, meta.is_crop) {
            (Some(r), true) => crop(f, r)?,
            _ => f.clone(),
        };
        let jpeg = self.encoder.jpeg(&sent, &mask, MAX_EDGE, QUALITY)?;
        self.heartbeat.beat(now);
        self.latest = Some(jpeg.0.clone());
        Ok(Some(Processed { jpeg, meta, changed }))
    }

    /// The newest encoded (hence masked) JPEG, for the judge.
    pub fn latest_masked_jpeg(&self) -> Option<Vec<u8>> {
        self.latest.clone()
    }
}

fn clip_px(r: &Rect, w: u32, h: u32) -> PxRect {
    let x0 = (r.x.floor().max(0.0) as u32).min(w);
    let y0 = (r.y.floor().max(0.0) as u32).min(h);
    let x1 = (r.right().ceil().max(0.0) as u32).min(w).max(x0);
    let y1 = (r.bottom().ceil().max(0.0) as u32).min(h).max(y0);
    PxRect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/// The sub-frame covering `r`, with its origin moved so point-space masks still line up.
fn crop(f: &Frame, r: &PxRect) -> Result<Frame, CuError> {
    let (w, h) = (f.px.w as usize, f.px.h as usize);
    let src = f.bgra.as_slice();
    if w == 0 || h == 0 || src.len() < w * h * 4 {
        return Err(CuError::new(ErrorKind::Capture, "frame buffer does not match its size"));
    }
    let (x, y, cw, ch) = (r.x as usize, r.y as usize, r.w as usize, r.h as usize);
    let mut out = Vec::with_capacity(cw * ch * 4);
    for row in y..y + ch {
        out.extend_from_slice(&src[(row * w + x) * 4..(row * w + x + cw) * 4]);
    }
    Ok(Frame {
        px: Size::new(cw as f64, ch as f64),
        origin: Point::new(f.origin.x + x as f64 / f.scale, f.origin.y + y as f64 / f.scale),
        bgra: PooledBuf::from_vec(out),
        ..f.clone()
    })
}

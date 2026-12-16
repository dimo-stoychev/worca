//! JPEG encoding in memory. Masks come from `cu-macos::encode::apply_mask` (pure,
//! shared with macOS); a frame is never written to disk.

use cu_core::seams::{CuError, Encoder, Frame, Jpeg, Mask};
use cu_macos::encode::{apply_mask, fit_size};
use cu_protocol::ErrorKind;

pub struct X11Encoder;

/// Box-filter downscale of BGRA, `(sw, sh)` to `(dw, dh)`, returned as RGB.
fn downscale_rgb(src: &[u8], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(dw * dh * 3);
    for dy in 0..dh {
        let y0 = dy * sh / dh;
        let y1 = ((dy + 1) * sh / dh).max(y0 + 1).min(sh);
        for dx in 0..dw {
            let x0 = dx * sw / dw;
            let x1 = ((dx + 1) * sw / dw).max(x0 + 1).min(sw);
            let mut acc = [0u32; 3];
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = (y * sw + x) * 4;
                    acc[0] += src[i] as u32;
                    acc[1] += src[i + 1] as u32;
                    acc[2] += src[i + 2] as u32;
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            out.extend_from_slice(&[(acc[2] / n) as u8, (acc[1] / n) as u8, (acc[0] / n) as u8]);
        }
    }
    out
}

impl Encoder for X11Encoder {
    fn jpeg(&self, f: &Frame, mask: &Mask, max_edge: u32, quality: f32) -> Result<Jpeg, CuError> {
        let (w, h) = (f.px.w as usize, f.px.h as usize);
        if w == 0 || h == 0 || f.bgra.as_slice().len() < w * h * 4 {
            return Err(CuError::new(ErrorKind::Capture, "the frame buffer is smaller than its size"));
        }
        let masked = apply_mask(f, mask);
        let (dw, dh) = fit_size(w, h, max_edge);
        let rgb = downscale_rgb(&masked, w, h, dw, dh);
        let q = (quality * 100.0).round().clamp(1.0, 100.0) as u8;
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(&mut out, q)
            .encode(&rgb, dw as u16, dh as u16, jpeg_encoder::ColorType::Rgb)
            .map_err(|e| CuError::new(ErrorKind::Capture, format!("jpeg encode failed: {e}")))?;
        Ok(Jpeg(out))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cu_core::geometry::{Point, Rect, Size};
    use cu_core::seams::PooledBuf;
    use std::time::Instant;

    fn frame(w: usize, h: usize, bgra: [u8; 4]) -> Frame {
        Frame {
            n: 1,
            at: Instant::now(),
            px: Size::new(w as f64, h as f64),
            scale: 1.0,
            origin: Point::new(0.0, 0.0),
            bgra: PooledBuf::from_vec(bgra.iter().copied().cycle().take(w * h * 4).collect()),
            complete: true,
        }
    }

    #[test]
    fn long_edge_is_capped_and_output_is_a_jpeg() {
        let j = X11Encoder.jpeg(&frame(2000, 1000, [10, 20, 30, 255]), &Mask::default(), 1280, 0.8).unwrap();
        assert_eq!(&j.0[..2], &[0xFF, 0xD8]);
        // SOF0 carries height then width, big endian.
        let sof = j.0.windows(2).position(|p| p == [0xFF, 0xC0]).expect("SOF0");
        let (h, w) = (u16::from_be_bytes([j.0[sof + 5], j.0[sof + 6]]), u16::from_be_bytes([j.0[sof + 7], j.0[sof + 8]]));
        assert_eq!((w, h), (1280, 640));
    }

    #[test]
    fn keep_only_blacks_out_the_rest() {
        let f = frame(64, 64, [255, 0, 255, 255]);
        let keep = Mask { keep_only: Some(vec![Rect::new(0.0, 0.0, 32.0, 64.0)]), black: vec![] };
        let masked = apply_mask(&f, &keep);
        assert_eq!(&masked[(10 * 64 + 5) * 4..][..3], &[255, 0, 255]);
        assert_eq!(&masked[(10 * 64 + 50) * 4..][..3], &[0, 0, 0]);
    }

    #[test]
    fn short_buffer_is_an_error() {
        let mut f = frame(10, 10, [0, 0, 0, 255]);
        f.px = Size::new(100.0, 100.0);
        assert!(X11Encoder.jpeg(&f, &Mask::default(), 1280, 0.8).is_err());
    }
}

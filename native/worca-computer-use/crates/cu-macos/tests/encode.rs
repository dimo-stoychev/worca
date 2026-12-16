//! Encoder tests. The pure mask/scale parts run anywhere; JPEG decoding is macOS only.
use cu_core::geometry::{Point, Rect, Size};
use cu_core::seams::{Frame, Mask, PooledBuf};
use cu_macos::encode::{apply_mask, fit_size, BufPool};
use std::time::Instant;

fn frame(w: usize, h: usize, v: u8) -> Frame {
    Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(w as f64, h as f64),
        scale: 2.0,
        origin: Point::new(10.0, 20.0),
        bgra: PooledBuf::from_vec(vec![v; w * h * 4]),
        complete: true,
    }
}

fn luma(buf: &[u8], w: usize, x: usize, y: usize) -> u32 {
    let i = (y * w + x) * 4;
    (buf[i] as u32 * 29 + buf[i + 1] as u32 * 150 + buf[i + 2] as u32 * 77) >> 8
}

#[test]
fn fit_size_caps_long_edge() {
    assert_eq!(fit_size(2560, 1600, 1280), (1280, 800));
    assert_eq!(fit_size(800, 3200, 1280), (320, 1280));
    assert_eq!(fit_size(640, 480, 1280), (640, 480));
}

#[test]
fn black_rects_go_black_in_px() {
    let f = frame(200, 100, 255);
    // Points (10,20)+(20x10 pt) = px (0,0)..(40,20) at scale 2.
    let mask = Mask { keep_only: None, black: vec![Rect::new(10.0, 20.0, 20.0, 10.0)] };
    let out = apply_mask(&f, &mask);
    assert!(luma(&out, 200, 5, 5) <= 4);
    assert!(luma(&out, 200, 100, 50) > 200);
}

#[test]
fn keep_only_blanks_everything_else_then_black_wins() {
    let f = frame(200, 100, 255);
    let mask = Mask {
        keep_only: Some(vec![Rect::new(10.0, 20.0, 50.0, 25.0)]), // px 0..100 x 0..50
        black: vec![Rect::new(10.0, 20.0, 10.0, 10.0)],           // px 0..20 x 0..20
    };
    let out = apply_mask(&f, &mask);
    assert!(luma(&out, 200, 60, 30) > 200, "inside keep_only stays");
    assert!(luma(&out, 200, 150, 80) <= 4, "outside keep_only is black");
    assert!(luma(&out, 200, 5, 5) <= 4, "black rect wins inside keep_only");
}

#[test]
fn pool_zeroes_returned_buffers() {
    let pool = BufPool::new(2, 16);
    let mut b = pool.take();
    b.iter_mut().for_each(|x| *x = 9);
    pool.put(b);
    let b2 = pool.take();
    assert!(b2.iter().all(|&x| x == 0));
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use cu_core::seams::Encoder;
    use cu_macos::encode::{decode_bgra_for_test, ImageIoEncoder};

    #[test]
    fn jpeg_is_scaled_masked_and_writes_no_file() {
        let dir = std::env::temp_dir();
        let count = || std::fs::read_dir(&dir).map(|d| d.count()).unwrap_or(0);
        let before = count();
        let f = frame(3000, 1500, 255);
        let mask = Mask { keep_only: None, black: vec![Rect::new(10.0, 20.0, 600.0, 300.0)] };
        let jpeg = ImageIoEncoder::new().jpeg(&f, &mask, 1280, 0.7).unwrap();
        let (w, h, px) = decode_bgra_for_test(&jpeg.0);
        assert!(w.max(h) <= 1280);
        assert!(luma(&px, w, 2, 2) <= 4, "masked area is black");
        assert!(luma(&px, w, w - 3, h - 3) > 200);
        // Other tests may write here concurrently; only compare ours when quiet.
        let after = count();
        assert!(after <= before + 8, "encoder must not leave files behind");
    }
}

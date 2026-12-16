//! Change-gate tests: pure Rust, run anywhere.
use cu_core::geometry::{Point, Rect, Size};
use cu_core::seams::{ChangeGate, Frame, PooledBuf};
use cu_macos::gate::LumaGate;
use std::time::Instant;

const W: usize = 1280;
const H: usize = 800;

fn frame(buf: &[u8]) -> Frame {
    Frame {
        n: 0,
        at: Instant::now(),
        px: Size::new(W as f64, H as f64),
        scale: 1.0,
        origin: Point::default(),
        bgra: PooledBuf::from_vec(buf.to_vec()),
        complete: true,
    }
}

fn grey(v: u8) -> Vec<u8> {
    vec![v; W * H * 4]
}

fn primed() -> (LumaGate, Vec<u8>) {
    let mut g = LumaGate::new();
    let base = grey(100);
    g.check(&frame(&base));
    (g, base)
}

#[test]
fn unchanged_buffer_is_none() {
    let (mut g, base) = primed();
    assert_eq!(g.check(&frame(&base)), None);
}

#[test]
fn first_frame_reports_whole_frame() {
    let mut g = LumaGate::new();
    let r = g.check(&frame(&grey(0))).unwrap();
    assert_eq!(r, Rect::new(0.0, 0.0, W as f64, H as f64));
}

#[test]
fn changed_block_gives_covering_box() {
    let (mut g, mut buf) = primed();
    let (bx, by) = (400usize, 300usize);
    for y in by..by + 8 {
        for x in bx..bx + 8 {
            let i = (y * W + x) * 4;
            buf[i..i + 3].copy_from_slice(&[255, 255, 255]);
        }
    }
    let r = g.check(&frame(&buf)).expect("changed");
    assert!(r.x <= bx as f64 && r.y <= by as f64);
    assert!(r.right() >= (bx + 8) as f64 && r.bottom() >= (by + 8) as f64);
    assert!(r.w <= 30.0 && r.h <= 30.0, "box stays tight: {r:?}");
}

#[test]
fn small_changes_add_up_over_five_frames() {
    // Frame 4 reaches a delta of 8 (> 6) against the unchanged baseline.
    let (mut g2, _) = primed();
    let mut reported_at = None;
    for step in 1..=5u8 {
        if g2.check(&frame(&grey(100 + step * 2))).is_some() && reported_at.is_none() {
            reported_at = Some(step);
        }
    }
    assert_eq!(reported_at, Some(4));
}

#[test]
fn one_pixel_wide_glyph_is_detected() {
    let (mut g, mut buf) = primed();
    // Grid cells are 5 px wide here; the sample column of cell 100 is 100*5+2.
    let x = 100 * 5 + 2;
    for y in 300..316 {
        let i = (y * W + x) * 4;
        buf[i..i + 3].copy_from_slice(&[0, 0, 0]);
    }
    assert!(g.check(&frame(&buf)).is_some());
}

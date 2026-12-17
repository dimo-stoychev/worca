//! Frame pipeline tests on synthetic frames: gate -> mask -> encode.
use cu_core::geometry::{Point, Rect, Size};
use cu_core::prompt::should_crop;
use cu_core::seams::*;
use cu_macos::encode::apply_mask;
use cu_macos::gate::{LumaGate, HEARTBEAT};
use cu_macos::pipeline::FramePipeline;
use cu_protocol::{AppRef, ElementRef, ErrorKind};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const W: usize = 512;
const H: usize = 320;

fn frame_with(w: usize, h: usize, v: u8, scale: f64, origin: Point) -> Frame {
    Frame {
        n: 1,
        at: Instant::now(),
        px: Size::new(w as f64, h as f64),
        scale,
        origin,
        bgra: PooledBuf::from_vec(vec![v; w * h * 4]),
        complete: true,
    }
}

fn frame(v: u8) -> Frame {
    frame_with(W, H, v, 2.0, Point::new(10.0, 20.0))
}

/// Paints a px block with `v`.
fn paint(f: &mut Frame, x0: usize, y0: usize, bw: usize, bh: usize, v: u8) {
    let mut buf = f.bgra.as_slice().to_vec();
    for y in y0..y0 + bh {
        for x in x0..x0 + bw {
            buf[(y * f.px.w as usize + x) * 4..][..3].fill(v);
        }
    }
    f.bgra = PooledBuf::from_vec(buf);
}

struct FakeAx(Vec<Rect>);

impl AxCheck for FakeAx {
    fn element_table(&self, _: AxScope, _: usize) -> Result<ElementTable, CuError> {
        Ok(ElementTable::default())
    }
    fn check(&self, _: Point, _: Option<&str>, _: AxScope, _: Duration) -> AxOutcome {
        AxOutcome::Unavailable
    }
    fn recheck(&self, _: &ElementRef) -> Result<(), StaleTarget> {
        Ok(())
    }
    fn secure_fields(&self, _: AxScope) -> Vec<Rect> {
        self.0.clone()
    }
    fn focused_is_secure(&self) -> Option<bool> {
        None
    }
    fn frontmost(&self) -> AppRef {
        AppRef { id: "a".into(), name: "A".into() }
    }
    fn app_windows(&self, _: &AppRef) -> Vec<Rect> {
        vec![]
    }
}

/// Records the masked pixels and sizes it was asked to encode, platform-free.
#[derive(Clone, Default)]
struct Spy(Arc<Mutex<Vec<(usize, usize, Vec<u8>)>>>);

impl Encoder for Spy {
    fn jpeg(&self, f: &Frame, mask: &Mask, _: u32, _: f32) -> Result<Jpeg, CuError> {
        let px = apply_mask(f, mask);
        self.0.lock().unwrap().push((f.px.w as usize, f.px.h as usize, px));
        Ok(Jpeg(vec![0xFF, 0xD8, self.0.lock().unwrap().len() as u8]))
    }
}

fn pipe(secure: Vec<Rect>, spy: &Spy, t0: Instant) -> FramePipeline {
    FramePipeline::new(Arc::new(FakeAx(secure)), Box::new(LumaGate::new()), Box::new(spy.clone()), t0)
}

fn lum(px: &[u8], w: usize, x: usize, y: usize) -> u8 {
    px[(y * w + x) * 4]
}

#[test]
fn identical_frames_yield_none_until_heartbeat() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    let first = p.process_at(&frame(100), None, t0).unwrap().unwrap();
    assert_eq!(first.meta.changed, Some(cu_core::prompt::PxRect { x: 0, y: 0, w: W as u32, h: H as u32 }));
    assert!(p.process_at(&frame(100), None, t0 + Duration::from_millis(500)).unwrap().is_none());
    let beat = p.process_at(&frame(100), None, t0 + HEARTBEAT + Duration::from_millis(1)).unwrap().unwrap();
    assert_eq!(beat.changed, None);
    assert!(!beat.meta.is_crop);
    // The heartbeat resets the cadence.
    assert!(p.process_at(&frame(100), None, t0 + HEARTBEAT + Duration::from_millis(600)).unwrap().is_none());
}

#[test]
fn a_small_change_yields_a_crop_with_its_rect() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    p.process_at(&frame(100), None, t0).unwrap().unwrap();
    let mut f = frame(100);
    paint(&mut f, 200, 100, 8, 8, 250);
    let out = p.process_at(&f, None, t0 + Duration::from_millis(100)).unwrap().unwrap();
    let r = out.changed.expect("changed rect");
    assert!(r.x <= 200.0 && r.right() >= 208.0 && r.y <= 100.0 && r.bottom() >= 108.0);
    assert_eq!((out.meta.width_px, out.meta.height_px), (W as u32, H as u32));
    assert!(out.meta.is_crop);
    assert_eq!(out.meta.is_crop, should_crop(&out.meta));
    // The encoder saw only the crop, not the whole frame.
    let seen = spy.0.lock().unwrap();
    let (cw, ch, _) = seen.last().unwrap();
    assert_eq!((*cw as f64, *ch as f64), (r.w, r.h));
}

#[test]
fn crops_off_sends_the_whole_frame_for_a_small_change() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    p.set_allow_crops(false);
    p.process_at(&frame(100), None, t0).unwrap().unwrap();
    let mut f = frame(100);
    paint(&mut f, 200, 100, 8, 8, 250);
    let out = p.process_at(&f, None, t0 + Duration::from_millis(100)).unwrap().unwrap();
    assert!(!out.meta.is_crop);
    let seen = spy.0.lock().unwrap();
    let (cw, ch, _) = seen.last().unwrap();
    assert_eq!((*cw as usize, *ch as usize), (W as usize, H as usize));
}

#[test]
fn a_large_change_sends_the_whole_frame() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    p.process_at(&frame(100), None, t0).unwrap().unwrap();
    let out = p.process_at(&frame(200), None, t0 + Duration::from_millis(100)).unwrap().unwrap();
    assert!(!out.meta.is_crop);
    assert_eq!(out.meta.is_crop, should_crop(&out.meta));
    let seen = spy.0.lock().unwrap();
    assert_eq!((seen.last().unwrap().0, seen.last().unwrap().1), (W, H));
}

#[test]
fn password_rect_is_black_in_the_encoded_pixels_only() {
    let (spy, t0) = (Spy::default(), Instant::now());
    // Points (110,60)+(20x10) at scale 2, origin (10,20) -> px (200,80)..(240,100).
    let mut p = pipe(vec![Rect::new(110.0, 60.0, 20.0, 10.0)], &spy, t0);
    let f = frame(200);
    p.process_at(&f, None, t0).unwrap().unwrap();
    let seen = spy.0.lock().unwrap();
    let px = &seen[0].2;
    assert_eq!(lum(px, W, 210, 90), 0);
    assert_eq!(lum(px, W, 199, 90), 200);
    assert_eq!(lum(px, W, 240, 90), 200);
    assert_eq!(lum(px, W, 210, 100), 200);
    // The caller's frame is untouched.
    assert!(f.bgra.as_slice().iter().all(|b| *b == 200));
}

#[test]
fn keep_only_blacks_out_everything_outside() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    // Points (10,20)+(50x50) -> px (0,0)..(100,100).
    p.process_at(&frame(200), Some(vec![Rect::new(10.0, 20.0, 50.0, 50.0)]), t0).unwrap().unwrap();
    let seen = spy.0.lock().unwrap();
    let px = &seen[0].2;
    assert_eq!(lum(px, W, 50, 50), 200);
    assert_eq!(lum(px, W, 150, 50), 0);
    assert_eq!(lum(px, W, 50, 150), 0);
}

#[test]
fn off_frame_secure_rects_are_clipped_without_panic() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let secure = vec![
        Rect::new(-500.0, -500.0, 100.0, 100.0), // wholly off to the top-left
        Rect::new(1000.0, 1000.0, 50.0, 50.0),   // wholly off to the bottom-right
        Rect::new(250.0, 150.0, 5000.0, 5000.0), // straddles the bottom-right corner
    ];
    let mut p = pipe(secure, &spy, t0);
    p.process_at(&frame(200), None, t0).unwrap().unwrap();
    let seen = spy.0.lock().unwrap();
    let px = &seen[0].2;
    assert_eq!(px.len(), W * H * 4);
    assert_eq!(lum(px, W, 10, 10), 200);
    // Straddling rect starts at px ((250-10)*2, (150-20)*2) = (480, 260).
    assert_eq!(lum(px, W, 500, 300), 0);
    assert_eq!(lum(px, W, 479, 300), 200);
}

#[test]
fn points_scale_by_the_frame_scale_and_origin() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![Rect::new(60.0, 70.0, 10.0, 10.0)], &spy, t0);
    let f = frame_with(W, H, 200, 2.0, Point::new(10.0, 20.0));
    p.process_at(&f, None, t0).unwrap().unwrap();
    let px = spy.0.lock().unwrap()[0].2.clone();
    // px (100,100)..(120,120)
    assert_eq!(lum(&px, W, 100, 100), 0);
    assert_eq!(lum(&px, W, 119, 119), 0);
    assert_eq!(lum(&px, W, 99, 100), 200);
    assert_eq!(lum(&px, W, 120, 119), 200);
    // At scale 1 with a zero origin the same rect lands at points.
    let spy1 = Spy::default();
    let mut p1 = pipe(vec![Rect::new(60.0, 70.0, 10.0, 10.0)], &spy1, t0);
    p1.process_at(&frame_with(W, H, 200, 1.0, Point::new(0.0, 0.0)), None, t0).unwrap().unwrap();
    let px1 = spy1.0.lock().unwrap()[0].2.clone();
    assert_eq!(lum(&px1, W, 60, 70), 0);
    assert_eq!(lum(&px1, W, 59, 70), 200);
}

#[test]
fn wrong_length_buffer_is_an_error_not_a_panic() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    let mut f = frame(100);
    f.bgra = PooledBuf::from_vec(vec![0; 10]);
    // The gate rejects a malformed frame; a due heartbeat then reaches the encoder.
    let r = p.process_at(&f, None, t0 + HEARTBEAT + Duration::from_millis(1));
    assert_eq!(r.unwrap_err().kind, ErrorKind::Capture);
    assert!(spy.0.lock().unwrap().is_empty());
    assert!(p.process(&f, None).is_none());
    // apply_mask itself no longer panics on a short buffer.
    assert!(apply_mask(&f, &Mask::default()).is_empty());
}

#[test]
fn latest_masked_jpeg_is_the_newest_encoded_frame() {
    let (spy, t0) = (Spy::default(), Instant::now());
    let mut p = pipe(vec![], &spy, t0);
    assert!(p.latest_masked_jpeg().is_none());
    p.process_at(&frame(100), None, t0).unwrap().unwrap();
    assert_eq!(p.latest_masked_jpeg().unwrap(), vec![0xFF, 0xD8, 1]);
    p.process_at(&frame(100), None, t0 + Duration::from_millis(10)).unwrap();
    assert_eq!(p.latest_masked_jpeg().unwrap(), vec![0xFF, 0xD8, 1]);
    p.process_at(&frame(250), None, t0 + Duration::from_millis(20)).unwrap().unwrap();
    assert_eq!(p.latest_masked_jpeg().unwrap(), vec![0xFF, 0xD8, 2]);
}

#[cfg(target_os = "macos")]
#[test]
fn real_encoder_output_is_black_where_masked() {
    use cu_macos::encode::{decode_bgra_for_test, ImageIoEncoder};
    let t0 = Instant::now();
    let mut p = FramePipeline::new(
        Arc::new(FakeAx(vec![Rect::new(110.0, 60.0, 20.0, 10.0)])),
        Box::new(LumaGate::new()),
        Box::new(ImageIoEncoder::new()),
        t0,
    );
    let out = p.process_at(&frame(200), None, t0).unwrap().unwrap();
    let (w, h, px) = decode_bgra_for_test(&out.jpeg.0);
    assert_eq!((w, h), (W, H));
    assert!(lum(&px, w, 220, 90) < 12);
    assert!(lum(&px, w, 100, 200) > 180);
    assert_eq!(p.latest_masked_jpeg().unwrap(), out.jpeg.0);
}

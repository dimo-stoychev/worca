//! JPEG encoding, in memory only.
//!
//! Masks are applied to the pixel buffer before encoding: `keep_only` first,
//! then `black` (secure fields). On macOS the JPEG comes from ImageIO's
//! `CGImageDestination` writing into a `CFMutableData`; no API that takes a file
//! URL is called, and nothing is cached.

use cu_core::geometry::Rect;
use cu_core::seams::{CuError, Encoder, Frame, Jpeg, Mask};
use cu_protocol::ErrorKind;
use std::sync::Mutex;

/// The scaled size with the long edge capped at `max_edge`, never upscaled.
pub fn fit_size(w: usize, h: usize, max_edge: u32) -> (usize, usize) {
    let long = w.max(h);
    let max = max_edge as usize;
    if long <= max || long == 0 {
        return (w, h);
    }
    let s = |v: usize| ((v * max + long / 2) / long).max(1);
    (s(w), s(h))
}

/// A point rectangle as a clamped px range `(x0, y0, x1, y1)` in the frame.
fn px_range(f: &Frame, r: &Rect, w: usize, h: usize) -> (usize, usize, usize, usize) {
    let c = |v: f64, max: usize| (v.round().max(0.0) as usize).min(max);
    let x0 = c((r.x - f.origin.x) * f.scale, w);
    let y0 = c((r.y - f.origin.y) * f.scale, h);
    let x1 = c((r.right() - f.origin.x) * f.scale, w);
    let y1 = c((r.bottom() - f.origin.y) * f.scale, h);
    (x0, y0, x1.max(x0), y1.max(y0))
}

fn paint_black(buf: &mut [u8], w: usize, (x0, y0, x1, y1): (usize, usize, usize, usize)) {
    for y in y0..y1 {
        for px in buf[(y * w + x0) * 4..(y * w + x1) * 4].chunks_exact_mut(4) {
            px.copy_from_slice(&[0, 0, 0, 255]);
        }
    }
}

/// A copy of the frame's pixels with `keep_only` then `black` applied.
/// Mask rects are in screen points; the result is in frame px (BGRA).
/// A buffer shorter than `w * h * 4` yields an empty vec instead of panicking.
pub fn apply_mask(f: &Frame, mask: &Mask) -> Vec<u8> {
    let (w, h) = (f.px.w as usize, f.px.h as usize);
    let Some(src) = f.bgra.as_slice().get(..w * h * 4) else {
        return Vec::new();
    };
    let mut out = src.to_vec();
    if let Some(keep) = &mask.keep_only {
        let mut kept = vec![false; w * h];
        for r in keep {
            let (x0, y0, x1, y1) = px_range(f, r, w, h);
            for y in y0..y1 {
                kept[y * w + x0..y * w + x1].fill(true);
            }
        }
        for (i, px) in out.chunks_exact_mut(4).enumerate() {
            if !kept[i] {
                px.copy_from_slice(&[0, 0, 0, 255]);
            }
        }
    }
    for r in &mask.black {
        paint_black(&mut out, w, px_range(f, r, w, h));
    }
    out
}

/// Box-filter downscale of BGRA from `(sw, sh)` to `(dw, dh)`.
fn downscale(src: &[u8], sw: usize, sh: usize, dw: usize, dh: usize, dst: &mut [u8]) {
    for dy in 0..dh {
        let (y0, y1) = (dy * sh / dh, ((dy + 1) * sh / dh).max(dy * sh / dh + 1).min(sh));
        for dx in 0..dw {
            let (x0, x1) = (dx * sw / dw, ((dx + 1) * sw / dw).max(dx * sw / dw + 1).min(sw));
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
            let o = (dy * dw + dx) * 4;
            dst[o] = (acc[0] / n) as u8;
            dst[o + 1] = (acc[1] / n) as u8;
            dst[o + 2] = (acc[2] / n) as u8;
            dst[o + 3] = 255;
        }
    }
}

/// A fixed pool of byte buffers. A buffer is zeroed when it returns to the pool.
pub struct BufPool {
    free: Mutex<Vec<Vec<u8>>>,
    len: usize,
}

impl BufPool {
    pub fn new(count: usize, len: usize) -> Self {
        BufPool { free: Mutex::new((0..count).map(|_| vec![0; len]).collect()), len }
    }

    /// A zeroed buffer of the pool's size (a fresh one if the pool ran dry).
    pub fn take(&self) -> Vec<u8> {
        self.free.lock().unwrap().pop().unwrap_or_else(|| vec![0; self.len])
    }

    pub fn put(&self, mut b: Vec<u8>) {
        b.fill(0);
        b.resize(self.len, 0);
        self.free.lock().unwrap().push(b);
    }
}

pub struct ImageIoEncoder {
    pool: BufPool,
}

impl ImageIoEncoder {
    pub fn new() -> Self {
        // Largest scaled frame: 1280 x 1280 BGRA covers any aspect ratio.
        ImageIoEncoder { pool: BufPool::new(2, 1280 * 1280 * 4) }
    }
}

impl Default for ImageIoEncoder {
    fn default() -> Self {
        Self::new()
    }
}

impl Encoder for ImageIoEncoder {
    fn jpeg(&self, f: &Frame, mask: &Mask, max_edge: u32, quality: f32) -> Result<Jpeg, CuError> {
        let (w, h) = (f.px.w as usize, f.px.h as usize);
        if w == 0 || h == 0 || f.bgra.as_slice().len() < w * h * 4 {
            return Err(CuError::new(ErrorKind::Capture, "frame buffer does not match its size"));
        }
        let masked = apply_mask(f, mask);
        let (dw, dh) = fit_size(w, h, max_edge);
        let mut scaled = self.pool.take();
        scaled.resize(dw * dh * 4, 0);
        downscale(&masked, w, h, dw, dh, &mut scaled);
        let out = sys::encode_jpeg(&scaled, dw, dh, quality);
        self.pool.put(scaled);
        out.map(Jpeg)
    }
}

#[cfg(target_os = "macos")]
mod sys {
    use super::*;
    use std::ffi::{c_void, CString};
    use std::os::raw::{c_char, c_int};

    type Ref = *const c_void;
    const UTF8: u32 = 0x0800_0100;
    const NUMBER_FLOAT32: c_int = 5;
    // kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst: BGRX in memory.
    const BITMAP_INFO: u32 = (2 << 12) | 6;

    #[repr(C)]
    pub struct CGRect {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    }

    #[repr(C)]
    pub struct CFRange {
        location: isize,
        length: isize,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(r: Ref);
        fn CFDataCreateMutable(alloc: Ref, cap: isize) -> Ref;
        fn CFDataGetLength(d: Ref) -> isize;
        fn CFDataGetBytes(d: Ref, range: CFRange, buf: *mut u8);
        fn CFDataCreate(alloc: Ref, bytes: *const u8, len: isize) -> Ref;
        fn CFStringCreateWithCString(alloc: Ref, s: *const c_char, enc: u32) -> Ref;
        fn CFNumberCreate(alloc: Ref, ty: c_int, v: *const c_void) -> Ref;
        fn CFDictionaryCreate(
            alloc: Ref, keys: *const Ref, vals: *const Ref, n: isize, kcb: Ref, vcb: Ref,
        ) -> Ref;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGColorSpaceCreateDeviceRGB() -> Ref;
        fn CGDataProviderCreateWithData(
            info: Ref, data: *const u8, size: usize, release: Ref,
        ) -> Ref;
        fn CGImageCreate(
            w: usize, h: usize, bpc: usize, bpp: usize, bpr: usize, cs: Ref, info: u32,
            provider: Ref, decode: Ref, interpolate: bool, intent: c_int,
        ) -> Ref;
        fn CGBitmapContextCreate(
            data: *mut u8, w: usize, h: usize, bpc: usize, bpr: usize, cs: Ref, info: u32,
        ) -> Ref;
        fn CGContextDrawImage(ctx: Ref, rect: CGRect, img: Ref);
        fn CGImageGetWidth(img: Ref) -> usize;
        fn CGImageGetHeight(img: Ref) -> usize;
        fn CGColorSpaceRelease(cs: Ref);
        fn CGDataProviderRelease(p: Ref);
        fn CGImageRelease(i: Ref);
        fn CGContextRelease(c: Ref);
    }

    #[link(name = "ImageIO", kind = "framework")]
    extern "C" {
        fn CGImageDestinationCreateWithData(data: Ref, ty: Ref, count: usize, opts: Ref) -> Ref;
        fn CGImageDestinationAddImage(d: Ref, img: Ref, props: Ref);
        fn CGImageDestinationFinalize(d: Ref) -> bool;
        fn CGImageSourceCreateWithData(data: Ref, opts: Ref) -> Ref;
        fn CGImageSourceCreateImageAtIndex(s: Ref, i: usize, opts: Ref) -> Ref;
        static kCGImageDestinationLossyCompressionQuality: Ref;
    }

    fn cfstr(s: &str) -> Ref {
        let c = CString::new(s).unwrap();
        unsafe { CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), UTF8) }
    }

    /// Encode BGRA px as JPEG into a `CFMutableData`. No file URL is involved.
    pub fn encode_jpeg(bgra: &[u8], w: usize, h: usize, quality: f32) -> Result<Vec<u8>, CuError> {
        let err = |m: &str| CuError::new(ErrorKind::Capture, m.to_string());
        unsafe {
            let cs = CGColorSpaceCreateDeviceRGB();
            // The provider borrows `bgra`; it is released before we return.
            let provider = CGDataProviderCreateWithData(
                std::ptr::null(), bgra.as_ptr(), w * h * 4, std::ptr::null(),
            );
            let img = CGImageCreate(
                w, h, 8, 32, w * 4, cs, BITMAP_INFO, provider, std::ptr::null(), false, 0,
            );
            let data = CFDataCreateMutable(std::ptr::null(), 0);
            let ty = cfstr("public.jpeg");
            let dest = CGImageDestinationCreateWithData(data, ty, 1, std::ptr::null());
            let q = CFNumberCreate(
                std::ptr::null(), NUMBER_FLOAT32, &quality as *const f32 as *const c_void,
            );
            let keys = [kCGImageDestinationLossyCompressionQuality];
            let vals = [q];
            let props = CFDictionaryCreate(
                std::ptr::null(), keys.as_ptr(), vals.as_ptr(), 1,
                &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks,
            );
            let ok = !img.is_null() && !dest.is_null() && {
                CGImageDestinationAddImage(dest, img, props);
                CGImageDestinationFinalize(dest)
            };
            let len = CFDataGetLength(data) as usize;
            let mut out = vec![0u8; len];
            if ok {
                CFDataGetBytes(data, CFRange { location: 0, length: len as isize }, out.as_mut_ptr());
            }
            for r in [props, q, dest, ty, data] {
                if !r.is_null() {
                    CFRelease(r);
                }
            }
            if !img.is_null() {
                CGImageRelease(img);
            }
            CGDataProviderRelease(provider);
            CGColorSpaceRelease(cs);
            if ok { Ok(out) } else { Err(err("JPEG encode failed")) }
        }
    }

    /// Decode JPEG bytes to BGRX px (test helper). Returns `(w, h, px)`.
    pub fn decode(jpeg: &[u8]) -> (usize, usize, Vec<u8>) {
        unsafe {
            let data = CFDataCreate(std::ptr::null(), jpeg.as_ptr(), jpeg.len() as isize);
            let src = CGImageSourceCreateWithData(data, std::ptr::null());
            let img = CGImageSourceCreateImageAtIndex(src, 0, std::ptr::null());
            let (w, h) = (CGImageGetWidth(img), CGImageGetHeight(img));
            let mut px = vec![0u8; w * h * 4];
            let cs = CGColorSpaceCreateDeviceRGB();
            let ctx = CGBitmapContextCreate(px.as_mut_ptr(), w, h, 8, w * 4, cs, BITMAP_INFO);
            CGContextDrawImage(ctx, CGRect { x: 0.0, y: 0.0, w: w as f64, h: h as f64 }, img);
            CGContextRelease(ctx);
            CGColorSpaceRelease(cs);
            CGImageRelease(img);
            CFRelease(src);
            CFRelease(data);
            (w, h, px)
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod sys {
    use super::*;

    pub fn encode_jpeg(_: &[u8], _: usize, _: usize, _: f32) -> Result<Vec<u8>, CuError> {
        Err(CuError::new(ErrorKind::Capture, "JPEG encoding needs ImageIO (macOS only)"))
    }
}

/// Decode a JPEG to `(w, h, BGRX px)` with ImageIO. For tests.
#[cfg(target_os = "macos")]
pub fn decode_bgra_for_test(jpeg: &[u8]) -> (usize, usize, Vec<u8>) {
    sys::decode(jpeg)
}

//! Screen capture: MIT-SHM `GetImage` of the root window, paced at `max_fps`.
//! XDamage tells the loop when the screen did not change, so an idle screen costs
//! no grabs; the shared `LumaGate` still decides what counts as a change.
//! `CaptureTarget::App` captures the whole screen and the caller masks it to the
//! app's windows with `app_mask`. Frames stay in memory.

use crate::windows;
use cu_core::geometry::{Point, Rect, Size};
use cu_core::seams::{Capture, CaptureConfig, CaptureTarget, CuError, Frame, FrameSink, Mask, PooledBuf};
use cu_protocol::ErrorKind;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::protocol::damage::{self, ConnectionExt as _};
use x11rb::protocol::shm::ConnectionExt as _;
use x11rb::protocol::xproto::{ConnectionExt as _, ImageFormat, Window};
use x11rb::protocol::Event;
use x11rb::rust_connection::RustConnection;

fn err(m: impl Into<String>) -> CuError {
    CuError::new(ErrorKind::Capture, m)
}

/// The most a still screen goes without a new grab.
const IDLE_REGRAB: Duration = Duration::from_secs(1);

/// The mask for a private-app frame: keep only the windows of `pid`.
pub fn app_mask(display: &str, pid: i32) -> Mask {
    let Ok((conn, n)) = windows::connect(display) else { return Mask::default() };
    let root = conn.setup().roots[n].root;
    let rects: Vec<Rect> = windows::client_list(&conn, root)
        .into_iter()
        .filter(|w| windows::wm_pid(&conn, *w) == Some(pid as u32) && windows::is_mapped(&conn, *w))
        .filter_map(|w| windows::rect_of(&conn, root, w))
        .collect();
    cu_macos::capture::private_mask(&rects)
}

/// A shared-memory segment the X server writes frames into.
struct ShmBuf {
    seg: u32,
    addr: *mut u8,
    len: usize,
}

// SAFETY: the segment is only read through `bytes`, after the server's GetImage reply.
unsafe impl Send for ShmBuf {}

impl ShmBuf {
    fn new(conn: &RustConnection, len: usize) -> Option<ShmBuf> {
        conn.shm_query_version().ok()?.reply().ok()?;
        // SAFETY: plain SysV shm calls; every failure path returns without using the segment.
        unsafe {
            let id = libc::shmget(libc::IPC_PRIVATE, len, libc::IPC_CREAT | 0o600);
            if id < 0 {
                return None;
            }
            let addr = libc::shmat(id, std::ptr::null(), 0);
            if addr as isize == -1 {
                libc::shmctl(id, libc::IPC_RMID, std::ptr::null_mut());
                return None;
            }
            let seg = conn.generate_id().ok()?;
            let attached = conn.shm_attach(seg, id as u32, false).ok().and_then(|c| c.check().ok()).is_some();
            // Removing now leaves the segment alive until both sides detach.
            libc::shmctl(id, libc::IPC_RMID, std::ptr::null_mut());
            if !attached {
                libc::shmdt(addr);
                return None;
            }
            Some(ShmBuf { seg, addr: addr as *mut u8, len })
        }
    }

    fn bytes(&self) -> &[u8] {
        // SAFETY: addr..addr+len is the live attached segment.
        unsafe { std::slice::from_raw_parts(self.addr, self.len) }
    }
}

impl Drop for ShmBuf {
    fn drop(&mut self) {
        // SAFETY: addr came from shmat and is detached once.
        unsafe { libc::shmdt(self.addr as *const _) };
    }
}

struct Grabber {
    conn: RustConnection,
    root: Window,
    w: u16,
    h: u16,
    shm: Option<ShmBuf>,
    damage: Option<u32>,
}

impl Grabber {
    fn open(display: &str) -> Result<Grabber, CuError> {
        let (conn, n) = windows::connect(display)?;
        let screen = &conn.setup().roots[n];
        let (root, w, h) = (screen.root, screen.width_in_pixels, screen.height_in_pixels);
        let shm = ShmBuf::new(&conn, w as usize * h as usize * 4);
        let damage = (|| {
            conn.damage_query_version(1, 1).ok()?.reply().ok()?;
            let id = conn.generate_id().ok()?;
            conn.damage_create(id, root, damage::ReportLevel::NON_EMPTY).ok()?.check().ok()?;
            Some(id)
        })();
        Ok(Grabber { conn, root, w, h, shm, damage })
    }

    /// Drains damage events; true when the screen changed since the last call.
    fn damaged(&self) -> bool {
        let mut hit = self.damage.is_none();
        while let Ok(Some(ev)) = self.conn.poll_for_event() {
            if let Event::DamageNotify(_) = ev {
                hit = true;
            }
        }
        if hit {
            if let Some(d) = self.damage {
                let _ = self.conn.damage_subtract(d, 0u32, 0u32);
                let _ = self.conn.flush();
            }
        }
        hit
    }

    fn grab(&self) -> Result<Vec<u8>, CuError> {
        let len = self.w as usize * self.h as usize * 4;
        if let Some(s) = &self.shm {
            let r = self
                .conn
                .shm_get_image(self.root, 0, 0, self.w, self.h, !0, ImageFormat::Z_PIXMAP.into(), s.seg, 0)
                .map_err(|e| err(e.to_string()))?
                .reply();
            if r.is_ok() {
                return Ok(s.bytes()[..len].to_vec());
            }
        }
        let img = self
            .conn
            .get_image(ImageFormat::Z_PIXMAP, self.root, 0, 0, self.w, self.h, !0)
            .map_err(|e| err(e.to_string()))?
            .reply()
            .map_err(|e| err(format!("GetImage failed: {e}")))?;
        Ok(img.data)
    }
}

pub struct X11Capture {
    display: String,
    target: Arc<Mutex<CaptureTarget>>,
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl X11Capture {
    pub fn new(display: &str) -> Self {
        X11Capture {
            display: display.to_string(),
            target: Arc::new(Mutex::new(CaptureTarget::Display { id: 0 })),
            stop: Arc::new(AtomicBool::new(false)),
            worker: None,
        }
    }

    /// The mask for the current target: only an App target is masked.
    pub fn mask(&self) -> Mask {
        match &*self.target.lock().unwrap_or_else(|e| e.into_inner()) {
            CaptureTarget::App { pid, .. } => app_mask(&self.display, *pid),
            CaptureTarget::Display { .. } => Mask::default(),
        }
    }
}

impl Capture for X11Capture {
    fn start(&mut self, cfg: CaptureConfig, sink: FrameSink) -> Result<(), CuError> {
        if cfg.max_fps == 0 || cfg.max_fps > cu_macos::capture::MAX_FPS {
            return Err(err("max_fps must be 1..=30"));
        }
        self.stop();
        let grabber = Grabber::open(&self.display)?;
        *self.target.lock().unwrap_or_else(|e| e.into_inner()) = cfg.target;
        self.stop = Arc::new(AtomicBool::new(false));
        let stop = self.stop.clone();
        let interval = Duration::from_secs_f64(cu_macos::capture::min_frame_interval(cfg.max_fps));
        self.worker = Some(std::thread::spawn(move || {
            let (mut n, mut last_buf, mut last_grab): (u64, Option<PooledBuf>, Option<Instant>) = (0, None, None);
            while !stop.load(Ordering::SeqCst) {
                let started = Instant::now();
                let stale = last_grab.map_or(true, |t| t.elapsed() >= IDLE_REGRAB);
                let buf = if grabber.damaged() || stale || last_buf.is_none() {
                    match grabber.grab() {
                        Ok(b) => {
                            last_grab = Some(Instant::now());
                            Some(PooledBuf::from_vec(b))
                        }
                        Err(_) => None,
                    }
                } else {
                    last_buf.clone()
                };
                if let Some(buf) = buf {
                    n += 1;
                    last_buf = Some(buf.clone());
                    let frame = Frame {
                        n,
                        at: Instant::now(),
                        px: Size::new(grabber.w as f64, grabber.h as f64),
                        scale: 1.0,
                        origin: Point::new(0.0, 0.0),
                        bgra: buf,
                        complete: true,
                    };
                    // A full queue drops this frame: the engine is still busy with older ones.
                    let _ = sink.try_send(frame);
                }
                if let Some(rest) = interval.checked_sub(started.elapsed()) {
                    std::thread::sleep(rest);
                }
            }
        }));
        Ok(())
    }

    fn retarget(&mut self, target: CaptureTarget) -> Result<(), CuError> {
        *self.target.lock().unwrap_or_else(|e| e.into_inner()) = target;
        Ok(())
    }

    fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}

impl Drop for X11Capture {
    fn drop(&mut self) {
        self.stop();
    }
}

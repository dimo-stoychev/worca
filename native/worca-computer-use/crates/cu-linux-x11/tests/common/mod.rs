#![cfg(target_os = "linux")]
#![allow(dead_code)]
//! Shared helpers: a private Xvfb per test and plain override-redirect windows.

use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};
use x11rb::connection::Connection;
use x11rb::protocol::xproto::*;
use x11rb::rust_connection::RustConnection;

static NEXT: AtomicU32 = AtomicU32::new(0);

/// True when `tool` is installed. With `WORCA_CU_REQUIRE_X11=1` (CI) a missing tool fails the test.
pub fn need(tool: &str) -> bool {
    let found = Command::new("which").arg(tool).stdout(Stdio::null()).status().map(|s| s.success()).unwrap_or(false);
    if !found {
        assert!(std::env::var("WORCA_CU_REQUIRE_X11").is_err(), "{tool} is required in CI");
        eprintln!("skipping: {tool} is not installed");
    }
    found
}

pub struct Xvfb {
    child: Child,
    pub display: String,
}

impl Xvfb {
    pub fn start() -> Xvfb {
        let n = 200 + (std::process::id() % 500) + NEXT.fetch_add(1, Ordering::SeqCst);
        let display = format!(":{n}");
        let child = Command::new("Xvfb")
            .args([&display, "-screen", "0", "1280x800x24", "-nolisten", "tcp", "-ac"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("start Xvfb");
        let deadline = Instant::now() + Duration::from_secs(10);
        while RustConnection::connect(Some(&display)).is_err() {
            assert!(Instant::now() < deadline, "Xvfb did not come up");
            std::thread::sleep(Duration::from_millis(50));
        }
        Xvfb { child, display }
    }

    pub fn connect(&self) -> (RustConnection, Window) {
        let (c, n) = RustConnection::connect(Some(&self.display)).unwrap();
        let root = c.setup().roots[n].root;
        (c, root)
    }
}

impl Drop for Xvfb {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A mapped, unmanaged window filled with `rgb`.
pub fn window(c: &RustConnection, root: Window, (x, y, w, h): (i16, i16, u16, u16), rgb: u32) -> Window {
    let id = c.generate_id().unwrap();
    let aux = CreateWindowAux::new()
        .background_pixel(rgb)
        .override_redirect(1)
        .event_mask(EventMask::BUTTON_PRESS | EventMask::KEY_PRESS | EventMask::KEY_RELEASE);
    c.create_window(24, id, root, x, y, w, h, 0, WindowClass::INPUT_OUTPUT, 0, &aux).unwrap();
    c.map_window(id).unwrap();
    c.flush().unwrap();
    id
}

pub fn pixel(c: &RustConnection, win: Window, x: i16, y: i16, rgb: u32) {
    let gc = c.generate_id().unwrap();
    c.create_gc(gc, win, &CreateGCAux::new().foreground(rgb)).unwrap();
    c.poly_fill_rectangle(win, gc, &[Rectangle { x, y, width: 1, height: 1 }]).unwrap();
    c.flush().unwrap();
}

/// The desktop tests need Chromium, openbox, dbus and at-spi. They run only when
/// `WORCA_CU_DESKTOP_TESTS=1` (the CI container sets it).
pub fn desktop_enabled() -> bool {
    let on = std::env::var("WORCA_CU_DESKTOP_TESTS").is_ok();
    if !on {
        eprintln!("skipping: WORCA_CU_DESKTOP_TESTS is not set");
    }
    on
}

/// The `targets.html` fixture as a file URL.
pub fn targets_url() -> String {
    format!("file://{}/tests/fixtures/targets.html", env!("CARGO_MANIFEST_DIR"))
}

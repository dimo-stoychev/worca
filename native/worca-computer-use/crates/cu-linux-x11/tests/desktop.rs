#![cfg(target_os = "linux")]
mod common;

use common::*;
use cu_linux_x11::desktop::{self, StartArgs, A11Y_BUS, RUN_DIR};
use std::os::unix::fs::MetadataExt;
use std::time::{Duration, Instant};

fn args() -> StartArgs {
    StartArgs { display: ":99".into(), size: (1280, 800), browser: "chromium".into(), start_url: Some(targets_url()) }
}

#[test]
fn the_desktop_is_ready_within_40_seconds_and_the_bus_policy_gates_the_socket() {
    if !desktop_enabled() {
        return;
    }
    let t0 = Instant::now();
    let line = desktop::start(&args()).expect("desktop starts");
    assert!(t0.elapsed() < Duration::from_secs(40));
    let v: serde_json::Value = serde_json::from_str(&line).unwrap();
    assert_eq!((v["t"].as_str(), v["display"].as_str(), v["a11yBus"].as_str()), (Some("desktop-ready"), Some(":99"), Some(A11Y_BUS)));

    // The socket is 0666 so uid 990 can connect; who may talk on the bus is the bus policy's job
    // (tests/ax_cross_uid.rs proves a third uid is refused).
    let sock = std::fs::metadata(A11Y_BUS.trim_start_matches("unix:path=")).unwrap();
    assert_eq!(sock.mode() & 0o777, 0o666, "the a11y socket is 0666, gated by the bus policy");
    let dir = std::fs::metadata(RUN_DIR).unwrap();
    assert_eq!(dir.mode() & 0o777, 0o755);
    desktop::stop().unwrap();
}

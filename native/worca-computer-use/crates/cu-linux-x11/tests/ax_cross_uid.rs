#![cfg(target_os = "linux")]
//! The unproven bit of the design: a runtime running as `worca` (uid 990) reads the
//! accessibility tree of a Chromium that runs as uid 1000. The test starts the
//! desktop as uid 1000 and re-runs this binary as `worca` with `setpriv`; it needs
//! root, both users and the desktop packages, so it runs only in the CI container.
mod common;

use common::*;
use cu_linux_x11::ax::root_reachable;
use cu_linux_x11::desktop::A11Y_BUS;
use std::process::Command;

const CHILD: &str = "CU_AX_CROSS_UID_CHILD";
const DENIED_CHILD: &str = "CU_AX_CROSS_UID_DENIED_CHILD";

/// The runtime binary: `WORCA_CU_BIN`, else the workspace's debug build (CI builds it first).
fn worca_cu() -> String {
    std::env::var("WORCA_CU_BIN").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/debug/worca-cu").into())
}

#[test]
fn child_reads_the_bus() {
    if std::env::var(CHILD).is_err() {
        return;
    }
    assert!(root_reachable(A11Y_BUS), "worca cannot reach the accessibility root");
}

#[test]
fn child_is_refused_by_the_bus() {
    if std::env::var(DENIED_CHILD).is_err() {
        return;
    }
    assert!(!root_reachable(A11Y_BUS), "a third uid must not reach the accessibility root");
}

#[test]
fn worca_reads_the_tree_of_a_uid_1000_chromium() {
    if !desktop_enabled() {
        return;
    }
    let me = Command::new("id").arg("-u").output().unwrap();
    if String::from_utf8_lossy(&me.stdout).trim() != "0" || !need("setpriv") {
        eprintln!("skipping: needs root and setpriv");
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let start = Command::new("setpriv")
        .args(["--reuid=1000", "--regid=1000", "--init-groups", "--"])
        .arg(worca_cu())
        .args(["desktop", "start", "--display", ":99", "--size", "1280x800", "--browser", "chromium", "--json"])
        .status()
        .unwrap();
    assert!(start.success(), "desktop start as uid 1000");
    let child = Command::new("setpriv")
        .args(["--reuid=worca", "--regid=worca", "--init-groups", "--"])
        .arg(&exe)
        .args(["child_reads_the_bus", "--exact", "--nocapture"])
        .env(CHILD, "1")
        .status()
        .unwrap();
    let denied = Command::new("setpriv")
        .args(["--reuid=nobody", "--regid=nogroup", "--clear-groups", "--"])
        .arg(&exe)
        .args(["child_is_refused_by_the_bus", "--exact", "--nocapture"])
        .env(DENIED_CHILD, "1")
        .status()
        .unwrap();
    let _ = Command::new(worca_cu()).args(["desktop", "stop"]).status();
    assert!(child.success(), "worca reads the uid 1000 tree");
    assert!(denied.success(), "a third uid is refused by the bus policy");
}

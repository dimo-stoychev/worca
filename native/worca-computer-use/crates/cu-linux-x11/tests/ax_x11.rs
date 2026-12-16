#![cfg(target_os = "linux")]
mod common;

use common::*;
use cu_core::geometry::Point;
use cu_core::seams::{AxCheck, AxOutcome, AxScope};
use cu_linux_x11::ax::{LinuxAx, A11Y_BUS_ENV};
use cu_linux_x11::desktop::{self, StartArgs, A11Y_BUS};
use std::time::Duration;

#[test]
fn targets_html_secure_fields_and_scoring() {
    if !desktop_enabled() {
        return;
    }
    desktop::start(&StartArgs { display: ":99".into(), size: (1280, 800), browser: "chromium".into(), start_url: Some(targets_url()) }).unwrap();
    std::env::set_var(A11Y_BUS_ENV, A11Y_BUS);
    std::thread::sleep(Duration::from_secs(2));
    let ax = LinuxAx::new(":99").unwrap();

    assert_eq!(ax.frontmost().id, "chromium");
    let secure = ax.secure_fields(AxScope::Frontmost);
    assert_eq!(secure.len(), 1, "the password field is found");

    let table = ax.element_table(AxScope::Frontmost, 150).unwrap();
    let save = table.entries.iter().find(|e| e.name == "Save draft").expect("the Save draft button is in the table");
    let centre = save.frame.center();
    assert!(matches!(ax.check(centre, Some("Save draft"), AxScope::Frontmost, Duration::from_millis(500)), AxOutcome::Match { .. }));
    // A few points off the button, the right label snaps to it.
    let near = Point::new(centre.x + 90.0, centre.y);
    assert!(matches!(ax.check(near, Some("Save draft"), AxScope::Frontmost, Duration::from_millis(500)), AxOutcome::Snapped { .. } | AxOutcome::Match { .. }));
    assert!(matches!(ax.check(centre, Some("Delete account"), AxScope::Frontmost, Duration::from_millis(500)), AxOutcome::Mismatch { .. }));
    desktop::stop().unwrap();
}

//! Reference-Mac check; run by hand once per macOS major version.
//! Steps: native/worca-computer-use/docs/manual-tests.md ("Permissions").
#![cfg(target_os = "macos")]

use cu_macos::permissions::*;

#[test]
#[ignore = "needs a fresh macOS user account; see docs/manual-tests.md"]
fn fresh_account_reports_not_determined() {
    let s = detect(&MacProbe);
    assert_eq!(s.get(Permission::Microphone), State::NotDetermined);
    assert_eq!(s.get(Permission::ScreenRecording), State::NotDetermined);
    assert_eq!(s.get(Permission::Accessibility), State::NotDetermined);
    assert_eq!(s.get(Permission::InputMonitoring), State::NotDetermined);
}

#[test]
#[ignore = "opens System Settings; check the pane by eye (docs/manual-tests.md)"]
fn request_opens_the_right_pane() {
    let out = request(&MacProbe, &MacRequester, Permission::InputMonitoring);
    if out.state != State::Granted {
        assert!(out.opened_settings);
    }
}

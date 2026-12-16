use cu_macos::permissions::*;
use std::cell::RefCell;
use std::time::Duration;

#[test]
fn ids_and_deep_links() {
    assert_eq!(Permission::ScreenRecording.id(), "screen-recording");
    assert_eq!(Permission::Accessibility.id(), "accessibility");
    assert_eq!(Permission::InputMonitoring.id(), "input-monitoring");
    assert_eq!(Permission::Microphone.id(), "microphone");
    assert_eq!(
        Permission::InputMonitoring.settings_url(),
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
    );
    assert!(Permission::ScreenRecording.settings_url().ends_with("Privacy_ScreenCapture"));
    assert!(Permission::Accessibility.settings_url().ends_with("Privacy_Accessibility"));
    assert!(Permission::Microphone.settings_url().ends_with("Privacy_Microphone"));
    assert_eq!(Permission::from_id("microphone"), Some(Permission::Microphone));
    assert_eq!(Permission::from_id("nope"), None);
}

#[test]
fn boolean_probes_map_to_granted_or_not_determined() {
    assert_eq!(map_state(Permission::ScreenRecording, Raw::Bool(true)), State::Granted);
    assert_eq!(map_state(Permission::ScreenRecording, Raw::Bool(false)), State::NotDetermined);
    assert_eq!(map_state(Permission::Accessibility, Raw::Bool(false)), State::NotDetermined);
    assert_eq!(map_state(Permission::InputMonitoring, Raw::Bool(true)), State::Granted);
}

#[test]
fn microphone_distinguishes_all_states() {
    // AVAuthorizationStatus: 0 notDetermined, 1 restricted, 2 denied, 3 authorized
    assert_eq!(map_state(Permission::Microphone, Raw::AvStatus(0)), State::NotDetermined);
    assert_eq!(map_state(Permission::Microphone, Raw::AvStatus(1)), State::Denied);
    assert_eq!(map_state(Permission::Microphone, Raw::AvStatus(2)), State::Denied);
    assert_eq!(map_state(Permission::Microphone, Raw::AvStatus(3)), State::Granted);
    assert_eq!(map_state(Permission::Microphone, Raw::AvStatus(99)), State::NotDetermined);
}

#[test]
fn never_reports_not_applicable() {
    for p in ALL_PERMISSIONS {
        for raw in [Raw::Bool(true), Raw::Bool(false), Raw::AvStatus(0), Raw::AvStatus(2), Raw::AvStatus(3)] {
            assert_ne!(map_state(p, raw).id(), "not-applicable");
        }
    }
}

struct FakeProbe(Vec<(Permission, Raw)>);
impl Probe for FakeProbe {
    fn raw(&self, p: Permission) -> Raw {
        self.0.iter().find(|(q, _)| *q == p).map(|(_, r)| *r).unwrap()
    }
}
fn probe(sr: bool, ax: bool, im: bool, mic: u8) -> FakeProbe {
    FakeProbe(vec![
        (Permission::ScreenRecording, Raw::Bool(sr)),
        (Permission::Accessibility, Raw::Bool(ax)),
        (Permission::InputMonitoring, Raw::Bool(im)),
        (Permission::Microphone, Raw::AvStatus(mic as i64)),
    ])
}

#[test]
fn detect_reports_all_four() {
    let s = detect(&probe(true, false, true, 2));
    assert_eq!(s.get(Permission::ScreenRecording), State::Granted);
    assert_eq!(s.get(Permission::Accessibility), State::NotDetermined);
    assert_eq!(s.get(Permission::Microphone), State::Denied);
    let json = s.to_json();
    assert_eq!(
        json,
        r#"{"screen-recording":"granted","accessibility":"not-determined","input-monitoring":"granted","microphone":"denied"}"#
    );
}

#[test]
fn required_set_per_mode() {
    use Permission::*;
    assert_eq!(required(Mode::Attended, false), vec![ScreenRecording, Accessibility, InputMonitoring]);
    assert_eq!(required(Mode::Attended, true), vec![ScreenRecording, Accessibility, InputMonitoring, Microphone]);
    assert_eq!(required(Mode::Unattended, false), vec![ScreenRecording, Accessibility]);
    assert_eq!(required(Mode::Unattended, true), vec![ScreenRecording, Accessibility, Microphone]);
    assert!(!required(Mode::Unattended, true).contains(&InputMonitoring));
}

#[test]
fn missing_set_for_412() {
    let s = detect(&probe(false, true, false, 3));
    assert_eq!(missing(&s, Mode::Attended, false), vec![Permission::ScreenRecording, Permission::InputMonitoring]);
    // unattended never requires input monitoring
    assert_eq!(missing(&s, Mode::Unattended, false), vec![Permission::ScreenRecording]);
    let all = detect(&probe(true, true, true, 3));
    assert!(missing(&all, Mode::Attended, true).is_empty());
    let nomic = detect(&probe(true, true, true, 0));
    assert_eq!(missing(&nomic, Mode::Attended, true), vec![Permission::Microphone]);
    assert!(missing(&nomic, Mode::Attended, false).is_empty());
}

struct Rec {
    log: RefCell<Vec<String>>,
    granted_after_request: bool,
}
impl Requester for Rec {
    fn request(&self, p: Permission) {
        self.log.borrow_mut().push(format!("request:{}", p.id()));
    }
    fn open(&self, url: &str) {
        self.log.borrow_mut().push(format!("open:{url}"));
    }
    fn wait(&self, d: Duration) {
        assert_eq!(d, Duration::from_secs(1));
        self.log.borrow_mut().push("wait".into());
    }
}
struct Flip<'a>(&'a Rec);
impl Probe for Flip<'_> {
    fn raw(&self, _p: Permission) -> Raw {
        Raw::Bool(self.0.granted_after_request && self.0.log.borrow().iter().any(|l| l.starts_with("request")))
    }
}

#[test]
fn request_asks_first_then_opens_settings_when_still_not_granted() {
    let r = Rec { log: RefCell::new(vec![]), granted_after_request: false };
    let out = request(&Flip(&r), &r, Permission::Accessibility);
    assert_eq!(
        *r.log.borrow(),
        vec![
            "request:accessibility".to_string(),
            "wait".into(),
            "open:x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility".into()
        ]
    );
    assert!(out.opened_settings);
    assert_eq!(out.state, State::NotDetermined);
    assert!(!out.restart_needed);
}

#[test]
fn request_does_not_open_settings_when_granted() {
    let r = Rec { log: RefCell::new(vec![]), granted_after_request: true };
    let out = request(&Flip(&r), &r, Permission::InputMonitoring);
    assert!(!out.opened_settings);
    assert_eq!(out.state, State::Granted);
    assert!(!r.log.borrow().iter().any(|l| l.starts_with("open")));
}

#[test]
fn screen_recording_request_needs_restart() {
    let r = Rec { log: RefCell::new(vec![]), granted_after_request: true };
    let out = request(&Flip(&r), &r, Permission::ScreenRecording);
    assert!(out.restart_needed);
    assert_eq!(
        out.to_json(),
        r#"{"permission":"screen-recording","state":"granted","openedSettings":false,"restartNeeded":true}"#
    );
}

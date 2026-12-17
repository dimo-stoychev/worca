//! Overlay tests. The view-model and event tests are plain unit tests; the magenta
//! strip test needs the real panel and a capture permission (reference Mac only).
use cu_core::geometry::Rect;
use cu_core::seams::{Overlay, OverlayCountdown, OverlayEvent, OverlayState};
use cu_macos::overlay::{
    Button, MacOverlay, OverlayView, PanelBackend, PanelSpec, HIGHLIGHT_MIN_MS, HIGHLIGHT_WIDTH_PT,
};
use cu_protocol::RuntimePhase;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Recorder {
    views: Mutex<Vec<OverlayView>>,
    hidden: Mutex<u32>,
    fail: bool,
}

struct Shared(Arc<Recorder>);

impl PanelBackend for Shared {
    fn apply(&self, v: &OverlayView) -> Result<(), String> {
        let this = &self.0;
        if this.fail {
            return Err("no window server".into());
        }
        this.views.lock().unwrap().push(v.clone());
        Ok(())
    }
    fn hide(&self) {
        *self.0.hidden.lock().unwrap() += 1;
    }
}

fn state(phase: RuntimePhase) -> OverlayState {
    OverlayState { phase, line: "click \"Send\"".into(), highlight: None, countdown: None, private_app: None }
}

fn overlay() -> (MacOverlay<Shared>, Arc<Recorder>) {
    let r = Arc::new(Recorder::default());
    (MacOverlay::new(Shared(r.clone())), r)
}

#[test]
fn pill_text_for_normal_and_private_mode() {
    let (o, r) = overlay();
    o.show(&state(RuntimePhase::Running));
    let mut s = state(RuntimePhase::Running);
    s.private_app = Some("Notes".into());
    o.show(&s);
    let v = r.views.lock().unwrap();
    assert_eq!(v[0].title, "Worca is controlling this Mac");
    assert_eq!(v[1].title, "Worca is controlling Notes only");
    assert_eq!(v[0].line, "click \"Send\"");
    assert_eq!(v[0].hint.as_deref(), Some("Move the mouse or press Esc twice to take over"));
}

#[test]
fn highlight_is_two_points_and_held() {
    let (o, r) = overlay();
    let mut s = state(RuntimePhase::Running);
    s.highlight = Some(Rect::new(10.0, 20.0, 30.0, 40.0));
    o.show(&s);
    let v = r.views.lock().unwrap();
    let h = v[0].highlight.as_ref().unwrap();
    assert_eq!(h.rect, Rect::new(10.0, 20.0, 30.0, 40.0));
    assert_eq!(h.width_pt, HIGHLIGHT_WIDTH_PT);
    assert_eq!(HIGHLIGHT_WIDTH_PT, 2.0);
    assert!(HIGHLIGHT_MIN_MS >= 150);
}

#[test]
fn countdown_text_matches_review_reason() {
    let (o, r) = overlay();
    let mut s = state(RuntimePhase::Review);
    s.countdown = Some(OverlayCountdown {
        review_id: "r1".into(),
        remaining_ms: 2400,
        text: "Send this email to Alex".into(),
    });
    o.show(&s);
    let v = r.views.lock().unwrap();
    let c = v[0].countdown.as_ref().unwrap();
    assert_eq!(c.reason, "Send this email to Alex");
    assert_eq!(c.seconds, 3);
    assert_eq!(c.label, "Sending in 3…");
    assert_eq!(c.announcement, "Worca will send in 3 seconds");
    assert_eq!(v[0].buttons, vec![Button::Cancel, Button::DoItNow]);
}

#[test]
fn announcement_is_singular_at_one_second() {
    let (o, r) = overlay();
    let mut s = state(RuntimePhase::Review);
    s.countdown = Some(OverlayCountdown { review_id: "r".into(), remaining_ms: 1, text: "x".into() });
    o.show(&s);
    let v = r.views.lock().unwrap();
    assert_eq!(v[0].countdown.as_ref().unwrap().announcement, "Worca will send in 1 second");
}

#[test]
fn taken_over_shows_hand_back() {
    let (o, r) = overlay();
    o.show(&state(RuntimePhase::TakenOver));
    let v = r.views.lock().unwrap();
    assert_eq!(v[0].title, "You have control");
    assert_eq!(v[0].buttons, vec![Button::HandBack]);
    assert!(v[0].hint.is_none());
}

#[test]
fn buttons_emit_the_right_events() {
    let (o, _r) = overlay();
    let rx = o.events();
    let mut s = state(RuntimePhase::Review);
    s.countdown = Some(OverlayCountdown { review_id: "r7".into(), remaining_ms: 3000, text: "t".into() });
    o.show(&s);
    o.press(Button::Cancel);
    o.press(Button::DoItNow);
    o.press(Button::HandBack);
    o.press(Button::Stop);
    assert_eq!(rx.try_recv().unwrap(), OverlayEvent::Cancel { review_id: "r7".into() });
    assert_eq!(rx.try_recv().unwrap(), OverlayEvent::Proceed { review_id: "r7".into() });
    assert_eq!(rx.try_recv().unwrap(), OverlayEvent::HandBack);
    assert_eq!(rx.try_recv().unwrap(), OverlayEvent::Stop);
}

#[test]
fn review_buttons_without_a_countdown_emit_nothing() {
    let (o, _r) = overlay();
    let rx = o.events();
    o.show(&state(RuntimePhase::Running));
    o.press(Button::Cancel);
    assert!(rx.try_recv().is_err());
}

#[test]
fn ended_hides_and_every_other_phase_shows() {
    let (o, r) = overlay();
    for p in [RuntimePhase::Starting, RuntimePhase::Running, RuntimePhase::Review, RuntimePhase::TakenOver, RuntimePhase::Stopping] {
        o.show(&state(p));
    }
    assert_eq!(r.views.lock().unwrap().len(), 5);
    assert!(o.failure().is_none());
    o.show(&state(RuntimePhase::Ended));
    assert_eq!(*r.hidden.lock().unwrap(), 1);
    o.hide();
    assert_eq!(*r.hidden.lock().unwrap(), 2);
}

#[test]
fn a_panel_that_fails_to_show_is_reported() {
    let r = Arc::new(Recorder { fail: true, ..Default::default() });
    let o = MacOverlay::new(Shared(r));
    assert!(o.try_show(&state(RuntimePhase::Starting)).is_err());
    o.show(&state(RuntimePhase::Starting));
    let e = o.failure().expect("failure is kept for the session start");
    assert_eq!(e.kind, cu_protocol::ErrorKind::Internal);
}

#[test]
fn panel_spec_is_never_captured_and_click_through() {
    let s = PanelSpec::DEFAULT;
    assert!(s.borderless && s.non_activating);
    assert_eq!(s.level, "screenSaver");
    assert!(s.ignores_mouse_events_outside_pill);
    assert!(s.sharing_none);
    assert_eq!(s.collection_behavior, ["canJoinAllSpaces", "stationary", "fullScreenAuxiliary", "ignoresCycle"]);
    assert!(s.ls_ui_element);
}

#[cfg(target_os = "macos")]
#[test]
#[ignore = "needs a real display and a person to look at it"]
fn the_real_panel_shows_is_click_through_and_is_not_captured() {
    // Look for: a red border and one status line on the main display; clicks pass
    // through it; it stays over a full-screen Space; a screen capture does not show it.
    cu_macos::overlay::run_app(|| {
        let o = MacOverlay::native().expect("native panel");
        o.show_checked(&state(RuntimePhase::Running)).expect("the panel shows");
        std::thread::sleep(std::time::Duration::from_secs(15));
        o.show(&state(RuntimePhase::Ended));
    });
}

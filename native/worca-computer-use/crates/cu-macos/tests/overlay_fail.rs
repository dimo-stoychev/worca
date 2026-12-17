//! A panel that cannot show must stop an attended session; these run with no display.
use cu_core::seams::{Overlay, OverlayCountdown, OverlayEvent, OverlayState};
use cu_macos::overlay::{Button, MacOverlay, OverlayView, PanelBackend};
use cu_protocol::{ErrorKind, RuntimePhase};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

struct Failing(Arc<AtomicU32>);

impl PanelBackend for Failing {
    fn apply(&self, _: &OverlayView) -> Result<(), String> {
        Err("no window server".into())
    }
    fn hide(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

fn st(phase: RuntimePhase) -> OverlayState {
    OverlayState { phase, line: String::new(), highlight: None, countdown: None, private_app: None }
}

#[test]
fn show_checked_fails_and_keeps_the_failure() {
    let o = MacOverlay::new(Failing(Arc::default()));
    let e = o.show_checked(&st(RuntimePhase::Starting)).unwrap_err();
    assert_eq!(e.kind, ErrorKind::Internal);
    assert!(e.message.contains("no window server"));
    assert!(o.failure().is_some());
}

#[test]
fn ended_hides_without_error() {
    let hidden = Arc::new(AtomicU32::new(0));
    let o = MacOverlay::new(Failing(hidden.clone()));
    o.show_checked(&st(RuntimePhase::Ended)).unwrap();
    assert_eq!(hidden.load(Ordering::SeqCst), 1);
    assert!(o.failure().is_none());
}

#[test]
fn review_buttons_need_a_countdown_but_hand_back_and_stop_always_emit() {
    let o = MacOverlay::new(Failing(Arc::default()));
    let rx = o.events();
    o.press(Button::Cancel);
    o.press(Button::DoItNow);
    assert!(rx.try_recv().is_err());
    o.press(Button::HandBack);
    o.press(Button::Stop);
    assert_eq!(rx.try_recv().unwrap(), OverlayEvent::HandBack);
    assert_eq!(rx.try_recv().unwrap(), OverlayEvent::Stop);
    let _ = OverlayCountdown { review_id: "r".into(), remaining_ms: 1, text: "t".into() };
}

#[cfg(target_os = "macos")]
#[test]
fn the_native_panel_errors_without_a_main_run_loop() {
    assert!(!cu_macos::overlay::main_thread_ready());
    let e = match MacOverlay::native() {
        Ok(_) => panic!("must fail headless"),
        Err(e) => e,
    };
    assert_eq!(e.kind, ErrorKind::Internal);
}

// ---- what the panel draws ----

use cu_macos::overlay::{panel_text, render, ESC_HINT};
use std::sync::Mutex;

fn counting(remaining_ms: u64) -> OverlayState {
    OverlayState {
        phase: RuntimePhase::Review,
        line: "click Send".into(),
        highlight: None,
        countdown: Some(OverlayCountdown { review_id: "r1".into(), remaining_ms, text: "sends a message".into() }),
        private_app: None,
    }
}

#[test]
fn the_panel_text_carries_the_countdown_and_the_esc_hint() {
    let t = panel_text(&render(&counting(3000)));
    assert!(t.contains("Sending in 3"), "{t}");
    assert!(t.contains("sends a message"), "{t}");
    assert!(t.contains(ESC_HINT), "{t}");
    // The hint stays when an action line is shown, not only when the line is empty.
    let mut running = st(RuntimePhase::Running);
    running.line = "typing".into();
    let t = panel_text(&render(&running));
    assert!(t.contains("typing") && t.contains(ESC_HINT), "{t}");
    // A person in control gets no hint to take over.
    assert!(!panel_text(&render(&st(RuntimePhase::TakenOver))).contains("Esc"));
}

struct Recording(Arc<Mutex<Vec<String>>>);
impl PanelBackend for Recording {
    fn apply(&self, v: &OverlayView) -> Result<(), String> {
        self.0.lock().unwrap().push(panel_text(v));
        Ok(())
    }
    fn hide(&self) {}
}

#[test]
fn a_shown_countdown_is_redrawn_until_hidden() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let o = MacOverlay::new(Recording(seen.clone()));
    o.show_checked(&counting(2000)).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1200));
    let n = seen.lock().unwrap().len();
    assert!(n >= 3, "redrawn while counting down, got {n}");
    assert!(seen.lock().unwrap().iter().any(|t| t.contains("Sending in 1")), "{:?}", seen.lock().unwrap());
    o.hide();
    std::thread::sleep(std::time::Duration::from_millis(100));
    let after = seen.lock().unwrap().len();
    std::thread::sleep(std::time::Duration::from_millis(600));
    assert_eq!(seen.lock().unwrap().len(), after, "no redraw after hide");
}

/// A backend whose draw is slow, so a hide can arrive while a tick is mid-draw.
struct Slow(Arc<Mutex<Vec<&'static str>>>);
impl PanelBackend for Slow {
    fn apply(&self, _: &OverlayView) -> Result<(), String> {
        std::thread::sleep(std::time::Duration::from_millis(150));
        self.0.lock().unwrap().push("apply");
        Ok(())
    }
    fn hide(&self) {
        self.0.lock().unwrap().push("hide");
    }
}

#[test]
fn a_hide_during_a_tick_draw_is_the_last_thing_the_panel_sees() {
    let log = Arc::new(Mutex::new(Vec::new()));
    let o = MacOverlay::new(Slow(log.clone()));
    o.show_checked(&counting(5000)).unwrap();
    // The first tick wakes at 250 ms and is drawing until about 400 ms.
    std::thread::sleep(std::time::Duration::from_millis(300));
    o.hide();
    std::thread::sleep(std::time::Duration::from_millis(700));
    let log = log.lock().unwrap();
    assert_eq!(log.last(), Some(&"hide"), "nothing is drawn after the hide: {log:?}");
}

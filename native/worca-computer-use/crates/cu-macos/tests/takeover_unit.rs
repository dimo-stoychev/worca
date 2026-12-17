//! Pure tests of the takeover detector on a scripted event stream. No OS calls.

use cu_core::geometry::Point;
use cu_core::latch::ControlLatch;
use cu_core::seams::{TakeoverEvent, TakeoverTrigger};
use cu_macos::takeover::{
    Detector, IdleOutcome, IdleTimer, KeyFlags, RawEvent, RawKind, GRACE_MS, IDLE_LIMIT_MS, KEY_ESC,
};
use std::cell::RefCell;

const CTRL_ALT_CMD: KeyFlags = KeyFlags { ctrl: true, alt: true, cmd: true, shift: false };

fn ev(kind: RawKind, at_ms: u64) -> RawEvent {
    RawEvent { kind, tagged: false, at_ms }
}

/// Feeds events; returns what was sent and whether the latch was already
/// disarmed at the moment of each send (the trace order).
fn run(det: &mut Detector, latch: &ControlLatch, evs: &[RawEvent]) -> Vec<(TakeoverEvent, bool)> {
    let out = RefCell::new(Vec::new());
    for e in evs {
        det.feed(e, latch, &mut |t| out.borrow_mut().push((t, !latch.armed())));
    }
    out.into_inner()
}

#[test]
fn tagged_events_never_trigger() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let mut evs = vec![];
    for i in 0..10 {
        evs.push(RawEvent { kind: RawKind::MouseMove, tagged: true, at_ms: i });
    }
    evs.push(RawEvent { kind: RawKind::MouseDown, tagged: true, at_ms: 11 });
    evs.push(RawEvent { kind: RawKind::KeyDown { code: 0, flags: KeyFlags::default() }, tagged: true, at_ms: 12 });
    assert!(run(&mut d, &l, &evs).is_empty());
    assert!(l.armed());
}

#[test]
fn two_moves_do_not_trigger_three_do() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    assert!(run(&mut d, &l, &[ev(RawKind::MouseMove, 0), ev(RawKind::MouseMove, 100)]).is_empty());
    let got = run(&mut d, &l, &[ev(RawKind::MouseMove, 200)]);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].0, TakeoverEvent::Takeover { cause: TakeoverTrigger::Mouse, at_ms: 200 });
}

#[test]
fn three_moves_spread_over_more_than_250ms_do_not_trigger() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let got = run(&mut d, &l, &[ev(RawKind::MouseMove, 0), ev(RawKind::MouseMove, 200), ev(RawKind::MouseMove, 400)]);
    assert!(got.is_empty());
}

#[test]
fn click_drag_scroll_trigger_at_once() {
    for k in [RawKind::MouseDown, RawKind::MouseDrag, RawKind::Scroll] {
        let (mut d, l) = (Detector::new(), ControlLatch::new());
        let got = run(&mut d, &l, &[ev(k, 5)]);
        assert_eq!(got.len(), 1, "{k:?}");
        assert_eq!(got[0].0, TakeoverEvent::Takeover { cause: TakeoverTrigger::Mouse, at_ms: 5 });
    }
}

fn esc(at: u64) -> RawEvent {
    ev(RawKind::KeyDown { code: KEY_ESC, flags: KeyFlags::default() }, at)
}

#[test]
fn one_esc_does_nothing_two_within_a_second_trigger() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    assert!(run(&mut d, &l, &[esc(0)]).is_empty());
    assert!(l.armed());
    let got = run(&mut d, &l, &[esc(900)]);
    assert_eq!(got[0].0, TakeoverEvent::Takeover { cause: TakeoverTrigger::EscapeTwice, at_ms: 900 });
}

#[test]
fn esc_then_1100ms_then_esc_does_not_trigger() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    assert!(run(&mut d, &l, &[esc(0), esc(1100)]).is_empty());
    assert!(l.armed());
}

#[test]
fn hotkeys_take_over_and_kill() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let t = ev(RawKind::KeyDown { code: 17, flags: CTRL_ALT_CMD }, 7);
    assert_eq!(run(&mut d, &l, &[t])[0].0, TakeoverEvent::Takeover { cause: TakeoverTrigger::Hotkey, at_ms: 7 });
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let k = ev(RawKind::KeyDown { code: 40, flags: CTRL_ALT_CMD }, 9);
    assert_eq!(run(&mut d, &l, &[k])[0].0, TakeoverEvent::Kill { at_ms: 9 });
    assert!(!l.armed());
}

#[test]
fn any_other_key_triggers_and_unchanged_flags_are_ignored() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let shift = KeyFlags { shift: true, ..KeyFlags::default() };
    // a flagsChanged with no change in modifier state (a remapper) is ignored
    assert!(run(&mut d, &l, &[ev(RawKind::FlagsChanged { flags: KeyFlags::default() }, 1)]).is_empty());
    let got = run(&mut d, &l, &[ev(RawKind::FlagsChanged { flags: shift }, 2)]);
    assert_eq!(got.len(), 1);
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    assert_eq!(run(&mut d, &l, &[ev(RawKind::KeyDown { code: 0, flags: KeyFlags::default() }, 3)]).len(), 1);
}

#[test]
fn disarm_happens_before_the_send() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let got = run(&mut d, &l, &[ev(RawKind::MouseDown, 1)]);
    assert!(got[0].1, "latch must already be disarmed when the event is sent");
}

#[test]
fn after_handback_a_move_within_grace_does_not_retrigger() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    assert_eq!(run(&mut d, &l, &[ev(RawKind::MouseDown, 0)]).len(), 1);
    d.rearm(Point { x: 10.0, y: 10.0 }, 1000);
    l.arm();
    let moves: Vec<_> = (0..5).map(|i| ev(RawKind::MouseMove, 1000 + i * 50)).collect();
    assert!(run(&mut d, &l, &moves).is_empty());
    assert!(l.armed());
    // past the grace a click triggers again
    let got = run(&mut d, &l, &[ev(RawKind::MouseDown, 1000 + GRACE_MS + 1)]);
    assert_eq!(got.len(), 1);
}

#[test]
fn a_takeover_is_sent_once_until_rearmed() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    let got = run(&mut d, &l, &[ev(RawKind::MouseDown, 0), ev(RawKind::MouseDown, 10), ev(RawKind::Scroll, 20)]);
    assert_eq!(got.len(), 1);
}

#[test]
fn kill_still_works_during_grace() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    d.rearm(Point { x: 0.0, y: 0.0 }, 0);
    let k = ev(RawKind::KeyDown { code: 40, flags: CTRL_ALT_CMD }, 100);
    assert_eq!(run(&mut d, &l, &[k])[0].0, TakeoverEvent::Kill { at_ms: 100 });
}

#[test]
fn ten_minutes_idle_gives_stopped() {
    let mut t = IdleTimer::new();
    t.enter_takeover(0);
    assert_eq!(t.check(IDLE_LIMIT_MS - 1), IdleOutcome::Waiting);
    assert_eq!(
        t.check(IDLE_LIMIT_MS),
        IdleOutcome::Stop { reason: "Taken over and not handed back." }
    );
    let mut t = IdleTimer::new();
    t.enter_takeover(0);
    t.leave_takeover();
    assert_eq!(t.check(IDLE_LIMIT_MS * 2), IdleOutcome::Waiting);
}

#[test]
fn esc_twice_and_the_hotkey_work_during_grace_but_the_mouse_does_not() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    d.rearm(Point { x: 0.0, y: 0.0 }, 0);
    assert!(run(&mut d, &l, &[ev(RawKind::MouseDown, 100)]).is_empty());
    let esc = |at| ev(RawKind::KeyDown { code: KEY_ESC, flags: KeyFlags::default() }, at);
    let got = run(&mut d, &l, &[esc(200), esc(300)]);
    assert_eq!(got.len(), 1);
}

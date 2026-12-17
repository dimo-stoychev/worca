//! The detector's mouse grace ends at `now + GRACE_MS`; after it a person's moves take over again.
use cu_core::geometry::Point;
use cu_core::latch::ControlLatch;
use cu_core::seams::{TakeoverEvent, TakeoverTrigger};
use cu_macos::takeover::{Detector, RawEvent, RawKind, GRACE_MS};

fn mv(at_ms: u64) -> RawEvent {
    RawEvent { kind: RawKind::MouseMove, tagged: false, at_ms }
}

fn feed_all(d: &mut Detector, l: &ControlLatch, evs: &[RawEvent]) -> Vec<TakeoverEvent> {
    let mut out = Vec::new();
    for e in evs {
        d.feed(e, l, &mut |t| out.push(t));
    }
    out
}

#[test]
fn a_move_burst_at_grace_expiry_takes_over_and_disarms() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    d.rearm(Point { x: 0.0, y: 0.0 }, 1000);
    let end = 1000 + GRACE_MS;
    let got = feed_all(&mut d, &l, &[mv(end), mv(end + 50), mv(end + 100)]);
    assert_eq!(got, vec![TakeoverEvent::Takeover { cause: TakeoverTrigger::Mouse, at_ms: end + 100 }]);
    assert!(!l.armed());
}

#[test]
fn a_move_just_before_expiry_is_ignored() {
    let (mut d, l) = (Detector::new(), ControlLatch::new());
    d.rearm(Point { x: 0.0, y: 0.0 }, 1000);
    let end = 1000 + GRACE_MS;
    // the last move inside the grace is not counted, so only two count after it
    let got = feed_all(&mut d, &l, &[mv(end - 1), mv(end), mv(end + 50)]);
    assert!(got.is_empty());
    assert!(l.armed());
}

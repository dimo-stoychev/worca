//! The reflex loop on synthetic frames and the fake platform.
use cu_core::geometry::{Point, Rect};
use cu_core::latch::ControlLatch;
use cu_core::reflex::*;
use cu_core::seams::*;
use cu_fake_platform::*;
use cu_protocol::{ActionSource, DecidedBy, RuntimePhase, SessionMode};
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const GREEN: [u8; 3] = [0, 200, 0];

fn frame(n: u64, at: Instant, blobs: &[(usize, usize)]) -> Frame {
    let (w, h) = (100usize, 60usize);
    let mut px = vec![0u8; w * h * 4];
    for (bx, by) in blobs {
        for y in *by..*by + 4 {
            for x in *bx..*bx + 4 {
                let i = (y * w + x) * 4;
                px[i] = GREEN[2];
                px[i + 1] = GREEN[1];
                px[i + 2] = GREEN[0];
                px[i + 3] = 255;
            }
        }
    }
    Frame {
        n,
        at,
        px: Size::new(w as f64, h as f64),
        scale: 1.0,
        origin: Point::new(0.0, 0.0),
        bgra: PooledBuf::from_vec(px),
        complete: true,
    }
}

use cu_core::geometry::Size;

fn spec(until: Until, then: Then) -> ReflexSpec {
    ReflexSpec {
        until,
        look: Look::Color { rgb: GREEN, tol: 10, min_px: 8 },
        region: None,
        then,
        max_hits: 10,
        max_ms: 5_000,
    }
}

struct Harness {
    fp: FakePlatform,
    latch: Arc<ControlLatch>,
    events: Arc<Mutex<Vec<ReflexEvent>>>,
}

impl Harness {
    fn new() -> Self {
        Harness { fp: FakePlatform::new(), latch: Arc::new(ControlLatch::new()), events: Default::default() }
    }

    fn run(&self, s: ReflexSpec, gate: &dyn SafetyGate, feed: impl FnOnce(&SyncSender<Frame>)) -> ReflexReport {
        let (tx, rx) = sync_channel(256);
        feed(&tx);
        drop(tx);
        let ev = self.events.clone();
        let mut deps = ReflexDeps {
            input: Arc::new(self.fp.input.clone()),
            ax: Arc::new(self.fp.screen.clone()),
            gate,
            latch: self.latch.clone(),
            stop: Arc::new(AtomicBool::new(false)),
            phase: Box::new(|| RuntimePhase::Running),
            mode: SessionMode::Attended,
            on_event: Box::new(move |e| ev.lock().unwrap().push(e)),
        };
        Reflex::new(s).unwrap().run(&rx, &mut deps).unwrap()
    }
}

fn ms(t0: Instant, n: u64) -> Instant {
    t0 + Duration::from_millis(n)
}

#[test]
fn clicks_each_new_blob_once_and_only_in_blob_centres() {
    let h = Harness::new();
    let t0 = Instant::now();
    let r = h.run(spec(Until::Count, Then::Click), &ScriptedGate::new(), |tx| {
        tx.send(frame(1, ms(t0, 0), &[(10, 10)])).unwrap();
        tx.send(frame(2, ms(t0, 33), &[(10, 10), (60, 30)])).unwrap();
        tx.send(frame(3, ms(t0, 66), &[(60, 30)])).unwrap();
    });
    let posts = h.fp.input.posts();
    assert_eq!(posts.len(), 2);
    assert_eq!(posts[0].point, Some(Point::new(12.0, 12.0)));
    assert_eq!(posts[1].point, Some(Point::new(62.0, 32.0)));
    assert_eq!(r.hits, 2);
    assert_eq!(r.frame_to_post_ms.count, 2);
}

#[test]
fn every_click_is_proposed_with_source_reflex() {
    let h = Harness::new();
    let t0 = Instant::now();
    h.run(spec(Until::Count, Then::Click), &ScriptedGate::new(), |tx| {
        tx.send(frame(1, t0, &[(10, 10)])).unwrap();
    });
    let ev = h.events.lock().unwrap();
    match &ev[0] {
        ReflexEvent::Proposed(p) => assert_eq!(p.source, ActionSource::Reflex),
        other => panic!("first event was {other:?}"),
    }
    assert!(matches!(ev[1], ReflexEvent::Decided(..)));
    assert!(matches!(ev[2], ReflexEvent::Done { ok: true, .. }));
}

#[test]
fn a_blob_still_there_after_450ms_is_retried_up_to_three_times() {
    let h = Harness::new();
    let t0 = Instant::now();
    let r = h.run(spec(Until::Count, Then::Click), &ScriptedGate::new(), |tx| {
        for i in 0..40u64 {
            tx.send(frame(i, ms(t0, i * 100), &[(10, 10)])).unwrap();
        }
    });
    assert_eq!(h.fp.input.posts().len(), 4, "one click and three retries");
    assert_eq!(r.hits, 1);
}

#[test]
fn no_retry_before_450ms() {
    let h = Harness::new();
    let t0 = Instant::now();
    h.run(spec(Until::Count, Then::Click), &ScriptedGate::new(), |tx| {
        tx.send(frame(1, ms(t0, 0), &[(10, 10)])).unwrap();
        tx.send(frame(2, ms(t0, 400), &[(10, 10)])).unwrap();
    });
    assert_eq!(h.fp.input.posts().len(), 1);
}

#[test]
fn a_blob_below_min_px_is_ignored() {
    let h = Harness::new();
    let t0 = Instant::now();
    let mut s = spec(Until::Count, Then::Click);
    s.look = Look::Color { rgb: GREEN, tol: 10, min_px: 17 };
    h.run(s, &ScriptedGate::new(), |tx| tx.send(frame(1, t0, &[(10, 10)])).unwrap());
    assert!(h.fp.input.posts().is_empty());
}

#[test]
fn max_hits_ends_the_loop() {
    let h = Harness::new();
    let t0 = Instant::now();
    let mut s = spec(Until::Count, Then::Click);
    s.max_hits = 2;
    let r = h.run(s, &ScriptedGate::new(), |tx| {
        tx.send(frame(1, t0, &[(5, 5), (30, 5), (60, 5)])).unwrap();
    });
    assert_eq!(r.ended, Ended::MaxHits);
    assert_eq!(h.fp.input.posts().len(), 2);
}

#[test]
fn max_ms_ends_the_loop() {
    let h = Harness::new();
    let t0 = Instant::now();
    let mut s = spec(Until::Count, Then::Click);
    s.max_ms = 200;
    let r = h.run(s, &ScriptedGate::new(), |tx| {
        tx.send(frame(1, ms(t0, 0), &[])).unwrap();
        tx.send(frame(2, ms(t0, 250), &[(10, 10)])).unwrap();
    });
    assert_eq!(r.ended, Ended::MaxMs);
    assert!(h.fp.input.posts().is_empty());
}

#[test]
fn until_present_clicks_once_and_ends() {
    let h = Harness::new();
    let t0 = Instant::now();
    let r = h.run(spec(Until::Present, Then::Click), &ScriptedGate::new(), |tx| {
        tx.send(frame(1, ms(t0, 0), &[])).unwrap();
        tx.send(frame(2, ms(t0, 33), &[(20, 20)])).unwrap();
        tx.send(frame(3, ms(t0, 66), &[(20, 20)])).unwrap();
    });
    assert_eq!(r.ended, Ended::Until);
    assert_eq!(r.hits, 1);
    assert_eq!(h.fp.input.posts().len(), 1);
}

#[test]
fn until_gone_clicks_the_region_centre_once_the_blob_is_gone() {
    let h = Harness::new();
    let t0 = Instant::now();
    let mut s = spec(Until::Gone, Then::DoubleClick);
    s.region = Some(Rect::new(0.0, 0.0, 100.0, 60.0));
    let r = h.run(s, &ScriptedGate::new(), |tx| {
        tx.send(frame(1, ms(t0, 0), &[(20, 20)])).unwrap();
        tx.send(frame(2, ms(t0, 33), &[(20, 20)])).unwrap();
        tx.send(frame(3, ms(t0, 66), &[])).unwrap();
    });
    assert_eq!(r.ended, Ended::Until);
    let posts = h.fp.input.posts();
    assert_eq!(posts.len(), 1);
    assert_eq!(posts[0].point, Some(Point::new(50.0, 30.0)));
}

#[test]
fn a_disarmed_latch_ends_stopped_with_zero_posts() {
    let h = Harness::new();
    h.latch.disarm();
    let t0 = Instant::now();
    let r = h.run(spec(Until::Count, Then::Click), &ScriptedGate::new(), |tx| {
        tx.send(frame(1, t0, &[(10, 10)])).unwrap();
    });
    assert_eq!(r.ended, Ended::Stopped);
    assert!(h.fp.input.posts().is_empty());
}

#[test]
fn a_gate_deny_ends_denied_with_zero_posts() {
    let h = Harness::new();
    let t0 = Instant::now();
    let deny = GateStep::Final(Decision::deny(DecidedBy::Floor, "reflex-scope", "no"));
    let r = h.run(spec(Until::Count, Then::Click), &ScriptedGate::new().with("rf-1", deny), |tx| {
        tx.send(frame(1, t0, &[(10, 10)])).unwrap();
    });
    assert_eq!(r.ended, Ended::Denied);
    assert!(h.fp.input.posts().is_empty());
}

#[test]
fn ask_judge_is_never_an_allow_for_a_reflex() {
    let h = Harness::new();
    let t0 = Instant::now();
    let q = JudgeQuestion { action_id: "rf-1".into(), text: "ok?".into() };
    let unknown_allow = GateStep::AskJudge(q, Decision::allow(DecidedBy::Judge));
    let r = h.run(spec(Until::Count, Then::Click), &ScriptedGate::new().with("rf-1", unknown_allow), |tx| {
        tx.send(frame(1, t0, &[(10, 10)])).unwrap();
    });
    assert_eq!(r.ended, Ended::Denied);
    assert!(h.fp.input.posts().is_empty());
}

#[test]
fn an_element_target_is_found_by_ax_polling() {
    let h = Harness::new();
    h.fp.screen.add_element("Continue", Rect::new(40.0, 40.0, 20.0, 10.0));
    let r = h.run(spec_element("Continue"), &ScriptedGate::new(), |_| {});
    assert_eq!(r.ended, Ended::Until);
    assert_eq!(h.fp.input.posts()[0].point, Some(Point::new(50.0, 45.0)));
}

fn spec_element(label: &str) -> ReflexSpec {
    let mut s = spec(Until::Present, Then::Click);
    s.look = Look::Element { label: label.into() };
    s
}

#[test]
fn spec_limits_are_checked() {
    let mut s = spec(Until::Count, Then::Click);
    s.max_hits = 51;
    assert!(Reflex::new(s.clone()).is_err());
    s.max_hits = 5;
    s.max_ms = 30_001;
    assert!(Reflex::new(s.clone()).is_err());
    s.max_ms = 100;
    s.look = Look::Color { rgb: GREEN, tol: 65, min_px: 1 };
    assert!(Reflex::new(s).is_err());
}

#[test]
fn summary_uses_nearest_rank() {
    let s = Summary::of(&[10.0, 20.0, 30.0, 40.0]);
    assert_eq!((s.count, s.p50, s.max), (4, 20.0, 40.0));
    assert_eq!(Summary::of(&[]), Summary::default());
}

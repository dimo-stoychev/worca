use cu_core::prompt::UsageDelta;
use cu_core::scheduler::{usage_due, FrameScheduler, UsageAccumulator};
use std::time::Duration;

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

#[test]
fn one_fps_is_honoured() {
    let mut s = FrameScheduler::new(1.0);
    s.offer(1);
    assert_eq!(s.poll(ms(0)), Some(1));
    s.offer(2);
    assert_eq!(s.poll(ms(400)), None);
    assert_eq!(s.poll(ms(999)), None);
    assert_eq!(s.poll(ms(1000)), Some(2));
}

#[test]
fn newest_frame_wins() {
    let mut s = FrameScheduler::new(1.0);
    s.offer(1);
    assert_eq!(s.poll(ms(0)), Some(1));
    s.offer(2);
    s.offer(3);
    s.offer(4);
    assert_eq!(s.poll(ms(1000)), Some(4));
    assert_eq!(s.poll(ms(2000)), None);
    assert_eq!(s.dropped(), 2);
}

#[test]
fn post_action_frame_goes_out_within_one_slot() {
    let mut s = FrameScheduler::new(2.0);
    s.offer(1);
    assert_eq!(s.poll(ms(0)), Some(1));
    s.action_settled(2);
    assert_eq!(s.poll(ms(499)), None);
    assert_eq!(s.poll(ms(500)), Some(2));
}

#[test]
fn a_later_frame_replaces_a_waiting_post_action_frame() {
    let mut s = FrameScheduler::new(1.0);
    s.action_settled(2);
    s.offer(3);
    assert_eq!(s.poll(ms(0)), Some(3));
}

#[test]
fn heartbeat_every_two_seconds() {
    let mut s = FrameScheduler::new(1.0);
    s.offer(7);
    assert_eq!(s.poll(ms(0)), Some(7));
    assert_eq!(s.poll(ms(1000)), None);
    assert_eq!(s.poll(ms(1999)), None);
    assert_eq!(s.poll(ms(2000)), Some(7));
    assert_eq!(s.poll(ms(3999)), None);
    assert_eq!(s.poll(ms(4000)), Some(7));
}

#[test]
fn no_heartbeat_before_any_frame() {
    let mut s: FrameScheduler<u8> = FrameScheduler::new(1.0);
    assert_eq!(s.poll(ms(5000)), None);
}

#[test]
fn usage_accumulates_and_is_due_every_five_seconds() {
    let mut a = UsageAccumulator::default();
    a.add_delta(&UsageDelta { input_image: 10, output_text: 2, ..Default::default() });
    a.add_delta(&UsageDelta { input_image: 5, input_audio: 3, ..Default::default() });
    a.frame_sent();
    a.audio_sent(32_000, 16_000);
    a.set_session(Duration::from_secs(9));
    assert_eq!(a.tokens.input_image, 15);
    assert_eq!(a.tokens.input_audio, 3);
    assert_eq!(a.frames_sent, 1);
    assert_eq!(a.audio_seconds, 2.0);
    assert_eq!(a.session_seconds, 9.0);
    assert!(usage_due(None, ms(0)));
    assert!(!usage_due(Some(ms(0)), ms(4999)));
    assert!(usage_due(Some(ms(0)), ms(5000)));
}

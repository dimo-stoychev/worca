#![cfg(target_os = "linux")]
mod common;

use common::*;
use cu_core::geometry::Point;
use cu_core::latch::ControlLatch;
use cu_core::seams::{Input, ResolvedAction};
use cu_linux_x11::input::X11Input;
use cu_protocol::ActionKind;
use serde_json::json;
use std::time::Duration;
use x11rb::connection::Connection;
use x11rb::protocol::xproto::ConnectionExt as _;
use x11rb::protocol::Event;

fn action(kind: ActionKind, point: Option<Point>, args: serde_json::Value) -> ResolvedAction {
    ResolvedAction { action_id: "a1".into(), kind, args, point, app: None }
}

fn drain(c: &x11rb::rust_connection::RustConnection) -> Vec<Event> {
    std::thread::sleep(Duration::from_millis(300));
    let mut v = vec![];
    while let Ok(Some(e)) = c.poll_for_event() {
        v.push(e);
    }
    v
}

#[test]
fn a_click_lands_where_it_was_aimed() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, root) = x.connect();
    window(&c, root, (0, 0, 1280, 800), 0x202020);
    let input = X11Input::with_apps(&x.display, Default::default()).unwrap();
    let r = input.post(&action(ActionKind::Click, Some(Point::new(321.0, 123.0)), json!({})), &ControlLatch::new()).unwrap();
    assert_eq!(r.events_posted, 3);
    let hit = drain(&c).into_iter().find_map(|e| if let Event::ButtonPress(b) = e { Some((b.event_x, b.event_y)) } else { None });
    assert_eq!(hit, Some((321, 123)));
}

#[test]
fn a_disarmed_latch_posts_nothing() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, root) = x.connect();
    window(&c, root, (0, 0, 1280, 800), 0x202020);
    let input = X11Input::with_apps(&x.display, Default::default()).unwrap();
    let latch = ControlLatch::new();
    latch.disarm();
    let r = input.post(&action(ActionKind::Click, Some(Point::new(5.0, 5.0)), json!({})), &latch).unwrap();
    assert_eq!(r.events_posted, 0);
    assert!(!drain(&c).iter().any(|e| matches!(e, Event::ButtonPress(_))));
}

#[test]
fn typing_e_acute_and_an_emoji_uses_the_spare_keycode_and_restores_it() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, root) = x.connect();
    let w = window(&c, root, (0, 0, 1280, 800), 0x202020);
    c.set_input_focus(x11rb::protocol::xproto::InputFocus::POINTER_ROOT, w, 0u32).unwrap();
    c.flush().unwrap();
    let (min, max) = (c.setup().min_keycode, c.setup().max_keycode);
    let before = c.get_keyboard_mapping(min, max - min + 1).unwrap().reply().unwrap().keysyms;
    let input = X11Input::with_apps(&x.display, Default::default()).unwrap();
    input.post(&action(ActionKind::Type, None, json!({"text": "é😀"})), &ControlLatch::new()).unwrap();
    let presses = drain(&c).into_iter().filter(|e| matches!(e, Event::KeyPress(_))).count();
    assert_eq!(presses, 2);
    let after = c.get_keyboard_mapping(min, max - min + 1).unwrap().reply().unwrap().keysyms;
    assert_eq!(before, after, "the spare keycode is restored");
}

#[test]
fn release_all_leaves_nothing_held() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let (c, _root) = x.connect();
    let input = X11Input::with_apps(&x.display, Default::default()).unwrap();
    let latch = ControlLatch::new();
    assert!(input.press_for_test(50, &latch).unwrap());
    assert!(c.query_keymap().unwrap().reply().unwrap().keys.iter().any(|b| *b != 0), "a key is down");
    latch.disarm();
    input.release_all().unwrap();
    assert!(c.query_keymap().unwrap().reply().unwrap().keys.iter().all(|b| *b == 0), "nothing is down");
}

#[test]
fn open_app_refuses_an_app_that_is_not_listed() {
    if !need("Xvfb") {
        return;
    }
    let x = Xvfb::start();
    let input = X11Input::with_apps(&x.display, Default::default()).unwrap();
    let mut a = action(ActionKind::OpenApp, None, json!({}));
    a.app = Some(cu_protocol::AppRef { id: "gimp".into(), name: "gimp".into() });
    let e = input.post(&a, &ControlLatch::new()).unwrap_err();
    assert_eq!(e.message, "gimp is not installed in the sandbox.");
}

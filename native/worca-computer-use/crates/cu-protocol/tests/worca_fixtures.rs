//! Conformance with worca's own fixture corpus (the cross-language source of
//! truth): every valid file parses and re-encodes to the same JSON value, every
//! invalid file is rejected, and the error names the field the `why` text names.

use cu_protocol::{
    decode_runtime, decode_worca, encode, encode_worca, parse_frame_value, parse_rest, AnyFrame,
    ProtocolError,
};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

fn dir(kind: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/worca-protocol")
        .join(kind)
}

fn load(kind: &str) -> Vec<(String, Value)> {
    let mut files: Vec<_> = fs::read_dir(dir(kind))
        .unwrap_or_else(|e| panic!("cannot read {kind} fixtures: {e}"))
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().map_or(false, |x| x == "json"))
        .collect();
    files.sort();
    assert!(!files.is_empty(), "no {kind} fixtures found");
    files
        .into_iter()
        .map(|p| {
            let text = fs::read_to_string(&p).unwrap();
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            (name, serde_json::from_str(&text).unwrap())
        })
        .collect()
}

fn direction(f: &Value) -> &str {
    f["direction"].as_str().expect("fixture has a direction")
}

/// Parse one fixture message into a typed value and back into JSON.
fn parse(f: &Value) -> Result<Value, ProtocolError> {
    let message = &f["message"];
    if direction(f) == "rest" {
        let kind = f["kind"].as_str().expect("rest fixture has a kind");
        parse_rest(kind, message).map(|m| m.to_value())
    } else {
        parse_frame_value(direction(f), message).map(|m| m.to_value())
    }
}

#[test]
fn every_valid_fixture_parses_and_re_encodes_to_the_same_value() {
    for (name, f) in load("valid") {
        let back = parse(&f).unwrap_or_else(|e| panic!("valid/{name} was rejected: {e}"));
        assert_eq!(back, f["message"], "valid/{name} did not round-trip");
    }
}

#[test]
fn every_valid_frame_survives_the_text_codec() {
    for (name, f) in load("valid") {
        let message = &f["message"];
        match direction(&f) {
            "runtime->worca" => {
                let AnyFrame::Runtime(frame) = parse_frame_value("runtime->worca", message).unwrap()
                else {
                    panic!("valid/{name}: expected a runtime frame")
                };
                let text = encode(&frame).unwrap_or_else(|e| panic!("valid/{name}: {e}"));
                let again = decode_runtime(&text).unwrap();
                assert_eq!(again.to_value(), *message, "valid/{name} text round-trip");
            }
            "worca->runtime" => {
                let AnyFrame::Worca(frame) = parse_frame_value("worca->runtime", message).unwrap()
                else {
                    panic!("valid/{name}: expected a worca frame")
                };
                let text = encode_worca(&frame).unwrap_or_else(|e| panic!("valid/{name}: {e}"));
                let again = decode_worca(&text).unwrap();
                assert_eq!(again.to_value(), *message, "valid/{name} text round-trip");
            }
            _ => {}
        }
    }
}

#[test]
fn every_invalid_fixture_is_rejected() {
    for (name, f) in load("invalid") {
        assert!(
            parse(&f).is_err(),
            "invalid/{name} was accepted ({})",
            f["why"]
        );
    }
}

/// The leading token of `why`: a dotted field path, or (for type problems) a
/// word that must show up in the error.
fn why_token(why: &str) -> &str {
    why.split(|c: char| c == ' ' || c == ':')
        .next()
        .unwrap_or("")
}

#[test]
fn every_invalid_fixture_error_names_the_field_in_why() {
    for (name, f) in load("invalid") {
        let why = f["why"].as_str().unwrap();
        let token = why_token(why);
        let err = parse(&f).unwrap_err();
        if token.contains('.') {
            assert_eq!(
                err.field(),
                Some(token),
                "invalid/{name}: error `{err}` does not name `{token}` (why: {why})"
            );
        } else {
            // "type is not a listed frame type", "pong is a runtime frame ...":
            // the problem is the frame type, and the error says which one.
            assert_eq!(err.field(), Some("type"), "invalid/{name}: error `{err}` (why: {why})");
            assert!(
                token == "type" || err.to_string().contains(token),
                "invalid/{name}: error `{err}` does not mention `{token}`"
            );
        }
    }
}

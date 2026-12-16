use cu_core::parser::{ParsedLine, Parser, ProposedAction};
use serde_json::json;

fn args_json(lines: &str) -> String {
    json!({ "lines": lines }).to_string()
}

fn run_whole(input: &str) -> Vec<ParsedLine> {
    let mut p = Parser::new();
    let mut out = p.feed("c1", input);
    out.extend(p.finish("c1"));
    out
}

fn run_split(input: &str, at: usize) -> Vec<ParsedLine> {
    let mut p = Parser::new();
    let mut out = p.feed("c1", &input[..at]);
    out.extend(p.feed("c1", &input[at..]));
    out.extend(p.finish("c1"));
    out
}

fn one(line: &str) -> ProposedAction {
    let out = run_whole(&args_json(line));
    assert_eq!(out.len(), 1, "{line}: {out:?}");
    match out.into_iter().next().unwrap() {
        ParsedLine::Action(a) => a,
        other => panic!("{line}: {other:?}"),
    }
}

#[test]
fn every_grammar_row_parses() {
    let a = one("click @e3");
    assert_eq!((a.kind.as_str(), a.source.as_str(), a.action_id.as_str()), ("click", "model", "a1"));
    assert_eq!(a.args, json!({"button": "left", "count": 1}));
    assert_eq!(a.target_hint, Some(json!({"element": 3})));

    let a = one("CLICK @\"Send\" right x2");
    assert_eq!(a.args, json!({"button": "right", "count": 2}));
    assert_eq!(a.target_hint, Some(json!({"label": "Send"})));

    let a = one("click at 512,300 \"Send\" middle x3");
    assert_eq!(a.args, json!({"button": "middle", "count": 3}));
    assert_eq!(a.target_hint, Some(json!({"x": 512, "y": 300, "label": "Send"})));

    let a = one("click at 5,6");
    assert_eq!(a.target_hint, Some(json!({"x": 5, "y": 6})));

    assert_eq!(one("move @e1").kind, "move");

    let a = one("drag @e1 to at 10,20");
    assert_eq!(a.kind, "drag");
    assert_eq!(a.target_hint, Some(json!({"element": 1})));
    assert_eq!(a.args, json!({"to": {"x": 10, "y": 20}}));

    let a = one("scroll down");
    assert_eq!(a.args, json!({"dx": 0, "dy": 3}));
    let a = one("scroll up 5 @e2");
    assert_eq!(a.args, json!({"dx": 0, "dy": -5}));
    assert_eq!(a.target_hint, Some(json!({"element": 2})));
    assert_eq!(one("scroll left").args, json!({"dx": -3, "dy": 0}));
    assert_eq!(one("scroll right 2").args, json!({"dx": 2, "dy": 0}));

    let a = one("type \"héllo\"");
    assert_eq!(a.kind, "type");
    assert_eq!(a.args, json!({"text": "héllo", "length": 5}));

    assert_eq!(one("key cmd+shift+4").args, json!({"combo": "cmd+shift+4"}));
    assert_eq!(one("open app \"com.apple.Notes\"").kind, "open-app");
    assert_eq!(one("open url \"https://example.com\"").args, json!({"url": "https://example.com"}));
    assert_eq!(one("wait 60000").args, json!({"ms": 60000}));
    assert_eq!(one("done \"all set\"").args, json!({"summary": "all set"}));
}

#[test]
fn type_into_emits_instant_click_first() {
    let out = run_whole(&args_json("type \"hi\" into @e4"));
    assert_eq!(out.len(), 2);
    let (ParsedLine::Action(c), ParsedLine::Action(t)) = (&out[0], &out[1]) else { panic!() };
    assert_eq!((c.kind.as_str(), c.source.as_str(), c.action_id.as_str()), ("click", "instant", "a1"));
    assert_eq!(c.target_hint, Some(json!({"element": 4})));
    assert_eq!((t.kind.as_str(), t.source.as_str(), t.action_id.as_str()), ("type", "model", "a2"));
}

#[test]
fn escaped_quote_and_newline_do_not_split() {
    let line = r#"type "say \"hi\"\nbye""#;
    let out = run_whole(&args_json(line));
    assert_eq!(out.len(), 1, "{out:?}");
    let ParsedLine::Action(a) = &out[0] else { panic!() };
    assert_eq!(a.args["text"], "say \"hi\"\nbye");
}

#[test]
fn lines_split_on_newline_and_blank_lines_skipped() {
    let out = run_whole(&args_json("move @e1\n\nclick @e2\ndone \"x\""));
    let kinds: Vec<_> = out
        .iter()
        .map(|l| match l { ParsedLine::Action(a) => a.kind.clone(), _ => "invalid".into() })
        .collect();
    assert_eq!(kinds, ["move", "click", "done"]);
}

#[test]
fn every_byte_offset_matches_whole_input() {
    let input = args_json("click @e1 x2\ntype \"a\\\"b\\nc é 😀\" into @\"Box\"\nscroll down 2\nbogus line\nmove @e1\ndone \"ok\"");
    let whole = run_whole(&input);
    assert!(whole.len() >= 5);
    for at in 0..=input.len() {
        if !input.is_char_boundary(at) { continue; }
        assert_eq!(run_split(&input, at), whole, "split at {at}");
    }
    // one char at a time
    let mut p = Parser::new();
    let mut out = Vec::new();
    for ch in input.chars() { out.extend(p.feed("c1", &ch.to_string())); }
    out.extend(p.finish("c1"));
    assert_eq!(out, whole);
}

#[test]
fn first_line_emitted_before_closing_braces() {
    let input = args_json("click @e1\nclick @e2");
    let cut = input.find("click @e2").unwrap();
    let mut p = Parser::new();
    let out = p.feed("c1", &input[..cut]);
    assert_eq!(out.len(), 1);
    assert!(p.feed("c1", &input[cut..]).is_empty());
    assert_eq!(p.finish("c1").len(), 1);
}

#[test]
fn unicode_escapes_decode() {
    let out = run_whole(r#"{"lines":"type \"é😀\""}"#);
    let ParsedLine::Action(a) = &out[0] else { panic!("{out:?}") };
    assert_eq!(a.args["text"], "é😀");
}

#[test]
fn invalid_lines_stop_the_rest_of_the_call() {
    let out = run_whole(&args_json("click @e1\nfrobnicate\nclick @e2"));
    assert_eq!(out.len(), 2);
    assert!(matches!(&out[1], ParsedLine::Invalid { text, .. } if text == "frobnicate"));

    for bad in [
        "click", "click @e", "click @e1 sideways", "drag @e1", "scroll sideways", "scroll up x",
        "type hi", "type \"x\" into", "key", "open app", "open thing \"x\"", "wait 60001", "wait abc",
        "done", "move at 1", "click \"unterminated",
    ] {
        let out = run_whole(&args_json(bad));
        assert!(matches!(out.as_slice(), [ParsedLine::Invalid { .. }]), "{bad}: {out:?}");
    }
}

#[test]
fn type_text_over_2000_chars_rejected() {
    let ok = format!("type \"{}\"", "a".repeat(2000));
    assert!(matches!(run_whole(&args_json(&ok)).as_slice(), [ParsedLine::Action(_)]));
    let bad = format!("type \"{}\"", "a".repeat(2001));
    assert!(matches!(run_whole(&args_json(&bad)).as_slice(), [ParsedLine::Invalid { .. }]));
}

#[test]
fn action_ids_count_across_calls_in_a_session() {
    let mut p = Parser::new();
    let mut out = p.feed("c1", &args_json("move @e1"));
    out.extend(p.finish("c1"));
    out.extend(p.feed("c2", &args_json("move @e2")));
    out.extend(p.finish("c2"));
    let ids: Vec<_> = out.iter().map(|l| match l { ParsedLine::Action(a) => a.action_id.clone(), _ => String::new() }).collect();
    assert_eq!(ids, ["a1", "a2"]);
}

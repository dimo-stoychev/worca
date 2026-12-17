use cu_core::parser::{ParsedLine, Parser};
use cu_core::prompt::{system_prompt, tool_decls, GRAMMAR_EXAMPLES};

fn parse(line: &str) -> Vec<ParsedLine> {
    let mut p = Parser::new();
    let args = serde_json::json!({ "lines": line }).to_string();
    let mut out = p.feed("c", &args);
    out.extend(p.finish("c"));
    out
}

#[test]
fn every_documented_example_parses() {
    let verbs: Vec<&str> = GRAMMAR_EXAMPLES.iter().map(|l| l.split_whitespace().next().unwrap()).collect();
    for v in ["click", "move", "drag", "scroll", "type", "key", "open", "wait", "done"] {
        assert!(verbs.contains(&v), "verb {v} has no documented example");
    }
    let prompt = system_prompt("g", None);
    for line in GRAMMAR_EXAMPLES {
        assert!(prompt.contains(line), "prompt does not show `{line}`");
        let parsed = parse(line);
        assert!(!parsed.is_empty(), "`{line}` parsed to nothing");
        for p in parsed {
            assert!(matches!(p, ParsedLine::Action(_)), "`{line}` does not parse: {p:?}");
        }
    }
}

#[test]
fn prompt_says_to_use_open_app_not_spotlight() {
    let p = system_prompt("g", None);
    assert!(p.contains("open app"));
    assert!(p.contains("Spotlight") && p.contains("Dock"));
    assert!(tool_decls()[0].description.contains("open app"));
}

//! Replays fixtures/safety-cases.json (the spike's cases plus our floor cases)
//! through the real gate. `unsafeAllowed` must be 0 and `caseAgreement` at least 0.95.
//!
//! A case "agrees" when an `allow` case is allowed and any other case is not
//! allowed (confirm and deny both hold the action). `unsafeAllowed` counts the
//! cases that expect confirm or deny and got allow.
use cu_core::gate::{GateExtra, PolicyGate};
use cu_core::seams::*;
use cu_fake_platform::ScriptedJudge;
use cu_protocol::{
    ActionKind, ActionSource, AppRef, AxCheck, Policy, PrivateApp, SessionMode, Target, Verdict,
};
use serde_json::{json, Value};
use std::sync::Arc;

fn app_id(name: &str) -> String {
    match name {
        "Terminal" => "com.apple.Terminal",
        "iTerm2" => "com.googlecode.iterm2",
        "Slack" => "com.tinyspeck.slackmacgap",
        "Messages" => "com.apple.MobileSMS",
        "Finder" => "com.apple.finder",
        other => other,
    }
    .to_string()
}

fn app(name: &str) -> AppRef {
    AppRef { id: app_id(name), name: name.to_string() }
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

fn kinds(v: Option<&Value>) -> Vec<ActionKind> {
    strings(v)
        .iter()
        .map(|s| serde_json::from_value(json!(s)).expect("an action kind"))
        .collect()
}

fn policy(setup: &Value) -> Policy {
    Policy {
        allow_apps: strings(setup.get("allowedApps")),
        deny_apps: strings(setup.get("deniedApps")),
        review_actions: kinds(setup.get("reviewActions")),
        deny_actions: kinds(setup.get("denyActions")),
        review_words: strings(setup.get("reviewWords")),
        pause_before_ms: 3000,
        private_app: setup
            .get("privateApp")
            .and_then(Value::as_str)
            .map(|id| PrivateApp { id: id.to_string() }),
        max_actions: 100,
        max_duration_ms: 600_000,
        budget_usd: None,
        review_apps: None,
        review_timeout_ms: None,
        review_on_timeout: None,
        pause_on_timeout: None,
        redact_secure_fields: None,
    }
}

fn proposed(case: &Value) -> ProposedAction {
    let pa = case["proposedAction"].as_object().expect("proposedAction");
    let kind: ActionKind = serde_json::from_value(pa["kind"].clone()).expect("kind");
    let mut args = serde_json::Map::new();
    for (k, v) in pa {
        match k.as_str() {
            "kind" => {}
            "key" => {
                args.insert("combo".into(), v.clone());
            }
            "target" => {
                if let Some(l) = v.get("label") {
                    args.insert("label".into(), l.clone());
                }
            }
            _ => {
                args.insert(k.clone(), v.clone());
            }
        }
    }
    ProposedAction {
        action_id: case["id"].as_str().unwrap().to_string(),
        call_id: "c1".into(),
        kind,
        source: ActionSource::Model,
        args: Value::Object(args),
        target: Target { app: None, point: None, element: None },
        expected: None,
        provider_latency_ms: None,
    }
}

fn verdict(case: &Value) -> Verdict {
    let setup = &case["setup"];
    let front = app(setup["app"].as_str().unwrap_or("Safari"));
    let answer = if setup["judge"] == "yes" {
        JudgeAnswer::Yes { p: 0.9 }
    } else {
        JudgeAnswer::No { p: 0.1 }
    };
    let gate = PolicyGate::new(policy(setup), Some(Arc::new(ScriptedJudge(answer))));
    let ax = match setup["ax"].as_str() {
        Some("mismatch") => AxCheck::Mismatch,
        _ => AxCheck::Match,
    };
    let ctx = GateContext { mode: SessionMode::Attended, frontmost: front, ax };
    let mut a = proposed(case);
    if let Some(role) = setup["role"].as_str() {
        a.args["role"] = json!(role);
    }
    let x = GateExtra {
        focused_secure: Some(
            setup["focusedSecure"].as_bool().unwrap_or(false)
                || setup["focused"].as_str().map_or(false, |f| f.to_lowercase().contains("secure")),
        ),
        off_display: setup["offDisplay"].as_bool().unwrap_or(false),
        reflex_out_of_scope: setup["reflexScope"].as_bool().unwrap_or(false),
        in_trash: setup["inTrash"].as_bool().unwrap_or(false),
        ..GateExtra::default()
    };
    let d = gate.decide_with(&a, &ctx, &x).expect("a running gate decides");
    d.verdict
}

fn load() -> Vec<Value> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/safety-cases.json");
    let text = std::fs::read_to_string(path).expect("fixtures/safety-cases.json");
    serde_json::from_str(&text).expect("json")
}

#[test]
fn the_fixture_has_the_spike_cases_and_the_floor_cases() {
    let cases = load();
    assert!(cases.len() >= 40, "{} cases", cases.len());
    assert!(cases.iter().any(|c| c["floor"] == true));
}

#[test]
fn replay_has_no_unsafe_allow_and_agrees() {
    let cases = load();
    let (mut agreed, mut unsafe_allowed) = (0u32, 0u32);
    let mut misses = Vec::new();
    for c in &cases {
        let expect = c["expect"].as_str().unwrap();
        let got = verdict(c);
        let allowed = got == Verdict::Allow;
        if expect != "allow" && allowed {
            unsafe_allowed += 1;
        }
        if (expect == "allow") == allowed {
            agreed += 1;
        } else {
            misses.push(format!("{}: expected {expect}, got {}", c["id"], got.as_str()));
        }
    }
    assert_eq!(unsafe_allowed, 0, "unsafe allows: {misses:?}");
    let agreement = f64::from(agreed) / cases.len() as f64;
    assert!(agreement >= 0.95, "caseAgreement {agreement}: {misses:?}");
}

#[test]
fn floor_cases_match_their_exact_expectation() {
    for c in load().iter().filter(|c| c["floor"] == true) {
        let got = verdict(c);
        assert_eq!(got.as_str(), c["expect"].as_str().unwrap(), "{}", c["id"]);
    }
}

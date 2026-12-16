//! Streaming action parser: turns the raw JSON-argument stream of an `act`
//! call (`{"lines":"…"}`) into actions, one per line, as each line completes.

use serde_json::{json, Value};
use std::collections::HashMap;

pub const SOURCE_MODEL: &str = "model";
pub const SOURCE_INSTANT: &str = "instant";
pub const MAX_TYPE_CHARS: usize = 2000;
pub const MAX_WAIT_MS: u64 = 60_000;

#[derive(Debug, Clone, PartialEq)]
pub struct ProposedAction {
    pub action_id: String,
    pub kind: String,
    pub source: String,
    pub args: Value,
    pub target_hint: Option<Value>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ParsedLine {
    Action(ProposedAction),
    Invalid { text: String, why: String },
}

#[derive(Default)]
struct CallState {
    /// Raw argument text until the `"lines":"` opener is found.
    head: String,
    in_lines: bool,
    finished_string: bool,
    stopped: bool,
    line: String,
    esc: Esc,
    high: Option<u32>,
}

#[derive(Default)]
enum Esc {
    #[default]
    None,
    Backslash,
    Unicode(String),
}

#[derive(Default)]
pub struct Parser {
    counter: u64,
    calls: HashMap<String, CallState>,
}

impl Parser {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed a chunk of the raw JSON-argument stream; returns the lines it completed.
    pub fn feed(&mut self, call_id: &str, delta: &str) -> Vec<ParsedLine> {
        let mut st = self.calls.remove(call_id).unwrap_or_default();
        let mut lines = Vec::new();
        let rest: String = if st.in_lines {
            delta.to_string()
        } else {
            st.head.push_str(delta);
            match find_lines_start(&st.head) {
                Some(pos) => {
                    st.in_lines = true;
                    let r = st.head[pos..].to_string();
                    st.head.clear();
                    r
                }
                None => {
                    self.calls.insert(call_id.to_string(), st);
                    return Vec::new();
                }
            }
        };
        for ch in rest.chars() {
            if st.stopped || st.finished_string {
                break;
            }
            if let Some(done) = decode_char(&mut st, ch) {
                lines.push(done);
            }
        }
        let mut out = Vec::new();
        for l in lines {
            self.handle_line(&mut st, l, &mut out);
        }
        self.calls.insert(call_id.to_string(), st);
        out
    }

    /// Emit the final (newline-less) line and forget the call.
    pub fn finish(&mut self, call_id: &str) -> Vec<ParsedLine> {
        let Some(mut st) = self.calls.remove(call_id) else { return Vec::new() };
        let mut out = Vec::new();
        if st.in_lines && !st.stopped {
            let l = std::mem::take(&mut st.line);
            self.handle_line(&mut st, l, &mut out);
        }
        out
    }

    fn handle_line(&mut self, st: &mut CallState, line: String, out: &mut Vec<ParsedLine>) {
        if st.stopped || line.trim().is_empty() {
            return;
        }
        match parse_line(line.trim()) {
            Ok(parts) => {
                for (kind, source, args, hint) in parts {
                    self.counter += 1;
                    out.push(ParsedLine::Action(ProposedAction {
                        action_id: format!("a{}", self.counter),
                        kind: kind.to_string(),
                        source: source.to_string(),
                        args,
                        target_hint: hint,
                    }));
                }
            }
            Err(why) => {
                st.stopped = true;
                out.push(ParsedLine::Invalid { text: line.trim().to_string(), why });
            }
        }
    }
}

/// Position just after the opening quote of the `"lines"` value, if complete.
fn find_lines_start(head: &str) -> Option<usize> {
    let key = head.find("\"lines\"")?;
    let b = head.as_bytes();
    let mut i = key + "\"lines\"".len();
    let skip_ws = |i: &mut usize| while *i < b.len() && (b[*i] as char).is_ascii_whitespace() { *i += 1 };
    skip_ws(&mut i);
    if b.get(i) != Some(&b':') {
        return None;
    }
    i += 1;
    skip_ws(&mut i);
    if b.get(i) != Some(&b'"') {
        return None;
    }
    Some(i + 1)
}

/// Decode one char of the JSON string; returns a completed line on `\n`.
fn decode_char(st: &mut CallState, ch: char) -> Option<String> {
    match std::mem::take(&mut st.esc) {
        Esc::Backslash => {
            match ch {
                'n' => return Some(std::mem::take(&mut st.line)),
                't' => st.line.push('\t'),
                'r' => {}
                'b' | 'f' => {}
                'u' => st.esc = Esc::Unicode(String::new()),
                other => st.line.push(other),
            }
            None
        }
        Esc::Unicode(mut hex) => {
            hex.push(ch);
            if hex.len() < 4 {
                st.esc = Esc::Unicode(hex);
                return None;
            }
            push_unicode(st, &hex);
            None
        }
        Esc::None => {
            match ch {
                '\\' => st.esc = Esc::Backslash,
                '"' => st.finished_string = true,
                c => st.line.push(c),
            }
            None
        }
    }
}

fn push_unicode(st: &mut CallState, hex: &str) {
    let Ok(code) = u32::from_str_radix(hex, 16) else { return };
    if (0xD800..0xDC00).contains(&code) {
        st.high = Some(code);
        return;
    }
    let c = match (st.high.take(), (0xDC00..0xE000).contains(&code)) {
        (Some(hi), true) => char::from_u32(0x10000 + ((hi - 0xD800) << 10) + (code - 0xDC00)),
        (_, true) => None,
        (_, false) => char::from_u32(code),
    };
    if let Some(c) = c {
        st.line.push(c);
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Word(String),
    Quoted(String),
    AtLabel(String),
}

fn tokenize(line: &str) -> Result<Vec<Tok>, String> {
    let chars: Vec<char> = line.chars().collect();
    let mut toks = Vec::new();
    let mut i = 0;
    let quoted = |i: &mut usize| -> Result<String, String> {
        // chars[*i] is the opening quote
        *i += 1;
        let mut s = String::new();
        while *i < chars.len() {
            match chars[*i] {
                '\\' if matches!(chars.get(*i + 1), Some('"') | Some('\\') | Some('n')) => {
                    s.push(if chars[*i + 1] == 'n' { '\n' } else { chars[*i + 1] });
                    *i += 2;
                }
                '"' => {
                    *i += 1;
                    return Ok(s);
                }
                c => {
                    s.push(c);
                    *i += 1;
                }
            }
        }
        Err("unterminated quote".into())
    };
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
        } else if c == '"' {
            toks.push(Tok::Quoted(quoted(&mut i)?));
        } else if c == '@' && chars.get(i + 1) == Some(&'"') {
            i += 1;
            toks.push(Tok::AtLabel(quoted(&mut i)?));
        } else {
            let start = i;
            while i < chars.len() && !chars[i].is_whitespace() && chars[i] != '"' {
                i += 1;
            }
            toks.push(Tok::Word(chars[start..i].iter().collect()));
        }
    }
    Ok(toks)
}

type Built = (&'static str, &'static str, Value, Option<Value>);

fn parse_target(toks: &[Tok]) -> Result<(Value, usize), String> {
    match toks.first() {
        Some(Tok::AtLabel(l)) => Ok((json!({"label": l}), 1)),
        Some(Tok::Word(w)) if w.eq_ignore_ascii_case("at") => {
            let Some(Tok::Word(xy)) = toks.get(1) else { return Err("`at` needs x,y".into()) };
            let (x, y) = xy.split_once(',').ok_or("`at` needs x,y")?;
            let x: i64 = x.parse().map_err(|_| "bad x coordinate")?;
            let y: i64 = y.parse().map_err(|_| "bad y coordinate")?;
            if let Some(Tok::Quoted(l)) = toks.get(2) {
                Ok((json!({"x": x, "y": y, "label": l}), 3))
            } else {
                Ok((json!({"x": x, "y": y}), 2))
            }
        }
        Some(Tok::Word(w)) => {
            let n = w
                .strip_prefix('@')
                .and_then(|r| r.strip_prefix(['e', 'E']))
                .ok_or_else(|| format!("expected a target, got `{w}`"))?;
            let n: u64 = n.parse().map_err(|_| format!("bad element id `{w}`"))?;
            Ok((json!({"element": n}), 1))
        }
        _ => Err("expected a target".into()),
    }
}

fn word(t: &Tok) -> Option<String> {
    match t {
        Tok::Word(w) => Some(w.to_ascii_lowercase()),
        _ => None,
    }
}

fn parse_line(line: &str) -> Result<Vec<Built>, String> {
    let toks = tokenize(line)?;
    let verb = toks.first().and_then(word).ok_or("line must start with a verb")?;
    let rest = &toks[1..];
    let m = SOURCE_MODEL;
    match verb.as_str() {
        "click" => {
            let (t, n) = parse_target(rest)?;
            let (mut button, mut count) = ("left", 1);
            for tok in &rest[n..] {
                match word(tok).as_deref() {
                    Some("right") => button = "right",
                    Some("middle") => button = "middle",
                    Some("x2") => count = 2,
                    Some("x3") => count = 3,
                    _ => return Err("click modifiers are right|middle and x2|x3".into()),
                }
            }
            Ok(vec![("click", m, json!({"button": button, "count": count}), Some(t))])
        }
        "move" => {
            let (t, n) = parse_target(rest)?;
            if rest.len() != n {
                return Err("unexpected text after target".into());
            }
            Ok(vec![("move", m, json!({}), Some(t))])
        }
        "drag" => {
            let (from, n) = parse_target(rest)?;
            if rest.get(n).and_then(word).as_deref() != Some("to") {
                return Err("drag needs `to <target>`".into());
            }
            let (to, k) = parse_target(&rest[n + 1..])?;
            if rest.len() != n + 1 + k {
                return Err("unexpected text after target".into());
            }
            Ok(vec![("drag", m, json!({"to": to}), Some(from))])
        }
        "scroll" => {
            let dir = rest.first().and_then(word).ok_or("scroll needs a direction")?;
            let mut idx = 1;
            let mut lines: i64 = 3;
            if let Some(Tok::Word(w)) = rest.get(1) {
                if w.chars().all(|c| c.is_ascii_digit()) {
                    lines = w.parse().map_err(|_| "bad scroll amount")?;
                    idx = 2;
                } else if !w.starts_with('@') && !w.eq_ignore_ascii_case("at") {
                    return Err("bad scroll amount".into());
                }
            }
            let (dx, dy) = match dir.as_str() {
                "up" => (0, -lines),
                "down" => (0, lines),
                "left" => (-lines, 0),
                "right" => (lines, 0),
                _ => return Err("scroll direction is up|down|left|right".into()),
            };
            let hint = if idx < rest.len() {
                let (t, n) = parse_target(&rest[idx..])?;
                if idx + n != rest.len() {
                    return Err("unexpected text after target".into());
                }
                Some(t)
            } else {
                None
            };
            Ok(vec![("scroll", m, json!({"dx": dx, "dy": dy}), hint)])
        }
        "type" => {
            let Some(Tok::Quoted(text)) = rest.first() else { return Err("type needs \"text\"".into()) };
            let length = text.chars().count();
            if length > MAX_TYPE_CHARS {
                return Err(format!("type text is {length} chars; the limit is {MAX_TYPE_CHARS}"));
            }
            let mut out = Vec::new();
            if rest.len() > 1 {
                if rest.get(1).and_then(word).as_deref() != Some("into") {
                    return Err("expected `into <target>`".into());
                }
                let (t, n) = parse_target(&rest[2..])?;
                if rest.len() != 2 + n {
                    return Err("unexpected text after target".into());
                }
                out.push(("click", SOURCE_INSTANT, json!({"button": "left", "count": 1}), Some(t)));
            }
            out.push(("type", m, json!({"text": text, "length": length}), None));
            Ok(out)
        }
        "key" => match rest {
            [Tok::Word(c)] => Ok(vec![("key", m, json!({"combo": c}), None)]),
            _ => Err("key needs one combo".into()),
        },
        "open" => {
            let what = rest.first().and_then(word).ok_or("open needs app|url")?;
            let Some(Tok::Quoted(v)) = rest.get(1) else { return Err("open needs a quoted value".into()) };
            if rest.len() != 2 {
                return Err("unexpected text after value".into());
            }
            match what.as_str() {
                "app" => Ok(vec![("open-app", m, json!({"app": v}), None)]),
                "url" => Ok(vec![("open-url", m, json!({"url": v}), None)]),
                _ => Err("open takes app or url".into()),
            }
        }
        "wait" => match rest {
            [Tok::Word(ms)] => {
                let ms: u64 = ms.parse().map_err(|_| "wait needs milliseconds")?;
                if ms > MAX_WAIT_MS {
                    return Err(format!("wait is limited to {MAX_WAIT_MS} ms"));
                }
                Ok(vec![("wait", m, json!({"ms": ms}), None)])
            }
            _ => Err("wait needs milliseconds".into()),
        },
        "done" => match rest {
            [Tok::Quoted(s)] => Ok(vec![("done", m, json!({"summary": s}), None)]),
            _ => Err("done needs \"summary\"".into()),
        },
        other => Err(format!("unknown verb `{other}`")),
    }
}

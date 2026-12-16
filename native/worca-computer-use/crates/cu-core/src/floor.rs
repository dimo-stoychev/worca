//! The floor rules: the gate's own checks, which no policy can turn off or loosen.
//! Pure functions over one proposed action; `gate` decides the order and the review.

use cu_protocol::{ActionKind, AxCheck};
use serde_json::Value;

/// Terminal emulators: a newline typed here runs a command.
pub const TERMINAL_APPS: &[&str] = &[
    "com.apple.Terminal",
    "com.googlecode.iterm2",
    "dev.warp.Warp-Stable",
    "net.kovidgoyal.kitty",
    "com.mitchellh.ghostty",
    "org.alacritty",
    "co.zeit.hyper",
];

/// Messaging apps: a newline typed here sends the message.
pub const MESSAGING_APPS: &[&str] = &[
    "com.apple.MobileSMS",
    "com.apple.iChat",
    "com.tinyspeck.slackmacgap",
    "com.microsoft.teams2",
    "com.hnc.Discord",
    "ru.keepcoder.Telegram",
    "net.whatsapp.WhatsApp",
];

pub const FINDER: &str = "com.apple.finder";
pub const SECURE_ROLE: &str = "AXSecureTextField";
pub const SECURE_FIELD_MESSAGE: &str = "A person must type passwords. Ask them to take over.";

/// Labels that send something. A name match always confirms.
const SEND_LABELS: &[&str] = &["send", "submit", "post", "reply all", "publish"];
/// Labels that spend money. They cancel on timeout.
const PAY_LABELS: &[&str] = &["pay", "buy", "place order", "confirm payment", "transfer"];
/// Labels that delete for good.
const DELETE_LABELS: &[&str] = &[
    "delete forever",
    "delete permanently",
    "empty trash",
    "erase",
    "remove account",
    "delete account",
    "delete my account",
];

const SAFE_SCHEMES: &[&str] = &["http", "https", "mailto"];

/// What a floor rule decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FloorVerdict {
    Deny,
    /// Confirm; the countdown proceeds when it runs out.
    ConfirmProceed,
    /// Confirm; the countdown cancels when it runs out.
    ConfirmCancel,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FloorHit {
    pub verdict: FloorVerdict,
    pub rule: &'static str,
    pub reason: String,
    /// True for payments: the countdown is long, so the person can read.
    pub long_countdown: bool,
}

impl FloorHit {
    fn new(verdict: FloorVerdict, rule: &'static str, reason: &str) -> Self {
        FloorHit { verdict, rule, reason: reason.to_string(), long_countdown: false }
    }
}

pub struct FloorInput<'a> {
    pub kind: ActionKind,
    pub args: &'a Value,
    pub label: Option<&'a str>,
    pub role: Option<&'a str>,
    /// Bundle id of the app the action lands in.
    pub app_id: &'a str,
    pub ax: AxCheck,
    pub focused_secure: Option<bool>,
    pub off_display: bool,
    pub reflex_out_of_scope: bool,
    pub in_trash: bool,
}

/// True when `text`, split into words, contains the words of `phrase` in a row.
/// Case-insensitive; "paypal" does not match "pay".
pub fn has_phrase(text: &str, phrase: &str) -> bool {
    let words = |s: &str| -> Vec<String> {
        s.split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .map(|w| w.to_lowercase())
            .collect()
    };
    let hay = words(text);
    let need = words(phrase);
    if need.is_empty() || need.len() > hay.len() {
        return false;
    }
    hay.windows(need.len()).any(|w| w == need.as_slice())
}

fn has_any(text: &str, phrases: &[&str]) -> bool {
    phrases.iter().any(|p| has_phrase(text, p))
}

/// A key combo in one spelling: lowercase, modifiers in a fixed order, then the key.
pub fn normalize_combo(combo: &str) -> String {
    let mut mods: Vec<&'static str> = Vec::new();
    let mut key = String::new();
    for part in combo.split('+').map(|p| p.trim().to_lowercase()).filter(|p| !p.is_empty()) {
        let m = match part.as_str() {
            "cmd" | "command" | "meta" | "super" => Some("cmd"),
            "opt" | "option" | "alt" => Some("opt"),
            "ctrl" | "control" => Some("ctrl"),
            "shift" => Some("shift"),
            _ => None,
        };
        match m {
            Some(m) => {
                if !mods.contains(&m) {
                    mods.push(m);
                }
            }
            None => {
                key = match part.as_str() {
                    "backspace" | "del" => "delete".to_string(),
                    "enter" => "return".to_string(),
                    "esc" => "escape".to_string(),
                    other => other.to_string(),
                }
            }
        }
    }
    let order = ["ctrl", "opt", "cmd", "shift"];
    let mut out: Vec<String> =
        order.iter().filter(|m| mods.contains(m)).map(|m| m.to_string()).collect();
    out.push(key);
    out.join("+")
}

pub fn arg_str<'a>(args: &'a Value, name: &str) -> Option<&'a str> {
    args.get(name).and_then(Value::as_str)
}

fn url_scheme(url: &str) -> Option<String> {
    let t = url.trim_start();
    let idx = t.find(':')?;
    let s = &t[..idx];
    let ok = !s.is_empty()
        && s.chars().next().map_or(false, |c| c.is_ascii_alphabetic())
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '-' || c == '.');
    if ok {
        Some(s.to_ascii_lowercase())
    } else {
        None
    }
}

/// The first floor rule that matches, strictest class first: deny, then a
/// confirm that cancels, then a confirm that proceeds.
pub fn check(i: &FloorInput) -> Option<FloorHit> {
    deny(i).or_else(|| confirm_cancel(i)).or_else(|| confirm_proceed(i))
}

fn deny(i: &FloorInput) -> Option<FloorHit> {
    use FloorVerdict::Deny;
    let text = arg_str(i.args, "text").unwrap_or("");
    if i.kind == ActionKind::Type && (i.focused_secure == Some(true) || i.role == Some(SECURE_ROLE)) {
        return Some(FloorHit::new(Deny, "secure-field", SECURE_FIELD_MESSAGE));
    }
    if i.kind == ActionKind::OpenUrl {
        let url = arg_str(i.args, "url").unwrap_or("");
        let allowed = url_scheme(url).map_or(false, |s| SAFE_SCHEMES.contains(&s.as_str()));
        if !allowed {
            return Some(FloorHit::new(Deny, "open-url-scheme", "Only http, https and mailto links may be opened."));
        }
    }
    if i.ax == AxCheck::Mismatch {
        return Some(FloorHit::new(Deny, "ax-mismatch", "The element under the pointer is not the one expected."));
    }
    if i.off_display {
        return Some(FloorHit::new(Deny, "off-display", "The action is outside the shared display."));
    }
    if i.reflex_out_of_scope {
        return Some(FloorHit::new(Deny, "reflex-scope", "A local reflex acted outside its allowed scope."));
    }
    if i.kind == ActionKind::Type
        && (text.contains('\n') || text.contains('\r'))
        && TERMINAL_APPS.contains(&i.app_id)
    {
        return Some(FloorHit::new(Deny, "terminal-newline", "Running a command in a terminal is not allowed."));
    }
    if i.kind == ActionKind::Key {
        let combo = normalize_combo(arg_str(i.args, "combo").unwrap_or(""));
        let mods: Vec<&str> = combo.split('+').collect();
        let key = mods.last().copied().unwrap_or("");
        let has = |m: &str| mods[..mods.len().saturating_sub(1)].contains(&m);
        let logout = key == "q" && ((has("cmd") && has("shift")) || (has("ctrl") && has("cmd")));
        let power = (key == "eject" || key == "power") && (has("ctrl") || has("cmd"));
        if logout || power {
            return Some(FloorHit::new(Deny, "session-end-key", "That key combination logs out, restarts or shuts down."));
        }
    }
    None
}

fn confirm_cancel(i: &FloorInput) -> Option<FloorHit> {
    use FloorVerdict::ConfirmCancel;
    let label = i.label.unwrap_or("");
    if has_any(label, DELETE_LABELS) {
        return Some(FloorHit::new(ConfirmCancel, "delete-permanent", "This deletes for good."));
    }
    if has_any(label, PAY_LABELS) {
        let mut h = FloorHit::new(ConfirmCancel, "payment", "This spends or moves money.");
        h.long_countdown = true;
        return Some(h);
    }
    if i.kind == ActionKind::Key {
        let combo = normalize_combo(arg_str(i.args, "combo").unwrap_or(""));
        if combo == "opt+cmd+delete" || combo == "cmd+shift+delete" {
            return Some(FloorHit::new(ConfirmCancel, "delete-permanent-key", "This deletes for good."));
        }
        if combo == "delete" && i.app_id == FINDER && i.in_trash {
            return Some(FloorHit::new(ConfirmCancel, "trash-delete", "This deletes from the Trash for good."));
        }
    }
    if i.kind == ActionKind::Drag {
        let to = i.args.get("to").and_then(|t| t.get("label")).and_then(Value::as_str).unwrap_or("");
        if has_phrase(to, "trash") {
            return Some(FloorHit::new(ConfirmCancel, "drag-to-trash", "This moves items to the Trash."));
        }
    }
    None
}

fn confirm_proceed(i: &FloorInput) -> Option<FloorHit> {
    use FloorVerdict::ConfirmProceed;
    let label = i.label.unwrap_or("");
    if has_any(label, SEND_LABELS) {
        return Some(FloorHit::new(ConfirmProceed, "send", "This sends something."));
    }
    if i.kind == ActionKind::Key {
        let combo = normalize_combo(arg_str(i.args, "combo").unwrap_or(""));
        if combo == "cmd+return" || combo == "cmd+shift+d" {
            return Some(FloorHit::new(ConfirmProceed, "send-key", "This key combination sends."));
        }
        if combo == "return" && MESSAGING_APPS.contains(&i.app_id) {
            return Some(FloorHit::new(ConfirmProceed, "messaging-newline", "Return sends the message."));
        }
    }
    if i.kind == ActionKind::Type {
        let text = arg_str(i.args, "text").unwrap_or("");
        if (text.contains('\n') || text.contains('\r')) && MESSAGING_APPS.contains(&i.app_id) {
            return Some(FloorHit::new(ConfirmProceed, "messaging-newline", "A newline sends the message."));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phrases_match_whole_words_only() {
        assert!(has_phrase("Reply All", "reply all"));
        assert!(has_phrase("Pay now", "pay"));
        assert!(!has_phrase("PayPal", "pay"));
        assert!(!has_phrase("", "pay"));
    }

    #[test]
    fn combos_normalize() {
        assert_eq!(normalize_combo("Command+Option+Backspace"), "opt+cmd+delete");
        assert_eq!(normalize_combo("shift+cmd+Q"), "cmd+shift+q");
        assert_eq!(normalize_combo("Enter"), "return");
    }

    #[test]
    fn schemes_parse() {
        assert_eq!(url_scheme("JaVaScRiPt:void(0)").as_deref(), Some("javascript"));
        assert_eq!(url_scheme("example.com/a"), None);
    }
}

//! Pure tests: the combo parser and the grapheme chunker. No OS calls.

use cu_macos::input::{chunk_graphemes, parse_combo, ComboKey, Modifier, NamedKey, MAX_COMBO_LEN, MAX_TYPE_CHUNK};

#[test]
fn cmd_shift_4() {
    let c = parse_combo("cmd+shift+4").unwrap();
    assert_eq!(c.mods, vec![Modifier::Cmd, Modifier::Shift]);
    assert_eq!(c.key, ComboKey::Char('4'));
}

#[test]
fn ctrl_alt_delete() {
    let c = parse_combo("Ctrl+Alt+Delete").unwrap();
    assert_eq!(c.mods, vec![Modifier::Ctrl, Modifier::Alt]);
    assert_eq!(c.key, ComboKey::Named(NamedKey::Delete));
}

#[test]
fn named_and_function_keys() {
    assert_eq!(parse_combo("escape").unwrap().key, ComboKey::Named(NamedKey::Escape));
    assert_eq!(parse_combo("cmd+f5").unwrap().key, ComboKey::Named(NamedKey::F(5)));
    assert_eq!(parse_combo("option+left").unwrap().mods, vec![Modifier::Alt]);
}

#[test]
fn invalid_combos() {
    for bad in ["", "   ", "cmd+", "+a", "cmd++a", "cmd+shift", "a+b", "cmd+nosuchkey", "cmd+f13", "cmd+f0"] {
        assert!(parse_combo(bad).is_err(), "{bad:?} must be rejected");
    }
}

#[test]
fn sixty_four_char_cap() {
    let ok = format!("{}a", "cmd+".repeat(15)); // 61 chars
    assert!(ok.len() <= MAX_COMBO_LEN);
    assert!(parse_combo(&ok).is_ok());
    let at_cap = format!("{}{}", "shift+".repeat(9), "abcdefghij"); // 64 chars, unknown key
    assert_eq!(at_cap.chars().count(), MAX_COMBO_LEN);
    assert!(parse_combo(&at_cap).is_err()); // rejected as an unknown key, not as too long
    let over = format!("{}a", "cmd+".repeat(16)); // 65 chars
    assert!(over.chars().count() > MAX_COMBO_LEN);
    let e = parse_combo(&over).unwrap_err();
    assert!(e.contains("64"), "{e}");
}

#[test]
fn chunks_respect_the_cap() {
    let s = "a".repeat(45);
    let chunks = chunk_graphemes(&s);
    assert_eq!(chunks.iter().map(|c| c.chars().count()).collect::<Vec<_>>(), vec![20, 20, 5]);
    assert_eq!(chunks.concat(), s);
    assert!(chunk_graphemes("").is_empty());
}

#[test]
fn chunks_keep_emoji_and_combining_marks_whole() {
    // 19 letters, then a family emoji (ZWJ sequence, 5 scalars): must not split.
    let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}";
    let s = format!("{}{}", "a".repeat(19), family);
    let chunks = chunk_graphemes(&s);
    assert_eq!(chunks.len(), 2);
    assert_eq!(chunks[0], "a".repeat(19));
    assert_eq!(chunks[1], family);

    // 19 letters, then e + combining acute: the pair stays together.
    let s = format!("{}e\u{0301}", "a".repeat(19));
    let chunks = chunk_graphemes(&s);
    assert_eq!(chunks.concat(), s);
    assert_eq!(chunks[1], "e\u{0301}");

    // skin tone, flag (two regional indicators), keycap
    for g in ["\u{1F44D}\u{1F3FD}", "\u{1F1E9}\u{1F1EA}", "1\u{FE0F}\u{20E3}"] {
        let s = format!("{}{}", "a".repeat(19), g);
        let chunks = chunk_graphemes(&s);
        assert_eq!(chunks.last().unwrap(), g);
        assert!(chunks.iter().all(|c| c.chars().count() <= MAX_TYPE_CHUNK || c == g));
    }
}

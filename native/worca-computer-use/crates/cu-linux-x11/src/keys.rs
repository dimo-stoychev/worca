//! Keysym tables and keymap planning: pure, so they run and test on any OS.

use cu_macos::input::{Modifier, NamedKey};

pub const XK_SHIFT_L: u32 = 0xffe1;

/// The keysym that types `c`: latin-1 as is, Return and Tab for the controls,
/// every other scalar as `0x01000000 + code point`.
pub fn char_keysym(c: char) -> u32 {
    match c {
        '\n' | '\r' => 0xff0d,
        '\t' => 0xff09,
        c if (c as u32) < 0x20 => 0,
        c if (0x20..=0x7e).contains(&(c as u32)) || (0xa0..=0xff).contains(&(c as u32)) => c as u32,
        c => 0x0100_0000 + c as u32,
    }
}

pub fn named_keysym(k: NamedKey) -> u32 {
    match k {
        NamedKey::Return => 0xff0d,
        NamedKey::Tab => 0xff09,
        NamedKey::Space => 0x20,
        NamedKey::Escape => 0xff1b,
        NamedKey::Delete => 0xff08,
        NamedKey::ForwardDelete => 0xffff,
        NamedKey::Up => 0xff52,
        NamedKey::Down => 0xff54,
        NamedKey::Left => 0xff51,
        NamedKey::Right => 0xff53,
        NamedKey::Home => 0xff50,
        NamedKey::End => 0xff57,
        NamedKey::PageUp => 0xff55,
        NamedKey::PageDown => 0xff56,
        NamedKey::F(n) => 0xffbe + (n.clamp(1, 12) as u32 - 1),
    }
}

pub fn modifier_keysym(m: Modifier) -> u32 {
    match m {
        Modifier::Cmd => 0xffeb,
        Modifier::Shift => XK_SHIFT_L,
        Modifier::Ctrl => 0xffe3,
        Modifier::Alt => 0xffe9,
    }
}

/// The server's keyboard mapping: `per` keysyms for each keycode from `min`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyMap {
    pub min: u8,
    pub per: usize,
    pub syms: Vec<u32>,
}

/// How to type one keysym.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyPlan {
    /// An existing key, with Shift when the symbol is in the shifted column.
    Key { keycode: u8, shift: bool },
    /// No key has it: remap the spare keycode, press it, restore.
    Remap { spare: u8 },
}

impl KeyMap {
    fn row(&self, keycode: u8) -> &[u32] {
        let i = (keycode - self.min) as usize * self.per;
        &self.syms[i..i + self.per]
    }

    fn count(&self) -> usize {
        if self.per == 0 {
            0
        } else {
            self.syms.len() / self.per
        }
    }

    fn find(&self, keysym: u32) -> Option<(u8, bool)> {
        (0..self.count()).map(|i| self.min as usize + i).filter(|k| *k <= 255).find_map(|k| {
            let row = self.row(k as u8);
            match (row.first(), row.get(1)) {
                (Some(&a), _) if a == keysym => Some((k as u8, false)),
                (_, Some(&b)) if b == keysym => Some((k as u8, true)),
                _ => None,
            }
        })
    }

    /// The highest keycode with no symbols at all.
    fn spare(&self) -> Option<u8> {
        (0..self.count()).rev().map(|i| self.min as usize + i).filter(|k| *k <= 255).find(|k| self.row(*k as u8).iter().all(|s| *s == 0)).map(|k| k as u8)
    }

    /// The plan for `keysym`, or `None` when the map is full and has no spare keycode.
    pub fn plan(&self, keysym: u32) -> Option<KeyPlan> {
        match self.find(keysym) {
            Some((keycode, shift)) => Some(KeyPlan::Key { keycode, shift }),
            None => self.spare().map(|spare| KeyPlan::Remap { spare }),
        }
    }

    /// The keycode that produces `keysym` unshifted (for modifiers and named keys).
    pub fn keycode(&self, keysym: u32) -> Option<u8> {
        self.find(keysym).map(|(k, _)| k)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map() -> KeyMap {
        // keycodes 8..=11: a/A, e/E, Shift_L, and an empty one.
        KeyMap { min: 8, per: 2, syms: vec![0x61, 0x41, 0x65, 0x45, 0xffe1, 0, 0, 0] }
    }

    #[test]
    fn plain_and_shifted_keys_are_found() {
        assert_eq!(map().plan(0x61), Some(KeyPlan::Key { keycode: 8, shift: false }));
        assert_eq!(map().plan(0x45), Some(KeyPlan::Key { keycode: 9, shift: true }));
        assert_eq!(map().keycode(XK_SHIFT_L), Some(10));
    }

    #[test]
    fn a_missing_symbol_uses_the_spare_keycode() {
        assert_eq!(map().plan(char_keysym('é')), Some(KeyPlan::Remap { spare: 11 }));
        assert_eq!(map().plan(char_keysym('😀')), Some(KeyPlan::Remap { spare: 11 }));
    }

    #[test]
    fn a_full_map_without_spare_has_no_plan() {
        let full = KeyMap { min: 8, per: 2, syms: vec![0x61, 0x41] };
        assert_eq!(full.plan(0x62), None);
    }

    #[test]
    fn keysyms_follow_the_x11_rules() {
        assert_eq!(char_keysym('a'), 0x61);
        assert_eq!(char_keysym('é'), 0xe9);
        assert_eq!(char_keysym('😀'), 0x0101_F600);
        assert_eq!(char_keysym('\n'), 0xff0d);
        assert_eq!(named_keysym(NamedKey::F(1)), 0xffbe);
        assert_eq!(named_keysym(NamedKey::F(12)), 0xffc9);
        assert_eq!(modifier_keysym(Modifier::Ctrl), 0xffe3);
    }
}

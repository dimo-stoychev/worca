//! Compact element table for the model: one line per element, frames in 0-1000
//! normalized frame coordinates. Pure and platform-free.
//!
//! Privacy: only role and name are ever emitted, never an element's value. Secure
//! fields, and anything overlapping a secure rect, are dropped.

use crate::floor::SECURE_ROLE;
use crate::geometry::{Point, Rect, Size};
use crate::seams::{ElementEntry, ElementTable};
use std::collections::HashSet;

/// Maximum number of lines rendered.
pub const TABLE_CAP: usize = 60;
const NAME_MAX: usize = 60;
/// Default minimum gap between two sends.
pub const MIN_INTERVAL_MS: u64 = 2000;
/// Fraction of changed elements above which a table counts as materially changed.
const MATERIAL_CHANGE: f64 = 0.20;

/// Screen point to frame mapping. Must match geometry.rs semantics:
/// `norm = (screen_pt - origin) * scale / px * 1000`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TableSpace {
    /// Display origin in screen points.
    pub origin: Point,
    /// Captured frame size in px.
    pub px: Size,
    /// Frame px per screen point.
    pub scale: f64,
}

impl TableSpace {
    fn norm(&self, p: Point) -> (f64, f64) {
        (
            (p.x - self.origin.x) * self.scale / self.px.w * 1000.0,
            (p.y - self.origin.y) * self.scale / self.px.h * 1000.0,
        )
    }

    /// A screen-point rect as a normalized rect, or `None` when empty or fully
    /// outside the frame.
    fn norm_rect(&self, r: &Rect) -> Option<Rect> {
        if !(self.px.w > 0.0 && self.px.h > 0.0 && self.scale > 0.0) {
            return None;
        }
        if !(r.w > 0.0 && r.h > 0.0) {
            return None;
        }
        let (x0, y0) = self.norm(Point::new(r.x, r.y));
        let (x1, y1) = self.norm(Point::new(r.x + r.w, r.y + r.h));
        if x1 <= 0.0 || y1 <= 0.0 || x0 >= 1000.0 || y0 >= 1000.0 {
            return None;
        }
        let (x0, y0, x1, y1) = (x0.max(0.0), y0.max(0.0), x1.min(1000.0), y1.min(1000.0));
        Some(Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
    }
}

/// Render options. `allow` is a per-entry predicate (true = may be shown), used for
/// the private-app rule.
pub struct RenderOpts<'a> {
    pub cap: usize,
    pub secure_fields: &'a [Rect],
    pub allow: Option<&'a dyn Fn(&ElementEntry) -> bool>,
}

impl Default for RenderOpts<'_> {
    fn default() -> Self {
        RenderOpts { cap: TABLE_CAP, secure_fields: &[], allow: None }
    }
}

fn is_secure_role(role: &str) -> bool {
    let l = role.to_ascii_lowercase();
    role == SECURE_ROLE || l.contains("secure") || l.contains("password")
}

fn overlaps(a: &Rect, b: &Rect) -> bool {
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

fn clean(s: &str, max: usize) -> String {
    let s: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ").replace('"', "'");
    s.chars().take(max).collect()
}

/// One line per element: `@e12 button "Approve" [x,y,w,h]`. `None` when nothing
/// is left to show.
pub fn render(table: &ElementTable, space: &TableSpace, opts: &RenderOpts) -> Option<String> {
    let mut lines = Vec::new();
    for e in &table.entries {
        if lines.len() >= opts.cap {
            break;
        }
        if is_secure_role(&e.role) {
            continue;
        }
        if opts.secure_fields.iter().any(|s| overlaps(&e.frame, s)) {
            continue;
        }
        if let Some(allow) = opts.allow {
            if !allow(e) {
                continue;
            }
        }
        let Some(n) = space.norm_rect(&e.frame) else { continue };
        let role = clean(&e.role, NAME_MAX);
        let name = clean(&e.name, NAME_MAX);
        lines.push(format!(
            "@e{} {} \"{}\" [{},{},{},{}]",
            e.id,
            role,
            name,
            n.x.round() as i64,
            n.y.round() as i64,
            n.w.round().max(1.0) as i64,
            n.h.round().max(1.0) as i64
        ));
    }
    if lines.is_empty() {
        None
    } else {
        Some(lines.join("\n"))
    }
}

/// Signature of one rendered line: id, role, name and a 2%-quantized frame.
fn signature(rendered: &str) -> HashSet<String> {
    rendered
        .lines()
        .map(|l| {
            // `@eN role "name" [x,y,w,h]`
            let Some(open) = l.rfind(" [") else { return l.to_string() };
            let nums: Vec<i64> = l[open + 2..]
                .trim_end_matches(']')
                .split(',')
                .filter_map(|n| n.trim().parse().ok())
                .collect();
            let q: Vec<i64> = nums.iter().map(|n| n / 20).collect();
            format!("{}|{:?}", &l[..open], q)
        })
        .collect()
}

/// Decides when a rendered table is worth sending again.
#[derive(Debug, Default)]
pub struct TableTracker {
    last: Option<HashSet<String>>,
    last_sent_ms: Option<u64>,
    min_interval_ms: u64,
}

impl TableTracker {
    pub fn new() -> Self {
        Self::with_interval(MIN_INTERVAL_MS)
    }

    pub fn with_interval(min_interval_ms: u64) -> Self {
        TableTracker { last: None, last_sent_ms: None, min_interval_ms }
    }

    /// True when `rendered` is the first table or differs materially from the last
    /// sent one, and the minimum interval has passed. A true answer records the
    /// table as sent.
    pub fn should_send(&mut self, rendered: &str, now_ms: u64) -> bool {
        if let Some(t) = self.last_sent_ms {
            if now_ms.saturating_sub(t) < self.min_interval_ms {
                return false;
            }
        }
        let sig = signature(rendered);
        if let Some(prev) = &self.last {
            let changed = prev.symmetric_difference(&sig).count() as f64;
            let base = prev.len().max(sig.len()).max(1) as f64;
            if changed / base <= MATERIAL_CHANGE {
                return false;
            }
        }
        self.last = Some(sig);
        self.last_sent_ms = Some(now_ms);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: u32, role: &str, name: &str, x: f64, y: f64, w: f64, h: f64) -> ElementEntry {
        ElementEntry { id, role: role.into(), name: name.into(), frame: Rect { x, y, w, h } }
    }
    fn space() -> TableSpace {
        TableSpace { origin: Point::new(0.0, 0.0), px: Size { w: 2000.0, h: 1000.0 }, scale: 2.0 }
    }
    fn tbl(v: Vec<ElementEntry>) -> ElementTable {
        ElementTable { entries: v }
    }

    #[test]
    fn caps_at_table_cap() {
        let v = (0..200).map(|i| entry(i, "button", "b", 10.0, 10.0, 20.0, 20.0)).collect();
        let out = render(&tbl(v), &space(), &RenderOpts::default()).unwrap();
        assert_eq!(out.lines().count(), TABLE_CAP);
    }

    #[test]
    fn normalizes_on_retina() {
        // 1000x500 pt display, 2x => 2000x1000 px frame.
        let t = tbl(vec![entry(12, "button", "Approve", 500.0, 250.0, 100.0, 50.0)]);
        let out = render(&t, &space(), &RenderOpts::default()).unwrap();
        assert_eq!(out, "@e12 button \"Approve\" [500,500,100,100]");
    }

    #[test]
    fn normalizes_with_origin() {
        let s = TableSpace { origin: Point::new(1000.0, 0.0), ..space() };
        let t = tbl(vec![entry(1, "button", "A", 1500.0, 250.0, 100.0, 50.0)]);
        let out = render(&t, &s, &RenderOpts::default()).unwrap();
        assert_eq!(out, "@e1 button \"A\" [500,500,100,100]");
    }

    #[test]
    fn drops_offscreen_and_empty() {
        let t = tbl(vec![
            entry(1, "button", "off", 5000.0, 0.0, 10.0, 10.0),
            entry(2, "button", "empty", 10.0, 10.0, 0.0, 10.0),
        ]);
        assert!(render(&t, &space(), &RenderOpts::default()).is_none());
    }

    #[test]
    fn drops_secure_and_overlapping_secure_rect() {
        let t = tbl(vec![
            entry(1, SECURE_ROLE, "pw", 0.0, 0.0, 10.0, 10.0),
            entry(2, "textfield", "near", 100.0, 100.0, 50.0, 20.0),
            entry(3, "button", "ok", 300.0, 300.0, 10.0, 10.0),
        ]);
        let sec = [Rect { x: 120.0, y: 105.0, w: 10.0, h: 10.0 }];
        let opts = RenderOpts { secure_fields: &sec, ..Default::default() };
        let out = render(&t, &space(), &opts).unwrap();
        assert_eq!(out.lines().count(), 1);
        assert!(out.contains("@e3"));
    }

    #[test]
    fn never_leaks_value_and_cleans_names() {
        // ElementEntry carries no value; a name with control chars is cleaned.
        let t = tbl(vec![entry(1, "button", "a\nb\"c\u{7}", 10.0, 10.0, 20.0, 20.0)]);
        let out = render(&t, &space(), &RenderOpts::default()).unwrap();
        assert_eq!(out.lines().count(), 1);
        assert!(!out.contains("hunter2"));
        assert!(out.contains("\"a b'c\""));
        let long = tbl(vec![entry(1, "button", &"x".repeat(500), 10.0, 10.0, 20.0, 20.0)]);
        assert!(render(&long, &space(), &RenderOpts::default()).unwrap().len() < 120);
    }

    #[test]
    fn allow_predicate_filters_private_app_entries() {
        let t = tbl(vec![
            entry(1, "button", "mine", 10.0, 10.0, 20.0, 20.0),
            entry(2, "button", "private", 50.0, 10.0, 20.0, 20.0),
        ]);
        let allow = |e: &ElementEntry| e.id != 2;
        let opts = RenderOpts { allow: Some(&allow), ..Default::default() };
        let out = render(&t, &space(), &opts).unwrap();
        assert!(out.contains("mine") && !out.contains("private"));
    }

    fn many(dx: f64) -> String {
        let v = (0..10).map(|i| entry(i, "button", "b", 10.0 + i as f64 * 50.0 + dx, 10.0, 20.0, 20.0)).collect();
        render(&tbl(v), &space(), &RenderOpts::default()).unwrap()
    }

    #[test]
    fn first_send_then_unchanged_not_resent() {
        let mut t = TableTracker::new();
        let r = many(0.0);
        assert!(t.should_send(&r, 0));
        assert!(!t.should_send(&r, 10_000));
    }

    #[test]
    fn small_jitter_not_material() {
        let mut t = TableTracker::new();
        assert!(t.should_send(&many(0.0), 0));
        assert!(!t.should_send(&many(0.2), 10_000));
    }

    #[test]
    fn big_change_sent_but_rate_limited() {
        let mut t = TableTracker::new();
        assert!(t.should_send(&many(0.0), 0));
        let other = render(
            &tbl((0..10).map(|i| entry(100 + i, "link", "z", 10.0, 10.0 + i as f64 * 50.0, 20.0, 20.0)).collect()),
            &space(),
            &RenderOpts::default(),
        )
        .unwrap();
        assert!(!t.should_send(&other, 500)); // too soon
        assert!(t.should_send(&other, 2500));
    }
}

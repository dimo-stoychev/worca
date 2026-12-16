//! Pure label scoring and snap choice for the accessibility click check.
//! Rules follow Open Skydive's `ax::decide` (see THIRD_PARTY_NOTICES.md).

use crate::geometry::{Point, Rect};

/// A label scores as a match at or above this value.
pub const MATCH_SCORE: f64 = 0.8;
/// Snapping looks at elements within this many points of the pointed spot.
pub const SNAP_RADIUS: f64 = 160.0;
/// Score lost per label word that the expected text does not account for.
const EXTRA_WORD_PENALTY: f64 = 0.1;

#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub label: String,
    pub frame: Rect,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Choice {
    /// The element under the point matches; index into the candidate list.
    Match(usize),
    Snapped(usize),
    /// Nothing matched; the element under the point, if any.
    Mismatch(Option<usize>),
}

fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_lowercase())
        .collect()
}

/// Score of `label` against `expected`, 0.0 to 1.0. Each expected word must equal a
/// label word or be a prefix of one (or the reverse); label words beyond the matched
/// ones cost a penalty.
pub fn score(expected: &str, label: &str) -> f64 {
    let e = words(expected);
    let l = words(label);
    if e.is_empty() || l.is_empty() {
        return 0.0;
    }
    let mut used = vec![false; l.len()];
    let mut matched = 0usize;
    for w in &e {
        let hit = l
            .iter()
            .enumerate()
            .position(|(i, lw)| !used[i] && (lw == w || lw.starts_with(w.as_str()) || w.starts_with(lw.as_str())));
        if let Some(i) = hit {
            used[i] = true;
            matched += 1;
        }
    }
    let base = matched as f64 / e.len() as f64;
    let extra = l.len().saturating_sub(matched) as f64;
    (base - EXTRA_WORD_PENALTY * extra).max(0.0).min(1.0)
}

fn is_exact(expected: &str, label: &str) -> bool {
    let (e, l) = (words(expected), words(label));
    !e.is_empty() && e == l
}

fn distance_to(p: Point, r: &Rect) -> f64 {
    let dx = (r.x - p.x).max(0.0).max(p.x - r.right());
    let dy = (r.y - p.y).max(0.0).max(p.y - r.bottom());
    (dx * dx + dy * dy).sqrt()
}

fn area(r: &Rect) -> f64 {
    r.w * r.h
}

/// The smallest element whose frame holds the point (container refinement).
pub fn smallest_containing(p: Point, list: &[Candidate]) -> Option<usize> {
    list.iter()
        .enumerate()
        .filter(|(_, c)| c.frame.contains(p))
        .min_by(|a, b| area(&a.1.frame).partial_cmp(&area(&b.1.frame)).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(i, _)| i)
}

/// Decide a pointer action against the elements of the window.
pub fn choose(p: Point, expected: &str, list: &[Candidate]) -> Choice {
    let under = smallest_containing(p, list);
    if let Some(i) = under {
        if score(expected, &list[i].label) >= MATCH_SCORE {
            return Choice::Match(i);
        }
    }
    let mut best: Option<(usize, f64, f64)> = None;
    for (i, c) in list.iter().enumerate() {
        let s = score(expected, &c.label);
        let d = distance_to(p, &c.frame);
        if s < MATCH_SCORE || d > SNAP_RADIUS {
            continue;
        }
        let better = match best {
            None => true,
            Some((_, bs, bd)) => s > bs || (s == bs && d < bd),
        };
        if better {
            best = Some((i, s, d));
        }
    }
    if let Some((i, _, _)) = best {
        return Choice::Snapped(i);
    }
    let mut exact = list.iter().enumerate().filter(|(_, c)| is_exact(expected, &c.label));
    if let (Some((i, _)), None) = (exact.next(), exact.next()) {
        return Choice::Snapped(i);
    }
    Choice::Mismatch(under)
}

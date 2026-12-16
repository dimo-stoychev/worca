//! Reference-Mac test: `targets.html` open in Safari, Accessibility granted.
//! Run with `cargo test -p cu-macos --test ax_mac -- --ignored`.
#![cfg(target_os = "macos")]

use cu_core::geometry::Point;
use cu_core::seams::{AxCheck, AxOutcome, AxScope};
use cu_macos::ax::MacAx;
use std::time::{Duration, Instant};

#[test]
#[ignore = "needs the reference Mac with targets.html open in Safari"]
fn hit_rate_secure_fields_and_latency() {
    let ax = MacAx::new();
    let table = ax.element_table(AxScope::Frontmost, 150).expect("element table");
    let targets: Vec<_> = table.entries.iter().filter(|e| !e.name.is_empty()).take(50).collect();
    assert!(!targets.is_empty(), "targets.html shows no labelled elements");

    let (mut hits, mut total) = (0u32, 0u32);
    let mut ms: Vec<f64> = Vec::new();
    for run in 0..3 {
        for (i, t) in targets.iter().enumerate() {
            // Deterministic jitter within ±24 pt.
            let j = |k: usize| (((i * 7 + run * 13 + k * 5) % 49) as f64) - 24.0;
            let c = t.frame.center();
            let p = Point::new(c.x + j(1), c.y + j(2));
            let t0 = Instant::now();
            let out = ax.check(p, Some(&t.name), AxScope::Frontmost, Duration::from_millis(25));
            ms.push(t0.elapsed().as_secs_f64() * 1000.0);
            total += 1;
            if matches!(out, AxOutcome::Match { .. } | AxOutcome::Snapped { .. }) {
                hits += 1;
            }
        }
    }
    assert!(hits as f64 / total as f64 >= 0.90, "hitRate {hits}/{total}");
    assert!(!ax.secure_fields(AxScope::Frontmost).is_empty(), "password field not reported");
    ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let p95 = ms[((ms.len() as f64 * 0.95) as usize).min(ms.len() - 1)];
    assert!(p95 <= 25.0, "axCheckMs p95 {p95}");
}

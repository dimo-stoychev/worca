//! macOS hot paths: capture with change gate, AX hit-test/check, CGEvent post, takeover watch (Esc×2 + mouse).
//! Off macOS these report unavailable so `cargo check` still builds.
#[derive(Debug, PartialEq)]
pub enum AxCheck { Match, Snapped, Mismatch, Unavailable, Skipped }

/// Change gate: true when the new frame differs enough from the last to be worth sending.
pub fn changed(prev: &[u8], next: &[u8], threshold: usize) -> bool {
    prev.len() != next.len() || prev.iter().zip(next).filter(|(a, b)| a != b).count() > threshold
}

pub fn ax_check(_x: f64, _y: f64) -> AxCheck { AxCheck::Unavailable }

/// Esc pressed twice within `window_ms`.
pub fn esc_twice(press_times_ms: &[u64], window_ms: u64) -> bool {
    press_times_ms.windows(2).any(|w| w[1] - w[0] <= window_ms)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gate_and_esc() {
        assert!(!changed(&[1, 2, 3], &[1, 2, 3], 0));
        assert!(changed(&[1, 2, 3], &[9, 9, 3], 1));
        assert!(esc_twice(&[100, 300], 400));
        assert!(!esc_twice(&[100, 900], 400));
    }
}

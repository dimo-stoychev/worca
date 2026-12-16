//! Field checks shared by every payload, and the serde error-to-path mapping.

use crate::error::ProtocolError;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};
use serde_json::{Number, Value};
use std::sync::OnceLock;

pub(crate) type Check = Result<(), ProtocolError>;

/// `Number.MAX_SAFE_INTEGER`: the largest integer the JS side can hold.
pub(crate) const MAX_SAFE: u64 = 9_007_199_254_740_991;

pub(crate) fn join(path: &str, key: &str) -> String {
    if path.is_empty() { key.to_string() } else { format!("{path}.{key}") }
}

/// A string of `min..=max` UTF-16 code units (JS `.length`).
pub(crate) fn text(path: &str, v: &str, min: usize, max: usize) -> Check {
    let n = v.encode_utf16().count();
    if n >= min && n <= max {
        Ok(())
    } else {
        Err(ProtocolError::invalid(path, format!("must be a string of {min}..{max} characters")))
    }
}

pub(crate) fn texts(path: &str, items: &[String], min: usize, max: usize, max_items: usize) -> Check {
    list_len(path, items.len(), max_items)?;
    for (i, s) in items.iter().enumerate() {
        text(&format!("{path}[{i}]"), s, min, max)?;
    }
    Ok(())
}

pub(crate) fn list_len(path: &str, len: usize, max: usize) -> Check {
    if len <= max {
        Ok(())
    } else {
        Err(ProtocolError::invalid(path, format!("must be an array of at most {max} items")))
    }
}

pub(crate) fn int(path: &str, v: u64, min: u64, max: u64) -> Check {
    if v >= min && v <= max {
        Ok(())
    } else {
        Err(ProtocolError::invalid(path, format!("must be an integer from {min} to {max}")))
    }
}

pub(crate) fn nonneg(path: &str, v: &Number) -> Check {
    match v.as_f64() {
        Some(x) if x.is_finite() && x >= 0.0 => Ok(()),
        _ => Err(ProtocolError::invalid(path, "must be a finite number, not negative")),
    }
}

pub(crate) fn lit(path: &str, v: &str, want: &str) -> Check {
    if v == want { Ok(()) } else { Err(ProtocolError::invalid(path, format!("must be \"{want}\""))) }
}

fn token_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(concat!(
            r#"(?i)\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{8,}|\bAIza[A-Za-z0-9_-]{20,}"#,
            r#"|\beyJ[A-Za-z0-9_-]{10,}\.|["']?token["']?\s*[:=]\s*["']?[A-Za-z0-9_.-]{12,}"#
        ))
        .expect("token pattern is valid")
    })
}

/// A secret-looking string: bearer header, provider key shapes, JWTs, or a serialized auth token.
pub(crate) fn no_token(path: &str, v: &str) -> Check {
    if token_re().is_match(v) {
        Err(ProtocolError::invalid(path, "must not contain a token or credential"))
    } else {
        Ok(())
    }
}

/// serde helper: the key must be present, and `null` is a value (`Option::None`).
pub(crate) fn required_nullable<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d)
}

/// serde helper: an optional key may be absent, but an explicit `null` is rejected.
pub(crate) fn present<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(d).map(Some)
}

/// Deserialize `value` strictly into `T`; errors carry a dotted path under `root`.
pub(crate) fn from_value<T: DeserializeOwned>(root: &str, value: &Value) -> Result<T, ProtocolError> {
    serde_path_to_error::deserialize::<_, T>(value).map_err(|e| {
        let mut path = e
            .path()
            .to_string()
            .split('.')
            .filter(|s| !s.is_empty() && *s != "?")
            .fold(root.to_string(), |acc, seg| {
                if seg.starts_with('[') { format!("{acc}{seg}") } else { join(&acc, seg) }
            });
        let msg = e.inner().to_string();
        // serde reports unknown and missing keys against their parent; name the key.
        if msg.starts_with("unknown field `") || msg.starts_with("missing field `") {
            if let Some(key) = msg.split('`').nth(1) {
                // serde_path_to_error already ends an unknown-field path at the key.
                if !(msg.starts_with("unknown field `") && path.rsplit('.').next() == Some(key)) {
                    path = join(&path, key);
                }
            }
        }
        let message = if msg.starts_with("unknown field `") {
            "is not an allowed field".to_string()
        } else if msg.starts_with("missing field `") {
            "is required".to_string()
        } else {
            msg
        };
        ProtocolError::invalid(path, message)
    })
}

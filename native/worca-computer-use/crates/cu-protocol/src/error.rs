//! The one error type of the protocol crate.

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProtocolError {
    /// A field is missing, malformed, out of range or not allowed. `field` is a
    /// dotted path in the same spelling the JS validators use (`data.args.count`).
    Invalid { field: String, message: String },
    /// A frame is larger than `MAX_FRAME_BYTES`.
    TooLarge { bytes: usize },
    /// The text is not JSON.
    NotJson(String),
    /// A sequence number skipped ahead: frames were lost.
    Gap { expected: u64, got: u64 },
}

impl ProtocolError {
    pub(crate) fn invalid(field: impl Into<String>, message: impl Into<String>) -> Self {
        ProtocolError::Invalid { field: field.into(), message: message.into() }
    }

    /// The offending field path, when the error is about one field.
    pub fn field(&self) -> Option<&str> {
        match self {
            ProtocolError::Invalid { field, .. } => Some(field),
            _ => None,
        }
    }
}

impl fmt::Display for ProtocolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ProtocolError::Invalid { field, message } => write!(f, "{field}: {message}"),
            ProtocolError::TooLarge { bytes } => {
                write!(f, "frame is larger than {} bytes ({bytes})", crate::MAX_FRAME_BYTES)
            }
            ProtocolError::NotJson(why) => write!(f, "frame is not valid JSON: {why}"),
            ProtocolError::Gap { expected, got } => {
                write!(f, "sequence gap: expected {expected}, got {got}")
            }
        }
    }
}

impl std::error::Error for ProtocolError {}

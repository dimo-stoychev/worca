//! Wire contract v1 between worca and a computer-use runtime: the envelope,
//! the frame payloads, the REST shapes and the validators. Mirrors
//! `src/shared/computer-use/protocol.mjs` in worca, which is the source of truth.

mod check;
mod enums;
mod error;
mod frames;
mod rest;
mod seq;

pub use enums::*;
pub use error::ProtocolError;
pub use frames::*;
pub use rest::*;
pub use seq::{Delivery, FrameReader, FrameWriter};

/// Protocol version carried in every envelope.
pub const CU_PROTOCOL_VERSION: u64 = 1;
/// WebSocket subprotocol.
pub const CU_WS_SUBPROTOCOL: &str = "worca-cu.v1";
/// Largest allowed frame, in bytes of serialized text.
pub const MAX_FRAME_BYTES: usize = 64 * 1024;

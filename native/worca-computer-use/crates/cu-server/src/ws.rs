//! Stream WS rules: the subprotocol and how a close is treated.

use crate::deadman::Deadman;
use cu_protocol::CU_WS_SUBPROTOCOL;
use std::time::Duration;

/// The subprotocol to answer with, when the client offered ours.
pub fn negotiate(offered: &[&str]) -> Option<&'static str> {
    offered.iter().any(|p| *p == CU_WS_SUBPROTOCOL).then_some(CU_WS_SUBPROTOCOL)
}

/// A close with no `stop` starts the dead-man window; a clean stop does not.
pub fn on_close(deadman: &Deadman, stopped: bool, now: Duration) {
    if !stopped {
        deadman.stream_closed(now);
    }
}

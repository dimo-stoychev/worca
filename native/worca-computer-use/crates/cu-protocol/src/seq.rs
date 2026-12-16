//! Per-direction sequence numbers: from 1, no gaps. A duplicate is dropped and a
//! gap is an error, the same rule as the wire client in worca.

use crate::error::ProtocolError;

/// Hands out the `seq` of each frame we send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrameWriter {
    pub next_seq: u64,
}

impl Default for FrameWriter {
    fn default() -> Self {
        FrameWriter { next_seq: 1 }
    }
}

impl FrameWriter {
    pub fn new() -> Self {
        Self::default()
    }

    /// The `seq` for the next frame; advances the counter.
    pub fn next(&mut self) -> u64 {
        let seq = self.next_seq;
        self.next_seq += 1;
        seq
    }
}

/// What to do with a received frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Delivery {
    /// The next frame in order: handle it.
    Accept,
    /// Already seen: drop it.
    Duplicate,
}

/// Tracks the `seq` we expect from the peer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrameReader {
    pub expect_seq: u64,
}

impl Default for FrameReader {
    fn default() -> Self {
        FrameReader { expect_seq: 1 }
    }
}

impl FrameReader {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn accept(&mut self, seq: u64) -> Result<Delivery, ProtocolError> {
        if seq < self.expect_seq {
            Ok(Delivery::Duplicate)
        } else if seq == self.expect_seq {
            self.expect_seq += 1;
            Ok(Delivery::Accept)
        } else {
            Err(ProtocolError::Gap { expected: self.expect_seq, got: seq })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writer_counts_from_one() {
        let mut w = FrameWriter::new();
        assert_eq!((w.next(), w.next(), w.next_seq), (1, 2, 3));
    }

    #[test]
    fn reader_drops_a_duplicate_and_fails_on_a_gap() {
        let mut r = FrameReader::new();
        assert_eq!(r.accept(1).unwrap(), Delivery::Accept);
        assert_eq!(r.accept(1).unwrap(), Delivery::Duplicate);
        assert_eq!(r.accept(2).unwrap(), Delivery::Accept);
        assert_eq!(r.accept(4), Err(ProtocolError::Gap { expected: 3, got: 4 }));
        assert_eq!(r.expect_seq, 3);
    }
}

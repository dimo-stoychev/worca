//! Internal seam names. Signatures belong to a later plan; each seam is a marker so a piece
//! (ours or Freefall's) can be named as filling it.
#![allow(dead_code)]

pub trait Capture {}
pub trait ChangeGate {}
pub trait Input {}
pub trait AxCheck {}
pub trait Overlay {}
pub trait TakeoverWatch {}
pub trait SafetyGate {}
pub trait Judge {}
pub trait Reflex {}
pub trait RealtimeProvider {}
pub trait ActionParser {}

/// Freefall's deny rules fill SafetyGate (action + policy -> verdict).
#[cfg(feature = "freefall-gate")]
pub mod freefall_safety {
    pub struct FreefallSafetyGate;
    impl super::SafetyGate for FreefallSafetyGate {}
}

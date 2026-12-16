//! The overlay: a clear, always-visible sign that a machine is driving, plus the
//! controls a person needs (cancel, do it now, hand back, stop).
//!
//! The model is split in two. `render` turns an `OverlayState` into an `OverlayView`
//! (the exact text, buttons and outline to draw), and `MacOverlay` owns the event
//! stream and the "shown in every phase except ended" invariant. A `PanelBackend`
//! draws the view; the AppKit backend builds an `NSPanel` to `PanelSpec::DEFAULT`.

use cu_core::geometry::Rect;
use cu_core::seams::{CuError, Overlay, OverlayEvent, OverlayState};
use cu_protocol::{ErrorKind, RuntimePhase};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;

/// Outline width around the action target, in points.
pub const HIGHLIGHT_WIDTH_PT: f64 = 2.0;
/// The outline is shown at least this long before the action is posted.
pub const HIGHLIGHT_MIN_MS: u64 = 150;

/// How the `NSPanel` is built. Kept as data so a test can pin it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PanelSpec {
    pub borderless: bool,
    pub non_activating: bool,
    pub level: &'static str,
    pub ignores_mouse_events_outside_pill: bool,
    pub collection_behavior: [&'static str; 4],
    /// `sharingType = .none`: the panel is never in a captured frame.
    pub sharing_none: bool,
    /// The host runs as `LSUIElement = true`: no Dock icon.
    pub ls_ui_element: bool,
}

impl PanelSpec {
    pub const DEFAULT: PanelSpec = PanelSpec {
        borderless: true,
        non_activating: true,
        level: "screenSaver",
        ignores_mouse_events_outside_pill: true,
        collection_behavior: ["canJoinAllSpaces", "stationary", "fullScreenAuxiliary", "ignoresCycle"],
        sharing_none: true,
        ls_ui_element: true,
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Button {
    Cancel,
    DoItNow,
    HandBack,
    Stop,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HighlightView {
    pub rect: Rect,
    pub width_pt: f64,
    pub min_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CountdownView {
    /// The review reason, verbatim.
    pub reason: String,
    pub seconds: u64,
    /// "Sending in 3…"
    pub label: String,
    /// What VoiceOver speaks.
    pub announcement: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct OverlayView {
    pub title: String,
    pub line: String,
    pub hint: Option<String>,
    pub highlight: Option<HighlightView>,
    pub countdown: Option<CountdownView>,
    pub buttons: Vec<Button>,
}

/// Draws a view. `apply` must make the pill visible or fail.
pub trait PanelBackend: Send + Sync {
    fn apply(&self, view: &OverlayView) -> Result<(), String>;
    fn hide(&self);
}

pub fn render(s: &OverlayState) -> OverlayView {
    let highlight = s.highlight.map(|rect| HighlightView {
        rect,
        width_pt: HIGHLIGHT_WIDTH_PT,
        min_ms: HIGHLIGHT_MIN_MS,
    });
    match s.phase {
        RuntimePhase::TakenOver => OverlayView {
            title: "You have control".into(),
            line: String::new(),
            hint: None,
            highlight: None,
            countdown: None,
            buttons: vec![Button::HandBack],
        },
        RuntimePhase::Review if s.countdown.is_some() => {
            let c = s.countdown.as_ref().unwrap();
            // Round up so the pill never shows 0 while time is left.
            let seconds = c.remaining_ms.div_ceil(1000);
            let unit = if seconds == 1 { "second" } else { "seconds" };
            OverlayView {
                title: title(s),
                line: s.line.clone(),
                hint: None,
                highlight,
                countdown: Some(CountdownView {
                    reason: c.text.clone(),
                    seconds,
                    label: format!("Sending in {seconds}…"),
                    announcement: format!("Worca will send in {seconds} {unit}"),
                }),
                buttons: vec![Button::Cancel, Button::DoItNow],
            }
        }
        _ => OverlayView {
            title: title(s),
            line: s.line.clone(),
            hint: Some("Move the mouse or press Esc twice to take over".into()),
            highlight,
            countdown: None,
            buttons: vec![Button::Stop],
        },
    }
}

fn title(s: &OverlayState) -> String {
    match &s.private_app {
        Some(app) => format!("Worca is controlling {app} only"),
        None => "Worca is controlling this Mac".into(),
    }
}

pub struct MacOverlay<B: PanelBackend> {
    backend: B,
    tx: Sender<OverlayEvent>,
    rx: Mutex<Option<Receiver<OverlayEvent>>>,
    review_id: Mutex<Option<String>>,
    failure: Mutex<Option<CuError>>,
}

impl<B: PanelBackend> MacOverlay<B> {
    pub fn new(backend: B) -> Self {
        let (tx, rx) = channel();
        MacOverlay {
            backend,
            tx,
            rx: Mutex::new(Some(rx)),
            review_id: Mutex::new(None),
            failure: Mutex::new(None),
        }
    }

    /// Show the state. `ended` hides the panel; every other phase must show it.
    pub fn try_show(&self, s: &OverlayState) -> Result<(), CuError> {
        if s.phase == RuntimePhase::Ended {
            self.hide();
            return Ok(());
        }
        *self.review_id.lock().unwrap() = s.countdown.as_ref().map(|c| c.review_id.clone());
        self.backend.apply(&render(s)).map_err(|m| {
            CuError::new(ErrorKind::Internal, format!("the overlay did not show: {m}"))
        })
    }

    /// A show that failed. The session start reads this and ends with a fatal
    /// `internal` error, because an attended session without an overlay must not run.
    pub fn failure(&self) -> Option<CuError> {
        self.failure.lock().unwrap().clone()
    }

    /// The pill's click handler. Review buttons need a live countdown.
    pub fn press(&self, b: Button) {
        let review = self.review_id.lock().unwrap().clone();
        let ev = match b {
            Button::Cancel => review.map(|review_id| OverlayEvent::Cancel { review_id }),
            Button::DoItNow => review.map(|review_id| OverlayEvent::Proceed { review_id }),
            Button::HandBack => Some(OverlayEvent::HandBack),
            Button::Stop => Some(OverlayEvent::Stop),
        };
        if let Some(ev) = ev {
            let _ = self.tx.send(ev);
        }
    }
}

impl MacOverlay<NativePanel> {
    /// The AppKit panel. It needs the `objc2` crates, which this crate does not yet
    /// depend on, so it reports an error rather than pretending to draw.
    pub fn native() -> Result<Self, CuError> {
        Err(CuError::new(
            ErrorKind::Internal,
            "the AppKit panel backend is not built into this crate",
        ))
    }
}

/// The AppKit-backed panel (`PanelSpec::DEFAULT`).
pub struct NativePanel;

impl PanelBackend for NativePanel {
    fn apply(&self, _view: &OverlayView) -> Result<(), String> {
        Err("the AppKit panel backend is not built into this crate".into())
    }
    fn hide(&self) {}
}

impl<B: PanelBackend> Overlay for MacOverlay<B> {
    fn show(&self, s: &OverlayState) {
        if let Err(e) = self.try_show(s) {
            *self.failure.lock().unwrap() = Some(e);
        }
    }

    fn events(&self) -> Receiver<OverlayEvent> {
        self.rx.lock().unwrap().take().expect("events() is called once")
    }

    fn hide(&self) {
        self.backend.hide();
        *self.review_id.lock().unwrap() = None;
    }
}

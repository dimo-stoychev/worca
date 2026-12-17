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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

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
pub trait PanelBackend: Send + Sync + 'static {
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

/// The hint every non-handed-back phase carries.
pub const ESC_HINT: &str = "Move the mouse or press Esc twice to take over";
/// How often a live review countdown is redrawn.
const TICK: Duration = Duration::from_millis(250);

/// The single status line the native panel draws for a view: the title, then the
/// review countdown (or the action line), then the Esc hint while the model is in control.
pub fn panel_text(view: &OverlayView) -> String {
    let detail = match (&view.countdown, view.line.is_empty()) {
        (Some(c), _) => format!("{} \u{2014} {}", c.reason, c.label),
        (None, false) => view.line.clone(),
        (None, true) => String::new(),
    };
    let hint = view
        .hint
        .clone()
        .or_else(|| (!view.buttons.contains(&Button::HandBack)).then(|| ESC_HINT.to_string()));
    let mut out = view.title.clone();
    for part in [Some(detail), hint].into_iter().flatten().filter(|p| !p.is_empty()) {
        out.push_str(" \u{2014} ");
        out.push_str(&part);
    }
    out
}

/// What the countdown ticker redraws, and which show it belongs to.
#[derive(Default)]
struct Tick {
    generation: u64,
    live: Option<(OverlayState, Instant)>,
}

fn title(s: &OverlayState) -> String {
    match &s.private_app {
        Some(app) => format!("Worca is controlling {app} only"),
        None => "Worca is controlling this Mac".into(),
    }
}

pub struct MacOverlay<B: PanelBackend> {
    backend: Arc<B>,
    tick: Arc<Mutex<Tick>>,
    tx: Sender<OverlayEvent>,
    rx: Mutex<Option<Receiver<OverlayEvent>>>,
    review_id: Mutex<Option<String>>,
    failure: Mutex<Option<CuError>>,
}

impl<B: PanelBackend> MacOverlay<B> {
    pub fn new(backend: B) -> Self {
        let (tx, rx) = channel();
        MacOverlay {
            backend: Arc::new(backend),
            tick: Arc::default(),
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
        // The generation moves and the view is drawn under `tick`, so an older ticker
        // can neither paint over this state nor outlive a hide.
        let generation = {
            let mut t = self.tick.lock().unwrap();
            t.generation += 1;
            t.live = s.countdown.is_some().then(|| (s.clone(), Instant::now()));
            let drawn = self.backend.apply(&render(s));
            if drawn.is_err() {
                t.live = None;
            }
            drawn.map_err(|m| CuError::new(ErrorKind::Internal, format!("the overlay did not show: {m}")))?;
            t.generation
        };
        if s.countdown.is_some() {
            self.arm_ticker(generation);
        }
        Ok(())
    }

    /// A shown countdown is redrawn until the next show or hide replaces it.
    fn arm_ticker(&self, generation: u64) {
        let (backend, tick) = (self.backend.clone(), self.tick.clone());
        std::thread::spawn(move || loop {
            std::thread::sleep(TICK);
            // Drawn while holding `tick`, after the generation check: a hide or a newer
            // show cannot interleave between the check and the draw.
            let t = tick.lock().unwrap();
            let Some((state, shown_at)) = t.live.as_ref().filter(|_| t.generation == generation) else { return };
            let mut state = state.clone();
            let c = state.countdown.as_mut().expect("a live tick has a countdown");
            let left = c.remaining_ms.saturating_sub(shown_at.elapsed().as_millis() as u64);
            if left == 0 {
                return;
            }
            c.remaining_ms = left;
            if backend.apply(&render(&state)).is_err() {
                return;
            }
        });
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

impl<B: PanelBackend> MacOverlay<B> {
    /// Like `try_show`, and the failure is kept for `failure()`. The session factory
    /// calls this first: an attended session refuses to start when it returns `Err`.
    pub fn show_checked(&self, s: &OverlayState) -> Result<(), CuError> {
        self.try_show(s).inspect_err(|e| {
            *self.failure.lock().unwrap() = Some(e.clone());
        })
    }
}

impl MacOverlay<NativePanel> {
    /// The AppKit panel. Fails when no main run loop is running (see `run_app`).
    pub fn native() -> Result<Self, CuError> {
        if !main_thread_ready() {
            return Err(CuError::new(
                ErrorKind::Internal,
                "the overlay needs the AppKit main run loop, which is not running",
            ));
        }
        Ok(MacOverlay::new(NativePanel))
    }
}

static MAIN_READY: AtomicBool = AtomicBool::new(false);

/// True while `run_app`'s main run loop is serving the main queue.
pub fn main_thread_ready() -> bool {
    MAIN_READY.load(Ordering::SeqCst)
}

/// Runs AppKit on the calling (main) thread and `worker` on a background thread.
/// Returns the worker's result once it finishes and the run loop has stopped.
#[cfg(target_os = "macos")]
pub fn run_app<T: Send + 'static, F: FnOnce() -> T + Send + 'static>(worker: F) -> T {
    unsafe { ffi::cu_ov_app_init() };
    MAIN_READY.store(true, Ordering::SeqCst);
    let handle = std::thread::spawn(move || {
        let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(worker));
        MAIN_READY.store(false, Ordering::SeqCst);
        unsafe { ffi::cu_ov_app_stop() };
        out
    });
    unsafe { ffi::cu_ov_app_run() };
    MAIN_READY.store(false, Ordering::SeqCst);
    match handle.join().expect("worker thread") {
        Ok(v) => v,
        Err(p) => std::panic::resume_unwind(p),
    }
}

#[cfg(target_os = "macos")]
mod ffi {
    use std::os::raw::c_char;
    extern "C" {
        pub fn cu_ov_app_init() -> bool;
        pub fn cu_ov_app_run();
        pub fn cu_ov_app_stop();
        pub fn cu_ov_show(text: *const c_char) -> i64;
        pub fn cu_ov_hide() -> i64;
    }
}

/// The AppKit-backed panel (`PanelSpec::DEFAULT`): a border and one status line,
/// click-through, excluded from capture.
pub struct NativePanel;

impl PanelBackend for NativePanel {
    #[cfg(target_os = "macos")]
    fn apply(&self, view: &OverlayView) -> Result<(), String> {
        if !main_thread_ready() {
            return Err("the AppKit main run loop is not running".into());
        }
        let text = std::ffi::CString::new(panel_text(view).replace('\0', "")).map_err(|e| e.to_string())?;
        let n = unsafe { ffi::cu_ov_show(text.as_ptr()) };
        if n < 0 {
            return Err("no display to draw the panel on".into());
        }
        crate::capture::register_excluded_window(n as u32);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    fn apply(&self, _view: &OverlayView) -> Result<(), String> {
        Err("the AppKit panel exists only on macOS".into())
    }
    fn hide(&self) {
        #[cfg(target_os = "macos")]
        if main_thread_ready() {
            let n = unsafe { ffi::cu_ov_hide() };
            if n > 0 {
                crate::capture::unregister_excluded_window(n as u32);
            }
        }
    }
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
        {
            let mut t = self.tick.lock().unwrap();
            t.generation += 1;
            t.live = None;
            self.backend.hide();
        }
        *self.review_id.lock().unwrap() = None;
    }
}

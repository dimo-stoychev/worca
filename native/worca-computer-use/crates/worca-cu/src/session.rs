//! Builds one session's parts from a StartSpec: the capture and its frame
//! pipeline, the policy gate with its judge, the provider, and for an attended
//! session the overlay and the takeover watch. The platform pieces come from a
//! `Platform`, so tests run the whole wiring with fakes.

use cu_core::engine::EngineDeps;
use cu_core::gate::PolicyGate;
use cu_core::geometry::Rect;
use cu_core::prompt::{system_prompt, tool_decls, FrameMeta, ProviderConfig, RealtimeProvider, Secret};
use cu_core::seams::{
    AxCheck, Capture, CaptureConfig, CaptureTarget, ChangeGate, CuError, Encoder, Frame, Input, Jpeg, Overlay,
    OverlayState, TakeoverWatch,
};
use cu_protocol::{ErrorKind, JudgeSpec, RuntimePhase, SessionMode, StartSpec};
use cu_providers::judge::{FrameSource, JudgeClient, JudgeTransport};
use cu_server::session::SessionParts;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Frames per second asked of the capture.
const CAPTURE_FPS: u8 = 5;

/// A capture plus what the session reads from it while it runs.
pub struct CaptureKit {
    pub capture: Box<dyn Capture>,
    /// True once the private app has quit.
    pub private_gone: Option<Box<dyn Fn() -> bool>>,
    /// The private app's window rectangles; everything else is blanked.
    pub keep_only: Option<Box<dyn Fn() -> Option<Vec<Rect>>>>,
}

/// The pieces a session needs from the host. `MacPlatform` is the real one.
pub trait Platform: Send + Sync {
    fn ax(&self) -> Arc<dyn AxCheck>;
    fn input(&self) -> Arc<dyn Input>;
    /// A capture for `target` (its config always excludes worca-cu's own windows).
    fn capture(&self, target: &CaptureTarget) -> CaptureKit;
    fn gate(&self) -> Box<dyn ChangeGate>;
    fn encoder(&self) -> Box<dyn Encoder>;
    /// Shows the overlay with `initial`; `Err` when it cannot be shown.
    fn overlay(&self, initial: &OverlayState) -> Result<Box<dyn Overlay>, CuError>;
    fn takeover(&self) -> Box<dyn TakeoverWatch>;
    /// Connects the provider named by `cfg.id`. The error text never carries the token.
    fn provider(&self, cfg: ProviderConfig) -> Result<Box<dyn RealtimeProvider>, CuError>;
    /// The yes/no judge's transport, or None when this build links none.
    fn judge_transport(&self, spec: &JudgeSpec) -> Option<Arc<dyn JudgeTransport>>;
}

fn refusal(e: &CuError, label: &str) -> (u16, Value) {
    let status = match e.kind {
        ErrorKind::Permission | ErrorKind::Policy => 412,
        _ => 500,
    };
    (status, json!({"error": label, "message": e.message}))
}

/// The overlay's first state: the session is starting.
fn initial_overlay(spec: &StartSpec) -> OverlayState {
    OverlayState {
        phase: RuntimePhase::Starting,
        line: String::new(),
        highlight: None,
        countdown: None,
        private_app: spec.policy.private_app.as_ref().map(|p| p.id.clone()),
    }
}

pub fn build_session(spec: &StartSpec, _sid: &str, platform: &dyn Platform) -> Result<SessionParts, (u16, Value)> {
    let attended = spec.mode == SessionMode::Attended;

    // An attended session needs its overlay: refuse before anything else is opened.
    let (overlay, takeover) = if attended {
        let o = platform.overlay(&initial_overlay(spec)).map_err(|e| {
            let (status, mut body) = refusal(&e, "overlay");
            body["message"] = json!(format!("the overlay could not be shown: {}", e.message));
            (status, body)
        })?;
        (Some(o), Some(platform.takeover()))
    } else {
        (None, None)
    };
    let hide = |o: &Option<Box<dyn Overlay>>| {
        if let Some(o) = o {
            o.hide();
        }
    };

    let ax = platform.ax();
    let target = match &spec.policy.private_app {
        // pid 0 means "resolve the running app by bundle id" in the capture layer.
        Some(app) => CaptureTarget::App { pid: 0, bundle_id: app.id.clone(), started_at: 0 },
        None => CaptureTarget::Display { id: 0 },
    };
    let kit = platform.capture(&target);

    let latest: Arc<Mutex<Option<Vec<u8>>>> = Arc::new(Mutex::new(None));
    // A requested judge that cannot be linked must not turn into "no judge": the gate
    // allows what no rule decided when it has none, which is weaker than a judge that timed out.
    let judge = match spec.judge.as_ref() {
        None => None,
        Some(j) => {
            let Some(transport) = platform.judge_transport(j) else {
                hide(&overlay);
                return Err((
                    412,
                    json!({"error": "judge", "message": "this runtime cannot reach the requested judge, so the session was not started"}),
                ));
            };
            let seen = latest.clone();
            let frame: FrameSource = Arc::new(move || seen.lock().ok().and_then(|g| g.clone()));
            Some(Arc::new(JudgeClient::new(&j.model, transport, frame)) as Arc<dyn cu_core::seams::BlockingJudge + Send + Sync>)
        }
    };
    let gate = PolicyGate::new(spec.policy.clone(), judge).with_ax(ax.clone());

    let cfg = ProviderConfig {
        id: spec.provider.id.as_str().to_string(),
        model: spec.provider.model.clone(),
        token: Secret::new(spec.provider.auth.token.clone()),
        goal: spec.goal.clone(),
        locale: spec.locale.clone(),
        tools: tool_decls(),
        voice: false,
        system: system_prompt(&spec.goal, spec.locale.as_deref()),
    };
    let provider = match platform.provider(cfg) {
        Ok(p) => p,
        Err(e) => {
            hide(&overlay);
            return Err(refusal(&e, "provider"));
        }
    };

    let mut pipeline = cu_macos::pipeline::FramePipeline::new(ax.clone(), platform.gate(), platform.encoder(), Instant::now());
    // The model's x,y are 0-1000 over the whole screenshot: never send a crop.
    pipeline.set_allow_crops(false);
    let keep_only = kit.keep_only;
    let sink_latest = latest;
    let frame_proc: Box<dyn FnMut(Frame) -> Option<(Jpeg, FrameMeta)>> = Box::new(move |f| {
        let keep = keep_only.as_ref().and_then(|k| k());
        let out = pipeline.process(&f, keep)?;
        if let (Some(bytes), Ok(mut slot)) = (pipeline.latest_masked_jpeg(), sink_latest.lock()) {
            *slot = Some(bytes);
        }
        Some((out.jpeg, out.meta))
    });

    Ok(SessionParts {
        deps: EngineDeps {
            input: platform.input(),
            ax,
            gate: Box::new(gate),
            judge: None,
            overlay,
            takeover,
        },
        capture: kit.capture,
        capture_cfg: CaptureConfig { target, max_fps: CAPTURE_FPS, show_cursor: false, exclude_own_windows: true },
        frame_proc,
        provider,
        private_gone: kit.private_gone,
    })
}

#[cfg(target_os = "macos")]
pub use mac::MacPlatform;

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use cu_core::seams::{CaptureConfig, FrameSink};
    use cu_macos::capture::MacCapture;

    /// The real macOS pieces.
    #[derive(Default)]
    pub struct MacPlatform {
        ax: Mutex<Option<Arc<cu_macos::ax::MacAx>>>,
        input: Mutex<Option<Arc<dyn Input>>>,
    }

    impl MacPlatform {
        #[allow(dead_code)] // the live tests build one without the router's input
        pub fn new() -> Self {
            Self::default()
        }

        /// Shares the input the router already built, so a kill releases the same one.
        pub fn with_input(input: Arc<dyn Input>) -> Self {
            MacPlatform { ax: Mutex::new(None), input: Mutex::new(Some(input)) }
        }
    }

    /// The capture is shared with the session's `private_gone` and mask readers.
    struct SharedCapture(Arc<Mutex<MacCapture>>);

    impl Capture for SharedCapture {
        fn start(&mut self, cfg: CaptureConfig, sink: FrameSink) -> Result<(), CuError> {
            self.0.lock().unwrap_or_else(|e| e.into_inner()).start(cfg, sink)
        }
        fn retarget(&mut self, target: CaptureTarget) -> Result<(), CuError> {
            self.0.lock().unwrap_or_else(|e| e.into_inner()).retarget(target)
        }
        fn stop(&mut self) {
            self.0.lock().unwrap_or_else(|e| e.into_inner()).stop()
        }
    }

    impl Platform for MacPlatform {
        fn ax(&self) -> Arc<dyn AxCheck> {
            let mut g = self.ax.lock().unwrap_or_else(|e| e.into_inner());
            g.get_or_insert_with(|| Arc::new(cu_macos::ax::MacAx::new())).clone()
        }

        fn input(&self) -> Arc<dyn Input> {
            let mut g = self.input.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(i) = g.as_ref() {
                return i.clone();
            }
            let i: Arc<dyn Input> = Arc::new(cu_macos::input::MacInput::new().expect("the input seam was built at startup"));
            *g = Some(i.clone());
            i
        }

        fn capture(&self, _target: &CaptureTarget) -> CaptureKit {
            let cap = Arc::new(Mutex::new(MacCapture::new()));
            let gone = cap.clone();
            let mask = cap.clone();
            CaptureKit {
                capture: Box::new(SharedCapture(cap)),
                private_gone: Some(Box::new(move || gone.lock().map(|c| c.take_private_gone()).unwrap_or(false))),
                keep_only: Some(Box::new(move || {
                    mask.lock().ok().and_then(|c| c.current_mask()).and_then(|m| m.keep_only)
                })),
            }
        }

        fn gate(&self) -> Box<dyn ChangeGate> {
            Box::new(cu_macos::gate::LumaGate::new())
        }

        fn encoder(&self) -> Box<dyn Encoder> {
            Box::new(cu_macos::encode::ImageIoEncoder::new())
        }

        fn overlay(&self, initial: &OverlayState) -> Result<Box<dyn Overlay>, CuError> {
            let o = cu_macos::overlay::MacOverlay::native()?;
            o.show_checked(initial)?;
            Ok(Box::new(o))
        }

        fn takeover(&self) -> Box<dyn TakeoverWatch> {
            Box::new(cu_macos::takeover::MacTakeoverWatch::new())
        }

        fn provider(&self, cfg: ProviderConfig) -> Result<Box<dyn RealtimeProvider>, CuError> {
            #[cfg(feature = "test-hooks")]
            if cfg.token.expose().trim_start().starts_with('{') {
                // A test build reads the script from the token field; the provider id stays the script's.
                return cu_providers::scripted::ScriptedProvider::from_script(cfg.token.expose())
                    .map(|p| Box::new(p) as Box<dyn RealtimeProvider>);
            }
            match cfg.id.as_str() {
                "gemini-live" => cu_providers::gemini_live::live_client(cfg).map(|p| Box::new(p) as Box<dyn RealtimeProvider>),
                "openai-realtime" => {
                    cu_providers::openai_realtime::live_client(cfg).map(|p| Box::new(p) as Box<dyn RealtimeProvider>)
                }
                other => Err(CuError::new(ErrorKind::Provider, format!("unknown provider: {}", other.chars().take(40).collect::<String>()))),
            }
        }

        fn judge_transport(&self, spec: &JudgeSpec) -> Option<Arc<dyn JudgeTransport>> {
            use cu_providers::judge_http::{HttpsJudge, JudgeApi};
            let api = match spec.provider.as_str() {
                "gemini-live" => JudgeApi::Gemini,
                "openai-realtime" => JudgeApi::OpenAi,
                _ => return None,
            };
            Some(Arc::new(HttpsJudge::new(api, &spec.auth.token)))
        }
    }
}

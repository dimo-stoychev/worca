//! worca-cu: the computer-use runtime binary.
//!
//! `serve --stdio-hello` reads one hello line on stdin, binds 127.0.0.1, prints
//! one ready line, and answers REST requests. The secret is never in argv, env
//! or logs.
//!
//! Every command that reads or requests a permission, or serves, runs twice: the
//! first process is a launcher, which starts this same executable as the agent
//! (`--agent`) with macOS responsibility disclaimed, so permission grants attach
//! to worca-cu and not to node or the terminal. The agent does the work.

use cu_protocol::{Capability, Permission, PermissionState};
use cu_server::deadman::Deadman;
use cu_server::launch::{parse_hello, ready_line};
use cu_server::launcher::{needs_agent, run_agent, split_agent_flag};
use cu_server::rest::{PermissionProbe, Router};
use serde_json::{json, Value};
use std::io::{BufRead, Read, Write};
use std::net::TcpListener;
use std::sync::Arc;

#[cfg(target_os = "macos")]
mod session;

const API_VERSION: u64 = 1;

/// The capabilities this build links on macOS: the AX check, the takeover watch,
/// the overlay and private-app capture (cu-macos), the reflex loop (cu-core) and
/// the two provider transports (cu-providers). Not advertised: `Voice` (no
/// microphone path is built).
#[cfg(target_os = "macos")]
const CAPABILITIES: &[Capability] = &[
    Capability::AxCheck,
    Capability::Reflex,
    Capability::Overlay,
    Capability::PrivateApp,
    Capability::Judge,
    Capability::TakeoverMouse,
    Capability::TakeoverEscape,
    Capability::GeminiLive,
    Capability::OpenaiRealtime,
];

/// Neither macOS nor Linux: nothing is linked.
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
const CAPABILITIES: &[Capability] = &[];

/// The realtime providers this build can connect.
#[cfg(target_os = "macos")]
const PROVIDERS: &[&str] = &["gemini-live", "openai-realtime"];

#[cfg(not(target_os = "macos"))]
const PROVIDERS: &[&str] = &[];

/// On Linux (the unattended sandbox): no overlay and no takeover.
#[cfg(target_os = "linux")]
const CAPABILITIES: &[Capability] = cu_linux_x11::permissions::CAPABILITIES;

fn version_json() -> String {
    format!(
        r#"{{"version":"{}","apiVersion":{},"commit":"{}"}}"#,
        env!("CARGO_PKG_VERSION"),
        API_VERSION,
        option_env!("WORCA_CU_COMMIT").unwrap_or("unknown")
    )
}

/// The OS permission probe. It never prompts.
struct OsProbe;

#[cfg(target_os = "macos")]
fn os_state(p: Permission) -> PermissionState {
    use cu_macos::permissions as perm;
    let mine = perm::Permission::from_id(p.as_str()).expect("the four permissions match by id");
    let id = perm::detect(&perm::MacProbe).get(mine).id();
    PermissionState::ALL.iter().copied().find(|s| s.as_str() == id).unwrap_or(PermissionState::NotDetermined)
}

#[cfg(target_os = "linux")]
fn os_state(p: Permission) -> PermissionState {
    cu_linux_x11::permissions::state(p)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn os_state(_p: Permission) -> PermissionState {
    PermissionState::NotApplicable
}

impl PermissionProbe for OsProbe {
    fn state(&self, p: Permission) -> PermissionState {
        os_state(p)
    }
}

/// The `RuntimeInfo` answer worca validates.
fn info_value(state: &dyn Fn(Permission) -> PermissionState) -> Value {
    let permissions: serde_json::Map<String, Value> = Permission::ALL
        .iter()
        .map(|p| (p.as_str().to_string(), Value::String(state(*p).as_str().to_string())))
        .collect();
    json!({
        "apiVersion": API_VERSION,
        "runtime": {"name": "worca-cu", "version": env!("CARGO_PKG_VERSION"), "language": "rust"},
        "platform": if cfg!(target_os = "macos") { "macos" } else if cfg!(windows) { "windows" } else { "linux" },
        "capabilities": CAPABILITIES.iter().map(|c| c.as_str()).collect::<Vec<_>>(),
        "permissions": permissions,
        "providers": PROVIDERS,
    })
}

#[cfg(target_os = "macos")]
fn request_permission(id: &str) -> Result<String, String> {
    use cu_macos::permissions as perm;
    let p = perm::Permission::from_id(id).ok_or_else(|| format!("unknown permission: {}", id.chars().take(50).collect::<String>()))?;
    Ok(perm::request(&perm::MacProbe, &perm::MacRequester, p).to_json())
}

#[cfg(not(target_os = "macos"))]
fn request_permission(_id: &str) -> Result<String, String> {
    Err("permissions can only be requested on macOS".into())
}

#[cfg(unix)]
fn no_core_dumps() {
    #[repr(C)]
    struct Rlimit {
        cur: u64,
        max: u64,
    }
    extern "C" {
        fn setrlimit(resource: i32, rlp: *const Rlimit) -> i32;
    }
    const RLIMIT_CORE: i32 = 4;
    let zero = Rlimit { cur: 0, max: 0 };
    // SAFETY: setrlimit with a valid struct; a crash never writes memory to disk.
    unsafe {
        setrlimit(RLIMIT_CORE, &zero);
    }
}

#[cfg(not(unix))]
fn no_core_dumps() {}

#[cfg(target_os = "macos")]
fn input() -> Result<Arc<dyn cu_core::seams::Input>, String> {
    cu_macos::input::MacInput::new().map(|i| Arc::new(i) as Arc<dyn cu_core::seams::Input>).map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
fn input() -> Result<Arc<dyn cu_core::seams::Input>, String> {
    let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":99".into());
    cu_linux_x11::input::X11Input::new(&display).map(|i| Arc::new(i) as Arc<dyn cu_core::seams::Input>).map_err(|e| e.to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn input() -> Result<Arc<dyn cu_core::seams::Input>, String> {
    Err("the runtime can only serve on macOS and Linux".into())
}

/// `desktop start|stop`: the sandbox desktop (Linux only).
#[cfg(target_os = "linux")]
fn desktop(args: &[&str]) -> Result<i32, String> {
    use cu_linux_x11::desktop::{parse_args, start, stop, Cmd};
    match parse_args(args)? {
        Cmd::Start(a) => {
            println!("{}", start(&a)?);
            Ok(0)
        }
        Cmd::Stop => stop().map(|()| 0),
    }
}

#[cfg(not(target_os = "linux"))]
fn desktop(_args: &[&str]) -> Result<i32, String> {
    Err("the desktop command exists only on Linux".into())
}

/// AppKit needs the main thread: the server and the sessions run on workers
/// while the main thread runs the application loop.
#[cfg(target_os = "macos")]
fn serve() -> Result<(), String> {
    cu_macos::overlay::run_app(serve_on_worker)
}

#[cfg(not(target_os = "macos"))]
fn serve() -> Result<(), String> {
    serve_on_worker()
}

fn serve_on_worker() -> Result<(), String> {
    no_core_dumps();
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).map_err(|_| "cannot read hello".to_string())?;
    let hello = parse_hello(&line).map_err(|e| e.to_string())?;
    let input = input()?;
    let listener = TcpListener::bind(("127.0.0.1", hello.port)).map_err(|e| format!("bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let factory_input = input.clone();
    let router = Router::new(hello.secret, Arc::new(OsProbe), input.clone())
        .with_info(info_value(&os_state));
    #[cfg(target_os = "macos")]
    let router = {
        let platform = session::MacPlatform::with_input(input);
        router.with_session_factory(Box::new(move |spec, sid| session::build_session(spec, sid, &platform)))
    };
    #[cfg(target_os = "linux")]
    let router = router.with_start_refusal(Box::new(cu_linux_x11::permissions::attended_refusal));
    let router = router
        .with_deadman_factory(Box::new(move |started| {
            let latch = Arc::new(cu_core::latch::ControlLatch::new());
            Arc::new(Deadman::new(latch, factory_input.clone(), started))
        }));

    let mut out = std::io::stdout().lock();
    writeln!(out, "{}", ready_line(port, hello.api_version)).map_err(|e| e.to_string())?;
    out.flush().map_err(|e| e.to_string())?;
    drop(out);

    // worca holds our stdin for the life of the session: when it closes, worca is gone.
    std::thread::spawn(|| {
        let mut sink = [0u8; 256];
        let mut stdin = std::io::stdin().lock();
        while matches!(stdin.read(&mut sink), Ok(n) if n > 0) {}
        std::process::exit(0);
    });

    cu_server::http::serve(listener, Arc::new(router));
    Ok(())
}

/// Runs a command as the agent. `Err` is a message for stderr; the code is 1.
fn run(args: &[&str]) -> Result<i32, String> {
    match args {
        ["version"] => {
            println!("{}", version_json());
            Ok(0)
        }
        ["info", "--json"] => {
            println!("{}", info_value(&os_state));
            Ok(0)
        }
        ["permissions", "request", id] => {
            println!("{}", request_permission(id)?);
            Ok(0)
        }
        ["serve", "--stdio-hello"] => serve().map(|()| 0),
        ["desktop", rest @ ..] => desktop(rest),
        _ => {
            eprintln!("usage: worca-cu serve --stdio-hello | info --json | permissions request <permission> | desktop start|stop | version");
            Ok(2)
        }
    }
}

fn main() {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    let raw: Vec<&str> = raw.iter().map(String::as_str).collect();
    let (args, is_agent) = split_agent_flag(&raw);
    let launch = cfg!(target_os = "macos") && !is_agent && needs_agent(&args);
    let result = if launch {
        match std::env::current_exe() {
            Ok(exe) => run_agent(&exe, &args),
            Err(e) => Err(format!("cannot find the runtime executable: {e}")),
        }
    } else {
        run(&args)
    };
    let code = result.unwrap_or_else(|e| {
        eprintln!("worca-cu: {e}");
        1
    });
    std::process::exit(code);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn info_validates_and_advertises_only_what_is_linked() {
        let v = info_value(&|_| PermissionState::Granted);
        let info = cu_protocol::parse_info(&v).expect("a valid RuntimeInfo");
        // No microphone path is built on any platform.
        assert!(!info.capabilities.contains(&Capability::Voice));
        #[cfg(target_os = "macos")]
        {
            for c in [Capability::Overlay, Capability::PrivateApp, Capability::GeminiLive, Capability::OpenaiRealtime] {
                assert!(info.capabilities.contains(&c), "{c:?}");
            }
            assert!(info.capabilities.contains(&Capability::Judge));
            let ids: Vec<&str> = info.providers.iter().map(|p| p.as_str()).collect();
            assert_eq!(ids, ["gemini-live", "openai-realtime"]);
        }
        #[cfg(target_os = "linux")]
        {
            assert!(!info.capabilities.contains(&Capability::Overlay));
            assert!(info.providers.is_empty());
        }
        #[cfg(target_os = "linux")]
        assert!(info.capabilities.contains(&Capability::Judge));
        #[cfg(target_os = "linux")]
        {
            assert!(!info.capabilities.contains(&Capability::TakeoverMouse));
            assert!(!info.capabilities.contains(&Capability::TakeoverEscape));
        }
    }

    #[test]
    fn info_reports_the_probe_not_a_constant() {
        let v = info_value(&|p| if p == Permission::Accessibility { PermissionState::Granted } else { PermissionState::Denied });
        assert_eq!(v["permissions"]["accessibility"], "granted");
        assert_eq!(v["permissions"]["screen-recording"], "denied");
        assert_eq!(v["permissions"]["microphone"], "denied");
    }
}

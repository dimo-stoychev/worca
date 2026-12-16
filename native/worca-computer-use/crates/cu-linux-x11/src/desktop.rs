//! `worca-cu desktop start|stop`: brings up the sandbox desktop (Xvfb, the
//! session and accessibility buses, openbox, Chromium) and leaves the daemons
//! running in their own sessions.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const RUN_DIR: &str = "/run/worca-cu";
pub const A11Y_BUS: &str = "unix:path=/run/worca-cu/a11y-bus";
const PIDS_FILE: &str = "/run/worca-cu/desktop.pids";
/// The user the runtime runs as, allowed to read Chromium's accessibility tree.
pub const RUNTIME_USER: &str = "worca";
pub const READY_TIMEOUT: Duration = Duration::from_secs(40);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartArgs {
    pub display: String,
    pub size: (u32, u32),
    pub browser: String,
    pub start_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Cmd {
    Start(StartArgs),
    Stop,
}

fn parse_size(s: &str) -> Result<(u32, u32), String> {
    let (w, h) = s.split_once('x').ok_or_else(|| format!("--size {s:?} is not WxH"))?;
    let n = |v: &str| v.parse::<u32>().ok().filter(|n| (1..=8192).contains(n));
    match (n(w), n(h)) {
        (Some(w), Some(h)) => Ok((w, h)),
        _ => Err(format!("--size {s:?} is not WxH")),
    }
}

/// Parses the arguments after `desktop`: `start --display :99 --size WxH --browser chromium
/// [--start-url URL] --json`, or `stop`.
pub fn parse_args(args: &[&str]) -> Result<Cmd, String> {
    match args.split_first() {
        Some((&"stop", rest)) if rest.is_empty() => Ok(Cmd::Stop),
        Some((&"start", rest)) => {
            let mut a = StartArgs { display: ":99".into(), size: (1280, 800), browser: "chromium".into(), start_url: None };
            let mut it = rest.iter();
            while let Some(flag) = it.next() {
                if *flag == "--json" {
                    continue;
                }
                let v = it.next().ok_or_else(|| format!("{flag} needs a value"))?;
                match *flag {
                    "--display" => a.display = v.to_string(),
                    "--size" => a.size = parse_size(v)?,
                    "--browser" => a.browser = v.to_string(),
                    "--start-url" => a.start_url = Some(v.to_string()),
                    other => return Err(format!("unknown flag {other}")),
                }
            }
            let digits = a.display.strip_prefix(':').unwrap_or("");
            if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
                return Err(format!("--display {:?} is not :N", a.display));
            }
            if a.browser != "chromium" {
                return Err(format!("--browser {:?} is not supported; only chromium", a.browser));
            }
            Ok(Cmd::Start(a))
        }
        _ => Err("usage: worca-cu desktop start --display :99 --size WxH --browser chromium [--start-url URL] --json | stop".into()),
    }
}

pub fn xvfb_args(a: &StartArgs) -> Vec<String> {
    vec![
        a.display.clone(),
        "-screen".into(),
        "0".into(),
        format!("{}x{}x24", a.size.0, a.size.1),
        "-nolisten".into(),
        "tcp".into(),
        "-ac".into(),
    ]
}

/// Config for the accessibility bus: only the bus owner (`owner_uid`, the user
/// that runs Chromium) and the runtime user may connect. The connection-level
/// `<allow user>` rules are read only in the `default` context, so they sit there; the
/// socket itself is 0666 and this policy is the gate.
pub fn a11y_bus_conf(socket: &str, owner_uid: u32) -> String {
    format!(
        "<!DOCTYPE busconfig PUBLIC \"-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN\"\n \"http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd\">\n\
<busconfig>\n  <type>session</type>\n  <listen>unix:path={socket}</listen>\n  <auth>EXTERNAL</auth>\n\
  <policy context=\"default\">\n    <deny user=\"*\"/>\n    <allow user=\"{owner_uid}\"/>\n    <allow user=\"{RUNTIME_USER}\"/>\n    <allow send_destination=\"*\"/>\n    <allow receive_sender=\"*\"/>\n    <allow own=\"*\"/>\n  </policy>\n\
</busconfig>\n"
    )
}

/// Chromium's command line. `proxy` is `$HTTPS_PROXY`; loopback stays direct.
pub fn chromium_args(profile: &str, proxy: Option<&str>, start_url: Option<&str>) -> Vec<String> {
    let mut v: Vec<String> = [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--force-renderer-accessibility",
        "--no-first-run",
        "--password-store=basic",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    v.push(format!("--user-data-dir={profile}"));
    if let Some(p) = proxy.filter(|p| !p.is_empty()) {
        v.push(format!("--proxy-server={p}"));
        v.push("--proxy-bypass-list=<-loopback>".into());
    }
    v.push("--start-maximized".into());
    v.push(start_url.unwrap_or("about:blank").to_string());
    v
}

/// The `desktop-ready` line.
pub fn ready_json(display: &str, a11y_bus: &str) -> String {
    serde_json::json!({"t": "desktop-ready", "display": display, "a11yBus": a11y_bus}).to_string()
}

fn rand_suffix() -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{:x}{:x}", n, std::process::id())
}

extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
    fn geteuid() -> u32;
}

fn daemon(cmd: &str, args: &[String], envs: &[(&str, &str)]) -> Result<u32, String> {
    let mut c = Command::new(cmd);
    c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).process_group(0);
    for (k, v) in envs {
        c.env(k, v);
    }
    c.spawn().map(|ch| ch.id()).map_err(|e| format!("cannot start {cmd}: {e}"))
}

fn session_bus() -> Result<String, String> {
    let out = Command::new("dbus-daemon")
        .args(["--session", "--fork", "--print-address"])
        .output()
        .map_err(|e| format!("cannot start dbus-daemon: {e}"))?;
    let addr = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if out.status.success() && !addr.is_empty() {
        Ok(addr)
    } else {
        Err("dbus-daemon gave no session bus address".into())
    }
}

fn display_up(display: &str) -> bool {
    Command::new("xdpyinfo")
        .args(["-display", display])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn wait_for(deadline: Instant, what: &str, f: &dyn Fn() -> bool) -> Result<(), String> {
    while !f() {
        if Instant::now() >= deadline {
            return Err(format!("the desktop was not ready in {}s: {what}", READY_TIMEOUT.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Ok(())
}

/// Starts the desktop and returns the `desktop-ready` line.
pub fn start(a: &StartArgs) -> Result<String, String> {
    fs::create_dir_all(RUN_DIR).map_err(|e| format!("cannot create {RUN_DIR}: {e}"))?;
    fs::set_permissions(RUN_DIR, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    let mut pids: Vec<u32> = Vec::new();

    pids.push(daemon("Xvfb", &xvfb_args(a), &[])?);

    let conf = format!("{RUN_DIR}/a11y-bus.conf");
    let sock = A11Y_BUS.trim_start_matches("unix:path=");
    let _ = fs::remove_file(sock);
    // SAFETY: geteuid has no preconditions.
    let owner = unsafe { geteuid() };
    fs::write(&conf, a11y_bus_conf(sock, owner)).map_err(|e| e.to_string())?;
    pids.push(daemon("dbus-daemon", &["--nofork".into(), format!("--config-file={conf}")], &[])?);
    wait_for(Instant::now() + READY_TIMEOUT, "the accessibility bus socket", &|| std::path::Path::new(sock).exists())?;
    fs::set_permissions(sock, fs::Permissions::from_mode(0o666)).map_err(|e| format!("cannot open {sock}: {e}"))?;
    pids.push(daemon(
        "/usr/libexec/at-spi2-registryd",
        &["--use-gnome-session".into()],
        &[("DBUS_SESSION_BUS_ADDRESS", A11Y_BUS), ("AT_SPI_BUS_ADDRESS", A11Y_BUS)],
    )?);
    let bus = session_bus()?;
    pids.push(daemon("at-spi-bus-launcher", &["--launch-immediately".into()], &[("DBUS_SESSION_BUS_ADDRESS", &bus)])?);

    let env = [("DISPLAY", a.display.as_str()), ("DBUS_SESSION_BUS_ADDRESS", bus.as_str()), ("AT_SPI_BUS_ADDRESS", A11Y_BUS)];
    let deadline = Instant::now() + READY_TIMEOUT;
    wait_for(deadline, "Xvfb", &|| display_up(&a.display))?;
    pids.push(daemon("openbox", &[], &env)?);
    let profile = format!("/tmp/cu-profile-{}", rand_suffix());
    let proxy = std::env::var("HTTPS_PROXY").ok();
    pids.push(daemon("chromium", &chromium_args(&profile, proxy.as_deref(), a.start_url.as_deref()), &env)?);
    let _ = fs::write(PIDS_FILE, pids.iter().map(u32::to_string).collect::<Vec<_>>().join("\n"));

    #[cfg(target_os = "linux")]
    {
        wait_for(deadline, "a Chromium window", &|| crate::windows::mapped_window_with_class(&a.display, "chromium"))?;
        wait_for(deadline, "the accessibility root", &|| crate::ax::root_reachable(A11Y_BUS))?;
    }
    Ok(ready_json(&a.display, A11Y_BUS))
}

/// Kills the desktop's daemons. Missing pids are fine.
pub fn stop() -> Result<(), String> {
    let text = fs::read_to_string(PIDS_FILE).unwrap_or_default();
    for pid in text.lines().filter_map(|l| l.trim().parse::<i32>().ok()).filter(|p| *p > 1) {
        // SAFETY: SIGTERM to a process group this tool recorded when it started it.
        unsafe {
            kill(-pid, 15);
            kill(pid, 15);
        }
    }
    let _ = fs::remove_file(PIDS_FILE);
    let _ = fs::remove_file(A11Y_BUS.trim_start_matches("unix:path="));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_start_and_stop() {
        let c = parse_args(&["start", "--display", ":99", "--size", "1280x800", "--browser", "chromium", "--start-url", "http://x/", "--json"]).unwrap();
        assert_eq!(
            c,
            Cmd::Start(StartArgs { display: ":99".into(), size: (1280, 800), browser: "chromium".into(), start_url: Some("http://x/".into()) })
        );
        assert_eq!(parse_args(&["stop"]).unwrap(), Cmd::Stop);
    }

    #[test]
    fn rejects_bad_arguments() {
        assert!(parse_args(&[]).is_err());
        assert!(parse_args(&["start", "--size", "big"]).is_err());
        assert!(parse_args(&["start", "--display", "99"]).is_err());
        assert!(parse_args(&["start", "--browser", "firefox"]).is_err());
        assert!(parse_args(&["start", "--wat", "1"]).is_err());
        assert!(parse_args(&["start", "--size"]).is_err());
    }

    #[test]
    fn xvfb_is_tcp_free_at_the_given_size() {
        let Cmd::Start(a) = parse_args(&["start"]).unwrap() else { panic!() };
        assert_eq!(xvfb_args(&a), [":99", "-screen", "0", "1280x800x24", "-nolisten", "tcp", "-ac"]);
    }

    #[test]
    fn chromium_proxy_only_when_set_and_loopback_bypassed() {
        let plain = chromium_args("/tmp/p", None, None);
        assert!(!plain.iter().any(|a| a.starts_with("--proxy-server")));
        assert_eq!(plain.last().unwrap(), "about:blank");
        let proxied = chromium_args("/tmp/p", Some("http://px:3128"), Some("http://t/"));
        assert!(proxied.contains(&"--proxy-server=http://px:3128".to_string()));
        assert!(proxied.contains(&"--proxy-bypass-list=<-loopback>".to_string()));
        assert_eq!(proxied.last().unwrap(), "http://t/");
        for must in ["--no-sandbox", "--force-renderer-accessibility", "--user-data-dir=/tmp/p", "--start-maximized"] {
            assert!(proxied.contains(&must.to_string()), "{must}");
        }
    }

    #[test]
    fn bus_conf_admits_only_owner_and_runtime_user() {
        let c = a11y_bus_conf("/run/worca-cu/a11y-bus", 1000);
        assert!(c.contains("unix:path=/run/worca-cu/a11y-bus"));
        assert!(c.contains(r#"<deny user="*"/>"#));
        assert!(c.contains(r#"<allow user="1000"/>"#));
        let default_policy = &c[c.find(r#"<policy context="default">"#).unwrap()..];
        assert!(default_policy[..default_policy.find("</policy>").unwrap()].contains(r#"<allow user="worca"/>"#));
        assert!(!c.contains(r#"<policy user="#));
        assert!(c.contains("<auth>EXTERNAL</auth>"));
    }

    #[test]
    fn ready_line_shape() {
        let v: serde_json::Value = serde_json::from_str(&ready_json(":99", A11Y_BUS)).unwrap();
        assert_eq!(v["t"], "desktop-ready");
        assert_eq!(v["display"], ":99");
        assert_eq!(v["a11yBus"], A11Y_BUS);
    }
}

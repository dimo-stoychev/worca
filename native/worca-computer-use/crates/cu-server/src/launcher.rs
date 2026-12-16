//! The launcher half of the launcher/agent split.
//!
//! macOS charges a permission to the "responsible" process, which for a child of
//! node is node (or the terminal). The launcher therefore starts the agent, which
//! is this same executable with `--agent`, with responsibility disclaimed, so
//! TCC grants attach to `worca-cu`. If the system has no disclaim call, the
//! agent is started through LaunchServices (`open -n`) instead.

use std::path::{Path, PathBuf};

/// Marks the process that does the work. Without it, a command is a launcher.
pub const AGENT_FLAG: &str = "--agent";

/// True for the commands that read or request permissions, or serve: the ones
/// whose TCC attribution matters.
pub fn needs_agent(args: &[&str]) -> bool {
    matches!(args.first(), Some(&"serve") | Some(&"info") | Some(&"permissions"))
}

/// The args without the agent flag, and whether it was there.
pub fn split_agent_flag<'a>(args: &[&'a str]) -> (Vec<&'a str>, bool) {
    let agent = args.contains(&AGENT_FLAG);
    (args.iter().copied().filter(|a| *a != AGENT_FLAG).collect(), agent)
}

/// The `.app` folder an executable sits in, if any.
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|p| p.extension().map_or(false, |e| e == "app"))
        .map(Path::to_path_buf)
}

#[derive(Debug, PartialEq, Eq)]
pub enum LaunchError {
    /// `responsibility_spawnattrs_setdisclaim` is not in this system.
    NoDisclaim,
    /// The spawn itself failed, with this errno.
    Spawn(i32),
}

/// Starts the agent and returns its exit code. Tries the disclaim spawn first.
#[cfg(target_os = "macos")]
pub fn run_agent(exe: &Path, args: &[&str]) -> Result<i32, String> {
    match mac::spawn_disclaimed(exe, args) {
        Ok(code) => Ok(code),
        Err(LaunchError::NoDisclaim) => mac::run_via_launch_services(exe, args),
        Err(LaunchError::Spawn(e)) => Err(format!("cannot start the agent (errno {e})")),
    }
}

#[cfg(not(target_os = "macos"))]
pub fn run_agent(_exe: &Path, _args: &[&str]) -> Result<i32, String> {
    Err("the launcher only exists on macOS".into())
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{bundle_of, LaunchError, AGENT_FLAG};
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::io::{Read, Write};
    use std::path::Path;
    use std::sync::atomic::{AtomicI32, Ordering};

    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
        fn posix_spawnattr_init(attr: *mut *mut c_void) -> c_int;
        fn posix_spawnattr_destroy(attr: *mut *mut c_void) -> c_int;
        fn posix_spawn(
            pid: *mut c_int,
            path: *const c_char,
            file_actions: *const *mut c_void,
            attr: *const *mut c_void,
            argv: *const *mut c_char,
            envp: *const *mut c_char,
        ) -> c_int;
        fn waitpid(pid: c_int, status: *mut c_int, options: c_int) -> c_int;
        fn kill(pid: c_int, sig: c_int) -> c_int;
        fn signal(sig: c_int, handler: usize) -> usize;
        fn mkfifo(path: *const c_char, mode: u16) -> c_int;
        fn _NSGetEnviron() -> *mut *const *mut c_char;
    }

    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;
    const SIGHUP: c_int = 1;
    const SIGTERM: c_int = 15;
    const EINTR: i32 = 4;

    static AGENT_PID: AtomicI32 = AtomicI32::new(0);

    extern "C" fn forward_term(sig: c_int) {
        let pid = AGENT_PID.load(Ordering::SeqCst);
        if pid > 0 {
            // SAFETY: kill is async-signal-safe.
            unsafe { kill(pid, sig) };
        }
    }

    fn exit_code(status: c_int) -> i32 {
        if status & 0x7f == 0 {
            (status >> 8) & 0xff
        } else {
            128 + (status & 0x7f)
        }
    }

    /// Spawn `exe args --agent` with responsibility disclaimed and wait for it.
    /// The agent inherits stdin, stdout and stderr, so the hello and the ready
    /// line pass straight through.
    pub fn spawn_disclaimed(exe: &Path, args: &[&str]) -> Result<i32, LaunchError> {
        let name = CString::new("responsibility_spawnattrs_setdisclaim").map_err(|_| LaunchError::NoDisclaim)?;
        // SAFETY: dlsym with RTLD_DEFAULT and a valid C string.
        let sym = unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) };
        if sym.is_null() {
            return Err(LaunchError::NoDisclaim);
        }
        // SAFETY: the symbol has the signature `int f(posix_spawnattr_t *, int)`.
        let setdisclaim: extern "C" fn(*mut *mut c_void, c_int) -> c_int = unsafe { std::mem::transmute(sym) };

        let path = CString::new(exe.as_os_str().as_encoded_bytes()).map_err(|_| LaunchError::Spawn(22))?;
        let mut argv_owned: Vec<CString> = vec![path.clone()];
        for a in args.iter().copied().chain(std::iter::once(AGENT_FLAG)) {
            argv_owned.push(CString::new(a).map_err(|_| LaunchError::Spawn(22))?);
        }
        let mut argv: Vec<*mut c_char> = argv_owned.iter().map(|c| c.as_ptr() as *mut c_char).collect();
        argv.push(std::ptr::null_mut());

        let mut attr: *mut c_void = std::ptr::null_mut();
        // SAFETY: attr is initialised before use and destroyed after.
        unsafe {
            let rc = posix_spawnattr_init(&mut attr);
            if rc != 0 {
                return Err(LaunchError::Spawn(rc));
            }
            let rc = setdisclaim(&mut attr, 1);
            if rc != 0 {
                posix_spawnattr_destroy(&mut attr);
                return Err(LaunchError::Spawn(rc));
            }
            let mut pid: c_int = 0;
            let rc = posix_spawn(&mut pid, path.as_ptr(), std::ptr::null(), &attr, argv.as_ptr(), *_NSGetEnviron());
            posix_spawnattr_destroy(&mut attr);
            if rc != 0 {
                return Err(LaunchError::Spawn(rc));
            }
            AGENT_PID.store(pid, Ordering::SeqCst);
            signal(SIGTERM, forward_term as usize);
            signal(SIGHUP, forward_term as usize);
            loop {
                let mut status: c_int = 0;
                let r = waitpid(pid, &mut status, 0);
                if r == pid {
                    return Ok(exit_code(status));
                }
                if r < 0 && std::io::Error::last_os_error().raw_os_error() != Some(EINTR) {
                    return Err(LaunchError::Spawn(std::io::Error::last_os_error().raw_os_error().unwrap_or(5)));
                }
            }
        }
    }

    /// The fallback: `open -n -W -a <bundle>` starts the agent as its own
    /// LaunchServices app. Its stdio is three FIFOs this launcher pumps.
    pub fn run_via_launch_services(exe: &Path, args: &[&str]) -> Result<i32, String> {
        let bundle = bundle_of(exe).ok_or("the runtime is not inside an app bundle, so it cannot be launched through LaunchServices")?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("worca-cu-{}-{nanos}", std::process::id()));
        std::fs::create_dir(&dir).map_err(|e| format!("cannot make the pipe folder: {e}"))?;
        std::fs::set_permissions(&dir, std::os::unix::fs::PermissionsExt::from_mode(0o700)).map_err(|e| e.to_string())?;
        let result = pump(&bundle, &dir, args);
        let _ = std::fs::remove_dir_all(&dir);
        result
    }

    fn pump(bundle: &Path, dir: &Path, args: &[&str]) -> Result<i32, String> {
        let names = ["in", "out", "err"];
        for n in names {
            let p = CString::new(dir.join(n).as_os_str().as_encoded_bytes()).map_err(|e| e.to_string())?;
            // SAFETY: mkfifo with a valid C string.
            if unsafe { mkfifo(p.as_ptr(), 0o600) } != 0 {
                return Err(format!("mkfifo failed: {}", std::io::Error::last_os_error()));
            }
        }
        let fifo = |n: &str| dir.join(n);
        // stdin -> agent stdin
        let in_path = fifo("in");
        std::thread::spawn(move || {
            if let Ok(mut w) = std::fs::OpenOptions::new().write(true).open(in_path) {
                let mut buf = [0u8; 4096];
                let mut stdin = std::io::stdin().lock();
                while let Ok(n) = stdin.read(&mut buf) {
                    if n == 0 || w.write_all(&buf[..n]).and_then(|_| w.flush()).is_err() {
                        break;
                    }
                }
            }
        });
        // agent stdout / stderr -> ours
        for (n, to_err) in [("out", false), ("err", true)] {
            let p = fifo(n);
            std::thread::spawn(move || {
                if let Ok(mut r) = std::fs::File::open(p) {
                    let mut buf = [0u8; 4096];
                    while let Ok(k) = r.read(&mut buf) {
                        if k == 0 {
                            break;
                        }
                        let _ = if to_err {
                            std::io::stderr().write_all(&buf[..k])
                        } else {
                            let mut o = std::io::stdout().lock();
                            o.write_all(&buf[..k]).and_then(|_| o.flush())
                        };
                    }
                }
            });
        }
        let mut cmd = std::process::Command::new("/usr/bin/open");
        cmd.args(["-n", "-g", "-W", "-a"])
            .arg(bundle)
            .arg("--stdin")
            .arg(fifo("in"))
            .arg("--stdout")
            .arg(fifo("out"))
            .arg("--stderr")
            .arg(fifo("err"))
            .arg("--args")
            .args(args)
            .arg(AGENT_FLAG)
            .stdin(std::process::Stdio::null());
        let status = cmd.status().map_err(|e| format!("cannot run open: {e}"))?;
        Ok(status.code().unwrap_or(1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_is_found_from_the_inner_binary() {
        let exe = Path::new("/x/WorcaComputerUse.app/Contents/MacOS/worca-cu");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/x/WorcaComputerUse.app")));
        assert_eq!(bundle_of(Path::new("/x/bin/worca-cu")), None);
    }

    #[test]
    fn only_permission_commands_need_an_agent() {
        assert!(needs_agent(&["serve", "--stdio-hello"]));
        assert!(needs_agent(&["info", "--json"]));
        assert!(needs_agent(&["permissions", "request", "accessibility"]));
        assert!(!needs_agent(&["version"]));
    }

    #[test]
    fn the_agent_flag_is_split_off() {
        assert_eq!(split_agent_flag(&["info", "--json", "--agent"]), (vec!["info", "--json"], true));
        assert_eq!(split_agent_flag(&["info", "--json"]), (vec!["info", "--json"], false));
    }
}

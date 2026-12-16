//! The stdin hello, the ready line, and the macOS launch rule (the launcher
//! starts the agent with responsibility disclaimed, so TCC grants attach to
//! `org.worca.computer-use`).

use serde_json::Value;
use std::fmt;

/// Shortest accepted secret, in bytes.
pub const CU_SECRET_MIN: usize = 32;
/// API versions this runtime speaks.
pub const SUPPORTED_API_VERSIONS: &[u64] = &[1];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hello {
    pub api_version: u64,
    pub secret: String,
    pub bind: String,
    pub port: u16,
}

/// Errors never carry the secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HelloError {
    Malformed,
    ShortSecret,
    BadBind,
    NoCommonVersion,
}

impl fmt::Display for HelloError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            HelloError::Malformed => "hello is not valid",
            HelloError::ShortSecret => "secret is shorter than the minimum",
            HelloError::BadBind => "bind must be 127.0.0.1",
            HelloError::NoCommonVersion => "no common api version",
        })
    }
}

impl std::error::Error for HelloError {}

pub fn parse_hello(line: &str) -> Result<Hello, HelloError> {
    let v: Value = serde_json::from_str(line.trim()).map_err(|_| HelloError::Malformed)?;
    let secret = v.get("secret").and_then(Value::as_str).ok_or(HelloError::Malformed)?;
    let bind = v.get("bind").and_then(Value::as_str).ok_or(HelloError::Malformed)?;
    let port = v.get("port").and_then(Value::as_u64).ok_or(HelloError::Malformed)?;
    let versions = v.get("apiVersions").and_then(Value::as_array).ok_or(HelloError::Malformed)?;
    if port > u16::MAX as u64 {
        return Err(HelloError::Malformed);
    }
    if secret.len() < CU_SECRET_MIN {
        return Err(HelloError::ShortSecret);
    }
    if bind != "127.0.0.1" {
        return Err(HelloError::BadBind);
    }
    let api_version = versions
        .iter()
        .filter_map(Value::as_u64)
        .filter(|n| SUPPORTED_API_VERSIONS.contains(n))
        .max()
        .ok_or(HelloError::NoCommonVersion)?;
    Ok(Hello { api_version, secret: secret.to_string(), bind: bind.to_string(), port: port as u16 })
}

pub fn ready_line(port: u16, api_version: u64) -> String {
    format!(r#"{{"t":"ready","port":{port},"apiVersion":{api_version}}}"#)
}

/// True when the secret appears in no argv entry and no env value.
pub fn carries_no_secret(secret: &str, args: &[String], env: &[(String, String)]) -> bool {
    !args.iter().any(|a| a.contains(secret))
        && !env.iter().any(|(k, v)| k.contains(secret) || v.contains(secret))
}

/// The pid macOS charges permissions to for `pid`, looked up dynamically so a
/// missing symbol is an `None` and the launcher can use the `open -n` fallback.
#[cfg(target_os = "macos")]
pub fn responsible_pid(pid: i32) -> Option<i32> {
    use std::ffi::{c_char, c_int, c_void, CString};
    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;
    let name = CString::new("responsibility_get_pid_responsible_for_pid").ok()?;
    // SAFETY: dlsym with RTLD_DEFAULT and a valid C string.
    let sym = unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) };
    if sym.is_null() {
        return None;
    }
    // SAFETY: the symbol has the signature `pid_t f(pid_t)`.
    let f: extern "C" fn(c_int) -> c_int = unsafe { std::mem::transmute(sym) };
    Some(f(pid))
}

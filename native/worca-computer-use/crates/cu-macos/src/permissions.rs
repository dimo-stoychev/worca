//! The four macOS permissions: detection (no prompt), the request flow, and
//! the 412 `missing` set per session mode.

use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Permission {
    ScreenRecording,
    Accessibility,
    InputMonitoring,
    Microphone,
}

pub const ALL_PERMISSIONS: [Permission; 4] = [
    Permission::ScreenRecording,
    Permission::Accessibility,
    Permission::InputMonitoring,
    Permission::Microphone,
];

impl Permission {
    pub fn id(self) -> &'static str {
        match self {
            Permission::ScreenRecording => "screen-recording",
            Permission::Accessibility => "accessibility",
            Permission::InputMonitoring => "input-monitoring",
            Permission::Microphone => "microphone",
        }
    }

    pub fn from_id(id: &str) -> Option<Permission> {
        ALL_PERMISSIONS.into_iter().find(|p| p.id() == id)
    }

    pub fn settings_url(self) -> &'static str {
        match self {
            Permission::ScreenRecording => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            Permission::Accessibility => "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
            Permission::InputMonitoring => "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
            Permission::Microphone => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        }
    }
}

/// `not-applicable` is never produced on macOS, so it has no variant.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Granted,
    Denied,
    NotDetermined,
}

impl State {
    pub fn id(self) -> &'static str {
        match self {
            State::Granted => "granted",
            State::Denied => "denied",
            State::NotDetermined => "not-determined",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Attended,
    Unattended,
}

/// What a probe reads from the OS.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Raw {
    /// A preflight that only returns a boolean.
    Bool(bool),
    /// `AVAuthorizationStatus` raw value.
    AvStatus(i64),
}

pub fn map_state(_p: Permission, raw: Raw) -> State {
    match raw {
        Raw::Bool(true) => State::Granted,
        Raw::Bool(false) => State::NotDetermined,
        Raw::AvStatus(3) => State::Granted,
        // restricted (1) and denied (2)
        Raw::AvStatus(1) | Raw::AvStatus(2) => State::Denied,
        Raw::AvStatus(_) => State::NotDetermined,
    }
}

pub trait Probe {
    fn raw(&self, p: Permission) -> Raw;
}

pub trait Requester {
    /// Call the OS request API (this is what lists the app in System Settings).
    fn request(&self, p: Permission);
    fn open(&self, url: &str);
    fn wait(&self, d: Duration);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Permissions {
    states: [State; 4],
}

impl Permissions {
    pub fn get(&self, p: Permission) -> State {
        self.states[index(p)]
    }

    /// The `RuntimeInfo.permissions` object, keys in `PERMISSIONS` order.
    pub fn to_json(&self) -> String {
        let body: Vec<String> = ALL_PERMISSIONS
            .iter()
            .map(|p| format!("\"{}\":\"{}\"", p.id(), self.get(*p).id()))
            .collect();
        format!("{{{}}}", body.join(","))
    }
}

fn index(p: Permission) -> usize {
    ALL_PERMISSIONS.iter().position(|q| *q == p).unwrap()
}

pub fn detect(probe: &dyn Probe) -> Permissions {
    let mut states = [State::NotDetermined; 4];
    for p in ALL_PERMISSIONS {
        states[index(p)] = map_state(p, probe.raw(p));
    }
    Permissions { states }
}

/// Permissions a session needs. Unattended never needs Input Monitoring
/// (no Esc-twice takeover); voice adds the microphone.
pub fn required(mode: Mode, voice: bool) -> Vec<Permission> {
    let mut v = vec![Permission::ScreenRecording, Permission::Accessibility];
    if mode == Mode::Attended {
        v.push(Permission::InputMonitoring);
    }
    if voice {
        v.push(Permission::Microphone);
    }
    v
}

/// The `missing` list of a 412: required permissions that are not granted.
pub fn missing(perms: &Permissions, mode: Mode, voice: bool) -> Vec<Permission> {
    required(mode, voice)
        .into_iter()
        .filter(|p| perms.get(*p) != State::Granted)
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RequestOutcome {
    pub permission: Permission,
    pub state: State,
    pub opened_settings: bool,
    pub restart_needed: bool,
}

impl RequestOutcome {
    pub fn to_json(&self) -> String {
        format!(
            "{{\"permission\":\"{}\",\"state\":\"{}\",\"openedSettings\":{},\"restartNeeded\":{}}}",
            self.permission.id(),
            self.state.id(),
            self.opened_settings,
            self.restart_needed
        )
    }
}

/// `permissions request <p>`: ask first, re-check 1 s later, and open the
/// Settings pane only if still not granted.
pub fn request(probe: &dyn Probe, req: &dyn Requester, p: Permission) -> RequestOutcome {
    req.request(p);
    req.wait(Duration::from_secs(1));
    let mut state = map_state(p, probe.raw(p));
    let mut opened = false;
    if state != State::Granted {
        req.open(p.settings_url());
        opened = true;
        state = map_state(p, probe.raw(p));
    }
    RequestOutcome {
        permission: p,
        state,
        opened_settings: opened,
        // A screen-recording grant takes effect only after the agent restarts.
        restart_needed: p == Permission::ScreenRecording,
    }
}

#[cfg(target_os = "macos")]
pub use mac::{MacProbe, MacRequester};

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::{c_char, c_void, CString};
    use std::process::Command;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
        fn CGPreflightListenEventAccess() -> bool;
        fn CGRequestListenEventAccess() -> bool;
    }
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
        static kAXTrustedCheckOptionPrompt: *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: *const c_void;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        fn CFDictionaryCreate(
            alloc: *const c_void,
            keys: *const *const c_void,
            values: *const *const c_void,
            n: isize,
            kcb: *const c_void,
            vcb: *const c_void,
        ) -> *const c_void;
        fn CFRelease(o: *const c_void);
    }
    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {}
    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    /// `[NSString stringWithUTF8String:"audio"]` is the AVMediaTypeAudio value ("soun").
    unsafe fn ns_string(s: &str) -> *mut c_void {
        let c = CString::new(s).unwrap();
        let cls = objc_getClass(c"NSString".as_ptr());
        let f: extern "C" fn(*mut c_void, *mut c_void, *const c_char) -> *mut c_void =
            std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
        f(cls, sel_registerName(c"stringWithUTF8String:".as_ptr()), c.as_ptr())
    }

    fn mic_status() -> i64 {
        unsafe {
            let cls = objc_getClass(c"AVCaptureDevice".as_ptr());
            if cls.is_null() {
                return 0;
            }
            let f: extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> i64 =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            f(cls, sel_registerName(c"authorizationStatusForMediaType:".as_ptr()), ns_string("soun"))
        }
    }

    fn mic_request() {
        // The completion handler is a block; a global no-op block keeps this
        // FFI-free of block machinery by using `tccutil`-independent polling:
        // the status is re-read by `request` after the 1 s wait.
        unsafe {
            #[repr(C)]
            struct Block {
                isa: *const c_void,
                flags: i32,
                reserved: i32,
                invoke: extern "C" fn(*mut Block, bool),
                descriptor: *const Desc,
            }
            #[repr(C)]
            struct Desc {
                reserved: u64,
                size: u64,
            }
            extern "C" fn noop(_: *mut Block, _: bool) {}
            #[link(name = "System")]
            extern "C" {
                static _NSConcreteGlobalBlock: *const c_void;
            }
            static DESC: Desc = Desc { reserved: 0, size: std::mem::size_of::<Block>() as u64 };
            // A global block lives for the whole process: Block_copy leaves it
            // alone, so AVFoundation may call it after this frame is gone.
            static mut BLOCK: Block = Block {
                isa: std::ptr::null(),
                flags: 1 << 28, // BLOCK_IS_GLOBAL
                reserved: 0,
                invoke: noop,
                descriptor: &DESC,
            };
            let block = &raw mut BLOCK;
            (*block).isa = &raw const _NSConcreteGlobalBlock as *const c_void;
            let cls = objc_getClass(c"AVCaptureDevice".as_ptr());
            if cls.is_null() {
                return;
            }
            let f: extern "C" fn(*mut c_void, *mut c_void, *mut c_void, *mut Block) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            f(cls, sel_registerName(c"requestAccessForMediaType:completionHandler:".as_ptr()), ns_string("soun"), block);
        }
    }

    pub struct MacProbe;
    impl Probe for MacProbe {
        fn raw(&self, p: Permission) -> Raw {
            unsafe {
                match p {
                    Permission::ScreenRecording => Raw::Bool(CGPreflightScreenCaptureAccess()),
                    Permission::Accessibility => Raw::Bool(AXIsProcessTrusted()),
                    Permission::InputMonitoring => Raw::Bool(CGPreflightListenEventAccess()),
                    Permission::Microphone => Raw::AvStatus(mic_status()),
                }
            }
        }
    }

    pub struct MacRequester;
    impl Requester for MacRequester {
        fn request(&self, p: Permission) {
            unsafe {
                match p {
                    Permission::ScreenRecording => {
                        CGRequestScreenCaptureAccess();
                    }
                    Permission::Accessibility => {
                        let keys = [kAXTrustedCheckOptionPrompt];
                        let vals = [kCFBooleanTrue];
                        let d = CFDictionaryCreate(
                            std::ptr::null(),
                            keys.as_ptr(),
                            vals.as_ptr(),
                            1,
                            &raw const kCFTypeDictionaryKeyCallBacks as *const c_void,
                            &raw const kCFTypeDictionaryValueCallBacks as *const c_void,
                        );
                        AXIsProcessTrustedWithOptions(d);
                        CFRelease(d);
                    }
                    Permission::InputMonitoring => {
                        CGRequestListenEventAccess();
                    }
                    Permission::Microphone => mic_request(),
                }
            }
        }
        fn open(&self, url: &str) {
            let _ = Command::new("/usr/bin/open").arg(url).status();
        }
        fn wait(&self, d: Duration) {
            std::thread::sleep(d);
        }
    }
}

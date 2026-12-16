//! Pure helpers for window identity: WM_CLASS parsing, the installed-apps list
//! and the app-open policy.

use cu_core::seams::CuError;
use cu_protocol::{AppRef, ErrorKind};
use serde_json::Value;
use std::collections::BTreeMap;

/// Where the sandbox image lists the apps `open-app` may start.
pub const APPS_JSON: &str = "/opt/worca-cu/apps.json";

/// The class half of a WM_CLASS property (`instance\0class\0`), lowercased.
pub fn wm_class(raw: &[u8]) -> Option<String> {
    let mut parts = raw.split(|b| *b == 0).filter(|p| !p.is_empty());
    let _instance = parts.next()?;
    let class = parts.next()?;
    let s = String::from_utf8_lossy(class).to_lowercase();
    (!s.is_empty()).then_some(s)
}

/// An `AppRef` from a WM_CLASS value: `id` is the class, `name` its display form.
pub fn app_ref(raw: &[u8]) -> AppRef {
    match wm_class(raw) {
        Some(c) => AppRef { name: c.clone(), id: c },
        None => AppRef { id: String::new(), name: String::new() },
    }
}

/// The apps map (`{"chromium":"/usr/bin/chromium"}`); anything else is an empty map.
pub fn parse_apps(text: &str) -> BTreeMap<String, String> {
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(m)) => m
            .into_iter()
            .filter_map(|(k, v)| v.as_str().map(|p| (k.to_lowercase(), p.to_string())))
            .collect(),
        _ => BTreeMap::new(),
    }
}

/// The executable for `app`, or the `input` error the wire contract names.
pub fn resolve_app(apps: &BTreeMap<String, String>, app: &str) -> Result<String, CuError> {
    apps.get(&app.to_lowercase())
        .cloned()
        .ok_or_else(|| CuError::new(ErrorKind::Input, format!("{app} is not installed in the sandbox.")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn class_is_the_second_nul_part() {
        assert_eq!(wm_class(b"chromium\0Chromium\0").as_deref(), Some("chromium"));
        assert_eq!(wm_class(b"Navigator\0Firefox\0").as_deref(), Some("firefox"));
        assert_eq!(wm_class(b"only\0"), None);
        assert_eq!(wm_class(b""), None);
    }

    #[test]
    fn app_ref_matches_on_class() {
        let a = app_ref(b"chromium\0Chromium\0");
        assert_eq!((a.id.as_str(), a.name.as_str()), ("chromium", "chromium"));
        assert_eq!(app_ref(b"").id, "");
    }

    #[test]
    fn only_listed_apps_open() {
        let apps = parse_apps(r#"{"chromium":"/usr/bin/chromium"}"#);
        assert_eq!(resolve_app(&apps, "chromium").unwrap(), "/usr/bin/chromium");
        let e = resolve_app(&apps, "gimp").unwrap_err();
        assert_eq!(e.kind, ErrorKind::Input);
        assert_eq!(e.message, "gimp is not installed in the sandbox.");
        assert!(parse_apps("not json").is_empty());
        assert!(parse_apps(r#"{"x":3}"#).is_empty());
    }
}

#[cfg(target_os = "linux")]
pub use x11::*;

/// EWMH window queries over an X connection.
#[cfg(target_os = "linux")]
mod x11 {
    use super::*;
    use cu_core::geometry::Rect;
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{AtomEnum, ConnectionExt, MapState, Window};
    use x11rb::rust_connection::RustConnection;

    pub fn connect(display: &str) -> Result<(RustConnection, usize), CuError> {
        RustConnection::connect(Some(display)).map_err(|e| CuError::new(ErrorKind::Capture, format!("cannot open display {display}: {e}")))
    }

    fn atom(conn: &RustConnection, name: &str) -> Option<u32> {
        Some(conn.intern_atom(false, name.as_bytes()).ok()?.reply().ok()?.atom)
    }

    fn prop32(conn: &RustConnection, win: Window, name: &str, ty: impl Into<u32>) -> Vec<u32> {
        let Some(a) = atom(conn, name) else { return vec![] };
        conn.get_property(false, win, a, ty, 0, 4096)
            .ok()
            .and_then(|c| c.reply().ok())
            .and_then(|r| r.value32().map(|v| v.collect()))
            .unwrap_or_default()
    }

    /// Top-level client windows, bottom to top.
    pub fn client_list(conn: &RustConnection, root: Window) -> Vec<Window> {
        prop32(conn, root, "_NET_CLIENT_LIST", AtomEnum::WINDOW)
    }

    pub fn active_window(conn: &RustConnection, root: Window) -> Option<Window> {
        prop32(conn, root, "_NET_ACTIVE_WINDOW", AtomEnum::WINDOW).first().copied().filter(|w| *w != 0)
    }

    pub fn wm_pid(conn: &RustConnection, win: Window) -> Option<u32> {
        prop32(conn, win, "_NET_WM_PID", AtomEnum::CARDINAL).first().copied()
    }

    pub fn class_of(conn: &RustConnection, win: Window) -> Vec<u8> {
        conn.get_property(false, win, AtomEnum::WM_CLASS, AtomEnum::STRING, 0, 256)
            .ok()
            .and_then(|c| c.reply().ok())
            .map(|r| r.value)
            .unwrap_or_default()
    }

    pub fn is_mapped(conn: &RustConnection, win: Window) -> bool {
        conn.get_window_attributes(win).ok().and_then(|c| c.reply().ok()).map_or(false, |a| a.map_state == MapState::VIEWABLE)
    }

    /// The window's rectangle in root coordinates (px; the screen is 1:1 with points).
    pub fn rect_of(conn: &RustConnection, root: Window, win: Window) -> Option<Rect> {
        let g = conn.get_geometry(win).ok()?.reply().ok()?;
        let t = conn.translate_coordinates(win, root, 0, 0).ok()?.reply().ok()?;
        Some(Rect::new(t.dst_x as f64, t.dst_y as f64, g.width as f64, g.height as f64))
    }

    /// The frontmost app: the active window's class, or the top of the client list.
    pub fn frontmost(conn: &RustConnection, root: Window) -> (Option<Window>, AppRef) {
        let win = active_window(conn, root).or_else(|| client_list(conn, root).last().copied());
        match win {
            Some(w) => (Some(w), app_ref(&class_of(conn, w))),
            None => (None, app_ref(b"")),
        }
    }

    /// Viewable top-level windows whose class is `app.id`.
    pub fn windows_of(conn: &RustConnection, root: Window, app: &AppRef) -> Vec<(Window, Rect)> {
        client_list(conn, root)
            .into_iter()
            .filter(|w| is_mapped(conn, *w) && wm_class(&class_of(conn, *w)).as_deref() == Some(app.id.as_str()))
            .filter_map(|w| rect_of(conn, root, w).map(|r| (w, r)))
            .collect()
    }

    /// True when a viewable client window of this class exists on `display`.
    pub fn mapped_window_with_class(display: &str, class: &str) -> bool {
        let Ok((conn, n)) = connect(display) else { return false };
        let root = conn.setup().roots[n].root;
        client_list(&conn, root).into_iter().any(|w| is_mapped(&conn, w) && wm_class(&class_of(&conn, w)).as_deref() == Some(class))
    }
}

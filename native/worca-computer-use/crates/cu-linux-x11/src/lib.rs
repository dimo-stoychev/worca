//! Linux platform seams for the unattended sandbox: X11 under Xvfb, XTest input,
//! AT-SPI2 accessibility. The pure parts (permissions, window helpers, the desktop
//! plan, key tables) build everywhere; the X11 and AT-SPI backends only on Linux.

pub mod desktop;
pub mod encode;
pub mod keys;
pub mod permissions;
pub mod windows;

#[cfg(target_os = "linux")]
pub mod ax;
#[cfg(target_os = "linux")]
pub mod capture;
#[cfg(target_os = "linux")]
pub mod input;

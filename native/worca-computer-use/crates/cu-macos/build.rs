//! Compiles `swift/*.swift` into a static library and links the frameworks (macOS only).

fn main() {
    println!("cargo:rerun-if-changed=swift");
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let out = std::env::var("OUT_DIR").expect("OUT_DIR");
    let mut files: Vec<_> = std::fs::read_dir("swift")
        .expect("swift dir")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "swift"))
        .collect();
    files.sort();
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("x86_64") => "x86_64",
        _ => "arm64",
    };
    let lib = format!("{out}/libcu_swift.a");
    let status = std::process::Command::new("/usr/bin/swiftc")
        .args(["-emit-library", "-static", "-parse-as-library", "-module-name", "cu_swift", "-O"])
        .args(["-target", &format!("{arch}-apple-macosx14.0")])
        .arg("-o")
        .arg(&lib)
        .args(&files)
        .status()
        .expect("run swiftc");
    assert!(status.success(), "swiftc failed");
    println!("cargo:rustc-link-search=native={out}");
    println!("cargo:rustc-link-lib=static=cu_swift");
    for f in ["ScreenCaptureKit", "AppKit", "CoreMedia", "CoreVideo", "Foundation", "CoreGraphics"] {
        println!("cargo:rustc-link-lib=framework={f}");
    }
    // Swift runtime and compatibility libraries.
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    if let Ok(o) = std::process::Command::new("/usr/bin/xcrun").args(["--show-sdk-path"]).output() {
        let sdk = String::from_utf8_lossy(&o.stdout).trim().to_string();
        println!("cargo:rustc-link-search=native={sdk}/usr/lib/swift");
    }
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}

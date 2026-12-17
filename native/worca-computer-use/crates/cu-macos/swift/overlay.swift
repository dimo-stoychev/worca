// The overlay NSPanel behind a C ABI (see src/overlay.rs). AppKit work runs on the main thread.
import AppKit
import Foundation

private var cuPanel: NSPanel?
private var cuLabel: NSTextField?

/// Accessory activation policy (no Dock icon). Call on the main thread before `cu_ov_app_run`.
@_cdecl("cu_ov_app_init")
public func cu_ov_app_init() -> Bool {
    let app = NSApplication.shared
    return app.setActivationPolicy(.accessory)
}

/// Runs the main run loop until `cu_ov_app_stop`.
@_cdecl("cu_ov_app_run")
public func cu_ov_app_run() {
    NSApplication.shared.run()
}

@_cdecl("cu_ov_app_stop")
public func cu_ov_app_stop() {
    DispatchQueue.main.async {
        NSApplication.shared.stop(nil)
        let ev = NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [], timestamp: 0,
                                    windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0)
        if let ev = ev { NSApplication.shared.postEvent(ev, atStart: true) }
    }
}

private func onMain<T>(_ f: () -> T) -> T {
    if Thread.isMainThread { return f() }
    return DispatchQueue.main.sync(execute: f)
}

private func build(_ text: String) -> Int64 {
    guard let screen = NSScreen.main else { return -1 }
    let panel = NSPanel(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel],
                        backing: .buffered, defer: false)
    panel.level = .screenSaver
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = false
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    panel.becomesKeyOnlyIfNeeded = true
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
    panel.sharingType = .none
    let view = NSView(frame: NSRect(origin: .zero, size: screen.frame.size))
    view.wantsLayer = true
    view.layer?.borderWidth = 4
    view.layer?.borderColor = NSColor.systemRed.cgColor
    let label = NSTextField(labelWithString: text)
    label.font = .systemFont(ofSize: 14, weight: .semibold)
    label.textColor = .white
    label.alignment = .center
    label.drawsBackground = true
    label.backgroundColor = NSColor.black.withAlphaComponent(0.8)
    label.sizeToFit()
    let w = label.frame.width + 32, h = label.frame.height + 14
    label.frame = NSRect(x: (screen.frame.width - w) / 2, y: screen.frame.height - h - 36, width: w, height: h)
    view.addSubview(label)
    panel.contentView = view
    panel.orderFrontRegardless()
    cuPanel = panel
    cuLabel = label
    return Int64(panel.windowNumber)
}

/// Shows or updates the panel. Returns the window number, or a negative value on failure.
@_cdecl("cu_ov_show")
public func cu_ov_show(_ text: UnsafePointer<CChar>?) -> Int64 {
    let s = text.map { String(cString: $0) } ?? ""
    return onMain {
        if let p = cuPanel, let l = cuLabel, let screen = NSScreen.main {
            l.stringValue = s
            l.sizeToFit()
            let w = l.frame.width + 32, h = l.frame.height + 14
            l.frame = NSRect(x: (screen.frame.width - w) / 2, y: screen.frame.height - h - 36, width: w, height: h)
            p.orderFrontRegardless()
            return Int64(p.windowNumber)
        }
        return build(s)
    }
}

/// Closes the panel. Returns its window number (0 when none).
@_cdecl("cu_ov_hide")
public func cu_ov_hide() -> Int64 {
    return onMain {
        guard let p = cuPanel else { return 0 }
        let n = Int64(p.windowNumber)
        p.orderOut(nil)
        p.close()
        cuPanel = nil
        cuLabel = nil
        return n
    }
}

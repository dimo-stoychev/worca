// ScreenCaptureKit capture behind a C ABI (see src/capture.rs). Frames stay in memory.
import AppKit
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

public typealias CuFrameCb = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<UInt8>?, Int, Int, Int, Double, Double, Double) -> Void
public typealias CuEventCb = @convention(c) (UnsafeMutableRawPointer?, Int32) -> Void

private func startTime(_ pid: pid_t) -> UInt64 {
    var info = proc_bsdinfo()
    let n = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(MemoryLayout<proc_bsdinfo>.size))
    return n > 0 ? info.pbi_start_tvsec : 0
}

private func shareable() -> SCShareableContent? {
    var out: SCShareableContent?
    let sem = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { c, _ in
        out = c
        sem.signal()
    }
    _ = sem.wait(timeout: .now() + 5)
    return out
}

final class CuCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    // Fields below are read on the sample, watch and engine threads and written on
    // others: every access goes through `lock` (a strong reference is read once).
    private var _stream: SCStream?
    private var _mode: Int32 = 0
    private var _pid: pid_t = 0
    private var _startedAt: UInt64 = 0
    private var _scale: Double = 1
    private var _origin = CGPoint.zero
    var stream: SCStream? {
        get { lock.lock(); defer { lock.unlock() }; return _stream }
        set { lock.lock(); _stream = newValue; lock.unlock() }
    }
    var mode: Int32 {
        get { lock.lock(); defer { lock.unlock() }; return _mode }
        set { lock.lock(); _mode = newValue; lock.unlock() }
    }
    var pid: pid_t {
        get { lock.lock(); defer { lock.unlock() }; return _pid }
        set { lock.lock(); _pid = newValue; lock.unlock() }
    }
    var startedAt: UInt64 {
        get { lock.lock(); defer { lock.unlock() }; return _startedAt }
        set { lock.lock(); _startedAt = newValue; lock.unlock() }
    }
    var scale: Double {
        get { lock.lock(); defer { lock.unlock() }; return _scale }
        set { lock.lock(); _scale = newValue; lock.unlock() }
    }
    var origin: CGPoint {
        get { lock.lock(); defer { lock.unlock() }; return _origin }
        set { lock.lock(); _origin = newValue; lock.unlock() }
    }
    let frameCb: CuFrameCb
    let eventCb: CuEventCb
    let ctx: UnsafeMutableRawPointer?
    let lock = NSLock()
    var excluded: Set<UInt32> = []
    var displayId: UInt32 = 0
    var windows: [CGRect] = []
    var stopped = false          // guarded by `lock`
    /// Serializes `stopInner`: the watch timer, the stream delegate and `cu_sck_stop` can all reach it.
    let stopLock = NSLock()
    /// Held around every call into Rust; `close()` takes it, so no callback runs once it returns.
    let cbLock = NSLock()
    var closed = false           // guarded by `cbLock`
    var timer: DispatchSourceTimer?

    init(_ f: @escaping CuFrameCb, _ e: @escaping CuEventCb, _ c: UnsafeMutableRawPointer?) {
        frameCb = f; eventCb = e; ctx = c
    }

    var isStopped: Bool { lock.lock(); defer { lock.unlock() }; return stopped }

    func emitFrame(_ base: UnsafePointer<UInt8>, _ stride: Int, _ w: Int, _ h: Int) {
        cbLock.lock(); defer { cbLock.unlock() }
        if closed { return }
        frameCb(ctx, base, stride, w, h, scale, Double(origin.x), Double(origin.y))
    }

    func emitEvent(_ kind: Int32) {
        cbLock.lock(); defer { cbLock.unlock() }
        if closed { return }
        eventCb(ctx, kind)
    }

    /// After this returns no callback is running and none will start: Rust may free `ctx`.
    func close() {
        cbLock.lock(); closed = true; cbLock.unlock()
    }

    func appAlive() -> Bool {
        guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated else { return false }
        return startedAt == 0 || startTime(pid) == startedAt
    }

    /// Build the filter for the current mode; nil when the target is not found.
    func makeFilter() -> (SCContentFilter, SCDisplay)? {
        guard let content = shareable() else { return nil }
        let own = getpid()
        lock.lock(); let ex = excluded; lock.unlock()
        if mode == 0 {
            guard let d = content.displays.first(where: { $0.displayID == displayId }) ?? content.displays.first else { return nil }
            let skip = content.windows.filter { $0.owningApplication?.processID == own || ex.contains(UInt32($0.windowID)) }
            return (SCContentFilter(display: d, excludingWindows: skip), d)
        }
        guard appAlive(), let app = content.applications.first(where: { $0.processID == pid }) else { return nil }
        let mine = content.windows.filter { $0.owningApplication?.processID == pid && $0.windowLayer == 0 && $0.isOnScreen }
        let frames = mine.map { $0.frame }
        let center = frames.first.map { CGPoint(x: $0.midX, y: $0.midY) }
        let d = content.displays.first(where: { disp in center.map { disp.frame.contains($0) } ?? false })
            ?? content.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? content.displays.first
        guard let disp = d else { return nil }
        lock.lock(); windows = frames; lock.unlock()
        return (SCContentFilter(display: disp, including: [app], exceptingWindows: []), disp)
    }

    func config(_ d: SCDisplay, fps: Int32, cursor: Bool) -> SCStreamConfiguration {
        let c = SCStreamConfiguration()
        let s = Double(NSScreen.screens.first(where: { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == d.displayID })?.backingScaleFactor ?? 2)
        scale = s
        origin = d.frame.origin
        c.width = Int(Double(d.width) * s)
        c.height = Int(Double(d.height) * s)
        c.pixelFormat = kCVPixelFormatType_32BGRA
        c.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(max(1, min(30, fps))))
        c.showsCursor = cursor
        c.queueDepth = 3
        return c
    }

    func begin(fps: Int32, cursor: Bool) -> Bool {
        guard let (filter, d) = makeFilter() else { return false }
        let s = SCStream(filter: filter, configuration: config(d, fps: fps, cursor: cursor), delegate: self)
        do {
            try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: DispatchQueue(label: "worca-cu.capture"))
        } catch { close(); return false }
        let sem = DispatchSemaphore(value: 0)
        var ok = true
        s.startCapture { e in if e != nil { ok = false }; sem.signal() }
        if sem.wait(timeout: .now() + 5) == .timedOut {
            // Do not report a capture that may never deliver; take down whatever did start.
            let stopped = DispatchSemaphore(value: 0)
            s.stopCapture { _ in stopped.signal() }
            _ = stopped.wait(timeout: .now() + 3)
            close()
            return false
        }
        if !ok { close(); return false }
        stream = s
        fpsKept = fps; cursorKept = cursor
        let t = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "worca-cu.watch"))
        t.schedule(deadline: .now() + 0.5, repeating: 0.5)
        t.setEventHandler { [weak self] in self?.watch() }
        t.resume()
        timer = t
        return true
    }
    var fpsKept: Int32 = 4
    var cursorKept = true
    var goneSent = false

    func watch() {
        if isStopped { return }
        if mode == 1 {
            if !appAlive() { gone(); return }
            if let c = shareable() {
                let f = c.windows.filter { $0.owningApplication?.processID == pid && $0.windowLayer == 0 && $0.isOnScreen }.map { $0.frame }
                lock.lock(); windows = f; lock.unlock()
            }
        }
    }

    func gone() {
        lock.lock()
        if goneSent { lock.unlock(); return }
        goneSent = true
        lock.unlock()
        stopInner()
        emitEvent(1)
    }

    func stopInner() {
        stopLock.lock(); defer { stopLock.unlock() }
        lock.lock(); stopped = true; lock.unlock()
        timer?.cancel(); timer = nil
        if let s = stream {
            stream = nil
            let sem = DispatchSemaphore(value: 0)
            s.stopCapture { _ in sem.signal() }
            _ = sem.wait(timeout: .now() + 3)
        }
    }

    func refilter() -> Bool {
        guard let s = stream, let (filter, d) = makeFilter() else { return false }
        let sem = DispatchSemaphore(value: 0)
        var ok = true
        s.updateContentFilter(filter) { e in if e != nil { ok = false }; sem.signal() }
        _ = sem.wait(timeout: .now() + 5)
        s.updateConfiguration(config(d, fps: fpsKept, cursor: cursorKept)) { _ in sem.signal() }
        _ = sem.wait(timeout: .now() + 5)
        return ok
    }

    func stream(_ s: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, !isStopped, CMSampleBufferIsValid(sb),
              let pb = CMSampleBufferGetImageBuffer(sb) else { return }
        // Drop frames that ScreenCaptureKit marks as not complete.
        if let arr = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let st = arr.first?[.status] as? Int, st != SCFrameStatus.complete.rawValue { return }
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pb) else { return }
        emitFrame(base.assumingMemoryBound(to: UInt8.self), CVPixelBufferGetBytesPerRow(pb),
                  CVPixelBufferGetWidth(pb), CVPixelBufferGetHeight(pb))
    }

    func stream(_ s: SCStream, didStopWithError error: Error) {
        if !isStopped { if mode == 1 { gone() } else { lock.lock(); stopped = true; lock.unlock() } }
    }
}

@_cdecl("cu_sck_preflight") public func cu_sck_preflight() -> Bool { CGPreflightScreenCaptureAccess() }
@_cdecl("cu_sck_request") public func cu_sck_request() -> Bool { CGRequestScreenCaptureAccess() }

/// pid <= 0 with a bundle id resolves the app by bundle id. Returns nil on failure.
@_cdecl("cu_sck_start")
public func cu_sck_start(_ mode: Int32, _ display: UInt32, _ pid: Int32, _ startedAt: UInt64, _ bundle: UnsafePointer<CChar>?,
                         _ fps: Int32, _ cursor: Bool, _ excl: UnsafePointer<UInt32>?, _ nexcl: Int,
                         _ fcb: CuFrameCb, _ ecb: CuEventCb, _ ctx: UnsafeMutableRawPointer?) -> UnsafeMutableRawPointer? {
    let c = CuCapture(fcb, ecb, ctx)
    c.mode = mode
    c.displayId = display == 0 ? CGMainDisplayID() : display
    c.pid = pid; c.startedAt = startedAt
    if mode == 1 && pid <= 0, let b = bundle,
       let app = NSRunningApplication.runningApplications(withBundleIdentifier: String(cString: b)).first {
        c.pid = app.processIdentifier; c.startedAt = 0
    }
    if let e = excl { c.excluded = Set(UnsafeBufferPointer(start: e, count: nexcl)) }
    guard c.begin(fps: fps, cursor: cursor) else { return nil }
    return Unmanaged.passRetained(c).toOpaque()
}

@_cdecl("cu_sck_retarget")
public func cu_sck_retarget(_ h: UnsafeMutableRawPointer?, _ mode: Int32, _ display: UInt32, _ pid: Int32, _ startedAt: UInt64) -> Bool {
    guard let h = h else { return false }
    let c = Unmanaged<CuCapture>.fromOpaque(h).takeUnretainedValue()
    c.mode = mode
    c.displayId = display == 0 ? CGMainDisplayID() : display
    c.lock.lock(); c.goneSent = false; c.lock.unlock()
    c.pid = pid; c.startedAt = startedAt
    return c.refilter()
}

@_cdecl("cu_sck_set_excluded")
public func cu_sck_set_excluded(_ h: UnsafeMutableRawPointer?, _ ids: UnsafePointer<UInt32>?, _ n: Int) -> Bool {
    guard let h = h else { return false }
    let c = Unmanaged<CuCapture>.fromOpaque(h).takeUnretainedValue()
    c.lock.lock()
    c.excluded = ids.map { Set(UnsafeBufferPointer(start: $0, count: n)) } ?? []
    c.lock.unlock()
    return c.mode == 1 ? true : c.refilter()
}

/// Writes up to `cap` window rects (x, y, w, h) in points; returns the count.
@_cdecl("cu_sck_windows")
public func cu_sck_windows(_ h: UnsafeMutableRawPointer?, _ out: UnsafeMutablePointer<Double>?, _ cap: Int) -> Int {
    guard let h = h, let out = out else { return 0 }
    let c = Unmanaged<CuCapture>.fromOpaque(h).takeUnretainedValue()
    c.lock.lock(); defer { c.lock.unlock() }
    let n = min(cap, c.windows.count)
    for i in 0..<n {
        let r = c.windows[i]
        out[i * 4] = r.origin.x; out[i * 4 + 1] = r.origin.y; out[i * 4 + 2] = r.size.width; out[i * 4 + 3] = r.size.height
    }
    return n
}

@_cdecl("cu_sck_stop")
public func cu_sck_stop(_ h: UnsafeMutableRawPointer?) {
    guard let h = h else { return }
    let c = Unmanaged<CuCapture>.fromOpaque(h).takeRetainedValue()
    c.stopInner()
    c.close()
}

import CoreGraphics
import ApplicationServices

/// Change gate: true when the new frame differs from the last by more than `threshold` bytes.
public func changed(_ prev: [UInt8], _ next: [UInt8], threshold: Int) -> Bool {
    if prev.count != next.count { return true }
    var diff = 0
    for i in 0..<prev.count where prev[i] != next[i] { diff += 1 }
    return diff > threshold
}

/// AX hit test: the role of the element at a screen point, nil when AX is unavailable.
public func axRole(atX x: Float, y: Float) -> String? {
    let system = AXUIElementCreateSystemWide()
    var element: AXUIElement?
    guard AXUIElementCopyElementAtPosition(system, x, y, &element) == .success, let el = element else { return nil }
    var role: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &role) == .success else { return nil }
    return role as? String
}

/// CGEvent post: a left click at a point from a private event source.
public func postClick(atX x: Double, y: Double) {
    let source = CGEventSource(stateID: .privateState)
    let p = CGPoint(x: x, y: y)
    for type in [CGEventType.leftMouseDown, .leftMouseUp] {
        CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
    }
}
// Screen capture with SCStream is added on the reference Mac (needs Screen Recording permission, not unit-testable).

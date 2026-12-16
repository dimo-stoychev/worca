// Build: swiftc ColorWindow.swift -o Contents/MacOS/ColorWindow
// usage: ColorWindow [r g b]  — a 400x300 window filled with one colour (default blue).
import AppKit

let a = CommandLine.arguments.dropFirst().compactMap { Double($0) }
let c = a.count == 3 ? NSColor(red: a[0], green: a[1], blue: a[2], alpha: 1)
                     : NSColor(red: 0, green: 0, blue: 1, alpha: 1)
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let w = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 400, height: 300),
                 styleMask: [.titled], backing: .buffered, defer: false)
w.backgroundColor = c
w.title = "ColorWindow"
w.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
app.run()

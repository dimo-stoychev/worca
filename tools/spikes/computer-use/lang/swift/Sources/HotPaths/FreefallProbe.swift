import CoreGraphics
import Foundation
import FreefallClient
import FreefallCore

// Freefall used as a library only: no FreefallApp, no brain, no session.

/// ChangeGate seam: frames in, changed rect or nothing out.
public typealias FreefallChangeGate = FrameGate

/// Input seam: post and release-all through Freefall's EventPlanner and EventPoster.
public final class FreefallInput {
    public let poster: RecordingPoster
    public var recorded: [(OSEvent, PostTarget)] { poster.log }
    var held = HeldState()
    let mapping = Mapping(shotW: 1280, shotH: 800,
                          display: DisplayGeometry(id: 1, x: 0, y: 0, widthPt: 1280, heightPt: 800, scale: 1))

    public init(poster: RecordingPoster = RecordingPoster()) { self.poster = poster }

    public func click(x: Int, y: Int) throws {
        let events = try EventPlanner.plan(.click(x: x, y: y, button: .left, count: 1), mapping: mapping, held: &held)
        for e in events { try poster.post(e, to: .system) }
    }

    public func releaseAll() throws {
        for e in EventPlanner.releaseAll(&held) { try poster.post(e, to: .system) }
    }
}

/// AxCheck seam storage: Freefall's element tables.
public typealias FreefallElements = ElementTableStore<Int>

extension FreefallElements {
    public func lookup(n: Int) -> ElementEntry<Int>? { latest.flatMap { lookup(table: $0, n: n) } }
}

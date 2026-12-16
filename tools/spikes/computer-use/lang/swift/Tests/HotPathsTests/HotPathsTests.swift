import XCTest
import FreefallClient
@testable import HotPaths

final class HotPathsTests: XCTestCase {
    func testChangeGate() {
        XCTAssertFalse(changed([1, 2, 3], [1, 2, 3], threshold: 0))
        XCTAssertTrue(changed([1, 2, 3], [9, 9, 3], threshold: 1))
        XCTAssertTrue(changed([1], [1, 2], threshold: 0))
    }
}

final class FreefallProbeTests: XCTestCase {
    func testFrameGateReportsChangedRectOrNothing() {
        var gate = FreefallChangeGate()
        let blank = [UInt8](repeating: 0, count: FreefallChangeGate.cols * FreefallChangeGate.rows)
        XCTAssertNil(gate.feed(blank, width: 1280, height: 800))   // first frame: nothing to compare
        XCTAssertNil(gate.feed(blank, width: 1280, height: 800))
        var moved = blank
        moved[0] = 200
        XCTAssertNotNil(gate.feed(moved, width: 1280, height: 800))
    }

    func testInputPostsAreRecordedWithoutMovingThePointer() throws {
        let input = FreefallInput()
        try input.click(x: 10, y: 20)
        XCTAssertFalse(input.recorded.isEmpty)
        try input.releaseAll()
    }

    func testElementTableLookup() {
        var table = FreefallElements()
        XCTAssertNil(table.latest)
        XCTAssertNil(table.lookup(n: 1))
    }
}

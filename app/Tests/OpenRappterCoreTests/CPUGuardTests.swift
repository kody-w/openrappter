import XCTest
@testable import OpenRappterCore

final class CPUGuardTests: XCTestCase {
    func testOverTwentyIsHot() {
        XCTAssertTrue(CPUGuard.hot(CPUGuard.percent(used: 2.5, over: 10)))
        XCTAssertFalse(CPUGuard.hot(CPUGuard.percent(used: 1.5, over: 10)))
        XCTAssertEqual(CPUGuard.percent(used: 1, over: 0), 0)
    }
}

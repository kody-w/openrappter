import XCTest
@testable import OpenRappterCore

final class CheckInTests: XCTestCase {
    func at(_ h: Int) -> Date { Calendar.current.date(bySettingHour: h, minute: 5, second: 0, of: Date())! }
    func testOnceAMorningAndOffMeansOff() {
        XCTAssertTrue(CheckIn.due(now: at(9), lastDay: nil, on: true))
        XCTAssertFalse(CheckIn.due(now: at(8), lastDay: nil, on: true))
        XCTAssertFalse(CheckIn.due(now: at(14), lastDay: nil, on: true))
        XCTAssertFalse(CheckIn.due(now: at(10), lastDay: CheckIn.day(at(10)), on: true))
        XCTAssertFalse(CheckIn.due(now: at(10), lastDay: nil, on: false))
    }
    func testTheCardHasOnePrimaryAndAStop() {
        let c = CheckIn.card(now: at(9), name: "Pip")
        XCTAssertEqual(c.opts.filter { $0.rec == true }.count, 1)
        XCTAssertTrue(c.opts.contains { $0.action == CheckIn.off }); XCTAssertTrue(c.title.contains("Pip"))
        XCTAssertFalse(c.title.contains("AI"))
    }

    func testOffUntilTheOwnerTurnsItOn() {
        let d = UserDefaults(suiteName: UUID().uuidString)!
        XCTAssertFalse(CheckIn.on(d)); CheckIn.turnOn(d); XCTAssertTrue(CheckIn.on(d)); CheckIn.turnOff(d); XCTAssertFalse(CheckIn.on(d))
    }
}

import XCTest
@testable import OpenRappterCore

final class CreatureNameTests: XCTestCase {
    func testUnnamedSaysNothingNamedIsToldEveryAsk() {
        let d = UserDefaults(suiteName: "name-\(UUID())")!
        XCTAssertEqual(CreatureName.line(d), ""); XCTAssertNil(CreatureName.get(d))
        CreatureName.set("  Pip  ", d); XCTAssertEqual(CreatureName.get(d), "Pip"); XCTAssertTrue(CreatureName.line(d).contains("named you Pip"))
        CreatureName.set("", d); XCTAssertNil(CreatureName.get(d))
    }
}

import XCTest
import AVFoundation
@testable import OpenRappterCore

final class VoiceDoubleTests: XCTestCase {
    @MainActor func testTheTwinSaysTheSameWordsLowerAndSofter() {
        let u = AVSpeechUtterance(string: "Your disk is fine."); u.rate = 0.5
        let t = Voice.twinOf(u)
        XCTAssertEqual(t.speechString, u.speechString); XCTAssertEqual(t.rate, u.rate)
        XCTAssertLessThan(t.pitchMultiplier, 1); XCTAssertLessThan(t.volume, 1)
    }
    @MainActor func testDoublingIsOnUnlessTurnedOff() {
        let d = UserDefaults(suiteName: "voice-double-\(UUID())")!
        XCTAssertTrue(Voice.doubled(d)); d.set(false, forKey: "voiceDouble"); XCTAssertFalse(Voice.doubled(d))
    }
}

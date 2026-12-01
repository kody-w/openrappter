import XCTest
@testable import OpenRappterCore

@MainActor
final class NeedsTests: XCTestCase {
    func tempDir() -> URL {
        let u = FileManager.default.temporaryDirectory.appendingPathComponent("needs-\(UUID().uuidString)")
        try! FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }

    func testAddAnswerLater() {
        let q = NeedsQueue(dir: tempDir())
        XCTAssertNil(q.top)
        let a = Need(id: "a", title: "Approve the thing?", opts: [NeedOption(label: "Yes", rec: true, action: "allow"), NeedOption(label: "No", action: "deny")], created: 1)
        let b = Need(id: "b", title: "Later one", opts: [NeedOption(label: "OK")], created: 2)
        q.add(b); q.add(a)
        XCTAssertEqual(q.needs.map(\.id), ["a", "b"], "oldest first")
        q.answer(a, a.opts[0])
        XCTAssertEqual(q.top?.id, "b")
        let ans = try! JSONDecoder().decode(NeedAnswer.self, from: Data(contentsOf: q.dir.appendingPathComponent("a.answer.json")))
        XCTAssertEqual(ans.action, "allow"); XCTAssertEqual(ans.label, "Yes")
        q.later(b)
        XCTAssertNil(q.top)
        // A reload after an answer file appears from outside (the hook, a script) also clears the card.
        let c = Need(id: "c", title: "From a script", opts: [NeedOption(label: "OK")], created: 3)
        q.add(c); XCTAssertEqual(q.top?.id, "c")
        try! "{\"id\":\"c\",\"label\":\"OK\",\"answered\":1}".write(to: q.dir.appendingPathComponent("c.answer.json"), atomically: true, encoding: .utf8)
        q.reload(); XCTAssertNil(q.top)
    }

    func testTowerShapeDecodes() throws {
        let json = #"{"id":"m1","title":"Ship the deck?","ctx":"Three slides changed","opts":[{"label":"Ship","rec":true,"action":"ship"},{"label":"Hold","action":"hold"}]}"#
        let n = try JSONDecoder().decode(Need.self, from: Data(json.utf8))
        XCTAssertEqual(n.opts.count, 2); XCTAssertEqual(n.opts[0].rec, true); XCTAssertNil(n.created)
    }
}

final class NeedCardTests: XCTestCase {
    func testOneOrangeButtonPerCard() {
        XCTAssertEqual(primaryIndex([NeedOption(label: "Allow once", rec: true), NeedOption(label: "No"), NeedOption(label: "Always")]), 0)
        XCTAssertEqual(primaryIndex([NeedOption(label: "No"), NeedOption(label: "Ship", rec: true)]), 1, "the recommended option is the orange one")
        XCTAssertEqual(primaryIndex([NeedOption(label: "OK"), NeedOption(label: "Later")]), 0, "no recommendation: the first is primary")
        XCTAssertNil(primaryIndex([]))
    }
}

@MainActor
final class QuietNeedsTests: XCTestCase {
    func dir() -> URL { let d = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); return d }
    func testOldSuggestionIsGone() {
        let q = NeedsQueue(dir: dir())
        q.add(Need(id: "f1", title: "Which deadline?", opts: [NeedOption(label: "A")], source: "follow-up", created: Date().timeIntervalSince1970 - 3 * 86400))
        XCTAssertNil(q.top)
    }
    func testFreshSuggestionStaysButWaitingCardComesFirst() {
        let q = NeedsQueue(dir: dir()); let now = Date().timeIntervalSince1970
        q.add(Need(id: "f2", title: "Suggest", opts: [NeedOption(label: "A")], source: "follow-up", created: now - 60))
        q.add(Need(id: "c1", title: "Allow?", opts: [NeedOption(label: "OK")], source: "claude-code", created: now))
        XCTAssertEqual(q.top?.id, "c1")
    }
    func testLaterPutsSuggestionAwayForGood() {
        let d = dir(); let q = NeedsQueue(dir: d)
        let n = Need(id: "f3", title: "S", opts: [NeedOption(label: "A")], source: "follow-up", created: Date().timeIntervalSince1970)
        q.add(n); q.later(n)
        XCTAssertNil(NeedsQueue(dir: d).top)   // a fresh queue (an app restart) does not bring it back
    }
    func testLaterOnWaitingCardOnlySnoozes() {
        let d = dir(); let q = NeedsQueue(dir: d)
        let n = Need(id: "c2", title: "Allow?", opts: [NeedOption(label: "OK")], source: "claude-code", created: Date().timeIntervalSince1970)
        q.add(n); q.later(n)
        XCTAssertNil(q.top); XCTAssertEqual(NeedsQueue(dir: d).top?.id, "c2")
    }
}

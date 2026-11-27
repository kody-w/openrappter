import XCTest
@testable import OpenRappterCore

final class NotebookTests: XCTestCase {
    func testTheFactsBookShowsOnTheSamePage() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("nb2-\(UUID())")
        let fb = FactBook(mind: "m", dir: dir); fb.add("I like tea.")
        let nb = Notebook(file: Notebook.file(brainstemDir: dir.path), facts: fb)
        XCTAssertEqual(nb.lines().map(\.text), ["I like tea."])
        try nb.fix("fact:I like tea.", to: "I like coffee."); XCTAssertEqual(fb.facts(), ["I like coffee."])
        try nb.add("My dog is Rex."); XCTAssertEqual(fb.facts(), ["I like coffee.", "My dog is Rex."])
        try nb.forget("fact:I like coffee."); XCTAssertEqual(fb.facts(), ["My dog is Rex."])
    }
    func testItSpeaksToTheOwner() {
        XCTAssertEqual(Notebook.toYou("The user's favorite color is orange."), "Your favorite color is orange.")
        XCTAssertEqual(Notebook.toYou("The user is a builder."), "You are a builder.")
    }
    func testReadFixForgetAddKeepTheBrainstemShape() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("nb-\(UUID())")
        let f = Notebook.file(brainstemDir: dir.path)
        try FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
        try #"{"a":{"message":"Favorite color is blue.","date":"2026-11-27","time":"10:00:00","theme":"preference"}}"#.data(using: .utf8)!.write(to: f)
        let nb = Notebook(file: f)
        XCTAssertEqual(nb.lines().map(\.text), ["Favorite color is blue."])
        try nb.fix("a", to: "Favorite color is orange.")
        XCTAssertEqual(nb.lines().first?.text, "Favorite color is orange."); XCTAssertTrue(nb.lines().first!.fixed)
        let o = try JSONSerialization.jsonObject(with: Data(contentsOf: f)) as! [String: [String: Any]]
        XCTAssertEqual(o["a"]?["theme"] as? String, "preference")   // the rest of the memory is kept as it was
        try nb.add("Has ADHD and likes short answers.")
        XCTAssertEqual(nb.lines().count, 2)
        try nb.forget("a"); XCTAssertEqual(nb.lines().map(\.text), ["Has ADHD and likes short answers."])
        try nb.fix(nb.lines()[0].id, to: "  "); XCTAssertTrue(nb.lines().isEmpty)   // emptying a line forgets it
    }
}

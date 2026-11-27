import Foundation
import SwiftUI

/// What the creature remembers about its owner, shown as a notebook he can read and fix (
/// the lesson from the leading companion app's reviews: "it forgets me", so memory must be seen and fixable).
/// It reads and writes the Brainstem's own memory file in place, the same file the stock memory tools use, so a fix
/// is what the creature reads next time. A fixed line is marked owner_fixed; nothing here invents a new format.
public struct Notebook {
    public struct Line: Identifiable, Equatable { public let id: String; public var text: String; public var fixed: Bool }
    public let file: URL
    /// The app's own facts book (said before every ask), shown on the same page so there is one place for memory.
    public let facts: FactBook?
    public init(file: URL, facts: FactBook? = nil) { self.file = file; self.facts = facts }

    /// The shared memory file inside a Brainstem folder.
    public static func file(brainstemDir: String) -> URL {
        URL(fileURLWithPath: brainstemDir).appendingPathComponent(".brainstem_data/shared_memories/memory.json")
    }

    private func raw() -> [String: Any] {
        guard let d = try? Data(contentsOf: file), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
        return o
    }
    private func save(_ o: [String: Any]) throws {
        if FileManager.default.fileExists(atPath: file.path) {   // one undo copy, the version before this change
            let undo = file.appendingPathExtension("before-fix")
            try? FileManager.default.removeItem(at: undo); try? FileManager.default.copyItem(at: file, to: undo)
        }
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys]).write(to: file, options: .atomic)
    }

    /// Said to the owner, not about him: "The user's favorite color" reads "Your favorite color".
    public static func toYou(_ s: String) -> String {
        var t = s
        for (a, b) in [("The user's ", "Your "), ("the user's ", "your "), ("The user is ", "You are "), ("the user is ", "you are "),
                       ("The user ", "You "), ("the user ", "you ")] { t = t.replacingOccurrences(of: a, with: b) }
        return t
    }

    /// Newest first.
    public func lines() -> [Line] {
        let told = (facts?.facts() ?? []).reversed().map { Line(id: "fact:" + $0, text: $0, fixed: true) }
        return told + raw().compactMap { k, v -> (Line, String)? in
            guard let e = v as? [String: Any], let m = e["message"] as? String else { return nil }
            let when = (e["date"] as? String ?? "") + " " + (e["time"] as? String ?? "")
            return (Line(id: k, text: Notebook.toYou(m), fixed: e["owner_fixed"] as? Bool ?? false), when)
        }.sorted { $0.1 > $1.1 }.map(\.0)
    }

    public func fix(_ id: String, to text: String) throws {
        if id.hasPrefix("fact:"), let fb = facts {
            let old = String(id.dropFirst(5)); var list = fb.facts()
            let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if let i = list.firstIndex(of: old) { if t.isEmpty { list.remove(at: i) } else { list[i] = t } }
            fb.write(list); return
        }
        var o = raw(); guard var e = o[id] as? [String: Any] else { return }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return try forget(id) }
        e["message"] = t; e["owner_fixed"] = true; o[id] = e; try save(o)
    }
    public func forget(_ id: String) throws {
        if id.hasPrefix("fact:"), let fb = facts { fb.write(fb.facts().filter { $0 != String(id.dropFirst(5)) }); return }
        var o = raw(); o.removeValue(forKey: id); try save(o) }
    public func add(_ text: String) throws {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return }
        if let fb = facts { fb.add(t); return }   // a line the owner adds is said before every ask
        var o = raw(); let now = Date(); let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; let g = DateFormatter(); g.dateFormat = "HH:mm:ss"
        o[UUID().uuidString.lowercased()] = ["message": t, "theme": "fact", "importance": 3, "tags": ["told"], "owner_fixed": true,
                                             "date": f.string(from: now), "time": g.string(from: now), "conversation_id": "notebook", "session_id": "notebook", "mood": "neutral"]
        try save(o)
    }
}

/// The notebook page: every line can be changed or forgotten; one box adds a line.
public struct NotebookView: View {
    let book: Notebook
    @State private var lines: [Notebook.Line] = []
    @State private var adding = ""
    public init(book: Notebook) { self.book = book }
    public var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("What I remember about you").font(.title2.bold())
            Text("Change anything that is wrong, and it stays fixed.").foregroundStyle(.secondary)
            List {
                if lines.isEmpty { Text("Nothing yet. Tell me something, or add it below.").foregroundStyle(.secondary) }
                ForEach($lines) { $l in
                    HStack {
                        TextField("", text: $l.text).onSubmit { try? book.fix(l.id, to: l.text); reload() }
                        Button("Forget") { try? book.forget(l.id); reload() }.buttonStyle(.borderless)
                    }
                }
            }
            HStack {
                TextField("Something I should remember", text: $adding).onSubmit(addIt)
                Button("Remember this", action: addIt).keyboardShortcut(.defaultAction)
            }
        }.padding(18).frame(minWidth: 460, minHeight: 380).onAppear(perform: reload)
    }
    private func reload() { lines = book.lines() }
    private func addIt() { try? book.add(adding); adding = ""; reload() }
}

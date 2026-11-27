import Foundation

/// Each mind's fact book, ported in spirit from Wingman's MemoryCenter: one plain text file per mind,
/// one fact per line, in ~/.openrappter/memory/<mind>.txt. Anyone can read and edit it in TextEdit; the creature
/// reads it fresh for every ask. Said aloud: "remember that …" adds a line, "forget …" takes matching lines away.
/// A file that exists but cannot be read is never overwritten.
public struct FactBook {
    public static let limit = 200, longest = 500
    public let url: URL

    public init(mind: String, dir: URL? = nil) {
        let d = dir ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".openrappter/memory")
        let safe = mind.lowercased().map { $0.isLetter || $0.isNumber ? String($0) : "-" }.joined()
        url = d.appendingPathComponent("\(safe.isEmpty ? "mind" : safe).txt")
    }
    /// The mind's name for its book: host and port of its address.
    public static func mindName(_ u: URL) -> String { "\(u.host ?? "mind")-\(u.port.map(String.init) ?? "")" }

    var unreadable: Bool { FileManager.default.fileExists(atPath: url.path) && (try? String(contentsOf: url, encoding: .utf8)) == nil }

    public func facts() -> [String] {
        ((try? String(contentsOf: url, encoding: .utf8)) ?? "").components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("#") }
    }

    @discardableResult
    public func write(_ list: [String]) -> Bool {
        guard !unreadable else { return false }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let text = "# What I remember. One fact per line; edit freely.\n" + list.joined(separator: "\n") + "\n"
        return (try? text.write(to: url, atomically: true, encoding: .utf8)) != nil
    }

    @discardableResult
    public func add(_ fact: String) -> Bool {
        let f = String(fact.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ").prefix(FactBook.longest))
        guard !f.isEmpty else { return false }
        var list = facts().filter { $0.lowercased() != f.lowercased() }
        list.append(f)
        return write(Array(list.suffix(FactBook.limit)))
    }

    /// Takes away every fact that contains the words. Returns how many went.
    @discardableResult
    public func forget(_ words: String) -> Int {
        let w = words.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !w.isEmpty else { return 0 }
        let list = facts(), left = list.filter { !$0.lowercased().contains(w) }
        return write(left) ? list.count - left.count : 0
    }

    /// What the mind is told before an ask, or "" when the book is empty.
    public func preamble() -> String {
        let f = facts(); guard !f.isEmpty else { return "" }
        return "Things the person told you to remember (their word, not checked by you; if a live check says otherwise, trust the check and say so plainly):\n" + f.map { "- \($0)" }.joined(separator: "\n") + "\n\n"
    }
}

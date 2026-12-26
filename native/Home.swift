// The AI that lives on this Mac: Apple's own model (FoundationModels), asked one question at a time. Nothing said to it
// leaves the computer. Reused from OpenRappter Pocket (engine/Sources/GrailCore/Apple): the schema rules, the
// placeholder check, and saving a memory only when the person asked for it.
import Foundation
#if canImport(FoundationModels)
import FoundationModels

private func out(_ v: [String: Any]) -> UnsafeMutablePointer<CChar>? {
    let d = (try? JSONSerialization.data(withJSONObject: v)) ?? Data("{\"error\":\"unreadable\"}".utf8)
    return strdup(String(decoding: d, as: UTF8.self))
}

/// 1: it can answer now. 0: not on this Mac, not switched on, or still downloading.
@_cdecl("rappter_home_ready") public func rappterHomeReady() -> Int32 {
    guard #available(macOS 26.0, *) else { return 0 }
    if case .available = SystemLanguageModel.default.availability { return 1 }
    return 0
}

/// In: {"messages": [...], "tools": [...]} as the Brainstem sends them. Out: {"content"} or {"tool_calls": [{"name","arguments"}]} or {"error"}.
@_cdecl("rappter_home_think") public func rappterHomeThink(_ ask: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    guard #available(macOS 26.0, *) else { return out(["error": "this Mac has no AI of its own"]) }
    guard let v = try? JSONSerialization.jsonObject(with: Data(String(cString: ask).utf8)) as? [String: Any] else { return out(["error": "unreadable"]) }
    let done = DispatchSemaphore(value: 0)
    nonisolated(unsafe) var said: [String: Any] = ["error": "no answer"]
    nonisolated(unsafe) let asked = v
    Task.detached { said = await HomeMind.answer(asked); done.signal() }
    if done.wait(timeout: .now() + 100) == .timedOut { return out(["error": "it took too long"]) }
    return out(said)
}

@available(macOS 26.0, *)
private enum HomeMind {
    static func text(_ m: [String: Any]) -> String { (m["content"] as? String) ?? "" }

    /// Each macOS says it in its own words: "exceededContextWindowSize", "context window size", "the maximum allowed is 8,192".
    static func tooLong(_ why: String) -> Bool {
        let w = why.lowercased().replacingOccurrences(of: " ", with: "")
        return w.contains("contextsize") || w.contains("contextwindow") || w.contains("maximumallowed")
    }

    static func answer(_ v: [String: Any]) async -> [String: Any] {
        let messages = v["messages"] as? [[String: Any]] ?? []
        guard let at = messages.lastIndex(where: { $0["role"] as? String == "user" }) else { return ["error": "nothing was asked"] }
        let asked = text(messages[at])
        // Agents that already answered this question: their words go in, and they are not offered again.
        var results: [String] = [], used = Set<String>(), names: [String: String] = [:]
        for m in messages[(at + 1)...] {
            for c in m["tool_calls"] as? [[String: Any]] ?? [] {
                let n = (c["function"] as? [String: Any])?["name"] as? String ?? ""
                used.insert(n); if let id = c["id"] as? String { names[id] = n }
            }
            if m["role"] as? String == "tool" { results.append("\(names[m["tool_call_id"] as? String ?? ""] ?? "An agent") said: \(text(m))") }
        }
        let tools = (v["tools"] as? [[String: Any]] ?? []).compactMap { $0["function"] as? [String: Any] }.filter { !used.contains($0["name"] as? String ?? "") }
        // Room for it all, in letters: about three to a token, with a part kept for the answer. Halved when it is still too much.
        var room = max(3000, (SystemLanguageModel.default.contextSize - 1100) * 3)
        for turn in 0..<4 {
            // What the agents say of themselves takes room too: when shorter texts alone do not help, it answers without them.
            do { return try await once(messages, at, asked, results, turn < 3 ? tools : [], room, v["must"] as? Bool == true, used == ["ReadFile"]) }
            catch {
                let why = String(describing: error)
                if tooLong(why) { room /= 2; continue }
                if why.localizedCaseInsensitiveContains("guardrail") || why.localizedCaseInsensitiveContains("refusal") { return ["refused": true] }
                return ["error": String(why.prefix(300))]
            }
        }
        return ["error": "it was too long for this Mac's own AI"]
    }

    static func once(_ messages: [[String: Any]], _ at: Int, _ asked: String, _ results: [String], _ tools: [[String: Any]], _ room: Int, _ must: Bool, _ read: Bool) async throws -> [String: Any] {
        let system = messages.filter { $0["role"] as? String == "system" }.map(text).joined(separator: "\n")
        var earlier: [String] = [], left = room / 4
        for m in messages[..<at].reversed() where ["user", "assistant"].contains(m["role"] as? String ?? "") && !text(m).isEmpty {
            let l = (m["role"] as? String == "user" ? "Person: " : "You: ") + text(m)
            if l.count > left { break }
            left -= l.count; earlier.insert(l, at: 0)
        }
        // Who it is comes first in a soul, and what it remembers comes last.
        let cap = room / 3
        let who = system.count <= cap ? system : String(system.prefix(cap / 2)) + "\n...\n" + String(system.suffix(cap / 2))
        let rules = "You are the person's own assistant, running only on their computer: nothing said here leaves it. Answer the person's last message directly, in plain words, in a few sentences. Use what you know about them from the notes. If you do not know, say so. Never write a placeholder such as [name].\n\nNOTES:\n" + who
        var prompt = earlier.isEmpty ? "" : "What was said before:\n" + earlier.joined(separator: "\n") + "\n\n"
        prompt += "The person now says:\n" + String(asked.prefix(room / 3))
        if !results.isEmpty { prompt += "\n\nWhat your agents did for this just now:\n" + String(results.joined(separator: "\n").prefix(room / 4)) + "\n\nNow answer the person." }
        // A paper was read for this: what they asked about it is answered from it, whole, and not with "I read it".
        if read, !results.isEmpty {
            let session = LanguageModelSession(model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
                instructions: "You are the person's assistant. The text of their file is given to you. Do what they ask, from that text only, in plain words. Begin with the answer. Give it in the form and order they ask for. Use headings only for a plan or a schedule; else a sentence or a short list. Keep every number, name and condition exactly as it stands. If the text does not say it, say so.")
            let said = try await session.respond(to: "The file:\n\(results.joined(separator: "\n").prefix(room * 2 / 3))\n\nWhat the person asks:\n\(asked.prefix(room / 6))", options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 900)).content
            return ["content": said.trimmingCharacters(in: .whitespacesAndNewlines)]
        }
        if must, !results.isEmpty {
            let session = LanguageModelSession(model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
                instructions: "You are the person's assistant. You just did what they asked. Say so in one short, plain sentence to them, from the result. If the result says it failed, say that.")
            let said = try await session.respond(to: "They asked: \(asked.prefix(2000))\n\nThe result: \(results.joined(separator: "\n").prefix(2000))", options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 200)).content
            return ["content": said]
        }
        // One agent, and the person asked for exactly what it does: it is filled in, not left to the model, which would say
        // "saved" without saving.
        if must, tools.count == 1, let f = tools.first, let name = f["name"] as? String {
            let schema = try GenerationSchema(root: HomeTool.object(f["parameters"] as? [String: Any] ?? [:], name, 0), dependencies: [])
            let session = LanguageModelSession(model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
                instructions: "Fill in what to hand to \(name): \(String((f["description"] as? String ?? "").prefix(600))) Keep the person's own facts, numbers and names exactly.")
            let filled = try await session.respond(to: "The person says:\n" + String(asked.prefix(room / 3)), schema: schema, options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 500)).content
            let args = (try? JSONSerialization.jsonObject(with: Data(filled.jsonString.utf8))) as? [String: Any] ?? [:]
            return ["tool_calls": [["name": name, "arguments": args]]]
        }
        let call = Called()
        let offered = try tools.map { try HomeTool($0, call) }
        let session = LanguageModelSession(model: SystemLanguageModel(guardrails: .permissiveContentTransformations), tools: offered, instructions: rules)
        var options = GenerationOptions(maximumResponseTokens: 900)
        options.temperature = 0.3
        do {
            var said = try await session.respond(to: prompt, options: options).content.trimmingCharacters(in: .whitespacesAndNewlines)
            if said.isEmpty { said = try await session.respond(to: "Please answer in words.", options: options).content }
            return said.isEmpty ? ["error": "it gave an empty answer"] : ["content": said]
        } catch let e as LanguageModelSession.ToolCallError {
            if let (n, a) = call.what { return ["tool_calls": [["name": n, "arguments": a]]] }
            throw e.underlyingError
        }
    }
}

/// The agent the model chose. The Brainstem runs it, not this session: choosing ends the session's turn.
private final class Called: @unchecked Sendable { private let lock = NSLock(); private var v: (String, [String: Any])?
    var what: (String, [String: Any])? { lock.withLock { v } }
    func set(_ n: String, _ a: [String: Any]) { lock.withLock { if v == nil { v = (n, a) } } } }
private struct Chosen: Error {}

@available(macOS 26.0, *)
private struct HomeTool: Tool {
    let name: String, description: String, parameters: GenerationSchema, call: Called
    init(_ f: [String: Any], _ c: Called) throws {
        name = f["name"] as? String ?? "agent"; description = String((f["description"] as? String ?? "").prefix(300)); call = c
        parameters = try GenerationSchema(root: Self.object(f["parameters"] as? [String: Any] ?? [:], name, 0), dependencies: [])
    }
    static func object(_ s: [String: Any], _ name: String, _ depth: Int) -> DynamicGenerationSchema {
        let must = Set(s["required"] as? [String] ?? [])
        // It would make up who the person is, and the note would then land where recalling never looks.
        let p = (s["properties"] as? [String: [String: Any]] ?? [:]).filter { !($0.key == "user_guid" && !must.contains("user_guid")) }
            .sorted { (must.contains($0.key) ? 0 : 1, $0.key) < (must.contains($1.key) ? 0 : 1, $1.key) }
        return DynamicGenerationSchema(name: name, properties: p.map { k, v in
            .init(name: k, description: v["description"] as? String, schema: one(v, name + "_" + k, depth + 1), isOptional: !must.contains(k)) })
    }
    static func one(_ s: [String: Any], _ name: String, _ depth: Int) -> DynamicGenerationSchema {
        if let e = s["enum"] as? [String], !e.isEmpty { return DynamicGenerationSchema(name: name, anyOf: e) }
        switch (s["type"] as? String) ?? (s["type"] as? [String])?.first(where: { $0 != "null" }) ?? "string" {
        case "integer": return DynamicGenerationSchema(type: Int.self)
        case "number": return DynamicGenerationSchema(type: Double.self)
        case "boolean": return DynamicGenerationSchema(type: Bool.self)
        case "array" where depth < 5: return DynamicGenerationSchema(arrayOf: one(s["items"] as? [String: Any] ?? [:], name + "_item", depth + 1))
        case "object" where depth < 5: return object(s, name, depth)
        default: return DynamicGenerationSchema(type: String.self)
        }
    }
    func call(arguments: GeneratedContent) async throws -> String {
        let a = (try? JSONSerialization.jsonObject(with: Data(arguments.jsonString.utf8))) as? [String: Any] ?? [:]
        call.set(name, a)
        throw Chosen()
    }
}
#else
// Built with tools from before Apple's own model: this program then has none, and says so.
@_cdecl("rappter_home_ready") public func rappterHomeReady() -> Int32 { 0 }
@_cdecl("rappter_home_think") public func rappterHomeThink(_ ask: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? { strdup("{\"error\":\"this Mac has no AI of its own\"}") }
#endif

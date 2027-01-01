// The ears of `raptr` on a call. The listening itself is the app's (app/native/Over.swift); this says when somebody has finished.
// In: "listen" or "stop", a line each. Out: a line of JSON each. It ends when nobody is there to read it, and the microphone with it.
// Arguments are recordings to hear in place of the microphone, one for each time it listens.
import AVFoundation
import Foundation

public typealias WordsCallback = @convention(c) (Int64, UnsafePointer<CChar>) -> Void

private final class Now: @unchecked Sendable {
    static let it = Now()
    private let lock = NSLock()
    private var words = "", at = 0.0, turn: Int64 = 0, want = false, asked = false
    func ask(_ on: Bool) { lock.withLock { want = on; asked = true } }
    /// What was asked for since the last look.
    func next() -> Bool? { lock.withLock { guard asked else { return nil }; asked = false; return want } }
    func begin() -> Int64 { lock.withLock { turn += 1; words = ""; at = 0; return turn } }
    func hear(_ id: Int64, _ text: String) { lock.withLock { guard id == turn, text != words else { return }; words = text; at = ProcessInfo.processInfo.systemUptime } }
    var heard: (String, Double) { lock.withLock { (words, ProcessInfo.processInfo.systemUptime - at) } }
}

private func tell(_ what: [String: String]) {
    guard let data = try? JSONSerialization.data(withJSONObject: what) else { return }
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}

@main struct Call {
    static func main() {
        var files = Array(CommandLine.arguments.dropFirst()); let recorded = !files.isEmpty
        if !recorded {
            let wait = DispatchSemaphore(value: 0); nonisolated(unsafe) var allowed = false
            AVCaptureDevice.requestAccess(for: .audio) { allowed = $0; wait.signal() }
            wait.wait()
            guard allowed else { tell(["state": "denied"]); return }
        }
        Thread.detachNewThread { while let line = readLine() { Now.it.ask(line == "listen") }; exit(0) }
        tell(["state": "ready"])
        var on = false, retry = 0.0, shown = ""
        while true {
            Thread.sleep(forTimeInterval: 0.1)
            let asked = Now.it.next()
            if asked == false { rappterOverDone(); on = false; retry = 0 }
            if asked == true || (retry > 0 && ProcessInfo.processInfo.systemUptime > retry) {
                let id = Now.it.begin(), file = recorded ? (files.isEmpty ? nil : files.removeFirst()) : nil; shown = ""
                if recorded && file == nil { on = false; continue }
                let hear: WordsCallback = { Now.it.hear($0, String(cString: $1)) }
                let began = file.map { $0.withCString { rappterOver(id, $0, hear) } } ?? rappterOver(id, nil, hear)
                on = began == 0; retry = began == 2 ? ProcessInfo.processInfo.systemUptime + 5 : 0
                tell(["state": began == 0 ? "listening" : began == 1 ? "no microphone" : "fetching"])
            }
            guard on else { continue }
            let (words, still) = Now.it.heard; if words.isEmpty { continue }
            if words != shown { shown = words; tell(["words": words]) }
            // Finished: it is quiet, and the words for the last sound are there. They come after the voice, so a sound without any is
            // waited for. In a loud room it never is quiet, and then only the words count.
            let quiet = rappterOverQuiet(), all = still + 0.15 < quiet
            if (quiet > 1.1 && still > (all ? 1.5 : 2.2)) || still > 4 { on = false; rappterOverDone(); tell(["said": words]) }
        }
    }
}

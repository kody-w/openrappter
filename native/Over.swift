// Hearing somebody talk over the creature: the microphone with the Mac's own sound taken out of it, turned into words on
// this Mac while they are said. Needs macOS 26 (SpeechAnalyzer); before that the hold keys are how to cut in.
import AVFoundation
import Foundation
import Speech

/// When a voice was last heard. The words come later than the voice, and on a busy Mac much later.
private final class Voice: @unchecked Sendable {
    static let last = Voice()
    private let lock = NSLock()
    private var at: Double?, floor: Float = 0.004
    func begin() { lock.withLock { at = nil; floor = 0.004 } }
    func hear(_ b: AVAudioPCMBuffer) {
        guard let d = b.floatChannelData, b.frameLength > 0 else { return }
        var sum: Float = 0
        for i in 0..<Int(b.frameLength) { sum += d[0][i] * d[0][i] }
        let level = (sum / Float(b.frameLength)).squareRoot()
        lock.withLock {
            // What always sounds in this room is its quiet: it is learned slowly upwards and at once downwards.
            floor = level < floor ? max(level, 0.0005) : min(floor * 1.01, 0.05)
            if level > max(0.008, floor * 4) { at = ProcessInfo.processInfo.systemUptime }
        }
    }
    var quiet: Double { lock.withLock { at.map { ProcessInfo.processInfo.systemUptime - $0 } ?? -1 } }
}
/// Seconds since a voice was last heard by the ears that hear over it; below zero when none was.
@_cdecl("rappter_over_quiet") public func rappterOverQuiet() -> Double { Voice.last.quiet }

@available(macOS 26.0, *)
private actor OverEars {
    static let one = OverEars()
    private var engine: AVAudioEngine?, feed: AsyncStream<AnalyzerInput>.Continuation?, work: [Task<Void, Never>] = [], analyzer: SpeechAnalyzer?

    private var over: Int64 = 0   // up to this one nobody waits any more

    /// Nobody waited for `id` to begin: it ends as soon as it has.
    func tooLate(_ id: Int64) async { over = max(over, id); await stop() }

    /// `file`: hear this recording, at the pace it was spoken, in place of the microphone (proofs).
    func start(_ id: Int64, _ file: String?, _ partial: @escaping WordsCallback) async -> Int32 {
        let r = await begin(id, file, partial)
        if id <= over { await stop(); return 2 }
        return r
    }
    private func begin(_ id: Int64, _ file: String?, _ partial: @escaping WordsCallback) async -> Int32 {
        await stop()
        Voice.last.begin()
        guard SpeechTranscriber.isAvailable, let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale.current) else { return 2 }
        let hears = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
        if await AssetInventory.status(forModules: [hears]) != .installed {
            // On this Mac but not yet given to this program: that is quick. Not on this Mac: fetched beside the work, for next time.
            let here = await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == locale.identifier(.bcp47) }
            let fetch = Task.detached { try? await AssetInventory.assetInstallationRequest(supporting: [hears])?.downloadAndInstall() }
            if !here { return 2 }
            _ = await fetch.value
            guard await AssetInventory.status(forModules: [hears]) == .installed else { return 2 }
        }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [hears]) else { return 2 }
        let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
        let analyzer = SpeechAnalyzer(modules: [hears])
        (self.feed, self.analyzer) = (feed, analyzer)
        work.append(Task {
            var settled = ""
            do {
                for try await r in hears.results {
                    let words = String(r.text.characters)
                    (settled + words).withCString { partial(id, $0) }
                    if r.isFinal { settled += words + " " }
                }
            } catch {}
        })
        do { try await analyzer.start(inputSequence: stream) } catch { await stop(); return 2 }
        if let file {
            work.append(Task.detached { await Self.play(file, format, feed) })
            return 0
        }
        if id <= over { return 2 }
        let engine = AVAudioEngine(), input = engine.inputNode
        do { try input.setVoiceProcessingEnabled(true) } catch { await stop(); return 1 }   // Without this it would hear itself.
        input.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
        let from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0, let one = AVAudioFormat(standardFormatWithSampleRate: from.sampleRate, channels: 1), let turn = AVAudioConverter(from: one, to: format) else { await stop(); return 1 }
        input.installTap(onBus: 0, bufferSize: 2048, format: from) { b, _ in
            // Voice processing gives several channels; the first is the person.
            guard let m = AVAudioPCMBuffer(pcmFormat: one, frameCapacity: b.frameLength), let i = b.floatChannelData, let o = m.floatChannelData else { return }
            m.frameLength = b.frameLength
            o[0].update(from: i[0], count: Int(b.frameLength))
            Voice.last.hear(m)
            if let c = Self.convert(m, turn, format) { feed.yield(AnalyzerInput(buffer: c)) }
        }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); await stop(); return 1 }
        self.engine = engine
        return 0
    }

    static func convert(_ b: AVAudioPCMBuffer, _ c: AVAudioConverter, _ to: AVAudioFormat) -> AVAudioPCMBuffer? {
        guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(b.frameLength) * to.sampleRate / b.format.sampleRate) + 64) else { return nil }
        var given = false, e: NSError?
        c.convert(to: out, error: &e) { _, s in if given { s.pointee = .noDataNow; return nil }; given = true; s.pointee = .haveData; return b }
        return e == nil && out.frameLength > 0 ? out : nil
    }

    static func play(_ path: String, _ format: AVAudioFormat, _ feed: AsyncStream<AnalyzerInput>.Continuation) async {
        guard let f = try? AVAudioFile(forReading: URL(fileURLWithPath: path)), let c = AVAudioConverter(from: f.processingFormat, to: format) else { return }
        let step = AVAudioFrameCount(f.processingFormat.sampleRate / 10)
        while !Task.isCancelled, f.framePosition < f.length, let b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: step) {
            guard (try? f.read(into: b, frameCount: step)) != nil else { return }
            Voice.last.hear(b)
            if let c = convert(b, c, format) { feed.yield(AnalyzerInput(buffer: c)) }
            try? await Task.sleep(for: .milliseconds(100))
        }
        // The room is quiet afterwards.
        while !Task.isCancelled, let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(format.sampleRate / 10)) {
            b.frameLength = b.frameCapacity
            feed.yield(AnalyzerInput(buffer: b))
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    func stop() async {
        if let e = engine { e.inputNode.removeTap(onBus: 0); e.stop(); engine = nil }
        feed?.finish(); feed = nil
        work.forEach { $0.cancel() }; work = []
        await analyzer?.cancelAndFinishNow(); analyzer = nil
    }
}

private func wait(_ seconds: Double = 8, _ job: @escaping @Sendable () async -> Int32) -> Int32? {
    let done = DispatchSemaphore(value: 0)
    nonisolated(unsafe) var out: Int32 = 2
    Task.detached { out = await job(); done.signal() }
    return done.wait(timeout: .now() + seconds) == .success ? out : nil
}

/// 0 listening, 1 no microphone, 2 not on this Mac. `file` may be null (the microphone).
@_cdecl("rappter_over") public func rappterOver(_ id: Int64, _ file: UnsafePointer<CChar>?, _ partial: @escaping WordsCallback) -> Int32 {
    guard #available(macOS 26.0, *) else { return 2 }
    let f = file.map { String(cString: $0) }
    if let r = wait(3, { await OverEars.one.start(id, f, partial) }) { return r }
    if #available(macOS 26.0, *) { Task.detached { await OverEars.one.tooLate(id) } }
    return 2
}
@_cdecl("rappter_over_done") public func rappterOverDone() {
    guard #available(macOS 26.0, *) else { return }
    _ = wait { await OverEars.one.stop(); return 0 }
}

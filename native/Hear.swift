// What is said in a voice memo, a talk or a video, as words with their minutes, written down on this Mac by its own listener
// (macOS 26). Nothing is sent anywhere, and nothing is played. Called from native/Read.swift.
import AVFoundation
import Speech

/// Kinds of files that hold sound.
let soundFiles: Set<String> = ["m4a", "mp3", "wav", "aif", "aiff", "caf", "aac", "flac", "opus", "ogg", "amr", "mp4", "m4v", "mov", "3gp", "qta"]

private func clock(_ t: Double) -> String {
    let s = Int(max(t, 0))
    return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
}

@available(macOS 26.0, *)
private struct Piece { let from: Double, to: Double, words: String, sure: Double }

/// Listen to the file, or only its first `most` seconds, in one language.
@available(macOS 26.0, *)
private func listen(_ url: URL, _ track: AVAssetTrack, _ asset: AVURLAsset, _ locale: Locale, most: Double?) async throws -> [Piece] {
    let hears = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange, .transcriptionConfidence])
    if await AssetInventory.status(forModules: [hears]) != .installed { try await AssetInventory.assetInstallationRequest(supporting: [hears])?.downloadAndInstall() }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [hears]) else { return [] }
    let reader = try AVAssetReader(asset: asset)
    if let most { reader.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: most, preferredTimescale: 600)) }
    let out = AVAssetReaderTrackOutput(track: track, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: format.sampleRate, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
    reader.add(out)
    guard reader.startReading() else { throw reader.error ?? CocoaError(.fileReadUnknown) }
    guard let plain = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: format.sampleRate, channels: 1, interleaved: true) else { return [] }
    let turn = plain == format ? nil : AVAudioConverter(from: plain, to: format)
    let analyzer = SpeechAnalyzer(modules: [hears])
    let (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
    let got = Task { () -> [Piece] in
        var all: [Piece] = []
        for try await r in hears.results where r.isFinal {
            let sure = r.text.runs.compactMap { $0.transcriptionConfidence }
            let from = r.range.start.seconds, words = String(r.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
            if !words.isEmpty { all.append(Piece(from: from, to: r.range.end.seconds, words: words, sure: sure.isEmpty ? 0 : sure.reduce(0, +) / Double(sure.count))) }
        }
        return all
    }
    try await analyzer.start(inputSequence: stream)
    while let s = out.copyNextSampleBuffer() {
        let n = CMSampleBufferGetNumSamples(s)
        guard n > 0, let b = AVAudioPCMBuffer(pcmFormat: plain, frameCapacity: AVAudioFrameCount(n)), let block = CMSampleBufferGetDataBuffer(s), let to = b.int16ChannelData else { continue }
        b.frameLength = AVAudioFrameCount(n)
        guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: min(CMBlockBufferGetDataLength(block), n * 2), destination: to[0]) == noErr else { continue }
        if let turn { if let c = OverEars.convert(b, turn, format) { feed.yield(AnalyzerInput(buffer: c)) } } else { feed.yield(AnalyzerInput(buffer: b)) }
    }
    feed.finish()
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    return try await got.value
}

/// (0, words); 1 it can't be opened, 3 this Mac's listener is not there, 5 there is no sound in it.
func heard(_ url: URL) async -> (Int32, String) {
    guard #available(macOS 26.0, *), SpeechTranscriber.isAvailable else { return (3, "") }
    let asset = AVURLAsset(url: url)
    guard let tracks = try? await asset.loadTracks(withMediaType: .audio), let long = try? await asset.load(.duration).seconds else { return (1, "") }
    guard let track = tracks.first else { return (5, "") }
    // The person's own languages that this Mac can hear already; the one it understands best is the one that is spoken.
    let here = Set(await SpeechTranscriber.installedLocales.map { $0.identifier(.bcp47) })
    var able: [Locale] = []
    for l in [Locale.current] + Locale.preferredLanguages.map(Locale.init(identifier:)) + [Locale(identifier: "en-US")] {
        if let s = await SpeechTranscriber.supportedLocale(equivalentTo: l), !able.contains(where: { $0.language.languageCode == s.language.languageCode }), able.isEmpty || here.contains(s.identifier(.bcp47)) { able.append(s) }
    }
    guard var best = able.first else { return (3, "") }
    do {
        if able.count > 1 {
            var top = -1.0
            for l in able.prefix(4) {
                let p = try await listen(url, track, asset, l, most: 40), n = p.reduce(0) { $0 + $1.words.count }
                let sure = n == 0 ? 0 : p.reduce(0) { $0 + $1.sure * Double($1.words.count) } / Double(n)
                if sure > top { (top, best) = (sure, l) }
            }
        }
        let all = try await listen(url, track, asset, best, most: nil)
        let n = all.reduce(0) { $0 + $1.words.count }, sure = n == 0 ? 0 : all.reduce(0) { $0 + $1.sure * Double($1.words.count) } / Double(n)
        let name = Locale(identifier: "en").localizedString(forLanguageCode: best.language.languageCode?.identifier ?? "") ?? best.identifier
        let head = "[\(clock(long)) of sound, written down by listening in \(name)" + (n > 0 && sure < 0.5 ? "; I understood it badly: it may be another language, or noisy" : "") + "]"
        if n == 0 { return (0, head + "\n[Nobody speaks in it, or I could not make out a word.]") }
        // A new line after a pause, or when one has grown long; each with the minute it begins at.
        var lines: [(Double, String)] = [], last = -9.0
        for p in all {
            if let l = lines.last, p.from - last < 1.5, l.1.count < 400 { lines[lines.count - 1].1 += " " + p.words } else { lines.append((p.from, p.words)) }
            last = p.to
        }
        return (0, head + "\n" + lines.map { "[\(clock($0.0))] \($0.1)" }.joined(separator: "\n"))
    } catch { return (1, "") }
}

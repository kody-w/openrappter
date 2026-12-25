// What is said in a voice memo, a talk or a video, as words with their minutes, written down on this Mac by its own listener
// (macOS 26). Nothing is sent anywhere, and nothing is played. Called from native/Read.swift.
import AVFoundation
import SoundAnalysis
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

/// What else is to be heard, told by the Mac's own ear for kinds of sound: music, laughter, a dog. "" when there is nothing sure to say.
private final class Ear: NSObject, SNResultsObserving {
    var heard: [String: (first: Double, times: Int)] = [:], windows = 0
    func request(_ request: SNRequest, didProduce result: SNResult) {
        guard let r = result as? SNClassificationResult else { return }
        windows += 1
        for c in r.classifications.prefix(5) where c.confidence > 0.6 {
            let old = heard[c.identifier] ?? (r.timeRange.start.seconds, 0)
            heard[c.identifier] = (old.first, old.times + 1)
        }
    }
}
private func besides(_ track: AVAssetTrack, _ asset: AVURLAsset) -> String {
    let rate = 16000.0, ear = Ear()
    guard let reader = try? AVAssetReader(asset: asset), let plain = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true),
          let kinds = try? SNClassifySoundRequest(classifierIdentifier: .version1) else { return "" }
    let analyzer = SNAudioStreamAnalyzer(format: plain)
    guard (try? analyzer.add(kinds, withObserver: ear)) != nil else { return "" }
    reader.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: 600, preferredTimescale: 600))
    let out = AVAssetReaderTrackOutput(track: track, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
    reader.add(out)
    guard reader.startReading() else { return "" }
    var at: AVAudioFramePosition = 0, loudest = 0
    while let s = out.copyNextSampleBuffer() {
        let n = CMSampleBufferGetNumSamples(s)
        guard n > 0, let b = AVAudioPCMBuffer(pcmFormat: plain, frameCapacity: AVAudioFrameCount(n)), let block = CMSampleBufferGetDataBuffer(s), let to = b.int16ChannelData else { continue }
        b.frameLength = AVAudioFrameCount(n)
        guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: min(CMBlockBufferGetDataLength(block), n * 2), destination: to[0]) == noErr else { continue }
        for x in 0..<n { loudest = max(loudest, abs(Int(to[0][x]))) }
        analyzer.analyze(b, atAudioFramePosition: at); at += AVAudioFramePosition(n)
    }
    analyzer.completeAnalysis()
    if at > 0, loudest < 33 { return "[It is silent: there is no sound in it that anybody could hear.]" }   // a thousandth of the loudest
    let dull: Set<String> = ["speech", "silence", "sound_effect"]
    let sure = ear.heard.filter { !dull.contains($0.key) }.sorted { ($1.value.times, $0.key) < ($0.value.times, $1.key) }.prefix(4)
    if sure.isEmpty { return "" }
    let told = sure.map { one -> String in
        let name = one.key.replacingOccurrences(of: "_", with: " ")
        return one.value.times * 2 > ear.windows ? name + " most of the time" : name + " at " + clock(one.value.first)
    }
    return "[Besides words, by the kind of sound, which can be wrong: " + told.joined(separator: ", ") + ".]"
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
        let more = besides(track, asset), also = more.isEmpty ? "" : "\n" + more
        if n == 0 { return (0, head + (more.hasPrefix("[It is silent") ? also : "\n[Nobody speaks in it, or I could not make out a word.]" + also)) }
        let film = ["mov", "mp4", "m4v"].contains(url.pathExtension.lowercased())   // of a film also where it ends: so that a part can be cut out
        // A new line after a pause, or when one has grown long; each with the minute it begins at.
        var lines: [(Double, String)] = [], ends: [Double] = [], last = -9.0
        for p in all {
            if let l = lines.last, p.from - last < 1.5, l.1.count < 400 { lines[lines.count - 1].1 += " " + p.words } else { lines.append((p.from, p.words)); ends.append(p.to) }
            ends[ends.count - 1] = p.to; last = p.to
        }
        let told = zip(lines, ends).map { l, e in "[" + clock(l.0) + (film ? "-" + clock(e.rounded(.up)) : "") + "] " + l.1 }
        return (0, head + also + "\n" + told.joined(separator: "\n"))
    } catch { return (1, "") }
}

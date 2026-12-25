// Slides as a film (`openrappter --photo <new.mp4>` with "film", for agents/make_file_agent.py): each photo comes a little nearer
// while it is shown, one slide melts into the next, and a piece of music the person has plays under it. The Mac writes it itself.
import AVFoundation
import CoreGraphics
import Foundation

private var across: Int { slidesStand ? 1080 : 1920 }
private var high: Int { slidesStand ? 1920 : 1080 }
private let each: Int32 = 25, melt = 0.8

private func sheet() -> CGContext? {
    let c = CGContext(data: nil, width: across, height: high, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    c?.interpolationQuality = .high; c?.scaleBy(x: CGFloat(across) / slideSize.width, y: CGFloat(high) / slideSize.height); return c
}
/// How long a slide stands: long enough to read it, and never shorter than a look takes.
private func stands(_ s: [String: Any]) -> Double {
    let runs = (s["title"] as? [[Any]] ?? []) + (s["lines"] as? [[String: Any]] ?? []).flatMap { $0["runs"] as? [[Any]] ?? [] } + (s["rows"] as? [[Any]] ?? []).flatMap { $0 }.flatMap { $0 as? [[Any]] ?? [] }
    let said = runs.compactMap { $0.first as? String }.flatMap { $0.split(separator: " ") }.count
    return min(15, max(4, 1.8 + Double(said) / 2.6))
}

/// The sound in a file, and how long it is. The file itself is kept open with it.
private func heard(_ at: String) -> (AVURLAsset, AVAssetTrack, CMTime)? {
    let from = AVURLAsset(url: URL(fileURLWithPath: at)), wait = DispatchSemaphore(value: 0)
    var track: AVAssetTrack?, lasts = CMTime.zero
    Task { track = try? await from.loadTracks(withMediaType: .audio).first; if let track { lasts = (try? await track.load(.timeRange).duration) ?? .zero }; wait.signal() }
    wait.wait()
    return track.flatMap { lasts.seconds > 0.2 ? (from, $0, lasts) : nil }
}

/// A short film of theirs on a slide: its pictures one after another, upright as it was held, in the colors of a screen.
private final class Clip {
    static let most = 120.0
    let file: AVURLAsset, seconds: Double, cut: Bool, begins: Double
    private let reader: AVAssetReader, out: AVAssetReaderVideoCompositionOutput
    private var now: CGImage?, next: (CGImage, Double)?, over = false
    var ground: (soft: CGImage?, place: CGRect)?
    /// `part`: only from that second to that one.
    init?(_ at: String, _ part: [Double] = []) {
        let from = AVURLAsset(url: URL(fileURLWithPath: at)), wait = DispatchSemaphore(value: 0)
        var tracks: [AVAssetTrack] = [], lasts = 0.0, look: AVMutableVideoComposition?
        Task {
            tracks = (try? await from.loadTracks(withMediaType: .video)) ?? []
            lasts = (try? await from.load(.duration).seconds) ?? 0
            look = try? await AVMutableVideoComposition.videoComposition(withPropertiesOf: from)
            wait.signal()
        }
        wait.wait()
        guard !tracks.isEmpty, lasts > 0.3, let look, look.renderSize.width > 1, let r = try? AVAssetReader(asset: from) else { return nil }
        look.frameDuration = CMTime(value: 1, timescale: each)
        look.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2; look.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2; look.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
        let o = AVAssetReaderVideoCompositionOutput(videoTracks: tracks, videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        o.videoComposition = look; o.alwaysCopiesSampleData = false
        guard r.canAdd(o) else { return nil }
        r.add(o)
        let first = max(0, part.first ?? 0), end = min(lasts, part.count > 1 ? part[1] : lasts), wanted = end - first
        guard wanted > 0.3 else { return nil }
        r.timeRange = CMTimeRange(start: CMTime(seconds: first, preferredTimescale: 600), duration: CMTime(seconds: min(wanted, Clip.most), preferredTimescale: 600))
        guard r.startReading() else { return nil }
        file = from; seconds = min(wanted, Clip.most); cut = wanted > Clip.most; begins = first; reader = r; out = o
        guard let one = read() else { return nil }
        now = one.0
    }
    private func read() -> (CGImage, Double)? {
        guard !over, let s = out.copyNextSampleBuffer(), let b = CMSampleBufferGetImageBuffer(s) else { over = true; return nil }
        CVPixelBufferLockBaseAddress(b, .readOnly); defer { CVPixelBufferUnlockBaseAddress(b, .readOnly) }
        let c = CGContext(data: CVPixelBufferGetBaseAddress(b), width: CVPixelBufferGetWidth(b), height: CVPixelBufferGetHeight(b), bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b),
                          space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        guard let i = c?.makeImage() else { return nil }
        return (i, CMSampleBufferGetPresentationTimeStamp(s).seconds - begins)
    }
    /// The picture of that moment; after the end the last one stays.
    func at(_ t: Double) -> CGImage? {
        while true {
            if next == nil { next = read() }
            guard let n = next, n.1 <= t + 0.001 else { return now }
            now = n.0; next = nil
        }
    }
    /// Where it stands in that box: filling it, or whole over a soft copy when it was held the other way.
    func into(_ box: CGRect) -> (soft: CGImage?, place: CGRect) {
        if let ground { return ground }
        guard let i = now else { return (nil, box) }
        let w = CGFloat(i.width), h = CGFloat(i.height), soft = laid(i, box.width / box.height)
        let k = soft == nil ? max(box.width / w, box.height / h) : min(box.width / w, box.height / h)
        let g = (soft, CGRect(x: box.midX - w * k / 2, y: box.midY - h * k / 2, width: w * k, height: h * k))
        ground = g; return g
    }
}

func film(_ all: [[String: Any]], _ v: [String: Any], _ to: URL) -> [String: Any] {
    if all.isEmpty { return ["error": "Nothing to show."] }
    slidesStand = v["stands"] as? Bool ?? false
    let colors = slideColors(v["color"])
    var long = all.map(stands)
    if let want = (v["seconds"] as? NSNumber)?.doubleValue, want > 0 { let k = want / long.reduce(0, +); long = long.map { max(1.6, $0 * k) } }
    // A voice that tells it: a slide stays until all is said.
    var told = all.map { ($0["voice"] as? String).flatMap(heard) }
    // A film of theirs stands as long as it lasts, with its own sound where nobody speaks over it.
    var clips: [Int: Clip] = [:], own: Set<Int> = [], starts: [Int: CMTime] = [:]
    for (n, s) in all.enumerated() where s["clip"] as? Bool == true {
        guard let at = s["photo"] as? String, let c = Clip(at, s["part"] as? [Double] ?? []) else { return ["photo": n] }
        clips[n] = c; long[n] = max(1.6, c.seconds)
        if told[n] == nil, let h = heard(at) { told[n] = (h.0, h.1, CMTimeMinimum(h.2, CMTime(seconds: c.seconds, preferredTimescale: 600))); own.insert(n); starts[n] = CMTime(seconds: c.begins, preferredTimescale: 600) }
    }
    for (n, t) in told.enumerated() { if let t, !own.contains(n) { long[n] = max(long[n], t.2.seconds + (n == 0 ? 1.4 : 1.7)) } }
    let short = clips.filter { $0.value.cut }.map { $0.key + 1 }.sorted()
    let ends = long.reduce(into: [Double]()) { $0.append(($1) + ($0.last ?? 0)) }, whole = ends.last!, frames = Int((whole * Double(each)).rounded())

    // The music first: a file that can't be played shall not cost a film.
    var sound: (AVAssetReader, AVAssetReaderAudioMixOutput)?
    let tells = told.contains { $0 != nil }
    func begins(_ n: Int) -> Double { (n == 0 ? 0 : ends[n - 1]) + (own.contains(n) ? 0 : n == 0 ? 0.6 : 0.9) }
    if v["music"] is String || tells {
        let room = AVMutableComposition(), mix = AVMutableAudioMix(), end = CMTime(seconds: whole, preferredTimescale: 600)
        func time(_ s: Double) -> CMTime { CMTime(seconds: s, preferredTimescale: 600) }
        if let at = v["music"] as? String {
            guard let (file, track, lasts) = heard(at), let into = room.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { return ["error": "That music can't be played here."] }
            var at = CMTime.zero
            while at < end {   // shorter than the film: it begins again
                let part = CMTimeMinimum(lasts, CMTimeSubtract(end, at))
                guard (try? into.insertTimeRange(CMTimeRange(start: .zero, duration: part), of: track, at: at)) != nil else { return ["error": "That music can't be played here."] }
                at = CMTimeAdd(at, part)
            }
            withExtendedLifetime(file) {}   // a track lives only as long as its file is held
            // Under a voice it stays in the back, and comes up again where nobody speaks for a while.
            let soft = AVMutableAudioMixInputParameters(track: into), out = min(3, whole / 4)
            var spoken: [(Double, Double)] = []
            for (n, t) in told.enumerated() {
                guard let t else { continue }
                let from = begins(n), to = from + t.2.seconds
                if let last = spoken.last, from - last.1 < 4 { spoken[spoken.count - 1].1 = to } else { spoken.append((from < 4 ? 0 : from, to)) }
            }
            if let last = spoken.last, whole - last.1 < 4 { spoken[spoken.count - 1].1 = whole }
            func loud(_ t: Double) -> Double {
                var v = 1.0
                for (a, b) in spoken { v = min(v, t < a ? min(1, 0.2 + 0.8 * (a - t) / 0.8) : t > b ? min(1, 0.2 + 0.8 * (t - b) / 0.8) : 0.2) }
                return v * min(1, max(0, t / 0.6)) * min(1, max(0, (whole - t) / out))
            }
            var marks: [Double] = [0, 0.6, whole - out, whole]
            for (a, b) in spoken { marks += [a - 0.8, a, b, b + 0.8] }
            marks = Set(marks.filter { $0 >= 0 && $0 <= whole }.map { ($0 * 600).rounded() / 600 }).sorted()
            for (a, b) in zip(marks, marks.dropFirst()) { soft.setVolumeRamp(fromStartVolume: Float(loud(a)), toEndVolume: Float(loud(b)), timeRange: CMTimeRange(start: time(a), end: time(b))) }
            mix.inputParameters = [soft]
        }
        if tells, let into = room.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            for (n, t) in told.enumerated() { if let t { guard (try? into.insertTimeRange(CMTimeRange(start: starts[n] ?? .zero, duration: t.2), of: t.1, at: time(begins(n)))) != nil else { return ["error": "The voice did not fit in."] } } }
        }
        withExtendedLifetime(told) {}
        let into = room.tracks(withMediaType: .audio)
        let wave = AVAssetReaderAudioMixOutput(audioTracks: into, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
        wave.audioMix = mix
        guard let r = try? AVAssetReader(asset: room), r.canAdd(wave) else { return ["error": "That music can't be played here."] }
        r.add(wave); sound = (r, wave)
    }

    try? FileManager.default.removeItem(at: to)
    guard let w = try? AVAssetWriter(outputURL: to, fileType: .mp4) else { return ["error": "The film could not be written."] }
    w.shouldOptimizeForNetworkUse = false   // it would write the file twice and leave the first one lying there
    let eye = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: across, AVVideoHeightKey: high,
        AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
        AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]])
    let into = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: eye, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: across, kCVPixelBufferHeightKey as String: high])
    w.add(eye)
    let ear = sound.map { _ in AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160_000]) }
    if let ear { w.add(ear) }
    guard w.startWriting(), sound.map({ $0.0.startReading() }) ?? true else { return ["error": "The film could not be written."] }
    w.startSession(atSourceTime: .zero)

    /// What a slide is made of: a photo that moves, and what stands still over it. Only the two that are shown are kept.
    typealias Layers = (photo: CGImage?, place: CGRect, still: CGImage)
    var kept: [Int: Layers] = [:], broken: Int?
    func layers(_ n: Int) -> Layers? {
        if let l = kept[n] { return l }
        kept = kept.filter { $0.key >= n - 1 }; for k in clips.keys where k < n - 1 { clips[k] = nil }
        return autoreleasepool {
            let s = all[n], place = slidePhoto(s); var photo: CGImage?
            if let place, clips[n] == nil, let at = s["photo"] as? String { photo = around(at, place.width / place.height, 2400); if photo == nil { broken = n; return nil } }
            guard let c = sheet() else { return nil }
            slide(s, n, on: c, photo: nil, colors: colors, numbered: false)
            guard let still = c.makeImage() else { return nil }
            kept[n] = (photo, place ?? .zero, still); return kept[n]
        }
    }
    func draw(_ n: Int, _ t: Double, _ c: CGContext, _ alpha: CGFloat) -> Bool {
        guard let l = layers(n) else { return false }
        c.saveGState(); defer { c.restoreGState() }
        c.setAlpha(alpha); c.beginTransparencyLayer(auxiliaryInfo: nil); defer { c.endTransparencyLayer() }
        if let clip = clips[n], let i = clip.at(t) {
            let g = clip.into(l.place)
            c.saveGState(); c.clip(to: l.place); if let s = g.soft { c.draw(s, in: l.place) }; c.draw(i, in: g.place); c.restoreGState()
        }
        if let p = l.photo {   // nearer on one, farther on the next
            let part = min(1, max(0, t / (long[n] + melt))), z = 1 + 0.07 * CGFloat(n % 2 == 0 ? part : 1 - part), b = l.place
            c.saveGState(); c.clip(to: b); c.draw(p, in: CGRect(x: b.midX - b.width * z / 2, y: b.midY - b.height * z / 2, width: b.width * z, height: b.height * z)); c.restoreGState()
        }
        c.draw(l.still, in: CGRect(origin: .zero, size: slideSize)); return true
    }
    func frame(_ k: Int, _ b: CVPixelBuffer) -> Bool {
        CVPixelBufferLockBaseAddress(b, []); defer { CVPixelBufferUnlockBaseAddress(b, []) }
        guard let c = CGContext(data: CVPixelBufferGetBaseAddress(b), width: across, height: high, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b), space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return false }
        c.setFillColor(CGColor(gray: 0, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: across, height: high))
        c.interpolationQuality = .medium; c.scaleBy(x: CGFloat(across) / slideSize.width, y: CGFloat(high) / slideSize.height)
        let t = Double(k) / Double(each), n = ends.firstIndex { t < $0 } ?? all.count - 1, begun = n == 0 ? 0 : ends[n - 1], here = t - begun
        if n > 0, here < melt { let a = here / melt; guard draw(n - 1, long[n - 1] + here, c, 1), draw(n, here, c, CGFloat(a * a * (3 - 2 * a))) else { return false } } else if !draw(n, here, c, 1) { return false }
        let dark = max(n == 0 ? 1 - here / 0.6 : 0, 1 - (whole - t) / 0.8)   // out of the dark at the start, into it at the end
        if dark > 0 { c.setFillColor(CGColor(gray: 0, alpha: CGFloat(min(1, dark)))); c.fill(CGRect(origin: .zero, size: slideSize)) }
        return true
    }
    let done = DispatchGroup(); var k = 0, fine = true, over = false
    done.enter()
    eye.requestMediaDataWhenReady(on: DispatchQueue(label: "film.eye", qos: .userInitiated)) {
        while !over, eye.isReadyForMoreMediaData {
            let went = k < frames && fine && autoreleasepool { () -> Bool in
                var b: CVPixelBuffer?
                guard let pool = into.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &b) == kCVReturnSuccess, let b, frame(k, b) else { return false }
                return into.append(b, withPresentationTime: CMTime(value: CMTimeValue(k), timescale: each))
            }
            if went { k += 1 } else { fine = k >= frames; over = true; eye.markAsFinished(); done.leave() }
        }
    }
    if let ear, let (_, wave) = sound {
        done.enter(); var quiet = false
        ear.requestMediaDataWhenReady(on: DispatchQueue(label: "film.ear")) {
            while !quiet, ear.isReadyForMoreMediaData {
                if let s = wave.copyNextSampleBuffer(), ear.append(s) { continue }
                quiet = true; ear.markAsFinished(); done.leave()
            }
        }
    }
    done.wait()
    if !fine { w.cancelWriting(); return broken.map { ["photo": $0] } ?? ["error": "The film could not be written."] }
    let end = DispatchSemaphore(value: 0); w.finishWriting { end.signal() }; end.wait()
    guard w.status == .completed else { try? FileManager.default.removeItem(at: to); return ["error": "The film could not be written."] }
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: to.path)
    return ["seconds": (whole * 10).rounded() / 10, "slides": all.count].merging(short.isEmpty ? [:] : ["cut after two minutes, on the slides": short]) { a, _ in a }
}

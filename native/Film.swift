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

func film(_ all: [[String: Any]], _ v: [String: Any], _ to: URL) -> [String: Any] {
    if all.isEmpty { return ["error": "Nothing to show."] }
    slidesStand = v["stands"] as? Bool ?? false
    let colors = slideColors(v["color"])
    var long = all.map(stands)
    if let want = (v["seconds"] as? NSNumber)?.doubleValue, want > 0 { let k = want / long.reduce(0, +); long = long.map { max(1.6, $0 * k) } }
    // A voice that tells it: a slide stays until all is said.
    let told = all.map { ($0["voice"] as? String).flatMap(heard) }
    for (n, t) in told.enumerated() { if let t { long[n] = max(long[n], t.2.seconds + (n == 0 ? 1.4 : 1.7)) } }
    let ends = long.reduce(into: [Double]()) { $0.append(($1) + ($0.last ?? 0)) }, whole = ends.last!, frames = Int((whole * Double(each)).rounded())

    // The music first: a file that can't be played shall not cost a film.
    var sound: (AVAssetReader, AVAssetReaderAudioMixOutput)?
    let tells = told.contains { $0 != nil }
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
            let soft = AVMutableAudioMixInputParameters(track: into), out = min(3, whole / 4), loud: Float = tells ? 0.2 : 1   // under a voice it stays in the back
            soft.setVolumeRamp(fromStartVolume: 0, toEndVolume: loud, timeRange: CMTimeRange(start: .zero, duration: time(0.6)))
            soft.setVolumeRamp(fromStartVolume: loud, toEndVolume: 0, timeRange: CMTimeRange(start: time(whole - out), duration: time(out)))
            mix.inputParameters = [soft]
        }
        if tells, let into = room.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            for (n, t) in told.enumerated() { if let t { guard (try? into.insertTimeRange(CMTimeRange(start: .zero, duration: t.2), of: t.1, at: time((n == 0 ? 0 : ends[n - 1]) + (n == 0 ? 0.6 : 0.9)))) != nil else { return ["error": "The voice did not fit in."] } } }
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
        kept = kept.filter { $0.key >= n - 1 }
        return autoreleasepool {
            let s = all[n], place = slidePhoto(s); var photo: CGImage?
            if let place, let at = s["photo"] as? String { photo = around(at, place.width / place.height, 2400); if photo == nil { broken = n; return nil } }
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
    return ["seconds": (whole * 10).rounded() / 10, "slides": all.count]
}

// A film of the person's own, as it is but shorter, or small enough for a mail: in its own shape and with its own sound,
// upright as it was held. Written on this Mac by Apple's own frameworks; nothing is sent anywhere, and the film itself is not touched.
import AVFoundation
import CoreText
import Foundation

/// Words under a film while they are said: white on a dark ground, at most three lines, clear of the edge.
private final class Under {
    let lines: [(from: Double, to: Double, says: String)]
    private var drawn: (at: Int, image: CGImage, size: CGSize)?
    init(_ given: [[Any]]) {
        lines = given.compactMap { one in
            guard one.count == 3, let a = (one[0] as? NSNumber)?.doubleValue, let b = (one[1] as? NSNumber)?.doubleValue, let w = one[2] as? String else { return nil }
            return (a, b, w)
        }
    }
    private func picture(_ n: Int, _ wide: CGFloat, _ high: CGFloat) -> (CGImage, CGSize)? {
        if let d = drawn, d.at == n { return (d.image, d.size) }
        let size = max(12, min(wide, high) * 0.052), pad = size * 0.5
        var middle = CTTextAlignment.center
        let style = withUnsafePointer(to: &middle) { p -> CTParagraphStyle in
            let one = CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: p)
            return CTParagraphStyleCreate([one], 1)
        }
        let font = CTFontCreateWithName("HelveticaNeue-Medium" as CFString, size, nil)
        let look: [NSAttributedString.Key: Any] = [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1), NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style]
        let set = CTFramesetterCreateWithAttributedString(NSAttributedString(string: lines[n].says, attributes: look))
        let room = CGSize(width: wide * 0.86, height: high * 0.4)
        let need = CTFramesetterSuggestFrameSizeWithConstraints(set, CFRange(), nil, room, nil)
        let box = CGSize(width: ceil(need.width + 2 * pad), height: ceil(need.height + pad))
        guard let c = CGContext(data: nil, width: Int(box.width), height: Int(box.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        c.addPath(CGPath(roundedRect: CGRect(origin: .zero, size: box), cornerWidth: pad * 0.6, cornerHeight: pad * 0.6, transform: nil))
        c.setFillColor(CGColor(gray: 0, alpha: 0.62)); c.fillPath()
        let inside = CGRect(x: pad, y: pad / 2, width: box.width - 2 * pad, height: box.height - pad)
        CTFrameDraw(CTFramesetterCreateFrame(set, CFRange(), CGPath(rect: inside, transform: nil), nil), c)
        guard let i = c.makeImage() else { return nil }
        drawn = (n, i, box); return (i, box)
    }
    func write(on s: CMSampleBuffer) {
        let t = CMSampleBufferGetPresentationTimeStamp(s).seconds
        guard let n = lines.lastIndex(where: { $0.from <= t && t < $0.to }), let b = CMSampleBufferGetImageBuffer(s) else { return }
        CVPixelBufferLockBaseAddress(b, []); defer { CVPixelBufferUnlockBaseAddress(b, []) }
        let w = CVPixelBufferGetWidth(b), h = CVPixelBufferGetHeight(b)
        guard let (i, size) = picture(n, CGFloat(w), CGFloat(h)),
              let c = CGContext(data: CVPixelBufferGetBaseAddress(b), width: w, height: h, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b), space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return }
        c.draw(i, in: CGRect(x: (CGFloat(w) - size.width) / 2, y: CGFloat(h) * 0.055, width: size.width, height: size.height))
    }
}

/// `from` and `to` in seconds; `budget` in bytes: the most it may weigh (0: as good as it is).
func cutOut(_ at: String, from: Double, to end: Double?, budget: Double, words: [[Any]] = [], into place: URL, press harder: Double = 1) -> [String: Any] {
    let film = AVURLAsset(url: URL(fileURLWithPath: at)), wait = DispatchSemaphore(value: 0)
    var pictures: [AVAssetTrack] = [], sounds: [AVAssetTrack] = [], lasts = 0.0, look: AVMutableVideoComposition?, rate = 0.0, speed = 30.0
    Task {
        pictures = (try? await film.loadTracks(withMediaType: .video)) ?? []
        sounds = (try? await film.loadTracks(withMediaType: .audio)) ?? []
        lasts = (try? await film.load(.duration).seconds) ?? 0
        look = try? await AVMutableVideoComposition.videoComposition(withPropertiesOf: film)
        if let one = pictures.first {
            rate = Double((try? await one.load(.estimatedDataRate)) ?? 0)
            speed = Double((try? await one.load(.nominalFrameRate)) ?? 30)
        }
        wait.signal()
    }
    wait.wait()
    guard !pictures.isEmpty, lasts > 0, let look, look.renderSize.width > 1, look.renderSize.height > 1 else { return ["error": "That film can't be opened."] }
    let stop = min(lasts, end ?? lasts), long = stop - from
    guard from >= 0, long > 0.3 else { return ["error": "That part does not lie in it.", "it lasts": lasts] }

    // How good it can be: what it was, or what the budget leaves for each second, on as many dots as that carries.
    let voice = sounds.isEmpty ? 0.0 : budget > 0 && long > 600 ? 64_000.0 : 128_000.0
    var bits = min(max(rate, 1_000_000), 20_000_000)
    if budget > 0 { bits = min(bits, budget * 8 / long - voice) * harder }
    if bits < 120_000 { return ["error": "It is too long to become that small.", "it lasts": lasts] }
    let most: Double = budget <= 0 ? 3840 : bits > 2_500_000 ? 1920 : bits > 900_000 ? 1280 : bits > 400_000 ? 854 : 640
    let was = look.renderSize, k = min(1, most / Double(max(was.width, was.height)))
    let wide = max(2, Int((Double(was.width) * k / 2).rounded()) * 2), high = max(2, Int((Double(was.height) * k / 2).rounded()) * 2)
    let each = min(speed > 1 ? speed : 30, budget > 0 ? 30 : 60)
    look.frameDuration = CMTime(value: 1000, timescale: CMTimeScale(each * 1000))
    look.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2; look.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2; look.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

    try? FileManager.default.removeItem(at: place)
    let sorry: [String: Any] = ["error": "The film could not be written."]
    guard let r = try? AVAssetReader(asset: film), let w = try? AVAssetWriter(outputURL: place, fileType: .mp4) else { return sorry }
    let start = CMTime(seconds: from, preferredTimescale: 600)
    r.timeRange = CMTimeRange(start: start, duration: CMTime(seconds: long, preferredTimescale: 600))
    let seen = AVAssetReaderVideoCompositionOutput(videoTracks: pictures, videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: words.isEmpty ? kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange : kCVPixelFormatType_32BGRA])
    let under = words.isEmpty ? nil : Under(words)
    seen.videoComposition = look; seen.alwaysCopiesSampleData = under != nil   // its own copy, to write on
    guard r.canAdd(seen) else { return sorry }
    r.add(seen)
    let colors: [String: Any] = [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2]
    let press: [String: Any] = [AVVideoAverageBitRateKey: Int(bits), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]
    let eye = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: wide, AVVideoHeightKey: high, AVVideoColorPropertiesKey: colors, AVVideoCompressionPropertiesKey: press])
    w.add(eye)
    var ears: (AVAssetReaderOutput, AVAssetWriterInput)?
    if !sounds.isEmpty {
        let heard = AVAssetReaderAudioMixOutput(audioTracks: sounds, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
        let ear = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: Int(voice)])
        if r.canAdd(heard), w.canAdd(ear) { r.add(heard); w.add(ear); ears = (heard, ear) }
    }
    guard r.startReading(), w.startWriting() else { return sorry }
    w.startSession(atSourceTime: start)
    let done = DispatchGroup()
    func pour(_ out: AVAssetReaderOutput, _ input: AVAssetWriterInput, _ name: String, _ under: Under? = nil) {
        done.enter(); var over = false
        input.requestMediaDataWhenReady(on: DispatchQueue(label: name, qos: .userInitiated)) {
            while !over, input.isReadyForMoreMediaData {
                let went = autoreleasepool { () -> Bool in
                    guard let s = out.copyNextSampleBuffer() else { return false }
                    under?.write(on: s); return input.append(s)
                }
                if !went { over = true; input.markAsFinished(); done.leave() }
            }
        }
    }
    pour(seen, eye, "cut.eye", under)
    if let ears { pour(ears.0, ears.1, "cut.ear") }
    done.wait()
    guard r.status == .completed else { w.cancelWriting(); try? FileManager.default.removeItem(at: place); return sorry }
    let end_ = DispatchSemaphore(value: 0); w.finishWriting { end_.signal() }; end_.wait()
    guard w.status == .completed else { try? FileManager.default.removeItem(at: place); return sorry }
    // A restless film comes out heavier than was asked for: weighed, and pressed again.
    let weighs = ((try? FileManager.default.attributesOfItem(atPath: place.path)[.size]) as? NSNumber)?.doubleValue ?? 0
    if budget > 0, weighs > budget {
        if harder < 0.2 { try? FileManager.default.removeItem(at: place); return ["error": "It is too long to become that small.", "it lasts": lasts] }
        return cutOut(at, from: from, to: end, budget: budget, words: words, into: place, press: harder * max(0.4, budget / weighs * 0.92))
    }
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: place.path)
    return ["seconds": (long * 10).rounded() / 10, "it lasts": (lasts * 10).rounded() / 10, "wide": wide, "high": high]
}

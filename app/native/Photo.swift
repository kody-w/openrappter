// A photo put right, always as a new one (agents/photo_agent.py): cut to a shape, turned, set level, lighter, black and white,
// its background away, words on it; or several laid out as one picture. All of it on this Mac.
import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import UniformTypeIdentifiers
import Vision

private let eye = CIContext(options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.sRGB)!])

private func load(_ path: String, _ most: Int) -> CGImage? {
    let how = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: most] as [CFString: Any]
    return CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil).flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, how as CFDictionary) }
}
private func made(_ i: CIImage) -> CGImage? { eye.createCGImage(i, from: i.extent.integral, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) }
private func sheet(_ w: Int, _ h: Int) -> CGContext? {
    let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    c?.interpolationQuality = .high; return c
}
/// Nothing of where and when it was taken goes with it.
private func keep(_ i: CGImage, _ to: URL) -> Bool {
    let png = to.pathExtension.lowercased() == "png"
    guard let out = CGImageDestinationCreateWithURL(to as CFURL, (png ? UTType.png : UTType.jpeg).identifier as CFString, 1, nil) else { return false }
    CGImageDestinationAddImage(out, i, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    return CGImageDestinationFinalize(out)
}

/// What a cut should keep, in parts of the picture (from its lower left): the faces, else what draws the eye.
private func heart(_ i: CGImage) -> (CGRect, String) {
    let face = VNDetectFaceRectanglesRequest(), eyes = VNGenerateAttentionBasedSaliencyImageRequest(), look = VNImageRequestHandler(cgImage: i)
    if (try? look.perform([face])) != nil, let all = face.results?.map(\.boundingBox).filter({ $0.width > 0.02 }), let first = all.first {
        return (all.dropFirst().reduce(first) { $0.union($1) }, all.count == 1 ? "the face" : "the \(all.count) faces")
    }
    if (try? look.perform([eyes])) != nil, let s = eyes.results?.first?.salientObjects?.max(by: { $0.confidence < $1.confidence }) { return (s.boundingBox, "what draws the eye") }
    return (CGRect(x: 0.25, y: 0.25, width: 0.5, height: 0.5), "the middle")
}
private func cut(_ i: CGImage, _ shape: CGFloat, _ side: String) -> (CGImage, String)? {
    let w = CGFloat(i.width), h = CGFloat(i.height), box = w / h > shape ? CGSize(width: h * shape, height: h) : CGSize(width: w, height: w / shape)
    var at = CGPoint(x: (w - box.width) / 2, y: (h - box.height) / 2), why = side
    switch side {
    case "left": at.x = 0
    case "right": at.x = w - box.width
    case "bottom": at.y = 0
    case "top": at.y = h - box.height
    case "middle": break
    default:
        let (r, what) = heart(i); why = what
        at = CGPoint(x: min(max(r.midX * w - box.width / 2, 0), w - box.width), y: min(max(r.midY * h - box.height / 2, 0), h - box.height))
        // Too large for the cut: rather the top of it, where a head is.
        if r.height * h > box.height { at.y = min(max(r.maxY * h - box.height * 0.95, 0), h - box.height) }
    }
    let (a, b) = (max(1, box.width.rounded(.down)), max(1, box.height.rounded(.down)))
    return i.cropping(to: CGRect(x: min(at.x.rounded(), w - a), y: min((h - at.y - box.height).rounded(), h - b), width: a, height: b)).map { ($0, why) }
}
/// A photo that stands, whole, in a place that lies (or the other way round): over a soft, darker copy of itself. Cut, it would lose heads or feet.
func laid(_ i: CGImage, _ shape: CGFloat) -> CGImage? {
    let is_ = CGFloat(i.width) / CGFloat(i.height), lies = shape < 0.8 && is_ > shape * 1.6
    guard lies || shape > 1.2 && is_ < shape * 0.66 else { return nil }
    let high = lies ? Int((CGFloat(min(1080, i.width)) / shape).rounded()) : min(1080, i.height), wide = Int((CGFloat(high) * shape).rounded()), all = CGRect(x: 0, y: 0, width: wide, height: high)
    guard let c = sheet(wide, high), let back = cut(i, shape, "")?.0 else { return nil }
    let soft = CIImage(cgImage: back).clampedToExtent().applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: CGFloat(back.width) / 28]).cropped(to: CGRect(x: 0, y: 0, width: back.width, height: back.height))
    if let g = made(soft) { c.draw(g, in: all) }
    c.setFillColor(CGColor(gray: 0, alpha: 0.28)); c.fill(all)
    let w = lies ? CGFloat(wide) : CGFloat(high) * is_, h = w / is_
    c.draw(i, in: CGRect(x: (CGFloat(wide) - w) / 2, y: (CGFloat(high) - h) / 2, width: w, height: h))
    return c.makeImage()
}
/// A photo for its place on a slide: cut to that shape around the faces, or whole when it stands.
func around(_ path: String, _ shape: CGFloat, _ most: Int = 1920) -> CGImage? { load(path, most).flatMap { laid($0, shape) ?? cut($0, shape, "")?.0 } }
/// How far the horizon leans, in radians; nothing when there is none or it leans on purpose.
private func leans(_ i: CGImage) -> CGFloat? {
    let ask = VNDetectHorizonRequest()
    guard (try? VNImageRequestHandler(cgImage: i).perform([ask])) != nil, let a = ask.results?.first?.angle, abs(a) > 0.005, abs(a) < 0.27 else { return nil }
    return a
}
/// Turned a little, and cut to the largest upright piece of the same shape without empty corners.
private func level(_ i: CIImage, _ a: CGFloat) -> CIImage {
    let w = i.extent.width, h = i.extent.height, s = abs(sin(a)), c = abs(cos(a)), k = min(w / (w * c + h * s), h / (w * s + h * c))
    let t = i.transformed(by: CGAffineTransform(translationX: -i.extent.midX, y: -i.extent.midY)).transformed(by: CGAffineTransform(rotationAngle: a))
    return t.cropped(to: CGRect(x: -w * k / 2, y: -h * k / 2, width: w * k, height: h * k).insetBy(dx: 1, dy: 1).integral)
}

/// Words that fill at most this room, no word broken.
private func words(_ text: String, _ wide: CGFloat, _ high: CGFloat, _ most: CGFloat, _ colour: NSColor) -> (CTFrame, CGSize) {
    var size = most
    let p = NSMutableParagraphStyle(); p.alignment = .center; p.lineBreakMode = .byWordWrapping
    func set(_ s: CGFloat) -> NSAttributedString {
        let f = NSFont(descriptor: NSFont.systemFont(ofSize: s, weight: .bold).fontDescriptor.withDesign(.rounded) ?? NSFont.boldSystemFont(ofSize: s).fontDescriptor, size: s) ?? NSFont.boldSystemFont(ofSize: s)
        return NSAttributedString(string: text, attributes: [.font: f, .foregroundColor: colour, .paragraphStyle: p])
    }
    func fits(_ s: CGFloat) -> CGSize? {
        let a = set(s), f = CTFramesetterCreateWithAttributedString(a), r = CTFramesetterSuggestFrameSizeWithConstraints(f, CFRange(), nil, CGSize(width: wide, height: 1e6), nil)
        let long = text.split(whereSeparator: \.isWhitespace).map { w in a.attributedSubstring(from: (text as NSString).range(of: String(w))).size().width }.max() ?? 0
        return r.height <= high && long <= wide ? r : nil
    }
    while size > 8, fits(size) == nil { size *= 0.94 }
    // Rather a little smaller than one word alone on a second line.
    let one = set(size).size().width
    if one > wide, wide / one > 0.7, !text.contains("\n") { size *= wide / one * 0.99 }
    let a = set(size), f = CTFramesetterCreateWithAttributedString(a), r = CTFramesetterSuggestFrameSizeWithConstraints(f, CFRange(), nil, CGSize(width: wide, height: 1e6), nil), box = CGSize(width: wide, height: ceil(r.height) + 2)
    return (CTFramesetterCreateFrame(f, CFRange(), CGPath(rect: CGRect(origin: .zero, size: box), transform: nil), nil), box)
}
private func write(_ text: String, on i: CGImage, _ at: String, _ big: CGFloat = 1) -> CGImage? {
    let w = CGFloat(i.width), h = CGFloat(i.height), short = min(w, h)
    if at == "under" {   // on a white band of its own, so that they hide nothing
        let (f, box) = words(text, w * 0.9, h * 0.4, short * 0.11 * big, NSColor(srgbRed: 0.2, green: 0.2, blue: 0.22, alpha: 1)), band = (box.height + short * 0.08).rounded()
        guard let c = sheet(i.width, i.height + Int(band)) else { return nil }
        c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: w, height: h + band)); c.draw(i, in: CGRect(x: 0, y: band, width: w, height: h))
        c.translateBy(x: (w - box.width) / 2, y: short * 0.04); CTFrameDraw(f, c)
        return c.makeImage()
    }
    guard let c = sheet(i.width, i.height) else { return nil }
    c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
    let (f, box) = words(text, w * 0.88, h * 0.4, short * 0.13 * big, .white), edge = short * 0.06
    let y = at == "top" ? h - edge - box.height : at == "middle" ? (h - box.height) / 2 : edge
    // A little dark behind them, so that they stand out on a bright sky too.
    let deep = box.height + edge * 3, dark = { (a: CGFloat) in CGColor(srgbRed: 0, green: 0, blue: 0, alpha: a) }
    if let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: (at == "middle" ? [dark(0), dark(0.45), dark(0.45), dark(0)] : [dark(0.55), dark(0)]) as CFArray, locations: at == "middle" ? [0, 0.3, 0.7, 1] : [0, 1]) {
        c.saveGState()
        switch at {
        case "top": c.drawLinearGradient(g, start: CGPoint(x: 0, y: h), end: CGPoint(x: 0, y: h - deep), options: [])
        case "middle": c.drawLinearGradient(g, start: CGPoint(x: 0, y: y - edge * 1.5), end: CGPoint(x: 0, y: y + box.height + edge * 1.5), options: [])
        default: c.drawLinearGradient(g, start: .zero, end: CGPoint(x: 0, y: deep), options: [])
        }
        c.restoreGState()
    }
    c.setShadow(offset: CGSize(width: 0, height: -short * 0.003), blur: short * 0.012, color: dark(0.7))
    c.translateBy(x: (w - box.width) / 2, y: y); CTFrameDraw(f, c)
    return c.makeImage()
}

/// Only what stands in front, or everything behind it out of focus.
private func front(_ i: CGImage, _ how: String) -> CIImage? {
    guard #available(macOS 14.0, *) else { return nil }
    let ask = VNGenerateForegroundInstanceMaskRequest(), look = VNImageRequestHandler(cgImage: i), all = CIImage(cgImage: i)
    guard (try? look.perform([ask])) != nil, let r = ask.results?.first, !r.allInstances.isEmpty, let m = try? r.generateScaledMaskForImage(forInstances: r.allInstances, from: look) else { return nil }
    let behind = how == "blur" ? all.clampedToExtent().applyingGaussianBlur(sigma: Double(max(i.width, i.height)) / 90).cropped(to: all.extent) : how == "white" ? CIImage(color: .white).cropped(to: all.extent) : CIImage(color: .clear).cropped(to: all.extent)
    let b = CIFilter.blendWithMask(); b.inputImage = all; b.backgroundImage = behind; b.maskImage = CIImage(cvPixelBuffer: m)
    return b.outputImage?.cropped(to: all.extent)
}

private func change(_ v: [String: Any], _ to: URL) -> [String: Any] {
    guard var i = load(v["photo"] as? String ?? "", 6000) else { return ["error": "is no picture I can open."] }
    var told: [String: Any] = [:]
    let fine = { (c: CIImage) in if let g = made(c) { i = g } }
    let turn = v["turn"] as? String ?? ""
    if !turn.isEmpty { fine(CIImage(cgImage: i).oriented(turn == "left" ? .left : turn == "right" ? .right : turn == "mirror" ? .upMirrored : .down)) }
    if v["level"] as? Bool == true {
        if let a = leans(i) { fine(level(CIImage(cgImage: i), -a)); told["level"] = "It leaned by \(String(format: "%.1f", abs(a) * 180 / .pi)) degrees." } else { told["level"] = "I found no horizon that leans, so I left it." }
    }
    if let b = v["part"] as? [Double], b.count == 4 {   // left, top, right, bottom in hundredths
        let w = Double(i.width) / 100, h = Double(i.height) / 100, r = CGRect(x: b[0] * w, y: b[1] * h, width: (b[2] - b[0]) * w, height: (b[3] - b[1]) * h).integral
        guard r.width >= 16, r.height >= 16, let p = i.cropping(to: r) else { return ["error": "has no such part."] }; i = p
    }
    if v["whole"] as? Bool == true, let s = v["shape"] as? Double, let l = laid(i, CGFloat(s)) { i = l } else if let s = v["shape"] as? Double, s > 0.1, s < 10 { guard let (p, why) = cut(i, CGFloat(s), v["keep"] as? String ?? "") else { return ["error": "could not be cut."] }; i = p; told["cut around"] = why }
    let back = v["background"] as? String ?? ""
    if !back.isEmpty { guard let f = front(i, back) else { return ["error": "has nothing that stands clearly in front, or this Mac is older than macOS 14."] }; fine(f) }
    if v["better"] as? Bool == true { fine(CIImage(cgImage: i).autoAdjustmentFilters(options: [.redEye: true]).reduce(CIImage(cgImage: i)) { $1.setValue($0, forKey: kCIInputImageKey); return $1.outputImage ?? $0 }.cropped(to: CGRect(x: 0, y: 0, width: i.width, height: i.height))) }
    if let l = v["light"] as? Double, abs(l) > 0.01 {   // what lies between moves, black stays black, and a white sky keeps its clouds
        let g = CIFilter.gammaAdjust(); g.inputImage = CIImage(cgImage: i); g.power = Float(l > 0 ? 1 / (1 + 1.1 * min(l, 1)) : 1 + 1.1 * min(-l, 1))
        if let o = g.outputImage { fine(o) }
    }
    let colour = v["colour"] as? String ?? ""
    if !colour.isEmpty {
        let c = CIImage(cgImage: i); var o: CIImage?
        switch colour {
        case "black and white": o = c.applyingFilter("CIPhotoEffectNoir")
        case "old": o = c.applyingFilter("CISepiaTone", parameters: [kCIInputIntensityKey: 0.75])
        case "strong", "pale": o = c.applyingFilter("CIVibrance", parameters: ["inputAmount": colour == "strong" ? 0.8 : -0.6])
        default: let t = CIFilter.temperatureAndTint(); t.inputImage = c; t.neutral = CIVector(x: 6500, y: 0); t.targetNeutral = CIVector(x: colour == "warmer" ? 5600 : 7600, y: 0); o = t.outputImage
        }
        if let o { fine(o.cropped(to: c.extent)) }
    }
    if let t = v["words"] as? String, !t.isEmpty { guard let o = write(t, on: i, v["where"] as? String ?? "", CGFloat(v["big"] as? Double ?? 1)) else { return ["error": "could not be written on."] }; i = o }
    if let most = v["long"] as? Int, max(i.width, i.height) > most, most >= 16 {
        let k = CGFloat(most) / CGFloat(max(i.width, i.height)), w = max(1, Int((CGFloat(i.width) * k).rounded())), h = max(1, Int((CGFloat(i.height) * k).rounded()))
        guard let c = sheet(w, h) else { return ["error": "could not be made smaller."] }
        c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h)); if let o = c.makeImage() { i = o }
    }
    guard keep(i, to) else { return ["error": "could not be written."] }
    told["wide"] = i.width; told["high"] = i.height
    return told
}

/// Rows of photos, all whole: which breaks make them most alike in height.
private func rows(_ shapes: [CGFloat], _ many: Int) -> [Range<Int>] {
    let n = shapes.count, sum = shapes.reduce(into: [CGFloat(0)]) { $0.append($0.last! + $1) }, want = sum[n] / CGFloat(many)
    var best = Array(repeating: Array(repeating: CGFloat.infinity, count: n + 1), count: many + 1), from = Array(repeating: Array(repeating: 0, count: n + 1), count: many + 1)
    best[0][0] = 0
    for r in 1...many { for e in r...n { for s in (r - 1)..<e where best[r - 1][s] < .infinity {
        let off = (sum[e] - sum[s]) / want, cost = best[r - 1][s] + pow(log(off), 2)
        if cost < best[r][e] { best[r][e] = cost; from[r][e] = s }
    } } }
    var out: [Range<Int>] = [], e = n
    for r in stride(from: many, through: 1, by: -1) { out.insert(from[r][e]..<e, at: 0); e = from[r][e] }
    return out
}
private func collage(_ paths: [String], _ shape: CGFloat, _ title: String, _ to: URL) -> [String: Any] {
    let most = paths.count > 12 ? 1200 : paths.count > 4 ? 1800 : 2600
    var got = [CGImage?](repeating: nil, count: paths.count); let lock = NSLock()
    DispatchQueue.concurrentPerform(iterations: paths.count) { n in autoreleasepool { let i = load(paths[n], most); lock.lock(); got[n] = i; lock.unlock() } }
    if let bad = got.firstIndex(where: { $0 == nil }) { return ["error": "is no picture I can open.", "at": bad] }
    let all = got.compactMap { $0 }, wide = all.map { CGFloat($0.width) / CGFloat($0.height) }, n = all.count
    // In rows, or in columns (the same, lying on its side): whichever comes closest to the shape with photos of like size.
    var plan: (cost: CGFloat, down: Bool, parts: [Range<Int>])?
    for down in [false, true] {
        let s = down ? wide.map { 1 / $0 } : wide, want = down ? 1 / shape : shape
        for r in 1...n {
            let p = rows(s, r), deep = p.map { 1 / s[$0].reduce(0, +) }, total = deep.reduce(0, +), size = zip(p, deep).flatMap { q, d in q.map { s[$0] * d * d } }
            let cost = abs(log(1 / total / want)) * 2 + log((size.max() ?? 1) / max(size.min() ?? 1, 1e-6)) * 0.35
            if cost < plan?.cost ?? .infinity { plan = (cost, down, p) }
        }
    }
    guard let plan else { return ["error": "could not be laid out."] }
    let s = plan.down ? wide.map { 1 / $0 } : wide, gap: CGFloat = 24, edge: CGFloat = 48, main: CGFloat = 3000 - 2 * edge
    let deep = plan.parts.map { (main - gap * CGFloat($0.count - 1)) / s[$0].reduce(0, +) }, cross = deep.reduce(0, +) + gap * CGFloat(deep.count - 1)
    let inner = plan.down ? CGSize(width: cross, height: main) : CGSize(width: main, height: cross), k = min(1, 3200 / max(inner.width, inner.height) )
    let w = (inner.width + 2 * edge) * k, text = title.isEmpty ? nil : words(title, w * 0.9, w * 0.14, w * 0.06, NSColor(srgbRed: 0.2, green: 0.2, blue: 0.22, alpha: 1)), foot = text.map { $0.1.height + edge * k * 0.6 } ?? 0
    let h = (inner.height + 2 * edge) * k + foot
    guard let c = sheet(Int(w.rounded()), Int(h.rounded())) else { return ["error": "could not be laid out."] }
    c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: w + 1, height: h + 1))
    var a = edge
    for (p, d) in zip(plan.parts, deep) {
        var b = edge
        for j in p {
            let long = s[j] * d, r = plan.down ? CGRect(x: a * k, y: h - (b + long) * k, width: d * k, height: long * k) : CGRect(x: b * k, y: h - (a + d) * k, width: long * k, height: d * k)
            c.draw(all[j], in: r); b += long + gap
        }
        a += d + gap
    }
    if let (f, box) = text { c.translateBy(x: (w - box.width) / 2, y: edge * k * 0.7); CTFrameDraw(f, c) }
    guard let i = c.makeImage(), keep(i, to) else { return ["error": "could not be written."] }
    return ["wide": i.width, "high": i.height, "photos": n]
}

/// A picture made of words alone, for a chat group: an invitation, a greeting, a notice. An emoji alone on its line is large, the
/// first line of words is the title, the others stand under it.
/// With a photo: that fills the upper part (the left one of a wide picture) and runs out into the color the words stand on.
private func poster(_ text: String, _ shape: CGFloat, _ mood: String, _ photo: String?, _ side: String, _ to: URL) -> [String: Any] {
    let looks: [String: (UInt32, UInt32, UInt32)] = [   // from the top left, to the lower right, the letters
        "warm": (0xFFE3C2, 0xFFB199, 0x5A2A1E), "sunny": (0xFFF4B8, 0xFFD36B, 0x5B3E00), "fresh": (0xE3F7D9, 0xA9DFBF, 0x1E4D36), "sky": (0xDDF0FF, 0xA7CFF7, 0x173A5E),
        "rose": (0xFFE4EC, 0xF7B6CB, 0x64203A), "night": (0x2B2F5B, 0x0F1230, 0xFFF3D6), "paper": (0xFFFDF7, 0xF3EBDC, 0x3A332A)]
    let (a, b, ink) = looks[mood] ?? looks["warm"]!
    let rgb = { (x: UInt32) in NSColor(srgbRed: CGFloat(x >> 16 & 255) / 255, green: CGFloat(x >> 8 & 255) / 255, blue: CGFloat(x & 255) / 255, alpha: 1) }
    let w: CGFloat = shape >= 1 ? 1600 : (1600 * shape).rounded(), h = (w / shape).rounded(), short = min(w, h), edge = short * 0.09
    guard let c = sheet(Int(w), Int(h)), let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [rgb(a).cgColor, rgb(b).cgColor] as CFArray, locations: [0, 1]) else { return ["error": "could not be drawn."] }
    c.drawLinearGradient(g, start: CGPoint(x: 0, y: h), end: CGPoint(x: w, y: 0), options: [])
    // Soft rounds in two corners, so that it is no plain sheet.
    c.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: mood == "night" ? 0.05 : 0.28))
    c.fillEllipse(in: CGRect(x: w - short * 0.34, y: h - short * 0.30, width: short * 0.56, height: short * 0.56)); c.fillEllipse(in: CGRect(x: -short * 0.24, y: -short * 0.26, width: short * 0.6, height: short * 0.6))
    var room = CGRect(x: 0, y: 0, width: w, height: h), around: String?
    if let at = photo {
        guard let all = load(at, 4000) else { return ["error": "is no picture I can open."] }
        let beside = shape > 1.15, part: CGFloat = text.count > 260 ? 0.46 : 0.58
        let into = beside ? CGRect(x: 0, y: 0, width: (w * 0.52).rounded(), height: h) : CGRect(x: 0, y: (h * (1 - part)).rounded(), width: w, height: h - (h * (1 - part)).rounded())
        guard let (i, why) = cut(all, into.width / into.height, side), let mask = CGContext(data: nil, width: Int(into.width), height: Int(into.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let fade = CGGradient(colorsSpace: CGColorSpaceCreateDeviceGray(), colors: [CGColor(gray: 0, alpha: 1), CGColor(gray: 1, alpha: 1)] as CFArray, locations: [0, 1]) else { return ["error": "could not be drawn."] }
        mask.drawLinearGradient(fade, start: beside ? CGPoint(x: into.width, y: 0) : .zero, end: beside ? CGPoint(x: into.width * 0.78, y: 0) : CGPoint(x: 0, y: into.height * 0.2), options: [.drawsAfterEndLocation])
        c.saveGState(); if let m = mask.makeImage() { c.clip(to: into, mask: m) }; c.draw(i, in: into); c.restoreGState()
        around = why
        room = beside ? CGRect(x: into.maxX - edge, y: 0, width: w - into.maxX + edge, height: h) : CGRect(x: 0, y: -edge * 0.3, width: w, height: into.minY + edge * 1.1)
    }
    let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
    let sign = { (l: String) in !l.isEmpty && l.unicodeScalars.allSatisfy { !$0.properties.isAlphabetic && !(48...57).contains($0.value) && ($0.properties.isEmoji || $0.properties.isJoinControl || $0.properties.isVariationSelector || $0 == " ") } }
    let title = lines.firstIndex { !$0.isEmpty && !sign($0) }
    var k: CGFloat = 1, parts: [(CTFrame, CGSize, CGFloat)] = []
    while true {   // all of it on the sheet, however much it is
        parts = []; var gap: CGFloat = 0
        for (n, l) in lines.enumerated() {
            if l.isEmpty { gap = max(gap, short * 0.045 * k); continue }
            let big = sign(l) ? 0.2 : n == title ? 0.125 : 0.058
            let (f, box) = words(l, room.width - 2 * edge, h, short * big * k, rgb(ink)); parts.append((f, box, gap)); gap = short * (n == title ? 0.04 : 0.018) * k
        }
        if parts.reduce(0, { $0 + $1.1.height + $1.2 }) <= room.height - 2 * edge || k < 0.2 { break }; k *= 0.95
    }
    guard !parts.isEmpty else { return ["error": "has no words."] }
    parts[0].2 = 0
    var y = room.midY + parts.reduce(0) { $0 + $1.1.height + $1.2 } / 2
    for (f, box, before) in parts { y -= before + box.height; c.saveGState(); c.translateBy(x: room.midX - box.width / 2, y: y); CTFrameDraw(f, c); c.restoreGState() }
    guard let i = c.makeImage(), keep(i, to) else { return ["error": "could not be written."] }
    return around.map { ["wide": i.width, "high": i.height, "cut around": $0] } ?? ["wide": i.width, "high": i.height]
}

/// JSON in, JSON out.
@_cdecl("rappter_photo")
public func rappterPhoto(_ what: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    guard let v = (try? JSONSerialization.jsonObject(with: Data(String(cString: what).utf8))) as? [String: Any] else { return nil }
    let at = URL(fileURLWithPath: String(cString: to))
    if let f = v["of a film"] as? String {
        let made = cutOut(f, from: (v["from"] as? NSNumber)?.doubleValue ?? 0, to: (v["to"] as? NSNumber)?.doubleValue, budget: (v["budget"] as? NSNumber)?.doubleValue ?? 0, words: v["words"] as? [[Any]] ?? [], into: at)
        return (try? JSONSerialization.data(withJSONObject: made)).flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) }
    }
    if let f = v["film"] as? [[String: Any]] { return (try? JSONSerialization.data(withJSONObject: film(f, v, at))).flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) } }
    if let t = v["poster"] as? String { return (try? JSONSerialization.data(withJSONObject: poster(t, CGFloat(v["shape"] as? Double ?? 0.8), v["mood"] as? String ?? "", v["photo"] as? String, v["keep"] as? String ?? "", at))).flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) } }
    let r = (v["photos"] as? [String]).map { $0.isEmpty ? ["error": "no photos"] : collage($0, CGFloat(v["shape"] as? Double ?? 1.4), v["words"] as? String ?? "", at) } ?? change(v, at)
    return (try? JSONSerialization.data(withJSONObject: r)).flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) }
}

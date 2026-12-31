// Photos that only look alike: five shots of one scene, a small copy of a large one. Compared on this Mac by Apple's own
// eyes (Vision); nothing is sent anywhere. Called from src/filing.rs for a folder the person handed over.
import CoreGraphics
import Foundation
import ImageIO
import Vision

private struct Seen { let path: String, print: VNFeaturePrintObservation, dots: Int, taken: Date?, sharp: Double, soft: Bool, faces: Double, colour: [Int] }

private func small(_ from: CGImageSource, _ most: Int) -> CGImage? {
    CGImageSourceCreateThumbnailAtIndex(from, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: most] as [CFString: Any] as CFDictionary)
}
/// The colour of each of sixteen parts, without how light it is: the same shirt in blue and in purple are two photos.
private func colours(_ i: CGImage) -> [Int] {
    var d = [UInt8](repeating: 0, count: 64 * 64 * 4)
    d.withUnsafeMutableBytes { m in
        guard let c = CGContext(data: m.baseAddress, width: 64, height: 64, bitsPerComponent: 8, bytesPerRow: 256, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
        c.interpolationQuality = .high; c.draw(i, in: CGRect(x: 0, y: 0, width: 64, height: 64))
    }
    var sum = [Int](repeating: 0, count: 32)
    for y in 0..<64 { for x in 0..<64 { let n = (y * 64 + x) * 4, k = (y / 16 * 4 + x / 16) * 2, g = Int(d[n + 1]); sum[k] += Int(d[n]) - g; sum[k + 1] += Int(d[n + 2]) - g } }
    return sum.map { $0 / 256 }
}
/// How much stands out from one dot to the next: a blurred shot has little of it.
private func sharpness(_ i: CGImage) -> Double {
    let k = 512 / Double(max(i.width, i.height, 1)), w = Int(Double(i.width) * k), h = Int(Double(i.height) * k)
    guard w > 8, h > 8 else { return 0 }
    var d = [UInt8](repeating: 0, count: w * h)
    let drew = d.withUnsafeMutableBytes { m -> Bool in
        guard let c = CGContext(data: m.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        c.interpolationQuality = .high; c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h)); return true
    }
    guard drew else { return 0 }
    var sum = 0.0
    for y in 1..<(h - 1) { for x in 1..<(w - 1) { let n = y * w + x, e = Double(4 * Int(d[n]) - Int(d[n - 1]) - Int(d[n + 1]) - Int(d[n - w]) - Int(d[n + w])); sum += e * e } }
    return sum / Double(w * h)
}
/// Blurred everywhere: even its hardest edges climb slowly, seen over two dots against sixteen. How much is in the picture does
/// not matter, and one sharp thing in it is enough. Measured on 64 pictures that come with a Mac: none of them counted as blurred
/// (all over 0.4), all 55 did when softened by three dots. Without any real edge (a plain wall, fog) nobody can say: not blurred.
private func isSoft(_ i: CGImage) -> Bool {
    let w = i.width, h = i.height, off = 8
    guard w > 64, h > 64 else { return false }
    var d = [UInt8](repeating: 0, count: w * h)
    let drew = d.withUnsafeMutableBytes { m -> Bool in
        guard let c = CGContext(data: m.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h)); return true
    }
    guard drew else { return false }
    var close = [Int](repeating: 0, count: 256), wide = close
    func step(_ a: Int, _ b: Int) -> Int { abs(Int(d[a]) - Int(d[b])) }
    for y in off..<(h - off) {
        for x in off..<(w - off) {
            let n = y * w + x
            close[max(step(n + 1, n - 1), step(n + w, n - w))] += 1
            wide[max(step(n + off, n - off), step(n + off * w, n - off * w))] += 1
        }
    }
    func hardest(_ steps: [Int], _ share: Int) -> Int {
        var left = max(1, w * h / share)
        for v in stride(from: 255, to: 0, by: -1) { left -= steps[v]; if left <= 0 { return v } }
        return 0
    }
    let all = hardest(wide, 1500)
    return all >= 30 && Double(hardest(close, 10000)) < 0.36 * Double(all)
}
private func seen(_ path: String) -> Seen? {
    guard let from = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let i = small(from, 1024) else { return nil }
    // All made equally small first, or a small copy of a photo looks like another photo.
    let k = 224 / CGFloat(max(i.width, i.height)), (w, h) = (max(1, Int(CGFloat(i.width) * k)), max(1, Int(CGFloat(i.height) * k)))
    guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    c.interpolationQuality = .high; c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
    let ask = VNGenerateImageFeaturePrintRequest(), face = VNDetectFaceCaptureQualityRequest(); ask.imageCropAndScaleOption = .scaleFill
    guard let tiny = c.makeImage(), (try? VNImageRequestHandler(cgImage: tiny).perform([ask])) != nil, let print = ask.results?.first else { return nil }
    try? VNImageRequestHandler(cgImage: i).perform([face])
    let about = CGImageSourceCopyPropertiesAtIndex(from, 0, nil) as? [CFString: Any], exif = about?[kCGImagePropertyExifDictionary] as? [CFString: Any]
    let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy:MM:dd HH:mm:ss"
    let wide = about?[kCGImagePropertyPixelWidth] as? Int ?? i.width, high = about?[kCGImagePropertyPixelHeight] as? Int ?? i.height
    return Seen(path: path, print: print, dots: wide * high, taken: (exif?[kCGImagePropertyExifDateTimeOriginal] as? String).flatMap(f.date(from:)), sharp: sharpness(i), soft: isSoft(i),
                faces: (face.results ?? []).reduce(0) { $0 + Double($1.faceCaptureQuality ?? 0) }, colour: colours(tiny))
}
/// Two bills of one sender look the same and are not: a photo of a page with words is never counted as like another.
private func isPage(_ path: String) -> Bool {
    guard let from = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil), let i = small(from, 1600) else { return true }
    let ask = VNRecognizeTextRequest(); ask.recognitionLevel = .fast
    guard (try? VNImageRequestHandler(cgImage: i).perform([ask])) != nil else { return true }
    return (ask.results ?? []).reduce(0) { $0 + ($1.confidence > 0.3 ? $1.topCandidates(1).first?.string.filter { $0.isLetter || $0.isNumber }.count ?? 0 : 0) } > 60
}
/// How far apart two may be: more within a minute of each other, little when a day or more lies between them.
/// Measured on the pictures that come with a Mac: a scene held a little differently lies under 0.30, a small or blurred copy
/// mostly under 0.45, and two photos of different places over 0.56. Colours: copies lie under 32, the same drawing in another colour mostly over 40.
private func near(_ a: Seen, _ b: Seen) -> Bool {
    var far: Float = 9
    guard (try? a.print.computeDistance(&far, to: b.print)) != nil else { return false }
    guard zip(a.colour, b.colour).reduce(0, { $0 + abs($1.0 - $1.1) }) < 34 * 16 else { return false }
    if let x = a.taken, let y = b.taken { let s = abs(x.timeIntervalSince(y)); return far < (s <= 60 ? 0.5 : s < 86400 ? 0.45 : 0.2) }
    return far < 0.45
}
private func each<A, B>(_ all: [A], _ f: @escaping (A) -> B?) -> [B?] {
    var out = [B?](repeating: nil, count: all.count); let lock = NSLock()
    DispatchQueue.concurrentPerform(iterations: all.count) { n in autoreleasepool { let r = f(all[n]); lock.lock(); out[n] = r; lock.unlock() } }
    return out
}

/// `json`: the paths. `{"alike": [[path, ...], ...], "pages": how many were left out, "blurred": [path, ...]}`: the best of each first.
@_cdecl("rappter_alike") public func rappterAlike(_ json: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    guard let paths = (try? JSONSerialization.jsonObject(with: Data(String(cString: json).utf8))) as? [String] else { return nil }
    let all = each(paths, seen).compactMap { $0 }
    var sets: [[Seen]] = []
    for one in all { if let n = sets.firstIndex(where: { near($0[0], one) }) { sets[n].append(one) } else { sets.append([one]) } }
    var pages = 0; var out: [[String]] = []
    let few = sets.filter { $0.count > 1 }, flat = few.flatMap { $0 }, page = Dictionary(uniqueKeysWithValues: zip(flat.map { $0.path }, each(flat) { isPage($0.path) }.map { $0 ?? true }))
    for s in few {
        let v = s.filter { page[$0.path] == false }; pages += s.count - v.count
        guard v.count > 1, let most = v.map({ $0.dots }).max(), let clear = v.map({ $0.sharp }).max() else { continue }
        // The best: never a small copy; the faces as Apple's own camera judges them, then how clear it is.
        let good = { (x: Seen) -> Double in (x.dots * 2 >= most ? 10 : 0) + x.faces + 0.15 * x.sharp / max(clear, 0.001) + 0.15 * Double(x.dots) / Double(max(most, 1)) }
        out.append(v.sorted { good($0) > good($1) }.map { $0.path })
    }
    guard let d = try? JSONSerialization.data(withJSONObject: ["alike": out, "pages": pages, "blurred": all.filter { $0.soft }.map { $0.path }] as [String: Any]), let s = String(data: d, encoding: .utf8) else { return nil }
    return strdup(s)
}
/// A small copy to look at in the window. 0 written.
@_cdecl("rappter_small") public func rappterSmall(_ path: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>, _ most: Int32) -> Int32 {
    autoreleasepool {
        guard let from = CGImageSourceCreateWithURL(URL(fileURLWithPath: String(cString: path)) as CFURL, nil), let i = small(from, Int(most)),
              let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: String(cString: to)) as CFURL, "public.jpeg" as CFString, 1, nil) else { return 1 }
        CGImageDestinationAddImage(out, i, [kCGImageDestinationLossyCompressionQuality: 0.65] as CFDictionary)
        return CGImageDestinationFinalize(out) ? 0 : 1
    }
}

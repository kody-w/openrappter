// The words in a PDF or a picture, read on this Mac by Apple's own frameworks. Called from src/given.rs for a file the
// person handed over. Nothing is sent anywhere.
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision

private let mostPages = 300, mostPictures = 40   // pages read at all, and pages that are only a picture

/// Without its empty edges: small letters in the corner of a big white page are lost otherwise.
private func trimmed(_ image: CGImage) -> CGImage {
    let scale = min(1, 1000 / CGFloat(max(image.width, image.height, 1))), w = Int(CGFloat(image.width) * scale), h = Int(CGFloat(image.height) * scale)
    guard w > 40, h > 40 else { return image }
    var dots = [UInt8](repeating: 255, count: w * h)
    let drew = dots.withUnsafeMutableBytes { m -> Bool in
        guard let c = CGContext(data: m.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h)); return true
    }
    guard drew else { return image }
    let paper = Int([dots[w + 1], dots[2 * w - 2], dots[(h - 2) * w + 1], dots[(h - 1) * w - 2]].sorted()[1])
    var (left, right, top, bottom) = (w, -1, h, -1)
    for y in 0..<h { for x in 0..<w where abs(Int(dots[y * w + x]) - paper) > 40 { left = min(left, x); right = max(right, x); top = min(top, y); bottom = max(bottom, y) } }
    guard right > left, bottom > top, (right - left) * (bottom - top) < w * h * 4 / 5 else { return image }
    let edge = CGFloat(12 + max(w, h) / 50)
    let ink = CGRect(x: CGFloat(left) - edge, y: CGFloat(top) - edge, width: CGFloat(right - left) + 2 * edge, height: CGFloat(bottom - top) + 2 * edge)
    return image.cropping(to: ink.applying(CGAffineTransform(scaleX: 1 / scale, y: 1 / scale)).intersection(CGRect(x: 0, y: 0, width: image.width, height: image.height))) ?? image
}

private func redrawn(_ image: CGImage, _ scale: CGFloat) -> CGImage {
    let w = Int(CGFloat(image.width) * scale), h = Int(CGFloat(image.height) * scale)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB), let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return image }
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    c.interpolationQuality = .high; c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    return c.makeImage() ?? image
}
/// On white, for letters on a see-through ground would stand on black; without empty edges; and a small one larger.
private func ready(_ image: CGImage) -> CGImage {
    let clear = ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let cut = trimmed(clear ? redrawn(image, 1) : image), side = CGFloat(max(cut.width, cut.height, 1))
    return side < 1300 ? redrawn(cut, min(3, 1600 / side)) : cut
}

/// The lines of a picture from top to bottom. What stands side by side becomes one line, so a table stays a table.
private func lines(_ image: CGImage, _ way: CGImagePropertyOrientation) -> String {
    let ask = VNRecognizeTextRequest()
    ask.recognitionLevel = .accurate; ask.usesLanguageCorrection = true; ask.automaticallyDetectsLanguage = true
    guard (try? VNImageRequestHandler(cgImage: ready(image), orientation: way).perform([ask])) != nil else { return "" }
    let found = (ask.results ?? []).compactMap { o in o.topCandidates(1).first.map { (o.boundingBox, $0.string) } }.sorted { $0.0.midY > $1.0.midY }
    var rows: [[(CGRect, String)]] = []
    for one in found {
        if let last = rows.last?.first, abs(last.0.midY - one.0.midY) < min(last.0.height, one.0.height) * 0.5 { rows[rows.count - 1].append(one) } else { rows.append([one]) }
    }
    return rows.map { $0.sorted { $0.0.minX < $1.0.minX }.map(\.1).joined(separator: "  |  ") }.joined(separator: "\n")
}

/// What the codes on it say that one scans with a phone, each once: where it leads can be known before anybody opens it.
private func codes(_ image: CGImage, _ way: CGImagePropertyOrientation) -> [String] {
    let ask = VNDetectBarcodesRequest(); ask.symbologies = [.qr, .aztec, .dataMatrix, .pdf417]
    guard (try? VNImageRequestHandler(cgImage: image, orientation: way).perform([ask])) != nil else { return [] }
    var out: [String] = []
    for one in ask.results ?? [] {
        guard var says = one.payloadStringValue, !says.isEmpty else { continue }
        if says.uppercased().hasPrefix("WIFI:") {   // said so that a password is known as one (synapse/gate.py keeps those here)
            var part: [String: String] = [:], key = "", now = "", plain = false, inKey = true
            for c in says.dropFirst(5) {
                if plain { now.append(c); plain = false } else if c == "\\" { plain = true } else if c == ":", inKey { key = now.uppercased(); now = ""; inKey = false } else if c == ";" { if !inKey { part[key] = now }; now = ""; inKey = true } else { now.append(c) }
            }
            says = "the Wi-Fi " + (part["S"] ?? "?") + (part["P"].map { ", password: " + $0 } ?? ", no password")
        }
        let line = "[a code to scan stands on it, and says: " + says.split(whereSeparator: \.isNewline).joined(separator: "; ").prefix(1200) + "]"
        if !out.contains(line) { out.append(line) }
    }
    return Array(out.prefix(20))
}

private func drawn(_ page: PDFPage) -> CGImage? {
    let box = page.bounds(for: .mediaBox), side = max(box.width, box.height)
    guard side > 0 else { return nil }
    let scale = min(3000 / side, 3)
    return page.thumbnail(of: NSSize(width: box.width * scale, height: box.height * scale), for: .mediaBox).cgImage(forProposedRect: nil, context: nil, hints: nil)
}

/// Somebody laid a bar over these words so that nobody reads them: they are not read here either. What stands there without a
/// color is marked, for no person ever saw it on the page; a whole layer of such words (under a scan) is left as it is.
private func asSeen(_ page: PDFPage, _ words: String) -> String {
    let whole = (page.string ?? "") as NSString
    guard !words.isEmpty, words == whole.trimmingCharacters(in: .whitespacesAndNewlines) else { return words }
    let hidden = unseenWords(page), clear = hidden.filter { !$0.dark }.reduce(0) { $0 + $1.at.length }
    let few = clear * 4 < words.count * 3
    var runs: [(at: NSRange, dark: Bool)] = []
    for one in hidden where one.dark || few {
        if let last = runs.last, last.dark == one.dark, case let gap = NSRange(location: NSMaxRange(last.at), length: one.at.location - NSMaxRange(last.at)), whole.rangeOfCharacter(from: .alphanumerics, options: [], range: gap).length == 0 {
            runs[runs.count - 1].at = NSUnionRange(last.at, one.at)
        } else { runs.append(one) }
    }
    let left = NSMutableString(string: whole)
    for one in runs.reversed() { left.replaceCharacters(in: one.at, with: one.dark ? "[blacked out]" : "[written so that nobody sees it on the page: \(whole.substring(with: one.at))]") }
    return left.trimmingCharacters(in: .whitespacesAndNewlines)
}

private func pdf(_ url: URL) -> (Int32, String) {
    guard let all = PDFDocument(url: url) else { return (1, "") }
    if all.isLocked { return (2, "") }
    var out: [String] = [], pictures = 0, unread: [Int] = []
    for n in 0..<min(all.pageCount, mostPages) {
        autoreleasepool {
            guard let page = all.page(at: n) else { return }
            var words = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var read = false
            if words.count < 20 {
                if pictures >= mostPictures { unread.append(n + 1) } else if let image = drawn(page) {
                    pictures += 1
                    let seen = lines(image, .up)
                    if seen.count > words.count { words = seen; read = true }
                }
            }
            words = asSeen(page, words)
            if all.pageCount <= 6, let image = drawn(page) { words = ([words] + codes(image, .up)).filter { !$0.isEmpty }.joined(separator: "\n") }
            if !words.isEmpty { out.append(all.pageCount > 1 ? "[page \(n + 1)\(read ? ", read off a picture" : "")]\n\(words)" : read ? "[read off a picture]\n\(words)" : words) }
        }
    }
    if all.pageCount > mostPages { out.append("[It has \(all.pageCount) pages; these are the first \(mostPages).]") }
    if let a = unread.first, let b = unread.last { out.append("[Pages \(a) to \(b): \(unread.count) of them are pictures I did not read any more. Say so.]") }
    let filled = filledIn(all)
    if !filled.isEmpty { out.append("[filled in]\n" + filled) }
    return (0, out.joined(separator: "\n\n"))
}

private func picture(_ url: URL) -> (Int32, String) {
    guard let from = CGImageSourceCreateWithURL(url as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(from, 0, nil) else { return (1, "") }
    let facts = CGImageSourceCopyPropertiesAtIndex(from, 0, nil) as? [CFString: Any]
    let way = (facts?[kCGImagePropertyOrientation] as? UInt32).flatMap(CGImagePropertyOrientation.init(rawValue:)) ?? .up
    return (0, ([lines(image, way)] + codes(image, way)).filter { !$0.isEmpty }.joined(separator: "\n"))
}

/// 0 read (the words may be none), 1 not a PDF, a picture or a recording, 2 locked with a password, 3 this Mac can't listen, 5 no sound. Free the words.
@_cdecl("rappter_words_in") public func rappterWordsIn(_ path: UnsafePointer<CChar>, _ out: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>) -> Int32 {
    let url = URL(fileURLWithPath: String(cString: path))
    if soundFiles.contains(url.pathExtension.lowercased()) {
        final class Said: @unchecked Sendable { var it: (Int32, String) = (1, "") }
        let said = Said(), wait = DispatchSemaphore(value: 0)
        Task.detached { said.it = await heard(url); wait.signal() }
        wait.wait()
        out.pointee = strdup(said.it.1)
        return said.it.0
    }
    let isPdf = (try? FileHandle(forReadingFrom: url).read(upToCount: 1024)).flatMap { $0 }?.range(of: Data("%PDF-".utf8)) != nil
    let (code, words) = autoreleasepool { isPdf ? pdf(url) : picture(url) }
    out.pointee = strdup(words)
    return code
}

/// A small copy of a picture for an AI that can look at it: the right way up, and nothing in it but the picture (no place, no
/// camera, no name). `whole`: in its own size, to hand on. `page`: that page of a PDF, drawn. 0 written, 1 not a picture.
@_cdecl("rappter_picture_in") public func rappterPictureIn(_ path: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>, _ whole: Int32, _ page: Int32) -> Int32 {
    autoreleasepool {
        if page > 0 {
            guard let d = PDFDocument(url: URL(fileURLWithPath: String(cString: path))), !d.isLocked, let p = d.page(at: Int(page) - 1) else { return 1 }
            let b = p.bounds(for: .cropBox).size, s = p.rotation % 180 == 0 ? b : CGSize(width: b.height, height: b.width)
            let k = min(whole == 0 ? 1568 / max(s.width, s.height, 1) : 200 / 72, 6000 / max(s.width, s.height, 1)), (w, h) = (Int(s.width * k), Int(s.height * k))
            guard w > 0, h > 0, let space = CGColorSpace(name: CGColorSpace.sRGB), let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return 1 }
            c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h)); c.scaleBy(x: k, y: k); p.draw(with: .cropBox, to: c)
            guard let i = c.makeImage(), let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: String(cString: to)) as CFURL, "public.jpeg" as CFString, 1, nil) else { return 1 }
            CGImageDestinationAddImage(out, i, [kCGImageDestinationLossyCompressionQuality: whole == 0 ? 0.8 : 0.9] as CFDictionary)
            return CGImageDestinationFinalize(out) ? 0 : 1
        }
        let at = String(cString: path)
        if isFilm(at) { let few = moments(at, 800); return few.isEmpty ? 1 : onOneSheet(few.map { m in ({ _ in m.0 }, m.1) }, String(cString: to)) }
        let how = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: whole == 0 ? 1568 : 16000] as [CFString: Any]
        guard let from = CGImageSourceCreateWithURL(URL(fileURLWithPath: String(cString: path)) as CFURL, nil),
              let small = CGImageSourceCreateThumbnailAtIndex(from, 0, how as CFDictionary),
              let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: String(cString: to)) as CFURL, "public.jpeg" as CFString, 1, nil) else { return 1 }
        CGImageDestinationAddImage(out, redrawn(small, 1), [kCGImageDestinationLossyCompressionQuality: whole == 0 ? 0.8 : 0.93] as CFDictionary)
        return CGImageDestinationFinalize(out) ? 0 : 1
    }
}

private func isFilm(_ path: String) -> Bool { [".mov", ".mp4", ".m4v"].contains { path.lowercased().hasSuffix($0) } }
/// Pictures out of a film, spread over all of it, each with its time: what an AI sees of it. `one`: a single one, from its first third.
private func moments(_ path: String, _ most: Int, one: Bool = false) -> [(CGImage, String)] {
    let film = AVURLAsset(url: URL(fileURLWithPath: path)), wait = DispatchSemaphore(value: 0); var long = 0.0
    Task { long = (try? await film.load(.duration).seconds) ?? 0; wait.signal() }
    wait.wait()
    guard long > 0, long.isFinite else { return [] }
    let eye = AVAssetImageGenerator(asset: film); eye.appliesPreferredTrackTransform = true; eye.maximumSize = CGSize(width: most, height: most)
    let near = CMTime(seconds: min(0.5, long / 30), preferredTimescale: 600); eye.requestedTimeToleranceBefore = near; eye.requestedTimeToleranceAfter = near
    let many = one ? 1 : long < 6 ? 4 : long < 20 ? 6 : 12, at = one ? [long / 3] : (0..<many).map { long * (Double($0) + 0.5) / Double(many) }
    return at.compactMap { t in
        guard let i = try? eye.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) else { return nil }
        return (i, String(format: "%d:%02d", Int(t) / 60, Int(t) % 60))
    }
}

/// Up to twelve pictures small on one sheet, each with its name under it: so an AI sees a whole trip at once.
/// `json`: [[path, name], ...]. 0 written, 1 when none of them could be drawn.
@_cdecl("rappter_overview") public func rappterOverview(_ json: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>) -> Int32 {
    guard let all = (try? JSONSerialization.jsonObject(with: Data(String(cString: json).utf8))) as? [[String]], !all.isEmpty else { return 1 }
    return onOneSheet(all.filter { $0.count == 2 }.map { one in
        ({ wide in
            if isFilm(one[0]) { return moments(one[0], wide, one: true).first?.0 }
            let how = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: wide] as [CFString: Any]
            return CGImageSourceCreateWithURL(URL(fileURLWithPath: one[0]) as CFURL, nil).flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, how as CFDictionary) }
        }, one[1])
    }, String(cString: to))
}
/// Each picture is made only when its place is known, as large as that.
private func onOneSheet(_ all: [((Int) -> CGImage?, String)], _ to: String) -> Int32 {
    let few = all.prefix(12), over = few.count > 6 ? 4 : few.count > 4 ? 3 : 2, down = (few.count + over - 1) / over
    let wide = 1568 / over, high = wide * 3 / 4 + 30, (w, h) = (wide * over, high * down)
    guard h > 0, let space = CGColorSpace(name: CGColorSpace.sRGB), let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return 1 }
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    var drawn = 0
    for (n, one) in few.enumerated() { autoreleasepool {
        let box = CGRect(x: n % over * wide, y: h - (n / over + 1) * high, width: wide, height: high)
        if let i = one.0(wide) {
            let room = CGSize(width: box.width - 12, height: box.height - 38), k = min(room.width / CGFloat(i.width), room.height / CGFloat(i.height)), s = CGSize(width: CGFloat(i.width) * k, height: CGFloat(i.height) * k)
            c.draw(i, in: CGRect(x: box.midX - s.width / 2, y: box.maxY - 4 - room.height / 2 - s.height / 2, width: s.width, height: s.height)); drawn += 1
        }
        let look: [NSAttributedString.Key: Any] = [.font: NSFont.boldSystemFont(ofSize: 17), .foregroundColor: NSColor.black]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: one.1, attributes: look))
        let cut = CTLineCreateTruncatedLine(line, Double(wide - 12), .middle, CTLineCreateWithAttributedString(NSAttributedString(string: "\u{2026}", attributes: look))) ?? line
        c.textPosition = CGPoint(x: box.midX - CGFloat(CTLineGetTypographicBounds(cut, nil, nil, nil)) / 2, y: box.minY + 10); CTLineDraw(cut, c)
    } }
    guard drawn > 0, let i = c.makeImage(), let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: to) as CFURL, "public.jpeg" as CFString, 1, nil) else { return 1 }
    CGImageDestinationAddImage(out, i, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    return CGImageDestinationFinalize(out) ? 0 : 1
}

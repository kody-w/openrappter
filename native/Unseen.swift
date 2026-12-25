// What goes along with a PDF though nobody sees it: who wrote it, notes, files packed into it, and words under a black bar, which
// anyone can copy out. And a copy that holds none of it (`openrappter --pdf-unseen`, for agents/read_file_agent.py and
// agents/change_file_agent.py). How a word was hidden does not matter: where a word should stand, the drawn page shows no ink.
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision

private let mostPages = 300

/// The words of a page that cannot be seen on it, and whether something dark lies over them.
func unseenWords(_ page: PDFPage) -> [(at: NSRange, dark: Bool)] {
    let all = (page.string ?? "") as NSString, box = page.bounds(for: .cropBox), way = page.transform(for: .cropBox)
    let shown = box.applying(way), scale = min(2, 2400 / max(shown.width, shown.height, 1)), w = Int(shown.width * scale), h = Int(shown.height * scale)
    guard all.length > 0, w > 0, h > 0 else { return [] }
    var dots = [UInt8](repeating: 255, count: w * h), out: [(at: NSRange, dark: Bool)] = []
    let drew = dots.withUnsafeMutableBytes { m -> Bool in
        guard let c = CGContext(data: m.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        c.setFillColor(gray: 1, alpha: 1); c.fill(CGRect(x: 0, y: 0, width: w, height: h)); c.scaleBy(x: scale, y: scale); page.draw(with: .cropBox, to: c); return true
    }
    guard drew else { return [] }
    all.enumerateSubstrings(in: NSRange(location: 0, length: all.length), options: [.byWords, .substringNotRequired]) { _, at, _, _ in
        guard all.rangeOfCharacter(from: .alphanumerics, options: [], range: at).length > 0, let b = page.selection(for: at)?.bounds(for: page), b.width > 0.5, b.height > 0.5 else { return }
        // The middle of the word: a bar need not cover its edges, and a line of a table beside it is not the word.
        let r = b.insetBy(dx: b.width * 0.1, dy: b.height * 0.22).applying(way).applying(CGAffineTransform(scaleX: scale, y: scale))
        let x0 = max(0, Int(r.minX)), x1 = min(w - 1, Int(r.maxX)), y0 = max(0, h - 1 - Int(r.maxY)), y1 = min(h - 1, h - 1 - Int(r.minY))
        guard x0 <= x1, y0 <= y1 else { out.append((at, false)); return }   // beside the page
        var low = 255, high = 0
        for y in y0...y1 { for x in x0...x1 { let d = Int(dots[y * w + x]); low = min(low, d); high = max(high, d) } }
        if high - low < 10 { out.append((at, high < 170)) }
    }
    return out
}

private func files(_ doc: PDFDocument) -> Int {
    var many = 0
    func count(_ d: CGPDFDictionaryRef, _ deep: Int) {
        var l: CGPDFArrayRef?, kids: CGPDFArrayRef?
        if CGPDFDictionaryGetArray(d, "Names", &l), let l { many += CGPDFArrayGetCount(l) / 2 }
        if deep < 20, CGPDFDictionaryGetArray(d, "Kids", &kids), let kids { for i in 0..<CGPDFArrayGetCount(kids) { var k: CGPDFDictionaryRef?; if CGPDFArrayGetDictionary(kids, i, &k), let k { count(k, deep + 1) } } }
    }
    var names: CGPDFDictionaryRef?, packed: CGPDFDictionaryRef?
    if let c = doc.documentRef?.catalog, CGPDFDictionaryGetDictionary(c, "Names", &names), let names, CGPDFDictionaryGetDictionary(names, "EmbeddedFiles", &packed), let packed { count(packed, 0) }
    return many
}

/// A photo lies in a PDF as the camera made it, with the place and the time. What the camera wrote: where those parts
/// are, and where each photo's first one begins (read by agents/read_file_agent.py, `exif`).
private func written(_ d: Data) -> (parts: [Range<Int>], photos: [Int]) {
    var parts: [Range<Int>] = [], photos: [Int] = [], from = d.startIndex
    let begins = Data([0xFF, 0xD8, 0xFF]), names = [Data("Exif\0\0".utf8), Data("http://ns.adobe.com/".utf8), Data("Photoshop 3.0\0".utf8)]
    while let at = d.range(of: begins, in: from..<d.endIndex) {
        from = at.upperBound
        guard at.lowerBound >= 7, d[(at.lowerBound - 2)..<at.lowerBound].contains(0x0A), d.range(of: Data("stream".utf8), in: (at.lowerBound - 8 < 0 ? 0 : at.lowerBound - 8)..<at.lowerBound) != nil else { continue }
        var p = at.lowerBound + 2, mine: [Range<Int>] = []
        while p + 4 <= d.endIndex, d[p] == 0xFF, d[p + 1] != 0xDA, d[p + 1] != 0xD9 {
            let mark = d[p + 1], end = p + 2 + Int(d[p + 2]) << 8 + Int(d[p + 3])
            guard end <= d.endIndex, end > p + 3 else { break }
            let body = d[(p + 4)..<end]
            if mark == 0xFE { if !body.isEmpty { mine.append(p + 4..<end) } } else if mark == 0xE1 || mark == 0xED, let n = names.first(where: { body.starts(with: $0) }), body.dropFirst(n.count).contains(where: { $0 != 0 }) { mine.append(p + 4 + n.count..<end) }
            p = end
        }
        from = max(from, p); parts += mine; if !mine.isEmpty { photos.append(at.lowerBound - d.startIndex) }
    }
    return (parts, photos)
}

/// How words to be blacked out are looked for: whole words, in any case, also over the end of a line.
private func patterns(_ words: [String]) -> [NSRegularExpression?] {
    words.map { w in
        let each = w.split(whereSeparator: \.isWhitespace).map { NSRegularExpression.escapedPattern(for: String($0)) }
        guard let f = w.trimmingCharacters(in: .whitespaces).first, let l = w.trimmingCharacters(in: .whitespaces).last else { return nil }
        let sure = { (c: Character) in c.isLetter || c.isNumber }
        return try? NSRegularExpression(pattern: (sure(f) ? "(?<![\\p{L}\\p{N}])" : "") + each.joined(separator: "\\s+") + (sure(l) ? "(?![\\p{L}\\p{N}])" : ""), options: .caseInsensitive)
    }
}

/// One place to black out, as shares of the page: its middle, and its four corners, which lie as the words do.
private struct Place { let word: Int, corners: [CGPoint]; var middle: CGPoint { CGPoint(x: corners.map(\.x).reduce(0, +) / 4, y: corners.map(\.y).reduce(0, +) / 4) } }
private func bar(_ s: Place, _ c: CGContext, _ size: CGSize, _ edge: CGFloat) {
    let p = s.corners.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) }
    c.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1)); c.setStrokeColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1)); c.setLineWidth(2 * edge)
    c.addLines(between: p); c.closePath(); c.drawPath(using: .fillStroke)
}

/// Where they stand in a picture.
private func inPicture(_ image: CGImage, _ all: [NSRegularExpression?]) -> [Place] {
    let ask = VNRecognizeTextRequest(); ask.recognitionLevel = .accurate; ask.usesLanguageCorrection = false; ask.automaticallyDetectsLanguage = true
    try? VNImageRequestHandler(cgImage: image, orientation: .up).perform([ask])
    var out: [Place] = []
    for o in ask.results ?? [] { guard let t = o.topCandidates(1).first else { continue }
        for (n, p) in all.enumerated() { for m in p?.matches(in: t.string, range: NSRange(t.string.startIndex..., in: t.string)) ?? [] {
            if let r = Range(m.range, in: t.string), let b = try? t.boundingBox(for: r) { out.append(Place(word: n, corners: [b.bottomLeft, b.bottomRight, b.topRight, b.topLeft])) }
        } }
    }
    return out
}

/// A photo of a page with words blacked out, in its own size, with nothing in it but the picture.
private func photo(_ at: URL, _ to: URL, _ bars: [String]) -> [String: Any]? {
    let how = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 8000] as [CFString: Any]
    guard let from = CGImageSourceCreateWithURL(at as CFURL, nil), let i = CGImageSourceCreateThumbnailAtIndex(from, 0, how as CFDictionary), let space = CGColorSpace(name: CGColorSpace.sRGB),
          let c = CGContext(data: nil, width: i.width, height: i.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    let w = CGFloat(i.width), h = CGFloat(i.height)
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h)); c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let plain = c.makeImage() else { return nil }
    let spots = inPicture(plain, patterns(bars))
    for s in spots { bar(s, c, CGSize(width: w, height: h), max(w, h) / 700) }
    guard let done = c.makeImage(), let out = CGImageDestinationCreateWithURL(to as CFURL, "public.jpeg" as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(out, done, [kCGImageDestinationLossyCompressionQuality: 0.93] as CFDictionary)
    guard CGImageDestinationFinalize(out) else { return nil }
    return ["blacked": bars.indices.map { n in ["words": bars[n], "times": spots.filter { $0.word == n }.count, "pages": spots.contains { $0.word == n } ? [1] : []] as [String: Any] }]
}

/// Where they stand on a page: in its words, and in what is only drawn or photographed there (`image`).
private func places(_ page: PDFPage, _ size: CGSize, _ way: CGAffineTransform, _ image: CGImage?, _ all: [NSRegularExpression?]) -> [Place] {
    var out: [Place] = [], boxes: [(Int, CGRect)] = []
    let text = page.string ?? "", whole = NSRange(location: 0, length: (text as NSString).length)
    for (n, p) in all.enumerated() { for m in p?.matches(in: text, range: whole) ?? [] {
        for line in page.selection(for: m.range)?.selectionsByLine() ?? [] {
            let b = line.bounds(for: page).applying(way)
            guard b.width > 0.1, b.height > 0.1 else { continue }
            let q = CGRect(x: b.minX / size.width, y: b.minY / size.height, width: b.width / size.width, height: b.height / size.height)
            boxes.append((n, q.insetBy(dx: -0.01, dy: -0.01))); out.append(Place(word: n, corners: [CGPoint(x: q.minX, y: q.minY), CGPoint(x: q.maxX, y: q.minY), CGPoint(x: q.maxX, y: q.maxY), CGPoint(x: q.minX, y: q.maxY)]))
        }
    } }
    // Seen already in the page's own words: the same place is not counted twice.
    for s in image.map({ inPicture($0, all) }) ?? [] where !boxes.contains(where: { $0.0 == s.word && $0.1.contains(s.middle) }) { out.append(s) }
    return out
}

private func kind(_ a: PDFAnnotation) -> String { (a.type ?? "").replacingOccurrences(of: "/", with: "") }

/// {"who", "notes", "covered", "files", "photos"}; with `to` a clean copy there, and what the copy can't do any more. `black`: a list of
/// words that are to be blacked out in the copy (also in a photo, which becomes a JPEG); "blacked" says how often and on which pages each stood. {"error"} when it can't.
@_cdecl("rappter_pdf_unseen") public func rappterPdfUnseen(_ path: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>?, _ black: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>? {
    autoreleasepool {
        let say = { (o: [String: Any]) in strdup(String(decoding: (try? JSONSerialization.data(withJSONObject: o)) ?? Data("{}".utf8), as: UTF8.self)) }
        let bars = black.flatMap { (try? JSONSerialization.jsonObject(with: Data(String(cString: $0).utf8))) as? [String] } ?? []
        let file = URL(fileURLWithPath: String(cString: path))
        guard let doc = PDFDocument(url: file) else {
            if !bars.isEmpty, let to, let told = photo(file, URL(fileURLWithPath: String(cString: to)), bars) { return say(told) }
            return say(["error": "That is not a PDF I can open."])
        }
        if doc.isLocked { return say(["error": "It is locked with a password. Open it, save it without one, and give it to me again."]) }
        if doc.pageCount > mostPages { return say(["error": "It has more than \(mostPages) pages. That is too many for me to look through."]) }
        let facts = doc.documentAttributes ?? [:]
        var out: [String: Any] = [:], notes: [[String: Any]] = [], covered: [[String: Any]] = [], lost: Set<String> = [], packed = files(doc)
        if let who = facts[PDFDocumentAttribute.authorAttribute] as? String, !who.trimmingCharacters(in: .whitespaces).isEmpty { out["who"] = who }
        if (doc.outlineRoot?.numberOfChildren ?? 0) > 0 { lost.insert("the list of chapters") }
        let look = patterns(bars)
        if !bars.isEmpty, doc.pageCount > 60 { return say(["error": "It has more than 60 pages. That is too many for me to black out words in at once."]) }
        var times = [Int](repeating: 0, count: bars.count), on = [Set<Int>](repeating: [], count: bars.count)
        var c: CGContext?
        if let to {
            guard doc.allowsPrinting else { return say(["error": "Whoever made it does not allow a copy of it."]) }
            c = CGContext(URL(fileURLWithPath: String(cString: to)) as CFURL, mediaBox: nil, nil)
            guard c != nil else { return say(["error": "I could not write the copy."]) }
        }
        for n in 0..<doc.pageCount { autoreleasepool {
            guard let page = doc.page(at: n) else { return }
            var links: [(URL, CGRect)] = []
            for a in page.annotations {
                let k = kind(a), words = (a.contents ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if k == "FileAttachment" { packed += 1 }
                if k == "Link" { if let u = a.url { links.append((u, a.bounds)) } else { lost.insert("links from page to page") } }
                if k == "Widget" { lost.insert(a.widgetFieldType == .signature ? "the signature" : "fields to fill in") }
                if !["Link", "Widget", "FreeText", "Popup"].contains(k), !words.isEmpty { notes.append(["page": n + 1, "by": a.userName ?? "", "words": String(words.prefix(300))]) }
                if ["Text", "Popup", "FileAttachment"].contains(k) || !a.shouldDisplay { page.removeAnnotation(a) }
            }
            let hidden = unseenWords(page)
            if !hidden.isEmpty { covered.append(["page": n + 1, "words": hidden.count]) }
            guard let c else { return }
            let way = page.transform(for: .cropBox); var size = CGRect(origin: .zero, size: page.bounds(for: .cropBox).applying(way).size)
            c.beginPage(mediaBox: &size)
            let picture = { (sharp: CGFloat) -> CGContext? in
                guard let space = CGColorSpace(name: CGColorSpace.sRGB), let p = CGContext(data: nil, width: Int(size.width * sharp), height: Int(size.height * sharp), bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
                p.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); p.fill(CGRect(x: 0, y: 0, width: p.width, height: p.height)); p.scaleBy(x: sharp, y: sharp); page.draw(with: .cropBox, to: p)
                return p
            }
            let sharp = min(200 / 72, 5000 / max(size.width, size.height))
            let drawn = hidden.isEmpty && bars.isEmpty ? nil : picture(sharp)
            let spots = bars.isEmpty ? [] : places(page, size.size, way, drawn?.makeImage(), look)
            for s in spots { times[s.word] += 1; on[s.word].insert(n + 1) }
            if hidden.isEmpty && spots.isEmpty { c.saveGState(); page.draw(with: .cropBox, to: c); c.restoreGState() } else if let p = drawn {
                // Only a picture of the page is sure to hold nothing of what lies under the bar.
                for s in spots { bar(s, p, size.size, 1.2) }
                if let i = p.makeImage() { c.draw(i, in: size) }
            }
            for (u, r) in links { c.setURL(u as CFURL, for: r.applying(way)) }
            c.endPage()
        } }
        c?.closePDF()
        // The same number of bytes, only empty, so that everything in the file stays where it is.
        if let to, var made = try? Data(contentsOf: URL(fileURLWithPath: String(cString: to))) {
            let w = written(made).parts
            for r in w { made.replaceSubrange(r, with: Data(count: r.count)) }
            if !w.isEmpty { guard (try? made.write(to: URL(fileURLWithPath: String(cString: to)))) != nil else { return say(["error": "I could not write the copy."]) } }
        }
        if let first = try? Data(contentsOf: URL(fileURLWithPath: String(cString: path)), options: .mappedIfSafe) { out["photos"] = Array(written(first).photos.prefix(200)) }
        out["notes"] = notes; out["covered"] = covered; out["files"] = packed; out["pages"] = doc.pageCount
        if to != nil { out["lost"] = lost.sorted() }
        if !bars.isEmpty { out["blacked"] = bars.indices.map { ["words": bars[$0], "times": times[$0], "pages": on[$0].sorted()] as [String: Any] } }
        return say(out)
    }
}

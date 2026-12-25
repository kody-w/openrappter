// Photos and PDFs made into one PDF, page after page (agents/make_file_agent.py). A photo of a sheet is cut out, set straight and
// upright, and what stands on it lies unseen over the picture, so that one can search the PDF and mark words in it.
import AppKit
import CoreImage
import ImageIO
import PDFKit
import Vision

private struct Line { let text: String, a: CGPoint, b: CGPoint, high: CGFloat }   // from a to b along its foot, in parts of the picture

private func read(_ i: CGImage) -> [Line] {
    let ask = VNRecognizeTextRequest(); ask.recognitionLevel = .accurate
    if #available(macOS 13.0, *) { ask.automaticallyDetectsLanguage = true }
    guard (try? VNImageRequestHandler(cgImage: i).perform([ask])) != nil else { return [] }
    return (ask.results ?? []).compactMap { r in r.topCandidates(1).first.map { Line(text: $0.string, a: r.bottomLeft, b: r.bottomRight, high: hypot((r.topLeft.x - r.bottomLeft.x) * CGFloat(i.width), (r.topLeft.y - r.bottomLeft.y) * CGFloat(i.height))) } }
}
private func letters(_ l: [Line]) -> Int { l.reduce(0) { $0 + $1.text.filter { $0.isLetter || $0.isNumber }.count } }

/// Turned by quarters, against the clock.
private func quarter(_ i: CGImage, _ n: Int) -> CGImage {
    guard n % 4 != 0, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return i }
    let (w, h) = n % 2 == 0 ? (i.width, i.height) : (i.height, i.width)
    guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return i }
    c.translateBy(x: CGFloat(w) / 2, y: CGFloat(h) / 2); c.rotate(by: .pi / 2 * CGFloat(n))
    c.draw(i, in: CGRect(x: -CGFloat(i.width) / 2, y: -CGFloat(i.height) / 2, width: CGFloat(i.width), height: CGFloat(i.height)))
    return c.makeImage() ?? i
}
/// How many quarters its lines are turned: a sheet that lies on a table is often photographed upside down.
private func turned(_ l: [Line], _ i: CGImage) -> Int {
    var votes = [0, 0, 0, 0]
    for x in l where x.text.count > 3 {
        let d = CGPoint(x: (x.b.x - x.a.x) * CGFloat(i.width), y: (x.b.y - x.a.y) * CGFloat(i.height))
        votes[(Int((atan2(d.y, d.x) / (.pi / 2)).rounded()) + 4) % 4] += x.text.count
    }
    return votes.firstIndex(of: votes.max()!)!
}

/// Kept as a JPEG in the PDF: as plain dots a page would weigh 20 MB.
private func light(_ i: CGImage) -> CGImage? {
    let d = NSMutableData()
    guard let out = CGImageDestinationCreateWithData(d, "public.jpeg" as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(out, i, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    guard CGImageDestinationFinalize(out), let p = CGDataProvider(data: d) else { return nil }
    return CGImage(jpegDataProviderSource: p, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
}
/// A photo upright, no more than 2600 dots long. Nothing of where and when it was taken goes with it.
private func upright(_ photo: URL) -> CGImage? {
    let how = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2600] as [CFString: Any]
    return CGImageSourceCreateWithURL(photo as CFURL, nil).flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, how as CFDictionary) }
}
/// One for a page with words (native/Paper.swift).
func picture(_ photo: URL) -> CGImage? { upright(photo).flatMap(light) }

private func add(_ photo: URL, _ c: CGContext) -> Bool {
    guard var i = upright(photo) else { return false }
    var l = read(i)
    if letters(l) >= 40 {   // a sheet with words, not a picture of something: that one stays as it is
        var n = turned(l, i)
        if n != 0 { i = quarter(i, -n) }
        if let flat = flat(i) { i = flat; n = 1 }
        if n != 0 { l = read(i) }
        // Without the shadow of the hand and the lamp: the paper is white again.
        let gray = CIImage(cgImage: i).applyingFilter("CIDocumentEnhancer", parameters: ["inputAmount": 1.0])
        if let white = CIContext().createCGImage(gray, from: gray.extent, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)) { i = white }
    }
    guard let small = light(i) else { return false }
    let k = 792 / CGFloat(max(i.width, i.height))
    var box = CGRect(x: 0, y: 0, width: CGFloat(i.width) * k, height: CGFloat(i.height) * k)
    c.beginPage(mediaBox: &box); c.setFillColor(gray: 1, alpha: 1); c.fill(box); c.draw(small, in: box)
    // Row by row, as one reads: what stands beside each other in a table belongs together.
    l.sort { $0.a.y > $1.a.y }
    var rows: [[Line]] = []
    for x in l { if let f = rows.last?.first, abs(f.a.y - x.a.y) * CGFloat(i.height) < f.high * 0.6 { rows[rows.count - 1].append(x) } else { rows.append([x]) } }
    l = rows.flatMap { $0.sorted { $0.a.x < $1.a.x } }
    c.setTextDrawingMode(.invisible)
    for x in l {
        let a = CGPoint(x: x.a.x * box.width, y: x.a.y * box.height), b = CGPoint(x: x.b.x * box.width, y: x.b.y * box.height), high = x.high * k
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: x.text, attributes: [.font: NSFont(name: "Helvetica", size: max(high * 0.8, 2)) ?? .systemFont(ofSize: max(high * 0.8, 2))]))
        let wide = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        guard wide > 0.5 else { continue }
        c.saveGState(); c.translateBy(x: a.x, y: a.y); c.rotate(by: atan2(b.y - a.y, b.x - a.x)); c.scaleBy(x: hypot(b.x - a.x, b.y - a.y) / wide, y: 1)
        c.textMatrix = .identity; c.textPosition = CGPoint(x: 0, y: high * 0.2); CTLineDraw(line, c); c.restoreGState()
    }
    c.endPage()
    return true
}

/// [{"path", "pages": [1, 3]}] into one PDF at `to`. What went wrong: {"error", "at": which of them}; else {"pages": how many}.
func pages(_ all: [[String: Any]], _ to: URL, title: String, small: Bool) -> [String: Any] {
    let whole = PDFDocument()
    for (n, one) in all.enumerated() {
        let at = URL(fileURLWithPath: one["path"] as? String ?? "")
        let sorry = { (w: String) -> [String: Any] in ["error": w, "at": n] }
        var from: PDFDocument, which: [Int]
        if at.pathExtension.lowercased() == "pdf" {
            guard let d = PDFDocument(url: at) else { return sorry("It can't be opened.") }
            guard !d.isLocked else { return sorry("It is locked with a password.") }
            guard d.allowsDocumentAssembly || d.allowsDocumentChanges || !d.isEncrypted else { return sorry("Whoever made it does not allow its pages to be taken out.") }
            which = one["pages"] as? [Int] ?? []
            if let no = which.first(where: { $0 < 1 || $0 > d.pageCount }) { return sorry("It has no page \(no), only \(d.pageCount).") }
            if which.isEmpty { which = Array(1...max(d.pageCount, 1)) }
            from = d
        } else {
            let data = NSMutableData()
            let ok = autoreleasepool { () -> Bool in
                guard let use = CGDataConsumer(data: data), let c = CGContext(consumer: use, mediaBox: nil, nil), add(at, c) else { return false }
                c.closePDF(); return true
            }
            guard ok, let d = PDFDocument(data: data as Data) else { return sorry("It is no picture I can read.") }
            from = d; which = [1]
        }
        guard whole.pageCount + which.count <= 500 else { return sorry("That would be more than 500 pages.") }
        for p in which { if let leaf = from.page(at: p - 1)?.copy() as? PDFPage { whole.insert(leaf, at: whole.pageCount) } }
    }
    whole.documentAttributes = [PDFDocumentAttribute.titleAttribute: title]
    // Smaller: its pictures as fine as a screen shows them, about 144 dots an inch; words that are words stay as they are.
    var how: [PDFDocumentWriteOption: Any] = [:]
    if small {
        guard #available(macOS 13.4, *) else { return ["error": "Making a PDF smaller needs a newer macOS."] }
        how = [.optimizeImagesForScreenOption: true, .saveImagesAsJPEGOption: true]
    }
    guard whole.pageCount > 0, whole.write(to: to, withOptions: how) else { return ["error": "I could not write it."] }
    return ["pages": whole.pageCount]
}

// Forms that are only a page to print, or a scan of one: where one writes, what belongs there, and a copy with the words set in.
// Called from native/Form.swift when a PDF has no fields, or for a picture. All places are points on the page as it is seen, from
// its lower left corner.
import AppKit
import CoreImage
import PDFKit
import Vision

private struct Word { let text: String, box: CGRect }
struct Spot { let box: CGRect, label: String, tick: Bool, page: Int }
private let fine: CGFloat = 2.5   // dots for a point

/// The page as it is seen: turned the way it says.
private func size(_ p: PDFPage) -> CGSize { let b = p.bounds(for: .cropBox).size; return p.rotation % 180 == 0 ? b : CGSize(width: b.height, height: b.width) }

private struct Dots {
    let w: Int, h: Int; private(set) var ink: [Bool]; let image: CGImage
    init?(_ page: PDFPage) {
        let s = size(page); w = Int(s.width * fine); h = Int(s.height * fine)
        guard w > 100, h > 100, w * h < 30_000_000 else { return nil }
        var g = [UInt8](repeating: 255, count: w * h), made: CGImage?
        let (wide, high) = (w, h)
        g.withUnsafeMutableBytes { m in
            guard let c = CGContext(data: m.baseAddress, width: wide, height: high, bitsPerComponent: 8, bytesPerRow: wide, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
            c.setFillColor(gray: 1, alpha: 1); c.fill(CGRect(x: 0, y: 0, width: wide, height: high))
            c.scaleBy(x: fine, y: fine); page.draw(with: .cropBox, to: c); made = c.makeImage()
        }
        guard let made else { return nil }
        image = made
        // Dark beside what is around it: a photo has shadows, and a thin line on a scan is grey.
        var sum = [Int32](repeating: 0, count: (wide + 1) * (high + 1))
        for y in 0..<high { var row: Int32 = 0; for x in 0..<wide { row += Int32(g[y * wide + x]); sum[(y + 1) * (wide + 1) + x + 1] = sum[y * (wide + 1) + x + 1] + row } }
        ink = [Bool](repeating: false, count: wide * high)
        for y in 0..<high { for x in 0..<wide {
            let (a, b, c, d) = (max(0, x - 18), min(wide, x + 19), max(0, y - 18), min(high, y + 19)), v = Int32(g[y * wide + x])
            let mean = (sum[d * (wide + 1) + b] - sum[c * (wide + 1) + b] - sum[d * (wide + 1) + a] + sum[c * (wide + 1) + a]) / Int32((b - a) * (d - c))
            ink[y * wide + x] = v < 90 || v + 34 < mean
        } }
    }
    /// From the top left, in dots.
    func dark(_ x: Int, _ y: Int) -> Bool { x >= 0 && y >= 0 && x < w && y < h && ink[y * w + x] }
    /// The lines that lie flat, at least `least` dots long: a few rows of dots are one line.
    func flat(_ least: Int, joined: Bool = false) -> [(x0: Int, x1: Int, y0: Int, y1: Int)] {
        var out: [(x0: Int, x1: Int, y0: Int, y1: Int)] = []
        for y in 0..<h {
            var x = 0
            while x < w {
                guard ink[y * w + x] else { x += 1; continue }
                let from = x; var last = x, gap = 0
                while x < w && gap < 4 { if ink[y * w + x] { last = x; gap = 0 } else { gap += 1 }; x += 1 }
                guard last - from >= (joined ? 40 : least) else { continue }
                if let i = out.lastIndex(where: { y - $0.y1 <= 2 && (min($0.x1, last) - max($0.x0, from) > (joined ? 40 : least) * 2 / 3 || (joined && min($0.x1, last) - max($0.x0, from) > -5)) }) { out[i] = (min(out[i].x0, from), max(out[i].x1, last), out[i].y0, y) } else { out.append((from, last, y, y)) }
            }
        }
        // One that lies not quite flat comes in pieces, a row or two apart: they are one.
        var i = 0
        while joined && i < out.count {
            if let k = out.indices.first(where: { $0 > i && out[$0].y0 - out[i].y1 <= 2 && out[i].y0 - out[$0].y1 <= 2 && min(out[$0].x1, out[i].x1) - max(out[$0].x0, out[i].x0) > -5 }) {
                let o = out.remove(at: k); out[i] = (min(out[i].x0, o.x0), max(out[i].x1, o.x1), min(out[i].y0, o.y0), max(out[i].y1, o.y1)); i = 0
            } else { i += 1 }
        }
        return out.filter { $0.y1 - $0.y0 < Int(4 * fine) && $0.x1 - $0.x0 >= least }
    }
    /// How far it must be turned for its rows to lie flat: there the ink stands closest together in rows.
    func turn() -> CGFloat {
        var some: [(Double, Double)] = []
        for y in stride(from: 0, to: h, by: 2) { for x in stride(from: y % 4 / 2, to: w, by: 4) where ink[y * w + x] && !(y > 1 && x > 3 && ink[(y - 1) * w + x] && ink[(y - 2) * w + x] && ink[y * w + x - 3] && ink[(y - 2) * w + x - 3]) { some.append((Double(x - w / 2), Double(y))) } }
        guard some.count > 200 else { return 0 }
        func close(_ a: Double) -> Double {
            var rows = [Double](repeating: 0, count: h + w / 4 + 2)
            for (x, y) in some { let r = Int(y - x * a) + w / 8; if r >= 0 && r < rows.count { rows[r] += 1 } }
            return rows.reduce(0) { $0 + $1 * $1 }
        }
        var best = (0.0, close(0) * 1.03)
        for (from, step, n) in [(0.0, 0.004, 25), (nil, 0.0005, 8)] as [(Double?, Double, Int)] { let mid = from ?? best.0; for i in -n...n { let a = mid + Double(i) * step, v = close(a); if v > best.1 { best = (a, v) } } }
        return CGFloat(best.0)
    }
    func share(_ xs: ClosedRange<Int>, _ ys: ClosedRange<Int>) -> Double { var n = 0, all = 0; for y in ys { for x in xs { all += 1; if dark(x, y) { n += 1 } } }; return Double(n) / Double(max(all, 1)) }
    func rect(_ x0: Int, _ x1: Int, _ y0: Int, _ y1: Int) -> CGRect { CGRect(x: CGFloat(x0) / fine, y: CGFloat(h - y1) / fine, width: CGFloat(x1 - x0) / fine, height: CGFloat(y1 - y0) / fine) }
}

/// The words with their places: those of the PDF itself, else read off the picture.
private func words(_ page: PDFPage, _ dots: Dots) -> [Word] {
    var out: [Word] = []
    if page.rotation == 0, let s = page.string as NSString?, s.length > 20 {
        let corner = page.bounds(for: .cropBox).origin
        // Asked by the word: PDFKit's places for single letters drift from the letters by one for every line.
        let parts = try! NSRegularExpression(pattern: "[^\\s_]+")
        for m in parts.matches(in: s as String, range: NSRange(location: 0, length: min(s.length, 60_000))) {
            let text = s.substring(with: m.range)
            guard text.contains(where: { $0.isLetter || $0.isNumber || "$%&?*".contains($0) }), let sel = page.selection(for: m.range) else { continue }
            for line in sel.selectionsByLine() { let b = line.bounds(for: page).offsetBy(dx: -corner.x, dy: -corner.y); if b.width > 0 { out.append(Word(text: line.string ?? text, box: b)) } }
        }
        // Some programs set every letter on its own: put the words together again.
        guard out.count > 5, out.reduce(0, { $0 + $1.text.count }) < out.count * 5 / 2 else { return out }
        return out.reduce(into: [Word]()) { all, w in
            if let l = all.last, abs(l.box.midY - w.box.midY) < 3, w.box.minX >= l.box.minX, w.box.minX - l.box.maxX < 6 { all[all.count - 1] = Word(text: l.text + w.text, box: l.box.union(w.box)) } else { all.append(w) }
        }
    }
    let ask = VNRecognizeTextRequest(); ask.recognitionLevel = .accurate; ask.usesLanguageCorrection = true; ask.automaticallyDetectsLanguage = true
    guard (try? VNImageRequestHandler(cgImage: dots.image).perform([ask])) != nil else { return [] }
    let (w, h) = (CGFloat(dots.w) / fine, CGFloat(dots.h) / fine)
    for o in ask.results ?? [] {
        guard let t = o.topCandidates(1).first else { continue }
        for r in t.string.split(whereSeparator: { $0 == " " || $0 == "_" }) {
            guard r.contains(where: { $0.isLetter || $0.isNumber }), let b = try? t.boundingBox(for: r.startIndex..<r.endIndex)?.boundingBox else { continue }
            out.append(Word(text: String(r), box: CGRect(x: b.minX * w, y: b.minY * h, width: b.width * w, height: b.height * h)))
        }
    }
    return out
}
private func said(_ all: [Word]) -> String { all.sorted { abs($0.box.midY - $1.box.midY) > 5 ? $0.box.midY > $1.box.midY : $0.box.minX < $1.box.minX }.map(\.text).joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: " :.-")) }

/// A document of one page that is this picture, 11 inches at its longer side. What is see-through in it is white.
func sheet(_ image: CGImage) -> PDFDocument? {
    let k = 792 / CGFloat(max(image.width, image.height)), data = NSMutableData()
    var box = CGRect(x: 0, y: 0, width: CGFloat(image.width) * k, height: CGFloat(image.height) * k)
    guard let out = CGDataConsumer(data: data), let c = CGContext(consumer: out, mediaBox: &box, nil) else { return nil }
    c.beginPDFPage(nil); c.setFillColor(gray: 1, alpha: 1); c.fill(box); c.draw(image, in: box); c.endPDFPage(); c.closePDF()
    return PDFDocument(data: data as Data)
}

/// A picture of a page, set straight: the sheet cut out of a photo, and turned until its words lie flat. Nil when it already is.
private func level(_ big: CGImage, _ dots: Dots) -> CGImage? {
    var pic = CIImage(cgImage: big)
    var changed = false
    let edges = VNDetectDocumentSegmentationRequest()
    if (try? VNImageRequestHandler(cgImage: dots.image).perform([edges])) != nil, let q = edges.results?.first, q.confidence > 0.8, q.boundingBox.width * q.boundingBox.height < 0.93, q.boundingBox.width * q.boundingBox.height > 0.25 {
        let e = pic.extent, at = { (p: CGPoint) in CIVector(x: p.x * e.width, y: p.y * e.height) }
        pic = pic.applyingFilter("CIPerspectiveCorrection", parameters: ["inputTopLeft": at(q.topLeft), "inputTopRight": at(q.topRight), "inputBottomLeft": at(q.bottomLeft), "inputBottomRight": at(q.bottomRight)]); changed = true
    }
    let now = !changed ? dots : CIContext().createCGImage(pic, from: pic.extent).flatMap(sheet).flatMap { $0.page(at: 0).flatMap(Dots.init) }
    if let turn = now?.turn(), abs(turn) > 0.0015 {
        let e = pic.extent
        pic = pic.clampedToExtent().transformed(by: CGAffineTransform(translationX: e.midX, y: e.midY).rotated(by: turn).translatedBy(x: -e.midX, y: -e.midY)).cropped(to: e); changed = true
    }
    return changed ? CIContext().createCGImage(pic, from: pic.extent.integral, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)) : nil
}
/// The same for a photo (native/Pages.swift).
func flat(_ photo: CGImage) -> CGImage? { sheet(photo).flatMap { $0.page(at: 0).flatMap(Dots.init) }.flatMap { level(photo, $0) } }

/// Pages that are only a picture, set straight.
func straight(_ doc: PDFDocument) {
    for n in 0..<min(doc.pageCount, 12) {
        guard let page = doc.page(at: n), (page.string ?? "").count <= 20, let dots = Dots(page) else { continue }
        let s = size(page), (w, h) = (Int(s.width * 3), Int(s.height * 3))
        guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { continue }
        c.setFillColor(gray: 1, alpha: 1); c.fill(CGRect(x: 0, y: 0, width: w, height: h)); c.scaleBy(x: 3, y: 3); page.draw(with: .cropBox, to: c)
        guard let big = c.makeImage(), let made = level(big, dots), let leaf = sheet(made)?.page(at: 0) else { continue }
        doc.removePage(at: n); doc.insert(leaf, at: n)
    }
}

func spots(_ doc: PDFDocument) -> [Spot] {
    var out: [Spot] = []
    for n in 0..<min(doc.pageCount, 12) {
        guard out.count < 300, let page = doc.page(at: n), let dots = Dots(page) else { continue }
        let all = words(page, dots), short = dots.flat(Int(6 * fine))
        var found: [Spot] = []
        // Small boxes to tick: a top and a bottom of one length, two sides, and nothing in them.
        for (i, t) in short.enumerated() where t.x1 - t.x0 <= Int(20 * fine) {
            let wide = t.x1 - t.x0
            guard let b = short[(i + 1)...].first(where: { abs($0.x0 - t.x0) < 4 && abs($0.x1 - t.x1) < 4 && $0.y0 - t.y0 > wide * 7 / 10 && $0.y0 - t.y0 < wide * 14 / 10 }),
                  dots.share(t.x0...(t.x0 + 4), t.y0...b.y1) > 0.24, dots.share((t.x1 - 4)...t.x1, t.y0...b.y1) > 0.24,
                  (t.y1...b.y0).filter({ y in (t.x0 - 2...t.x0 + 5).contains { dots.dark($0, y) } && (t.x1 - 5...t.x1 + 2).contains { dots.dark($0, y) } }).count > (b.y0 - t.y1) * 9 / 10,
                  dots.share((t.x0 + 6)...max(t.x0 + 6, t.x1 - 6), (t.y1 + 5)...max(t.y1 + 5, b.y0 - 5)) < 0.03 else { continue }
            let r = dots.rect(t.x0, t.x1, t.y0, b.y1)
            // The round of a letter is no box: there a word stands.
            if all.contains(where: { $0.text.count > 1 && $0.box.minX < r.midX && $0.box.maxX > r.midX && $0.box.minY < r.midY && $0.box.maxY > r.midY }) { continue }
            found.append(Spot(box: r, label: "", tick: true, page: n + 1))
        }
        let boxes = found.map(\.box)
        // What stands behind a box, up to the next one, belongs to it.
        found = found.map { s in
            let next = boxes.filter { abs($0.midY - s.box.midY) < 5 && $0.minX > s.box.maxX }.map(\.minX).min() ?? .infinity
            var row: [Word] = []
            for w in all.filter({ abs($0.box.midY - s.box.midY) < 7 && $0.box.minX >= s.box.maxX - 1 && $0.box.maxX <= next + 2 }).sorted(by: { $0.box.minX < $1.box.minX }) { if w.box.minX - (row.last?.box.maxX ?? s.box.maxX) > 28 { break }; row.append(w) }
            return Spot(box: s.box, label: said(row), tick: true, page: s.page)
        }.filter { !$0.label.isEmpty }
        // Lines to write on: room above them, and words that say for what.
        var long = dots.flat(Int(38 * fine), joined: true)
        // Short ones too, for the parts of a date, but not the feet of letters.
        long += dots.flat(Int(15 * fine)).filter { s in
            let r = dots.rect(s.x0, s.x1, s.y0, s.y1)
            return !all.contains { r.midY > $0.box.minY + 1 && r.midY < $0.box.maxY - 1 && min(r.maxX, $0.box.maxX) - max(r.minX, $0.box.minX) > 3 } && !long.contains { $0.y0 - s.y1 < 4 && s.y0 - $0.y1 < 4 && $0.x0 < s.x1 && s.x0 < $0.x1 } }
        let lines: [CGRect] = long.map { dots.rect($0.x0, $0.x1, $0.y0, $0.y1) }
        for l in long.sorted(by: { abs($0.y0 - $1.y0) > 6 ? $0.y0 < $1.y0 : $0.x0 < $1.x0 }) {
            let line = dots.rect(l.x0, l.x1, l.y0, l.y1), y = line.maxY
            if boxes.contains(where: { $0.insetBy(dx: -3, dy: -3).intersects(line) && line.width < 24 }) { continue }
            // Long lines are cut where upright ones cross them: the cells of a table.
            var cuts = [l.x0]
            for x in stride(from: l.x0 + 6, to: l.x1 - 6, by: 1) where (3...Int(9 * fine)).allSatisfy({ d in (-1...2).contains { dots.dark(x + $0, l.y0 - d) } }) { if x - cuts.last! > Int(12 * fine) { cuts.append(x) } }
            cuts.append(l.x1)
            for (i, (a, b)) in zip(cuts, cuts.dropFirst()).enumerated() {
                let (x0, x1) = (CGFloat(a) / fine, CGFloat(b) / fine)
                let over = all.filter { $0.box.midY > y && $0.box.midY < y + (cuts.count > 2 ? 18 : 12) && $0.box.maxX > x0 + 6 && $0.box.minX < x1 }
                let from = (over + all.filter { $0.box.midY > y && $0.box.midY < y + 12 && $0.box.maxX > x0 && $0.box.maxX <= x0 + 6 }).map(\.box.maxX).max().map { $0 + 4 } ?? x0 + 2
                guard x1 - from >= (over.isEmpty ? 13 : 24) else { continue }
                // A cell that only says what the empty one beside it is for.
                if !over.isEmpty, i + 2 < cuts.count { let (c, d) = (CGFloat(cuts[i + 1]) / fine, CGFloat(cuts[i + 2]) / fine); if !all.contains(where: { $0.box.midY > y && $0.box.midY < y + 18 && $0.box.maxX > c && $0.box.minX < d }) { continue } }
                // Nothing may stand where the words will go.
                if dots.share(Int((from + 2) * fine)...Int((x1 - 3) * fine), (l.y0 - Int(9 * fine))...max(l.y0 - Int(9 * fine), l.y0 - 4)) > 0.012 { continue }
                let before = all.filter { $0.box.midY > y - 3 && $0.box.midY < y + 13 && $0.box.maxX <= x0 + 6 }.sorted { $0.box.minX > $1.box.minX }
                var row: [Word] = []
                let left: [CGFloat] = lines.filter { abs($0.midY - line.midY) < 4 && $0.maxX < x0 - 2 }.map(\.maxX)
                let edge: CGFloat = left.max() ?? -1
                // The words may stand far to the left of the line, but close to each other.
                for w in before { if w.box.minX < edge || (row.last?.box.minX ?? x0) - w.box.maxX > (row.isEmpty ? 260 : 24) { break }; row.append(w) }
                let lap = { (w: Word) in min(w.box.maxX, x1) - max(w.box.minX, x0) > w.box.width / 2 }
                let high = all.filter { w in w.box.midY >= y + 12 && w.box.midY < y + 36 && lap(w) && !boxes.contains { abs($0.midY - w.box.midY) < 7 } }
                let above = high.filter { w in w.box.midY - (high.map(\.box.midY).min() ?? 0) < 6 }
                let cell = [a + 1, b - 1].contains { x in (4...Int(14 * fine)).allSatisfy { d in (-2...2).contains { dots.dark(x + $0, l.y1 + d) } } }
                // A caption stands under a line; what stands under the head of a cell is the cell's own.
                let below = cell ? [] : all.filter { $0.box.midY < y - 2 && $0.box.maxY < y + 6 && $0.box.maxY > y - 7 && lap($0) }
                var label = [said(over), said(row), said(below)].first { $0.contains(where: \.isLetter) } ?? ""
                if label.isEmpty, let l = found.last, !l.tick, x1 - x0 > 60 ? (abs(l.box.minX - x0) < 8 && l.box.minY - y < 34 && l.box.minY - y > 10) : (abs(l.box.minY - y) < 4 && x0 - l.box.maxX < 14 && x0 > l.box.minX) {
                    label = l.label.hasSuffix(" (goes on)") ? l.label : l.label + " (goes on)"
                }
                // Words above a line: a question, or the first of several lines. A rule under a heading is neither.
                if label.isEmpty, !cell, above.contains(where: { $0.text.hasSuffix(":") || $0.text.hasSuffix("?") }) || lines.contains(where: { abs($0.minX - line.minX) < 4 && abs($0.width - line.width) < 8 && y - $0.maxY > 10 && y - $0.maxY < 34 }) { label = said(above) }
                guard label.contains(where: \.isLetter) else { continue }
                found.append(Spot(box: CGRect(x: from, y: y + 1, width: x1 - from - 2, height: 13), label: String(label.suffix(160)), tick: false, page: n + 1))
            }
        }
        // The frame of a small box is no line to write on, and one place counts once.
        var kept: [Spot] = []
        for s in found.sorted(by: { abs($0.box.midY - $1.box.midY) > 5 ? $0.box.midY > $1.box.midY : $0.box.minX < $1.box.minX }) where !kept.contains(where: { $0.tick == s.tick && $0.box.insetBy(dx: 2, dy: 2).intersects(s.box.insetBy(dx: 2, dy: 2)) }) { kept.append(s) }
        out += kept
    }
    return Array(out.prefix(300))
}

/// A copy with these words set in: the page itself is drawn as it is. False when it could not be written.
func write(_ doc: PDFDocument, _ values: [(Spot, String)], _ to: URL) -> Bool {
    guard let c = CGContext(to as CFURL, mediaBox: nil, nil) else { return false }
    for n in 0..<doc.pageCount {
        guard let page = doc.page(at: n) else { continue }
        var box = CGRect(origin: .zero, size: size(page))
        c.beginPDFPage([kCGPDFContextMediaBox as String: Data(bytes: &box, count: MemoryLayout<CGRect>.size)] as CFDictionary)
        c.saveGState(); page.draw(with: .cropBox, to: c); c.restoreGState()
        let before = NSGraphicsContext.current
        NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
        for (s, v) in values where s.page == n + 1 {
            if s.tick {
                let r = s.box.insetBy(dx: s.box.width * 0.2, dy: s.box.height * 0.2)
                c.setStrokeColor(gray: 0, alpha: 1); c.setLineWidth(1.3); c.strokeLineSegments(between: [CGPoint(x: r.minX, y: r.minY), CGPoint(x: r.maxX, y: r.maxY), CGPoint(x: r.minX, y: r.maxY), CGPoint(x: r.maxX, y: r.minY)])
            } else { (v as NSString).draw(at: CGPoint(x: s.box.minX + 1, y: s.box.minY), withAttributes: [.font: NSFont(name: "Helvetica", size: fits(v, s) ?? 6) as Any, .foregroundColor: NSColor.black]) }
        }
        NSGraphicsContext.current = before
        c.endPDFPage()
    }
    c.closePDF()
    return true
}
/// The size at which it fits on its line, none when it would be too small to read.
func fits(_ v: String, _ s: Spot) -> CGFloat? {
    guard !v.contains("\n") else { return nil }
    return stride(from: 10.5, through: 6, by: -0.5).first { (v as NSString).size(withAttributes: [.font: NSFont(name: "Helvetica", size: $0) as Any]).width <= s.box.width }
}
/// The words of a long answer laid over several lines, none when they do not all fit.
func flow(_ v: String, _ on: [Spot]) -> [(Spot, String)]? {
    var words = v.split(whereSeparator: \.isWhitespace).map(String.init)[...], out: [(Spot, String)] = []
    for s in on where !words.isEmpty {
        var line = ""
        while let w = words.first, ((line.isEmpty ? w : line + " " + w) as NSString).size(withAttributes: [.font: NSFont(name: "Helvetica", size: 10) as Any]).width <= s.box.width - 2 { line += (line.isEmpty ? "" : " ") + w; words.removeFirst() }
        if !line.isEmpty { out.append((s, line)) }
    }
    return words.isEmpty ? out : nil
}

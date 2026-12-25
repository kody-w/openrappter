// A letter or a table as a PDF (`openrappter --paper`, for agents/make_file_agent.py). Real letters, not a picture of them: they
// can be found, copied and read aloud. Nothing here needs a window.
import CoreImage
import CoreText
import Foundation

private typealias Run = (text: String, bold: Bool, leaning: Bool)
private func runs(_ v: Any?) -> [Run] { (v as? [[Any]] ?? []).compactMap { r in r.count == 3 ? (r[0] as? String ?? "", r[1] as? Bool ?? false, r[2] as? Bool ?? false) : nil } }

/// The colors of a sheet for the fridge: its headings and marks, and what stands behind the heads of a table. nil: a letter, black on white.
private var paint: (ink: CGColor, pale: CGColor)?
private let paints: [String: (UInt32, UInt32)] = ["green": (0x2E7D5B, 0xE4F3EA), "blue": (0x2B6CB0, 0xE3EEF9), "orange": (0xC2571A, 0xFCEBDD), "rose": (0xB83A66, 0xFBE6ED), "violet": (0x6B4FB3, 0xECE7F8)]
/// How much bigger than the words the letters of a chart for the wall may be.
private var grown: CGFloat = 1.55
private func color(_ x: UInt32) -> CGColor { CGColor(srgbRed: CGFloat(x >> 16 & 255) / 255, green: CGFloat(x >> 8 & 255) / 255, blue: CGFloat(x & 255) / 255, alpha: 1) }

private func words(_ all: [Run], size: CGFloat, bold: Bool = false, head: Bool = false, indent: CGFloat = 0, mark: String = "", hang: CGFloat = 18, right: Bool = false, mid: Bool = false, font: String = "Helvetica") -> NSAttributedString {
    let base = CTFontCreateWithName((paint != nil && font == "Helvetica" ? "Avenir Next" : font) as CFString, size, nil), out = NSMutableAttributedString()
    var first = indent - (mark.isEmpty ? 0 : hang), rest = indent, gap: CGFloat = 2.5, side = mid ? CTTextAlignment.center : right ? .right : .natural
    var stop = [CTTextTabCreate(.left, Double(indent), nil)] as CFArray
    let style = withUnsafePointer(to: &first) { a in withUnsafePointer(to: &rest) { b in withUnsafePointer(to: &gap) { c in withUnsafePointer(to: &side) { d in withUnsafePointer(to: &stop) { e in
        CTParagraphStyleCreate([CTParagraphStyleSetting(spec: .firstLineHeadIndent, valueSize: MemoryLayout<CGFloat>.size, value: a), CTParagraphStyleSetting(spec: .headIndent, valueSize: MemoryLayout<CGFloat>.size, value: b),
            CTParagraphStyleSetting(spec: .lineSpacingAdjustment, valueSize: MemoryLayout<CGFloat>.size, value: c), CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: d),
            CTParagraphStyleSetting(spec: .tabStops, valueSize: MemoryLayout<CFArray>.size, value: e)], 5) } } } } }
    for (k, r) in ((mark.isEmpty ? [] : [(mark + "\t", bold || paint != nil, false)]) + all).enumerated() {
        var t: CTFontSymbolicTraits = []; if r.bold || bold { t.insert(.traitBold) }; if r.leaning { t.insert(.traitItalic) }
        let font = t.isEmpty ? base : CTFontCreateCopyWithSymbolicTraits(base, size, nil, t, [.traitBold, .traitItalic]) ?? base
        out.append(NSAttributedString(string: r.text, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style]))
        if let p = paint, head || !mark.isEmpty && k == 0 { out.addAttribute(NSAttributedString.Key(kCTForegroundColorAttributeName as String), value: p.ink, range: NSRange(location: out.length - (r.text as NSString).length, length: (r.text as NSString).length)) }
    }
    return out
}

/// A code to scan (QR) that says these words, in clean squares.
private func code(_ says: String) -> CGImage? {
    guard let f = CIFilter(name: "CIQRCodeGenerator", parameters: ["inputMessage": Data(says.utf8), "inputCorrectionLevel": "M"]), let small = f.outputImage,
          let i = CIContext().createCGImage(small, from: small.extent), let c = CGContext(data: nil, width: i.width * 20, height: i.height * 20, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
    c.interpolationQuality = .none; c.draw(i, in: CGRect(x: 0, y: 0, width: i.width * 20, height: i.height * 20))
    return c.makeImage()
}

private final class Paper {
    let c: CGContext, page: CGSize, edge: CGFloat, z: CGFloat, sign: Bool, photo: CGImage?, logo: Bool; var y: CGFloat = 0, n = 0, broke = false, numbered = true
    /// Columns beside each other (a long list on one page), and a chart to write in that takes the rest of its sheet.
    let columns: Int; var column = 0, fills = false, broad = false
    var wide: CGFloat { (page.width - 2 * edge - CGFloat(columns - 1) * 28) / CGFloat(columns) }
    var left: CGFloat { edge + CGFloat(column) * (wide + 28) }
    /// `z`: how much bigger than usual the letters are. `to` nil: only to see how many pages it takes.
    init?(_ to: URL?, title: String, z: CGFloat = 1, edge: CGFloat = 72, sign: Bool = false, down: CGFloat = 0, photo: CGImage? = nil, logo: Bool = false, columns: Int = 1) {
        self.columns = columns; self.logo = logo
        self.z = z; self.edge = edge; self.sign = sign; self.photo = photo
        let us = Locale.current.measurementSystem == .us
        let up = us ? CGSize(width: 612, height: 792) : CGSize(width: 595, height: 842)
        page = sign && photo == nil ? CGSize(width: up.height, height: up.width) : up   // a sign lies on its side
        var box = CGRect(origin: .zero, size: page)
        guard let into = to.map({ CGDataConsumer(url: $0 as CFURL) }) ?? CGDataConsumer(data: NSMutableData() as CFMutableData),
              let c = CGContext(consumer: into, mediaBox: &box, [kCGPDFContextTitle: title] as CFDictionary) else { return nil }
        self.c = c; turn(); y -= down
    }
    func turn() {
        if n > 0, column + 1 < columns { column += 1; y = page.height - edge; return }
        column = 0
        if n > 0 { c.endPDFPage() }
        n += 1; c.beginPDFPage(nil); y = page.height - edge
        if n > 1, numbered { let l = CTLineCreateWithAttributedString(words([("\(n)", false, false)], size: 9)); c.textPosition = CGPoint(x: (page.width - CTLineGetTypographicBounds(l, nil, nil, nil)) / 2, y: 40); CTLineDraw(l, c) }
    }
    func high(_ s: NSAttributedString, _ w: CGFloat) -> CGFloat { s.length == 0 ? 0 : ceil(CTFramesetterSuggestFrameSizeWithConstraints(CTFramesetterCreateWithAttributedString(s), CFRange(), nil, CGSize(width: w, height: 1e6), nil).height) + 1 }
    /// Whether that room holds it, and no word of it is broken in two.
    func holds(_ s: NSAttributedString, _ wide: CGFloat, _ room: CGFloat) -> Bool {
        high(s, wide) <= room && !s.string.split(whereSeparator: { $0.isWhitespace && $0 != "\u{a0}" }).contains { w in
            CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(s.attributedSubstring(from: (s.string as NSString).range(of: String(w)))), nil, nil, nil)) > wide }
    }
    /// Text over as many pages as it needs.
    func write(_ s: NSAttributedString, before: CGFloat, after: CGFloat, needs: CGFloat = 0) {
        if sign { broke = broke || s.string.split(whereSeparator: { $0.isWhitespace && $0 != "\u{a0}" }).contains { w in   // a word of a sign is never broken in two
            let r = (s.string as NSString).range(of: String(w)); return CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(s.attributedSubstring(from: r)), nil, nil, nil)) > wide } }
        if y < page.height - edge { y -= before }
        if y - max(needs, min(high(s, wide), 30)) < edge { turn() }
        let set = CTFramesetterCreateWithAttributedString(s); var at = 0
        while at < s.length {
            var fit = CFRange(); let room = CGSize(width: wide, height: y - edge)
            let used = CTFramesetterSuggestFrameSizeWithConstraints(set, CFRange(location: at, length: 0), nil, room, &fit)
            if fit.length == 0 { if y >= page.height - edge { break }; turn(); continue }
            let h = ceil(used.height) + 1
            CTFrameDraw(CTFramesetterCreateFrame(set, fit, CGPath(rect: CGRect(x: left, y: y - h, width: wide, height: h), transform: nil), nil), c)
            y -= h; at += fit.length
            if at < s.length { turn() }
        }
        y -= after
    }
    func table(_ rows: [[(all: [Run], right: Bool)]]) {
        let many = rows.map(\.count).max() ?? 0; guard many > 0 else { return }
        let pad: CGFloat = 5 * min(z, 1.4)
        var size: CGFloat = (many > 7 ? 8 : many > 5 ? 9 : 10.5) * z
        // Big letters never break a word in two: a table gets smaller ones when its longest words want more than there is.
        if z > 1 || broad {
            func longest(_ k: Int) -> CGFloat { rows.indices.map { r in k < rows[r].count ? rows[r][k].all.flatMap { x in x.text.split(separator: " ").map { CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(words([(String($0), true, false)], size: size)), nil, nil, nil)) } }.max() ?? 0 : 0 }.max() ?? 0 }
            while size > 8, (0..<many).map({ longest($0) + 2 * pad + 4 }).reduce(0, +) > wide { size -= 1 }
            // A chart for the wall is read from afar: as big as its longest words allow.
            while broad, size < 11 * grown * z, (0..<many).map({ longest($0) + 2 * pad + 8 }).reduce(0, +) < wide * 0.94 { size += 0.5 }
        }
        func text(_ r: Int, _ k: Int) -> NSAttributedString { let l = rows[r]; guard k < l.count else { return NSAttributedString() }
            let box = broad && r > 0 && l[k].all.map(\.text).joined().trimmingCharacters(in: .whitespaces) == "\u{2610}"
            return words(l[k].all, size: size * (box ? 1.5 : 1), bold: r == 0, head: box, right: l[k].right, mid: box || broad && k > 0 && !l[k].right) }
        // Each column as wide as its words want, shared out when they want more than there is.
        var want = (0..<many).map { k in min(260 * z, (rows.indices.map { r in CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(text(r, k)), nil, nil, nil)) }.max() ?? 0) + 2 * pad + 2) }
        let all = want.reduce(0, +)
        if all > wide {   // the narrow ones keep what they need
            let fair = wide / CGFloat(many), small = want.filter { $0 <= fair }.reduce(0, +), big = want.filter { $0 > fair }.reduce(0, +)
            want = want.map { $0 <= fair ? $0 : $0 / big * (wide - small) }
        } else if all < wide * 0.6 { want = want.map { $0 * wide * 0.6 / all } }
        var deep = rows.indices.map { r in (0..<many).map { high(text(r, $0), want[$0] - 2 * pad) }.max()! + 2 * pad }
        if (deep.max() ?? 0) > page.height - 2 * edge - deep[0] {   // a cell longer than a page: its words, one after another
            for r in rows { for x in r where !x.all.isEmpty { write(words(x.all, size: 11 * z), before: 0, after: 3) }; y -= 6 }
            return
        }
        if broad { let now = want.reduce(0, +); if now < wide { let more = (wide - now) / CGFloat(many); want = want.map { $0 + more } } }   // as wide as the sheet
        if fills {   // and its lines as high as there is room, up to an inch
            let room = (y - 6 - edge - 12 - deep[0]) / CGFloat(max(rows.count - 1, 1))
            for r in 1..<max(rows.count, 1) { deep[r] = max(deep[r], min(room, 72)) }
        }
        func row(_ r: Int) {
            var x = left
            for k in 0..<many {
                let box = CGRect(x: x, y: y - deep[r], width: want[k], height: deep[r]), s = text(r, k)
                if r == 0 { c.setFillColor(paint?.pale ?? CGColor(gray: 0.95, alpha: 1)); c.fill(box); c.setFillColor(gray: 0, alpha: 1) }
                c.setStrokeColor(gray: 0.75, alpha: 1); c.setLineWidth(0.5); c.stroke(box)
                if s.length > 0 { CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: box.insetBy(dx: pad, dy: broad ? max(pad - 0.5, (box.height - high(s, box.width - 2 * pad)) / 2 - 0.5) : pad - 0.5), transform: nil), nil), c) }
                x += want[k]
            }
            y -= deep[r]
        }
        if y < page.height - edge { y -= 6 }
        if y - deep[0] - (deep.count > 1 ? deep[1] : 0) < edge { turn() }
        for r in rows.indices { if y - deep[r] < edge { turn(); if r > 0 { row(0) } }; row(r) }
        y -= 12
    }
    /// The photo over the words, no higher than half the sheet.
    func picture() {
        guard let i = photo else { return }
        if logo {   // of a letter or an invoice: small, at the left, where the words begin
            let k = min(200 / CGFloat(i.width), 54 / CGFloat(i.height)), w = CGFloat(i.width) * k, h = CGFloat(i.height) * k
            c.draw(i, in: CGRect(x: left, y: y - h, width: w, height: h)); y -= h + 16; return
        }
        let k = min(wide / CGFloat(i.width), (page.height - 2 * edge) * (sign ? 0.55 : 0.42) / CGFloat(i.height)), w = CGFloat(i.width) * k, h = CGFloat(i.height) * k
        c.draw(i, in: CGRect(x: (page.width - w) / 2, y: y - h, width: w, height: h)); y -= h + 14
    }
    func line() { y -= 8; if y < edge { turn() }; c.setStrokeColor(gray: 0.7, alpha: 1); c.setLineWidth(0.5); c.move(to: CGPoint(x: left, y: y)); c.addLine(to: CGPoint(x: left + wide, y: y)); c.strokePath(); y -= 8 }
    func done() { c.endPDFPage(); c.closePDF() }
}

/// 0: the PDF stands at `to`. With "pages" it is made of photos and pages of other PDFs (native/Pages.swift), and says on the output how that went.
@_cdecl("rappter_paper")
public func rappterPaper(_ what: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>) -> Int32 {
    guard let d = String(cString: what).data(using: .utf8), let v = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return 1 }
    if let all = v["pages"] as? [[String: Any]] {
        let r = pages(all, URL(fileURLWithPath: String(cString: to)), title: v["title"] as? String ?? "", small: v["small"] as? Bool ?? false)
        if let j = try? JSONSerialization.data(withJSONObject: r) { FileHandle.standardOutput.write(j) }
        return r["error"] == nil ? 0 : 1
    }
    guard var blocks = v["blocks"] as? [[String: Any]] else { return 1 }
    if let p = paints[v["color"] as? String ?? ""] { paint = (color(p.0), color(p.1)) }
    var photo: CGImage?
    if let at = v["photo"] as? String { photo = picture(URL(fileURLWithPath: at)); if photo == nil { return 2 } }
    if let says = v["scan"] as? String { photo = code(says); if photo == nil { return 2 } }
    let title = v["title"] as? String ?? "", one = v["one page"] as? Bool ?? false
    if let all = v["labels"] as? [[[String: Any]]], !all.isEmpty {
        guard let p = Paper(URL(fileURLWithPath: String(cString: to)), title: title, edge: 28) else { return 1 }
        let (size, room) = labels(all, on: p, many: (v["on a sheet"] as? NSNumber)?.intValue ?? 0, photo)
        if let j = try? JSONSerialization.data(withJSONObject: ["pages": p.n, "letters": Double((size * 10).rounded() / 10), "on a sheet": room]) { FileHandle.standardOutput.write(j) }
        return 0
    }
    if let parts = v["card"] as? [String: Any] {
        guard let p = Paper(URL(fileURLWithPath: String(cString: to)), title: title, edge: 0) else { return 1 }
        let size = card(parts, on: p, photo)
        if let j = try? JSONSerialization.data(withJSONObject: ["pages": p.n, "letters": Double((size * 10).rounded() / 10)]) { FileHandle.standardOutput.write(j) }
        return 0
    }
    var z = CGFloat(min(max((v["letters"] as? NSNumber)?.doubleValue ?? 11, 8), 36) / 11); let edge: CGFloat = one || z > 1.3 ? 54 : 72
    // A chart with boxes to tick or empty places to write in takes the whole sheet when it stands at the end of it.
    let fills = one && open(blocks.last)
    let logo = v["logo"] as? Bool ?? false
    var columns = 1
    if one {   // as big as it can be on one page, but never too small to read
        let most = z
        func fit(_ columns: Int) -> CGFloat {
            var z = most
            while z * 11 > 8, let t = Paper(nil, title: title, z: z, edge: edge, photo: photo, logo: logo, columns: columns) { draw(blocks, t, fills, wall: one); if t.n == 1 { return z }; z -= 0.5 / 11 }
            return 0
        }
        if blocks.contains(where: open) {   // several charts share the page: their letters grow only as far as all of it still fits
            var best: (CGFloat, CGFloat) = (0, 1)
            for g in [1.55, 1.3, 1.15, 1] as [CGFloat] { grown = g; let a = fit(1); if a > best.0 { best = (a, g) }; if a >= most * 0.85 { break } }
            grown = best.1
        }
        let (a, b) = (fit(1), photo == nil && !blocks.contains { $0["k"] as? String == "table" } ? fit(2) : 0)
        if a == 0 && b == 0 { z = 8.0 / 11 } else if a < most, b > a * 1.15 { z = b; columns = 2 } else { z = a }
    }
    // With two columns the second begins with a heading where it can, so that no list is torn in two.
    if columns == 2, !blocks.contains(where: { $0["k"] as? String == "page" }) {
        let heads = blocks.indices.filter { $0 > 0 && blocks[$0]["k"] as? String == "head" }.sorted { (blocks[$0]["n"] as? Int ?? 1, -$0) < (blocks[$1]["n"] as? Int ?? 1, -$1) }
        for i in heads {
            var set = blocks; set.insert(["k": "page"], at: i)
            if let t = Paper(nil, title: title, z: z, edge: edge, logo: logo, columns: 2) { draw(set, t, fills, wall: one); if t.n == 1 { blocks = set; break } }
        }
    }
    // Parts that each begin a page: a little smaller when that keeps every one on its own page.
    let own = blocks.filter { $0["k"] as? String == "page" }.count + 1
    if own > 1, !one {
        var t = z
        while t > z * 0.8, let p = Paper(nil, title: title, z: t, edge: edge, photo: photo, logo: logo, columns: 1) { draw(blocks, p); if p.n <= own { z = t; break }; t -= 0.25 / 11 }
    }
    var down: CGFloat = 0; let sign = v["sign"] as? Bool ?? false
    if sign {   // a few words, as big as the sheet holds them, in its middle
        z = 16
        while z > 1, let t = Paper(nil, title: title, z: z, edge: 48, sign: true, photo: photo) { draw(blocks, t); if t.n == 1, !t.broke { down = max(0, (t.y - 48) / 2); break }; z *= 0.97 }
    }
    guard let p = Paper(URL(fileURLWithPath: String(cString: to)), title: title, z: z, edge: sign ? 48 : edge, sign: sign, down: down, photo: photo, logo: logo && !sign, columns: columns) else { return 1 }
    draw(blocks, p, fills, wall: one)
    if let j = try? JSONSerialization.data(withJSONObject: ["pages": p.n, "letters": Double((z * 110).rounded() / 10)]) { FileHandle.standardOutput.write(j) }
    return 0
}

/// The words of a label, a card or a small flyer: the lines under each other, in the middle.
private func small(_ blocks: [[String: Any]], _ z: CGFloat, card: Bool = false) -> NSAttributedString {
    let font = card ? "Georgia" : "Helvetica"; var gap = false
    let out = NSMutableAttributedString(), long = !card && blocks.reduce(0) { $0 + runs($1["runs"]).reduce(0) { $0 + $1.text.count } } > 170
    for b in blocks {
        var r = runs(b["runs"]); let head = b["k"] as? String == "head"
        if b["k"] as? String == "table" { r = [((b["rows"] as? [[[String: Any]]] ?? []).map { $0.map { runs($0["runs"]).map(\.text).joined() }.joined(separator: "  ") }.joined(separator: "\n"), false, false)] }
        if b["k"] as? String == "item" { r.insert((b["mark"] as? String ?? "\u{2022}", false, false), at: 0); r.insert((" ", false, false), at: 1) }
        if r.allSatisfy({ $0.text.trimmingCharacters(in: .whitespaces).isEmpty }) { gap = true; continue }
        // An emoji alone on its line is the picture of a card.
        let all = r.map(\.text).joined().filter { !$0.isWhitespace }, drawn = card && all.count <= 5 && all.unicodeScalars.allSatisfy { $0.properties.isEmojiPresentation || $0.value == 0xfe0f || $0.value == 0x200d || $0.value > 0x2100 && $0.properties.isEmoji }
        let size = drawn ? 34 * z : head ? [18, 14.5, 12.5][min(max(b["n"] as? Int ?? 1, 1), 3) - 1] * z : 11 * z
        if out.length > 0 { out.append(words([("\n", false, false)], size: size, mid: !long, font: font)); if card, gap { out.append(words([("\n", false, false)], size: 6 * z, mid: true, font: font)) } }
        gap = false
        out.append(words(r, size: size, bold: head, mid: !long, font: font))
    }
    return out
}

/// A card to fold, printed on one side: twice folded it has a front, a spread inside and a back. The upper half of the sheet comes to
/// lie inside, on its head. `parts`: front (with the photo over its words), left and inside. Gives the size of the letters inside.
private func card(_ parts: [String: Any], on p: Paper, _ photo: CGImage?) -> CGFloat {
    let w = p.page.width / 2, h = p.page.height / 2, pad: CGFloat = 32, inside = CGSize(width: w - 2 * pad, height: h - 2 * pad)
    func put(_ which: String, _ photo: CGImage?, most: CGFloat) -> CGFloat {
        let blocks = parts[which] as? [[String: Any]] ?? []
        var pic = CGSize.zero
        if let i = photo { let k = min(inside.width / CGFloat(i.width), inside.height * (blocks.isEmpty ? 1 : 0.62) / CGFloat(i.height)); pic = CGSize(width: CGFloat(i.width) * k, height: CGFloat(i.height) * k) }
        let room = inside.height - (photo == nil ? 0 : pic.height + 14)
        var z = most; while z > 0.6, !p.holds(small(blocks, z, card: true), inside.width, room) { z *= 0.96 }
        let s = small(blocks, z, card: true), high = min(p.high(s, inside.width), room), all = high + (photo == nil ? 0 : pic.height + (high > 0 ? 14 : 0))
        var y = pad + (inside.height + all) / 2
        if let i = photo { p.c.draw(i, in: CGRect(x: (w - pic.width) / 2, y: y - pic.height, width: pic.width, height: pic.height)); y -= pic.height + 14 }
        if s.length > 0 { CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: CGRect(x: pad, y: y - high, width: inside.width, height: high), transform: nil), nil), p.c) }
        return 11 * z
    }
    p.numbered = false
    p.c.saveGState(); p.c.translateBy(x: w, y: 0); _ = put("front", photo, most: 2.2); p.c.restoreGState()
    p.c.saveGState(); p.c.translateBy(x: 2 * w, y: 2 * h); p.c.rotate(by: .pi)
    _ = put("left", nil, most: 1.4); p.c.translateBy(x: w, y: 0); let size = put("inside", nil, most: 1.4); p.c.restoreGState()
    // Where to fold: short marks at the edges only.
    p.c.setStrokeColor(gray: 0.6, alpha: 1); p.c.setLineWidth(0.5)
    for (a, b) in [((0, h), (12, h)), ((2 * w - 12, h), (2 * w, h)), ((w, 0), (w, 12)), ((w, 2 * h - 12), (w, 2 * h))] as [((CGFloat, CGFloat), (CGFloat, CGFloat))] { p.c.move(to: CGPoint(x: a.0, y: a.1)); p.c.addLine(to: CGPoint(x: b.0, y: b.1)) }
    p.c.strokePath(); p.done()
    return size
}

/// Several on one sheet, to be cut out along fine lines: labels for jars, name cards, small flyers. All in letters of one size,
/// the biggest that every one of them holds. One alone fills the sheet with itself. Gives that size, and how many a sheet holds.
private func labels(_ all: [[[String: Any]]], on p: Paper, many: Int, _ photo: CGImage?) -> (CGFloat, Int) {
    let grids = [(1, 1), (1, 2), (1, 3), (2, 2), (2, 3), (2, 4), (2, 5), (3, 4), (3, 5), (3, 6), (3, 7), (3, 8)]
    let want = many > 0 ? many : max(all.count, all.count == 1 ? 4 : 1), (over, down) = grids.first { $0.0 * $0.1 >= want } ?? (3, 8), room = over * down
    let cell = CGSize(width: p.wide / CGFloat(over), height: (p.page.height - 2 * p.edge) / CGFloat(down)), pad: CGFloat = min(16, cell.height * 0.09)
    let inside = CGSize(width: cell.width - 2 * pad, height: cell.height - 2 * pad)
    let pic = photo.map { i -> CGSize in let k = min(inside.width / CGFloat(i.width), inside.height * 0.45 / CGFloat(i.height)); return CGSize(width: CGFloat(i.width) * k, height: CGFloat(i.height) * k) } ?? .zero
    let high = inside.height - (photo == nil ? 0 : pic.height + 8)
    func text(_ blocks: [[String: Any]], _ z: CGFloat) -> NSAttributedString { small(blocks, z) }
    func holds(_ s: NSAttributedString) -> Bool { p.holds(s, inside.width, high) }
    var z: CGFloat = 6
    while z > 0.55, !all.allSatisfy({ holds(text($0, z)) }) { z *= 0.96 }
    // Names and other short lines each on one line, when that makes them only a little smaller: not "Ana Bell" beside "Tom / Reed".
    func whole(_ s: NSAttributedString) -> Bool {
        s.string.split(separator: "\n").reduce((true, 0)) { was, l in
            let r = (s.string as NSString).range(of: String(l), range: NSRange(location: was.1, length: s.length - was.1))
            return (was.0 && CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(s.attributedSubstring(from: r)), nil, nil, nil)) <= inside.width, r.location + r.length)
        }.0
    }
    var y = z; while y > z * 0.7, !all.allSatisfy({ whole(text($0, y)) }) { y *= 0.97 }
    if y > z * 0.7 { z = y }
    let each = all.count == 1 ? Array(repeating: all[0], count: room) : all
    p.numbered = false
    for (n, blocks) in each.enumerated() {
        if n > 0, n % room == 0 { p.turn() }
        let k = n % room, box = CGRect(x: p.edge + CGFloat(k % over) * cell.width, y: p.page.height - p.edge - CGFloat(k / over + 1) * cell.height, width: cell.width, height: cell.height)
        p.c.setStrokeColor(gray: 0.7, alpha: 1); p.c.setLineWidth(0.5); p.c.setLineDash(phase: 0, lengths: [3, 3]); p.c.stroke(box)
        let s = text(blocks, z), h = min(p.high(s, inside.width), high), all = h + (photo == nil ? 0 : pic.height + 8)
        var y = box.midY + all / 2
        if let i = photo { p.c.draw(i, in: CGRect(x: box.midX - pic.width / 2, y: y - pic.height, width: pic.width, height: pic.height)); y -= pic.height + 8 }
        if s.length > 0 { CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: CGRect(x: box.minX + pad, y: y - h, width: inside.width, height: h), transform: nil), nil), p.c) }
    }
    p.done()
    return (11 * z, room)
}

/// A table with boxes to tick or empty places to write in.
private func open(_ b: [String: Any]?) -> Bool {
    b?["k"] as? String == "table" && (b?["rows"] as? [[[String: Any]]] ?? []).dropFirst().joined().contains { let t = runs($0["runs"]).map(\.text).joined().trimmingCharacters(in: .whitespaces); return t.isEmpty || t == "\u{2610}" }
}

private func draw(_ blocks: [[String: Any]], _ p: Paper, _ fills: Bool = false, wall: Bool = false) {
    let z = p.z
    p.picture()
    for (k, b) in blocks.enumerated() { autoreleasepool {
        p.fills = fills && k == blocks.count - 1; p.broad = p.fills || wall && open(b)
        let all = runs(b["runs"]), n = b["n"] as? Int ?? 0
        switch b["k"] as? String {
        case "head":
            let title = paint != nil && !p.sign && k == 0
            p.write(words(all, size: (title ? 24 : [18, 14.5, 12.5][min(max(n, 1), 3) - 1]) * z, bold: true, head: true, mid: p.sign), before: 10 * z, after: (title ? 3 : 5) * z, needs: p.sign ? 0 : 70 * z)
            if title, let ink = paint?.ink {   // a short bar under it
                p.c.setFillColor(ink); p.c.addPath(CGPath(roundedRect: CGRect(x: p.left, y: p.y - 4 * z, width: 46 * z, height: 3.5 * z), cornerWidth: 1.7 * z, cornerHeight: 1.7 * z, transform: nil)); p.c.fillPath(); p.c.setFillColor(gray: 0, alpha: 1); p.y -= 14 * z
            }
        case "item": p.write(words(all, size: 11 * z, indent: (22 + 18 * CGFloat(n)) * z, mark: b["mark"] as? String ?? "\u{2022}", hang: 18 * z), before: 0, after: 3 * z)
        case "rule": p.line()
        case "page": if p.y < p.page.height - p.edge { p.turn() }
        case "table": p.table((b["rows"] as? [[[String: Any]]] ?? []).map { $0.map { (runs($0["runs"]), $0["right"] as? Bool ?? false) } })
        default: if all.allSatisfy({ $0.text.trimmingCharacters(in: .whitespaces).isEmpty }) { p.y -= p.sign ? 0 : 13 * z } else { p.write(words(all, size: 11 * z, mid: p.sign), before: 0, after: 4 * z) }
        }
    } }
    p.done()
}

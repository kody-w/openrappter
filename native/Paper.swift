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
func slideColors(_ name: Any?) -> (UInt32, UInt32) { paints[name as? String ?? ""] ?? (0x1E6B4C, 0xD9E2DD) }
/// How much bigger than the words the letters of a chart for the wall may be.
private var grown: CGFloat = 1.55
/// A long table on one page: how close its lines stand, and how many columns one part of it has when it runs on beside itself (0: it doesn't).
private var close: CGFloat = 1, group = 0, spread = false   // spread: tables as wide as their place
/// A table that was already written in halves beside each other, as the one long table it is.
private func apart(_ b: [String: Any]) -> [String: Any] {
    guard b["bare"] == nil, let rows = b["rows"] as? [[[String: Any]]], let head = rows.first else { return b }
    let says = { (c: [String: Any]) in runs(c["runs"]).map(\.text).joined().trimmingCharacters(in: .whitespaces) }, names = head.map(says)
    func again(_ w: Int) -> Bool { names.count % w == 0 && names.indices.allSatisfy { names[$0] == names[$0 % w] } }
    guard names.count > 1, let w = (1...names.count / 2).first(where: again), rows.allSatisfy({ $0.count <= names.count }) else { return b }
    var all: [[[String: Any]]] = [Array(head.prefix(w))]
    for k in stride(from: 0, to: names.count, by: w) {
        for r in rows.dropFirst() {
            let part: [[String: Any]] = Array(r.dropFirst(k).prefix(w))
            if part.contains(where: { !says($0).isEmpty }) { all.append(part) }
        }
    }
    var out = b; out["rows"] = all
    return out
}
private func beside(_ b: [String: Any], _ parts: Int) -> [String: Any] {
    guard parts > 1, let rows = b["rows"] as? [[[String: Any]]], let head = rows.first else { return b }
    let wide = rows.map(\.count).max() ?? 0, bare = b["bare"] != nil, body = bare ? rows : Array(rows.dropFirst()), deep = (body.count + parts - 1) / parts
    func full(_ r: [[String: Any]]) -> [[String: Any]] { r + Array(repeating: ["runs": [[Any]](), "right": false], count: wide - r.count) }
    var all: [[[String: Any]]] = []
    if !bare { all.append([]); for _ in 0..<parts { all[0] += full(head) } }
    for r in 0..<deep {
        var line: [[String: Any]] = []
        for k in 0..<parts { let at = k * deep + r; line += full(at < body.count ? body[at] : []) }
        all.append(line)
    }
    var out = b; out["rows"] = all
    return out
}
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
    var tabled: CGFloat = 0; let columns: Int; var column = 0, fills = false, broad = false
    /// The title runs over all columns (`over`), and those begin under it (`roof`).
    var over = false, roof: CGFloat? = nil
    var wide: CGFloat { over ? page.width - 2 * edge : (page.width - 2 * edge - CGFloat(columns - 1) * 28) / CGFloat(columns) }
    var left: CGFloat { edge + CGFloat(column) * (wide + 28) }
    /// `z`: how much bigger than usual the letters are. `to` nil: only to see how many pages it takes.
    init?(_ to: URL?, title: String, z: CGFloat = 1, edge: CGFloat = 72, sign: Bool = false, down: CGFloat = 0, photo: CGImage? = nil, logo: Bool = false, columns: Int = 1, lying: Bool = false) {
        self.columns = columns; self.logo = logo
        self.z = z; self.edge = edge; self.sign = sign; self.photo = photo
        let us = Locale.current.measurementSystem == .us
        let up = us ? CGSize(width: 612, height: 792) : CGSize(width: 595, height: 842)
        page = lying || sign && photo == nil ? CGSize(width: up.height, height: up.width) : up   // a sign lies on its side
        var box = CGRect(origin: .zero, size: page)
        guard let into = to.map({ CGDataConsumer(url: $0 as CFURL) }) ?? CGDataConsumer(data: NSMutableData() as CFMutableData),
              let c = CGContext(consumer: into, mediaBox: &box, [kCGPDFContextTitle: title] as CFDictionary) else { return nil }
        self.c = c; turn(); y -= down
    }
    func turn() {
        if n > 0, column + 1 < columns { column += 1; y = n == 1 ? roof ?? page.height - edge : page.height - edge; return }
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
    /// `bare`: its first row is one like the others (a price list without a heading).
    func table(_ rows: [[(all: [Run], right: Bool)]], bare: Bool = false) {
        let many = rows.map(\.count).max() ?? 0; guard many > 0 else { return }
        let side: CGFloat = 5 * min(z, 1.4), pad = side * close   // beside the words, and over and under them
        var size: CGFloat = (many > 7 ? 8 : many > 5 ? 9 : 10.5) * z
        // Big letters never break a word in two: a table gets smaller ones when its longest words want more than there is.
        if z > 1 || broad {
            func longest(_ k: Int) -> CGFloat { rows.indices.map { r in k < rows[r].count ? rows[r][k].all.flatMap { x in x.text.split(separator: " ").map { CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(words([(String($0), true, false)], size: size)), nil, nil, nil)) } }.max() ?? 0 : 0 }.max() ?? 0 }
            while size > 8, (0..<many).map({ longest($0) + 2 * side + 4 }).reduce(0, +) > wide { size -= 1 }
            // A chart for the wall is read from afar: as big as its longest words allow.
            while broad, size < 11 * grown * z, (0..<many).map({ longest($0) + 2 * side + 8 }).reduce(0, +) < wide * 0.94 { size += 0.5 }
        }
        tabled = tabled == 0 ? size : min(tabled, size)
        func text(_ r: Int, _ k: Int) -> NSAttributedString { let l = rows[r]; guard k < l.count else { return NSAttributedString() }
            let box = broad && r > 0 && l[k].all.map(\.text).joined().trimmingCharacters(in: .whitespaces) == "\u{2610}"
            return words(l[k].all, size: size * (box ? 1.5 : 1), bold: r == 0 && !bare, head: box, right: l[k].right, mid: box || broad && k > 0 && !l[k].right) }
        // Each column as wide as its words want, shared out when they want more than there is.
        var want = (0..<many).map { k in min(260 * z, (rows.indices.map { r in CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(text(r, k)), nil, nil, nil)) }.max() ?? 0) + 2 * side + 2) }
        let all = want.reduce(0, +)
        if all > wide {   // the narrow ones keep what they need
            let fair = wide / CGFloat(many), small = want.filter { $0 <= fair }.reduce(0, +), big = want.filter { $0 > fair }.reduce(0, +)
            want = want.map { $0 <= fair ? $0 : $0 / big * (wide - small) }
        } else if group > 0 || close < 1 || spread { want = want.map { $0 * wide / all } } else if all < wide * 0.6 { want = want.map { $0 * wide * 0.6 / all } }
        var deep = rows.indices.map { r in (0..<many).map { high(text(r, $0), want[$0] - 2 * side) }.max()! + 2 * pad }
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
                if r == 0, !bare { c.setFillColor(paint?.pale ?? CGColor(gray: 0.95, alpha: 1)); c.fill(box); c.setFillColor(gray: 0, alpha: 1) }
                c.setStrokeColor(gray: 0.75, alpha: 1); c.setLineWidth(0.5); c.stroke(box)
                if s.length > 0 { CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: box.insetBy(dx: side, dy: broad ? max(pad - 0.5, (box.height - high(s, box.width - 2 * side)) / 2 - 0.5) : pad - 0.5), transform: nil), nil), c) }
                if group > 0, k > 0, k % group == 0 { c.setStrokeColor(gray: 0.35, alpha: 1); c.setLineWidth(1.6); c.move(to: CGPoint(x: x, y: y)); c.addLine(to: CGPoint(x: x, y: y - deep[r])); c.strokePath() }
                x += want[k]
            }
            y -= deep[r]
        }
        if y < page.height - edge { y -= 6 }
        if y - deep[0] - (deep.count > 1 ? deep[1] : 0) < edge { turn() }
        for r in rows.indices { if y - deep[r] < edge { turn(); if r > 0, !bare { row(0) } }; row(r) }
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
    if let p = paints[v["color"] as? String ?? ""] { paint = (color(p.0), color(p.1)) }
    if let days = v["calendar"] as? [String: Any] {
        guard let r = calendar(days, URL(fileURLWithPath: String(cString: to)), title: v["title"] as? String ?? "", one: v["one page"] as? Bool ?? false) else { return 1 }
        if let j = try? JSONSerialization.data(withJSONObject: r) { FileHandle.standardOutput.write(j) }
        return 0
    }
    if let all = v["slides"] as? [[String: Any]] {
        guard !all.isEmpty, let r = slides(all, URL(fileURLWithPath: String(cString: to)), title: v["title"] as? String ?? "", colors: slideColors(v["color"])) else { return 1 }
        if let j = try? JSONSerialization.data(withJSONObject: r) { FileHandle.standardOutput.write(j) }
        return r["photo"] == nil ? 0 : 2
    }
    guard var blocks = v["blocks"] as? [[String: Any]] else { return 1 }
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
        // One long table: closer lines, or its second half beside the first, when that makes the letters clearly bigger.
        let at = blocks.indices.filter { blocks[$0]["k"] as? String == "table" }, whole = at.count == 1 ? apart(blocks[at[0]]) : [:], long = whole["rows"] as? [[[String: Any]]] ?? [], many = long.map(\.count).max() ?? 0
        if long.count > 13, a < most, !open(blocks[at[0]]) {
            var best: (size: CGFloat, z: CGFloat, parts: Int, close: CGFloat) = (0, a, 1, 1)
            for parts in 1...4 where parts == 1 || many * parts <= 8 && long.count > 6 * parts { for near in [1, 0.45] as [CGFloat] {
                var set = blocks; set[at[0]] = beside(whole, parts); group = parts > 1 ? many : 0; close = near
                var t = most
                while t * 11 > 8, let p = Paper(nil, title: title, z: t, edge: edge, photo: photo, logo: logo, columns: 1) { draw(set, p, false, wall: one); if p.n == 1 { if p.tabled > best.size * 1.12 { best = (p.tabled, t, parts, near) }; break }; t -= 1 / 11 }
            } }
            group = best.parts > 1 ? many : 0; close = best.close; blocks[at[0]] = beside(whole, best.parts); z = max(best.z, 8.0 / 11)
        }
        // Several small ones, a price list in groups: beside each other or closer, whichever gives the biggest letters.
        else if at.count > 1, a < most, photo == nil, !blocks.contains(where: open), at.allSatisfy({ k in (blocks[k]["rows"] as? [[Any]] ?? []).allSatisfy { $0.count < 4 } }) {
            var best: (z: CGFloat, columns: Int, close: CGFloat) = (max(a, 8.0 / 11), 1, 1); spread = true
            for (k, near) in [(1, 0.6), (2, 1), (2, 0.6)] as [(Int, CGFloat)] { close = near; let now = fit(k); if now > best.z * 1.1 { best = (now, k, near) } }
            (z, columns, close) = best
        }
        else if a == 0 && b == 0 { z = 8.0 / 11 } else if a < most, b > a * 1.15 { z = b; columns = 2 } else { z = a }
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
    var said: [String: Any] = ["pages": p.n, "letters": Double((z * 110).rounded() / 10)]
    if group > 0, let many = (blocks.first { $0["k"] as? String == "table" }?["rows"] as? [[Any]])?.first?.count { said["the long table"] = "laid in \(many / group) parts beside each other, each read from top to bottom" }
    if p.tabled > 0, abs(p.tabled - 11 * z) > 0.6 { said["letters in the table"] = Double((p.tabled * 10).rounded() / 10) }
    if let j = try? JSONSerialization.data(withJSONObject: said) { FileHandle.standardOutput.write(j) }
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
    /// A line to write on goes as far as its card.
    func stretched(_ from: NSAttributedString) -> NSAttributedString {
        let s = NSMutableAttributedString(attributedString: from)
        var after = s.length
        while after > 0 {
            let found = (s.string as NSString).range(of: "________", options: .backwards, range: NSRange(location: 0, length: after))
            if found.location == NSNotFound { break }
            var row = (s.string as NSString).lineRange(for: found)
            if row.length > 0, (s.string as NSString).substring(with: row).hasSuffix("\n") { row.length -= 1 }
            let wide = CTLineGetTypographicBounds(CTLineCreateWithAttributedString(s.attributedSubstring(from: row)), nil, nil, nil)
            let one = s.attributedSubstring(from: NSRange(location: found.location, length: 1))
            let step = CTLineGetTypographicBounds(CTLineCreateWithAttributedString(one), nil, nil, nil)
            let more = step > 0 ? Int((Double(inside.width) - wide) / step - 0.2) : 0
            if more > 0 { for _ in 0..<min(more, 200) { s.insert(one, at: found.location) } }
            after = found.location
        }
        return s
    }
    let each = all.count == 1 ? Array(repeating: all[0], count: room) : all
    p.numbered = false
    for (n, blocks) in each.enumerated() {
        if n > 0, n % room == 0 { p.turn() }
        let k = n % room, box = CGRect(x: p.edge + CGFloat(k % over) * cell.width, y: p.page.height - p.edge - CGFloat(k / over + 1) * cell.height, width: cell.width, height: cell.height)
        p.c.setStrokeColor(gray: 0.7, alpha: 1); p.c.setLineWidth(0.5); p.c.setLineDash(phase: 0, lengths: [3, 3]); p.c.stroke(box)
        let s = stretched(text(blocks, z)), h = min(p.high(s, inside.width), high), all = h + (photo == nil ? 0 : pic.height + 8)
        var y = box.midY + all / 2
        if let i = photo { p.c.draw(i, in: CGRect(x: box.midX - pic.width / 2, y: y - pic.height, width: pic.width, height: pic.height)); y -= pic.height + 8 }
        if s.length > 0 { CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: CGRect(x: box.minX + pad, y: y - h, width: inside.width, height: h), transform: nil), nil), p.c) }
    }
    p.done()
    return (11 * z, room)
}

/// A calendar to hang up: a month on a sheet that lies on its side, with room to write in every day, or all of them on one sheet
/// with the special days in a list under them. The days are counted here, never by the one who asks.
private func calendar(_ v: [String: Any], _ to: URL, title: String, one: Bool) -> [String: Any]? {
    guard let y0 = (v["year"] as? NSNumber)?.intValue, let m0 = (v["month"] as? NSNumber)?.intValue, let many = (v["months"] as? NSNumber)?.intValue, (1...12).contains(m0), (1...24).contains(many), let ink = paint?.ink, let pale = paint?.pale else { return nil }
    let place = Locale(identifier: v["language"] as? String ?? "en")
    var cal = Calendar(identifier: .gregorian); cal.locale = place; cal.timeZone = TimeZone(identifier: "UTC")!
    let first = (v["first"] as? NSNumber)?.intValue ?? Calendar.current.firstWeekday
    let marks = (v["marks"] as? [[String: String]] ?? []).compactMap { m in m["from"].flatMap { a in m["to"].flatMap { b in m["says"].map { (from: a, to: b, says: $0) } } } }
    let photos = one ? [] : v["photos"] as? [String] ?? []
    guard let p = Paper(to, title: title, edge: 36, lying: !one && photos.isEmpty) else { return nil }
    p.numbered = false
    let black = CGColor(gray: 0, alpha: 1), white = CGColor(gray: 1, alpha: 1), soft = CGColor(gray: 0.82, alpha: 1)
    func line(_ t: String, _ size: CGFloat, _ bold: Bool, _ c: CGColor) -> CTLine {
        let f = CTFontCreateWithName((bold ? "AvenirNext-Bold" : "AvenirNext-Regular") as CFString, size, nil)
        return CTLineCreateWithAttributedString(NSAttributedString(string: t, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): f, NSAttributedString.Key(kCTForegroundColorAttributeName as String): c]))
    }
    func width(_ l: CTLine) -> CGFloat { CGFloat(CTLineGetTypographicBounds(l, nil, nil, nil)) }
    @discardableResult func put(_ l: CTLine, _ x: CGFloat, _ y: CGFloat, mid: CGFloat = 0) -> CGFloat { p.c.textPosition = CGPoint(x: mid > 0 ? x + (mid - width(l)) / 2 : x, y: y); CTLineDraw(l, p.c); return width(l) }
    /// The weeks of a month: seven places each, nil where there is no day of it.
    func weeks(_ y: Int, _ m: Int) -> [[Int?]] {
        guard let d = cal.date(from: DateComponents(year: y, month: m, day: 1)), let n = cal.range(of: .day, in: .month, for: d)?.count else { return [] }
        let all: [Int?] = Array(repeating: nil, count: (cal.component(.weekday, from: d) - first + 7) % 7) + (1...n).map { $0 }
        return stride(from: 0, to: all.count, by: 7).map { k in (0..<7).map { k + $0 < all.count ? all[k + $0] : nil } }
    }
    func day(_ y: Int, _ m: Int, _ d: Int) -> String { String(format: "%04d-%02d-%02d", y, m, d) }
    let rest: (Int) -> Bool = { [0, 6].contains(($0 + first - 1) % 7) }   // Saturday and Sunday
    let sheets = (0..<many).map { k in (y: y0 + (m0 - 1 + k) / 12, m: (m0 - 1 + k) % 12 + 1) }
    let short = cal.shortStandaloneWeekdaySymbols, tiny = cal.veryShortStandaloneWeekdaySymbols
    func big(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
    if !one {
        var tight: [String] = []
        let wide = p.wide / 7
        for (k, s) in sheets.enumerated() {
            if k > 0 { p.turn() }
            var y = p.page.height - p.edge - 30
            if !photos.isEmpty {   // a photo over the month: it fills its place, and one that stands is shown whole
                guard let i = autoreleasepool(invoking: { picture(URL(fileURLWithPath: photos[k % photos.count])) }) else { return nil }
                let into = CGRect(x: p.edge, y: p.page.height * 0.5, width: p.wide, height: p.page.height * 0.5 - p.edge), w = CGFloat(i.width), h = CGFloat(i.height)
                let z = w > h * 1.1 ? max(into.width / w, into.height / h) : min(into.width / w, into.height / h)
                p.c.saveGState(); p.c.clip(to: into); p.c.setFillColor(pale); p.c.fill(into)
                p.c.draw(i, in: CGRect(x: into.midX - w * z / 2, y: into.midY - h * z / 2, width: w * z, height: h * z)); p.c.restoreGState()
                y = into.minY - 43
            }
            let w = put(line(big(cal.standaloneMonthSymbols[s.m - 1]), 36, true, ink), p.edge, y); put(line(String(s.y), 36, false, ink), p.edge + w + 12, y)
            y -= 32
            for d in 0..<7 { put(line(big(short[(d + first - 1) % 7]), 13, true, rest(d) ? ink : black), p.edge + CGFloat(d) * wide, y, mid: wide) }
            y -= 9
            let all = weeks(s.y, s.m), high = (y - p.edge) / CGFloat(all.count)
            for (r, week) in all.enumerated() { for (d, n) in week.enumerated() {
                let box = CGRect(x: p.edge + CGFloat(d) * wide, y: y - CGFloat(r + 1) * high, width: wide, height: high)
                guard let n else { continue }
                let on = day(s.y, s.m, n), here = marks.filter { $0.from <= on && on <= $0.to }
                if !here.isEmpty { p.c.setFillColor(pale); p.c.fill(box) }
                p.c.setStrokeColor(soft); p.c.setLineWidth(0.8); p.c.stroke(box)
                put(line(String(n), 17, true, rest(d) || !here.isEmpty ? ink : black), box.minX + 7, box.maxY - 20)
                // A longer time (a vacation) says its name on its first day and again at the start of each week and month.
                let says = here.filter { $0.from == on || d == 0 || n == 1 }.map(\.says); if says.isEmpty { continue }
                var size: CGFloat = 13; let room = high - 28
                func text() -> NSAttributedString { words([(says.joined(separator: "\n"), false, false)], size: size) }
                while size > 7, !p.holds(text(), wide - 12, room) { size -= 0.5 }
                if !p.holds(text(), wide - 12, room) { tight.append(on) }
                CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(text()), CFRange(), CGPath(rect: CGRect(x: box.minX + 6, y: box.minY + 2, width: wide - 12, height: room), transform: nil), nil), p.c)
            } }
        }
        p.done()
        return tight.isEmpty ? ["pages": p.n] : ["pages": p.n, "too long for its box": tight]
    }
    // All on one sheet: three beside each other, the special days filled, and what they are under it.
    let dates = DateFormatter(); dates.locale = place; dates.calendar = cal; dates.timeZone = cal.timeZone; dates.setLocalizedDateFormatFromTemplate(sheets.first!.y == sheets.last!.y ? "dMMM" : "dMMMyyyy")
    func told(_ s: String) -> String { let q = s.split(separator: "-").compactMap { Int($0) }; return q.count == 3 ? cal.date(from: DateComponents(year: q[0], month: q[1], day: q[2])).map(dates.string) ?? s : s }
    let begins = day(sheets.first!.y, sheets.first!.m, 1), ends = day(sheets.last!.y, sheets.last!.m, 31), listed = marks.filter { $0.to >= begins && $0.from <= ends }
    var y = p.page.height - p.edge - 34
    put(line(sheets.first!.y == sheets.last!.y ? String(y0) : "\(y0) \u{2013} \(sheets.last!.y)", 40, true, ink), p.edge, y); y -= 16
    let beside = min(3, many), rows = (many + beside - 1) / beside, over = listed.contains { width(line(told($0.from) + ($0.to > $0.from ? " \u{2013} " + told($0.to) : ""), 10.5, true, ink)) + width(line($0.says, 10.5, false, black)) + 14 > p.wide / 3 } ? 2 : 3, lines = min((listed.count + over - 1) / over, 14), under = lines == 0 ? 0 : CGFloat(lines) * 15 + 14
    let gap: CGFloat = 22, wide = (p.wide - gap * CGFloat(beside - 1)) / CGFloat(beside), high = (y - p.edge - under) / CGFloat(rows), cell = wide / 7, step = min((high - 34) / 7, 26), size = min(13, step * 0.72, cell * 0.55)
    for (k, s) in sheets.enumerated() {
        let x = p.edge + CGFloat(k % beside) * (wide + gap); var y = y - CGFloat(k / beside) * high - 18
        put(line(big(cal.standaloneMonthSymbols[s.m - 1]) + (sheets.first!.y == sheets.last!.y ? "" : " \(s.y)"), min(16, size + 4), true, ink), x + 3, y); y -= step
        for d in 0..<7 { put(line(tiny[(d + first - 1) % 7], size * 0.85, true, CGColor(gray: 0.45, alpha: 1)), x + CGFloat(d) * cell, y, mid: cell) }
        for week in weeks(s.y, s.m) {
            y -= step
            for (d, n) in week.enumerated() { if let n {
                let on = day(s.y, s.m, n), marked = marks.contains { $0.from <= on && on <= $0.to }, r = min(step, cell) * 0.52
                if marked { p.c.setFillColor(ink); p.c.fillEllipse(in: CGRect(x: x + (CGFloat(d) + 0.5) * cell - r, y: y + size * 0.36 - r, width: 2 * r, height: 2 * r)) }
                put(line(String(n), marked ? size * 0.9 : size, marked || rest(d), marked ? white : rest(d) ? ink : black), x + CGFloat(d) * cell, y, mid: cell)
            } }
        }
    }
    let part = p.wide / CGFloat(over), more = CTLineCreateWithAttributedString(NSAttributedString(string: "\u{2026}"))
    for (k, m) in listed.prefix(lines * over).enumerated() {
        let x = p.edge + CGFloat(k / lines) * part, y = p.edge + CGFloat(lines - 1 - k % lines) * 15 + 2
        let w = put(line(told(m.from) + (m.to > m.from ? " \u{2013} " + told(m.to) : ""), 10.5, true, ink), x, y) + 6, l = line(m.says, 10.5, false, black)
        put(CTLineCreateTruncatedLine(l, Double(part - w - 8), .end, more) ?? l, x + w, y)
    }
    p.done()
    return listed.count > lines * over ? ["pages": p.n, "left out of the list under it": listed.count - lines * over] : ["pages": p.n]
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
            p.over = p.columns > 1 && k == 0 && n == 1 && !blocks.dropFirst().contains { $0["k"] as? String == "head" && $0["n"] as? Int == 1 }
            p.write(words(all, size: (title ? 24 : [18, 14.5, 12.5][min(max(n, 1), 3) - 1]) * z, bold: true, head: true, mid: p.sign), before: 10 * z, after: (title ? 3 : 5) * z, needs: p.sign ? 0 : 70 * z)
            if title, let ink = paint?.ink {   // a short bar under it
                p.c.setFillColor(ink); p.c.addPath(CGPath(roundedRect: CGRect(x: p.left, y: p.y - 4 * z, width: 46 * z, height: 3.5 * z), cornerWidth: 1.7 * z, cornerHeight: 1.7 * z, transform: nil)); p.c.fillPath(); p.c.setFillColor(gray: 0, alpha: 1); p.y -= 14 * z
            }
            if p.over { p.over = false; p.roof = p.y }
        case "item": p.write(words(all, size: 11 * z, indent: (22 + 18 * CGFloat(n)) * z, mark: b["mark"] as? String ?? "\u{2022}", hang: 18 * z), before: 0, after: 3 * z)
        case "rule": p.line()
        case "page": if p.y < p.page.height - p.edge { p.turn() }
        case "table": p.table((b["rows"] as? [[[String: Any]]] ?? []).map { $0.map { (runs($0["runs"]), $0["right"] as? Bool ?? false) } }, bare: b["bare"] as? Bool ?? false)
        default: if all.allSatisfy({ $0.text.trimmingCharacters(in: .whitespaces).isEmpty }) { p.y -= p.sign ? 0 : 13 * z; if k == 1, p.roof != nil { p.roof = p.y } } else { p.write(words(all, size: 11 * z, mid: p.sign), before: 0, after: 4 * z) }
        }
    } }
    p.done()
}

// A letter or a table as a PDF (`openrappter --paper`, for agents/make_file_agent.py). Real letters, not a picture of them: they
// can be found, copied and read aloud. Nothing here needs a window.
import CoreText
import Foundation

private typealias Run = (text: String, bold: Bool, leaning: Bool)
private func runs(_ v: Any?) -> [Run] { (v as? [[Any]] ?? []).compactMap { r in r.count == 3 ? (r[0] as? String ?? "", r[1] as? Bool ?? false, r[2] as? Bool ?? false) : nil } }

private func words(_ all: [Run], size: CGFloat, bold: Bool = false, indent: CGFloat = 0, mark: String = "", hang: CGFloat = 18, right: Bool = false, mid: Bool = false) -> NSAttributedString {
    let base = CTFontCreateWithName("Helvetica" as CFString, size, nil), out = NSMutableAttributedString()
    var first = indent - (mark.isEmpty ? 0 : hang), rest = indent, gap: CGFloat = 2.5, side = mid ? CTTextAlignment.center : right ? .right : .natural
    var stop = [CTTextTabCreate(.left, Double(indent), nil)] as CFArray
    let style = withUnsafePointer(to: &first) { a in withUnsafePointer(to: &rest) { b in withUnsafePointer(to: &gap) { c in withUnsafePointer(to: &side) { d in withUnsafePointer(to: &stop) { e in
        CTParagraphStyleCreate([CTParagraphStyleSetting(spec: .firstLineHeadIndent, valueSize: MemoryLayout<CGFloat>.size, value: a), CTParagraphStyleSetting(spec: .headIndent, valueSize: MemoryLayout<CGFloat>.size, value: b),
            CTParagraphStyleSetting(spec: .lineSpacingAdjustment, valueSize: MemoryLayout<CGFloat>.size, value: c), CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: d),
            CTParagraphStyleSetting(spec: .tabStops, valueSize: MemoryLayout<CFArray>.size, value: e)], 5) } } } } }
    for r in (mark.isEmpty ? [] : [(mark + "\t", bold, false)]) + all {
        var t: CTFontSymbolicTraits = []; if r.bold || bold { t.insert(.traitBold) }; if r.leaning { t.insert(.traitItalic) }
        let font = t.isEmpty ? base : CTFontCreateCopyWithSymbolicTraits(base, size, nil, t, [.traitBold, .traitItalic]) ?? base
        out.append(NSAttributedString(string: r.text, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style]))
    }
    return out
}

private final class Paper {
    let c: CGContext, page: CGSize, edge: CGFloat, z: CGFloat, sign: Bool, photo: CGImage?; var y: CGFloat = 0, n = 0, broke = false
    var wide: CGFloat { page.width - 2 * edge }
    /// `z`: how much bigger than usual the letters are. `to` nil: only to see how many pages it takes.
    init?(_ to: URL?, title: String, z: CGFloat = 1, edge: CGFloat = 72, sign: Bool = false, down: CGFloat = 0, photo: CGImage? = nil) {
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
        if n > 0 { c.endPDFPage() }
        n += 1; c.beginPDFPage(nil); y = page.height - edge
        if n > 1 { let l = CTLineCreateWithAttributedString(words([("\(n)", false, false)], size: 9)); c.textPosition = CGPoint(x: (page.width - CTLineGetTypographicBounds(l, nil, nil, nil)) / 2, y: 40); CTLineDraw(l, c) }
    }
    func high(_ s: NSAttributedString, _ w: CGFloat) -> CGFloat { s.length == 0 ? 0 : ceil(CTFramesetterSuggestFrameSizeWithConstraints(CTFramesetterCreateWithAttributedString(s), CFRange(), nil, CGSize(width: w, height: 1e6), nil).height) + 1 }
    /// Text over as many pages as it needs.
    func write(_ s: NSAttributedString, before: CGFloat, after: CGFloat, needs: CGFloat = 0) {
        if sign { broke = broke || s.string.split(whereSeparator: \.isWhitespace).contains { w in   // a word of a sign is never broken in two
            let r = (s.string as NSString).range(of: String(w)); return CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(s.attributedSubstring(from: r)), nil, nil, nil)) > wide } }
        if y < page.height - edge { y -= before }
        if y - max(needs, min(high(s, wide), 30)) < edge { turn() }
        let set = CTFramesetterCreateWithAttributedString(s); var at = 0
        while at < s.length {
            var fit = CFRange(); let room = CGSize(width: wide, height: y - edge)
            let used = CTFramesetterSuggestFrameSizeWithConstraints(set, CFRange(location: at, length: 0), nil, room, &fit)
            if fit.length == 0 { if y >= page.height - edge { break }; turn(); continue }
            let h = ceil(used.height) + 1
            CTFrameDraw(CTFramesetterCreateFrame(set, fit, CGPath(rect: CGRect(x: edge, y: y - h, width: wide, height: h), transform: nil), nil), c)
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
        if z > 1 {
            func longest(_ k: Int) -> CGFloat { rows.indices.map { r in k < rows[r].count ? rows[r][k].all.flatMap { x in x.text.split(separator: " ").map { CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(words([(String($0), true, false)], size: size)), nil, nil, nil)) } }.max() ?? 0 : 0 }.max() ?? 0 }
            while size > 8, (0..<many).map({ longest($0) + 2 * pad + 4 }).reduce(0, +) > wide { size -= 1 }
        }
        func text(_ r: Int, _ k: Int) -> NSAttributedString { let l = rows[r]; return k < l.count ? words(l[k].all, size: size, bold: r == 0, right: l[k].right) : NSAttributedString() }
        // Each column as wide as its words want, shared out when they want more than there is.
        var want = (0..<many).map { k in min(260 * z, (rows.indices.map { r in CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(text(r, k)), nil, nil, nil)) }.max() ?? 0) + 2 * pad + 2) }
        let all = want.reduce(0, +)
        if all > wide {   // the narrow ones keep what they need
            let fair = wide / CGFloat(many), small = want.filter { $0 <= fair }.reduce(0, +), big = want.filter { $0 > fair }.reduce(0, +)
            want = want.map { $0 <= fair ? $0 : $0 / big * (wide - small) }
        } else if all < wide * 0.6 { want = want.map { $0 * wide * 0.6 / all } }
        let deep = rows.indices.map { r in (0..<many).map { high(text(r, $0), want[$0] - 2 * pad) }.max()! + 2 * pad }
        if (deep.max() ?? 0) > page.height - 2 * edge - deep[0] {   // a cell longer than a page: its words, one after another
            for r in rows { for x in r where !x.all.isEmpty { write(words(x.all, size: 11 * z), before: 0, after: 3) }; y -= 6 }
            return
        }
        func row(_ r: Int) {
            var x = edge
            for k in 0..<many {
                let box = CGRect(x: x, y: y - deep[r], width: want[k], height: deep[r]), s = text(r, k)
                if r == 0 { c.setFillColor(gray: 0.95, alpha: 1); c.fill(box); c.setFillColor(gray: 0, alpha: 1) }
                c.setStrokeColor(gray: 0.75, alpha: 1); c.setLineWidth(0.5); c.stroke(box)
                if s.length > 0 { CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: box.insetBy(dx: pad, dy: pad - 0.5), transform: nil), nil), c) }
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
        let k = min(wide / CGFloat(i.width), (page.height - 2 * edge) * (sign ? 0.55 : 0.42) / CGFloat(i.height)), w = CGFloat(i.width) * k, h = CGFloat(i.height) * k
        c.draw(i, in: CGRect(x: (page.width - w) / 2, y: y - h, width: w, height: h)); y -= h + 14
    }
    func line() { y -= 8; if y < edge { turn() }; c.setStrokeColor(gray: 0.7, alpha: 1); c.setLineWidth(0.5); c.move(to: CGPoint(x: edge, y: y)); c.addLine(to: CGPoint(x: page.width - edge, y: y)); c.strokePath(); y -= 8 }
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
    guard let blocks = v["blocks"] as? [[String: Any]] else { return 1 }
    var photo: CGImage?
    if let at = v["photo"] as? String { photo = picture(URL(fileURLWithPath: at)); if photo == nil { return 2 } }
    let title = v["title"] as? String ?? "", one = v["one page"] as? Bool ?? false
    var z = CGFloat(min(max((v["letters"] as? NSNumber)?.doubleValue ?? 11, 8), 36) / 11); let edge: CGFloat = one || z > 1.3 ? 54 : 72
    if one {   // as big as it can be on one page, but never too small to read
        while z * 11 > 8.5, let t = Paper(nil, title: title, z: z, edge: edge, photo: photo) { draw(blocks, t); if t.n == 1 { break }; z -= 0.5 / 11 }
    }
    var down: CGFloat = 0; let sign = v["sign"] as? Bool ?? false
    if sign {   // a few words, as big as the sheet holds them, in its middle
        z = 16
        while z > 1, let t = Paper(nil, title: title, z: z, edge: 48, sign: true, photo: photo) { draw(blocks, t); if t.n == 1, !t.broke { down = max(0, (t.y - 48) / 2); break }; z *= 0.97 }
    }
    guard let p = Paper(URL(fileURLWithPath: String(cString: to)), title: title, z: z, edge: sign ? 48 : edge, sign: sign, down: down, photo: photo) else { return 1 }
    draw(blocks, p)
    if let j = try? JSONSerialization.data(withJSONObject: ["pages": p.n, "letters": Double((z * 110).rounded() / 10)]) { FileHandle.standardOutput.write(j) }
    return 0
}

private func draw(_ blocks: [[String: Any]], _ p: Paper) {
    let z = p.z
    p.picture()
    for b in blocks { autoreleasepool {
        let all = runs(b["runs"]), n = b["n"] as? Int ?? 0
        switch b["k"] as? String {
        case "head": p.write(words(all, size: [18, 14.5, 12.5][min(max(n, 1), 3) - 1] * z, bold: true, mid: p.sign), before: 10 * z, after: 5 * z, needs: p.sign ? 0 : 70 * z)
        case "item": p.write(words(all, size: 11 * z, indent: (22 + 18 * CGFloat(n)) * z, mark: b["mark"] as? String ?? "\u{2022}", hang: 18 * z), before: 0, after: 3 * z)
        case "rule": p.line()
        case "table": p.table((b["rows"] as? [[[String: Any]]] ?? []).map { $0.map { (runs($0["runs"]), $0["right"] as? Bool ?? false) } })
        default: if all.allSatisfy({ $0.text.trimmingCharacters(in: .whitespaces).isEmpty }) { p.y -= p.sign ? 0 : 13 * z } else { p.write(words(all, size: 11 * z, mid: p.sign), before: 0, after: 4 * z) }
        }
    } }
    p.done()
}

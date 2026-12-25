// A letter or a table as a PDF (`openrappter --paper`, for agents/make_file_agent.py). Real letters, not a picture of them: they
// can be found, copied and read aloud. Nothing here needs a window.
import CoreText
import Foundation

private typealias Run = (text: String, bold: Bool, leaning: Bool)
private func runs(_ v: Any?) -> [Run] { (v as? [[Any]] ?? []).compactMap { r in r.count == 3 ? (r[0] as? String ?? "", r[1] as? Bool ?? false, r[2] as? Bool ?? false) : nil } }

private func words(_ all: [Run], size: CGFloat, bold: Bool = false, indent: CGFloat = 0, mark: String = "", right: Bool = false) -> NSAttributedString {
    let base = CTFontCreateWithName("Helvetica" as CFString, size, nil), out = NSMutableAttributedString()
    var first = indent - (mark.isEmpty ? 0 : 18), rest = indent, gap: CGFloat = 2.5, side = right ? CTTextAlignment.right : .natural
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
    let c: CGContext, page: CGSize, edge: CGFloat = 72; var y: CGFloat = 0, n = 0
    var wide: CGFloat { page.width - 2 * edge }
    init?(_ to: URL, title: String) {
        let us = Locale.current.measurementSystem == .us
        page = us ? CGSize(width: 612, height: 792) : CGSize(width: 595, height: 842)
        var box = CGRect(origin: .zero, size: page)
        guard let c = CGContext(to as CFURL, mediaBox: &box, [kCGPDFContextTitle: title] as CFDictionary) else { return nil }
        self.c = c; turn()
    }
    func turn() {
        if n > 0 { c.endPDFPage() }
        n += 1; c.beginPDFPage(nil); y = page.height - edge
        if n > 1 { let l = CTLineCreateWithAttributedString(words([("\(n)", false, false)], size: 9)); c.textPosition = CGPoint(x: (page.width - CTLineGetTypographicBounds(l, nil, nil, nil)) / 2, y: 40); CTLineDraw(l, c) }
    }
    func high(_ s: NSAttributedString, _ w: CGFloat) -> CGFloat { s.length == 0 ? 0 : ceil(CTFramesetterSuggestFrameSizeWithConstraints(CTFramesetterCreateWithAttributedString(s), CFRange(), nil, CGSize(width: w, height: 1e6), nil).height) + 1 }
    /// Text over as many pages as it needs.
    func write(_ s: NSAttributedString, before: CGFloat, after: CGFloat, needs: CGFloat = 0) {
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
        let size: CGFloat = many > 7 ? 8 : many > 5 ? 9 : 10.5, pad: CGFloat = 5
        func text(_ r: Int, _ k: Int) -> NSAttributedString { let l = rows[r]; return k < l.count ? words(l[k].all, size: size, bold: r == 0, right: l[k].right) : NSAttributedString() }
        // Each column as wide as its words want, shared out when they want more than there is.
        var want = (0..<many).map { k in min(260, (rows.indices.map { r in CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(text(r, k)), nil, nil, nil)) }.max() ?? 0) + 2 * pad + 2) }
        let all = want.reduce(0, +)
        if all > wide {   // the narrow ones keep what they need
            let fair = wide / CGFloat(many), small = want.filter { $0 <= fair }.reduce(0, +), big = want.filter { $0 > fair }.reduce(0, +)
            want = want.map { $0 <= fair ? $0 : $0 / big * (wide - small) }
        } else if all < wide * 0.6 { want = want.map { $0 * wide * 0.6 / all } }
        let deep = rows.indices.map { r in (0..<many).map { high(text(r, $0), want[$0] - 2 * pad) }.max()! + 2 * pad }
        if (deep.max() ?? 0) > page.height - 2 * edge - deep[0] {   // a cell longer than a page: its words, one after another
            for r in rows { for x in r where !x.all.isEmpty { write(words(x.all, size: 11), before: 0, after: 3) }; y -= 6 }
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
    guard let blocks = v["blocks"] as? [[String: Any]],
          let p = Paper(URL(fileURLWithPath: String(cString: to)), title: v["title"] as? String ?? "") else { return 1 }
    for b in blocks { autoreleasepool {
        let all = runs(b["runs"]), n = b["n"] as? Int ?? 0
        switch b["k"] as? String {
        case "head": p.write(words(all, size: [18, 14.5, 12.5][min(max(n, 1), 3) - 1], bold: true), before: 10, after: 5, needs: 70)
        case "item": p.write(words(all, size: 11, indent: 22 + 18 * CGFloat(n), mark: b["mark"] as? String ?? "\u{2022}"), before: 0, after: 3)
        case "rule": p.line()
        case "table": p.table((b["rows"] as? [[[String: Any]]] ?? []).map { $0.map { (runs($0["runs"]), $0["right"] as? Bool ?? false) } })
        default: if all.allSatisfy({ $0.text.trimmingCharacters(in: .whitespaces).isEmpty }) { p.y -= 13 } else { p.write(words(all, size: 11), before: 0, after: 4) }
        }
    } }
    p.done()
    return 0
}

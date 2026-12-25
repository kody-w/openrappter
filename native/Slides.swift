// Slides as a PDF (`openrappter --paper` with "slides", for agents/make_file_agent.py): the same places and colors as the PowerPoint
// file has, for a phone or a computer that has no PowerPoint. Real letters, and every page as wide as a screen.
import CoreText
import Foundation

/// A film for a phone stands: the photo over the words instead of beside them.
var slidesStand = false
var slideSize: CGSize { slidesStand ? CGSize(width: 540, height: 960) : CGSize(width: 960, height: 540) }
private var size: CGSize { slideSize }
private var edge: CGFloat { slidesStand ? 40 : 66 }
private let half: CGFloat = 518, under: CGFloat = 430
private func shade(_ x: UInt32) -> CGColor { CGColor(srgbRed: CGFloat(x >> 16 & 255) / 255, green: CGFloat(x >> 8 & 255) / 255, blue: CGFloat(x & 255) / 255, alpha: 1) }

/// Words of one look. `mark`: the dot of a list, in the color of the slides. `leaves`: how far from the left the lines stand.
private func says(_ runs: Any?, _ z: CGFloat, _ ink: CGColor, bold: Bool = false, mark: CGColor? = nil, leaves: CGFloat = 0, right: Bool = false, before: CGFloat = 0) -> NSMutableAttributedString {
    let all = (runs as? [[Any]] ?? []).compactMap { r in r.count == 3 ? (r[0] as? String ?? "", bold || r[1] as? Bool ?? false, r[2] as? Bool ?? false) : nil }
    let out = NSMutableAttributedString(), hang: CGFloat = mark == nil ? 0 : z * 0.95
    var first = leaves, rest = leaves + hang, over = before, side = right ? CTTextAlignment.right : .natural, stops = [CTTextTabCreate(.left, Double(leaves + hang), nil)] as CFArray
    let style = withUnsafePointer(to: &first) { a in withUnsafePointer(to: &rest) { b in withUnsafePointer(to: &over) { c in withUnsafePointer(to: &side) { d in withUnsafePointer(to: &stops) { e in
        CTParagraphStyleCreate([CTParagraphStyleSetting(spec: .firstLineHeadIndent, valueSize: MemoryLayout<CGFloat>.size, value: a), CTParagraphStyleSetting(spec: .headIndent, valueSize: MemoryLayout<CGFloat>.size, value: b),
            CTParagraphStyleSetting(spec: .paragraphSpacingBefore, valueSize: MemoryLayout<CGFloat>.size, value: c), CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: d),
            CTParagraphStyleSetting(spec: .tabStops, valueSize: MemoryLayout<CFArray>.size, value: e)], 5) } } } } }
    for (text, heavy, leaning, c) in (mark.map { [("\u{2022}\t", true, false, $0)] } ?? []) + all.map({ ($0.0, $0.1, $0.2, ink) }) {
        let name = heavy ? (leaning ? "AvenirNext-BoldItalic" : "AvenirNext-Bold") : leaning ? "AvenirNext-Italic" : "AvenirNext-Regular"
        out.append(NSAttributedString(string: text, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName(name as CFString, z, nil),
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): c, NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style]))
    }
    return out
}
private func high(_ s: NSAttributedString, _ wide: CGFloat) -> CGFloat { s.length == 0 ? 0 : ceil(CTFramesetterSuggestFrameSizeWithConstraints(CTFramesetterCreateWithAttributedString(s), CFRange(), nil, CGSize(width: wide, height: 1e6), nil).height) + 2 }
private func width(_ s: NSAttributedString) -> CGFloat { CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(s), nil, nil, nil)) }
private func longest(_ s: NSAttributedString) -> CGFloat {
    let t = s.string as NSString
    return s.string.split(whereSeparator: \.isWhitespace).map { width(s.attributedSubstring(from: t.range(of: String($0)))) }.max() ?? 0
}
/// No word broken in two at that width.
private func whole(_ s: NSAttributedString, _ wide: CGFloat) -> Bool { longest(s) <= wide }
private func put(_ s: NSAttributedString, _ c: CGContext, _ box: CGRect) {
    CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(s), CFRange(), CGPath(rect: box, transform: nil), nil), c)
}

/// Where the photo of a slide stands: over all of it, or beside the words.
func slidePhoto(_ s: [String: Any]) -> CGRect? {
    guard s["photo"] is String else { return nil }
    return s["opening"] as? Bool ?? false || (s["lines"] as? [Any] ?? []).isEmpty ? CGRect(origin: .zero, size: size) : slidesStand ? CGRect(x: 0, y: under, width: size.width, height: size.height - under) : CGRect(x: half, y: 0, width: size.width - half, height: size.height)
}
/// One slide: its ground, and over it (or over a photo that somebody else draws, `photo` nil) its words.
func slide(_ s: [String: Any], _ n: Int, on c: CGContext, photo: CGImage?, colors: (UInt32, UInt32), numbered: Bool) {
    let page = CGRect(origin: .zero, size: size), ink = shade(colors.0), pale = shade(colors.1), white = shade(0xFFFFFF), dark = shade(0x1F2421), gray = shade(0x7C8B84)
    let opening = s["opening"] as? Bool ?? false, lines = s["lines"] as? [[String: Any]] ?? [], rows = s["rows"] as? [[Any]] ?? [], name = s["title"], place = slidePhoto(s)
    let alone = place == page, on = opening || alone ? white : ink
    c.setFillColor(opening ? ink : white)
    if let place {
        if !alone { c.fill(slidesStand ? CGRect(x: 0, y: 0, width: size.width, height: under) : CGRect(x: 0, y: 0, width: place.minX, height: size.height)) }
        if let photo { c.saveGState(); c.clip(to: place); c.draw(photo, in: place); c.restoreGState() }
        if alone, (name as? [Any])?.isEmpty == false { c.setFillColor(CGColor(gray: 0, alpha: 0.45)); c.fill(CGRect(x: 0, y: 0, width: size.width, height: slidesStand ? (opening ? 350 : 150) : opening ? 249 : 111)) }
    } else { c.fill(page) }
    let beside = place != nil && !alone, wide = beside && !slidesStand ? half - edge - 24 : size.width - 2 * edge
    // The title sits on its lower edge, as it does in PowerPoint.
    let (foot, room, big): (CGFloat, CGFloat, CGFloat) = slidesStand ? (opening ? (place != nil ? 180 : 500, 150, 46) : alone ? (44, 90, 34) : beside ? (330, 78, 34) : (800, 110, 34)) : opening ? (place != nil ? 131 : 272, 134, 54) : alone ? (28, 79, 36) : (428, 79, 36)
    var z = big, head = says(name, z, on, bold: true)
    while z > 18, high(head, wide) > room || !whole(head, wide) { z -= 1; head = says(name, z, on, bold: true) }
    let h = high(head, wide); put(head, c, CGRect(x: edge, y: foot, width: wide, height: h))
    if !rows.isEmpty { table(rows, s["right"] as? [Bool] ?? [], c, CGRect(x: edge, y: 40, width: wide, height: foot - 54), ink: ink, pale: pale, dark: dark, white: white, bare: s["bare"] as? Bool ?? false) }
    else if !lines.isEmpty {
        let listed = lines.contains { $0["item"] as? Bool ?? false }, box = opening ? CGRect(x: edge, y: 40, width: wide, height: foot - 52) : CGRect(x: edge, y: 44, width: wide, height: foot - 62)
        func body(_ z: CGFloat) -> NSAttributedString {
            let out = NSMutableAttributedString()
            for (k, l) in lines.enumerated() {
                let deep = CGFloat((l["level"] as? NSNumber)?.intValue ?? 0), item = !opening && l["item"] as? Bool ?? false
                if k > 0 { out.append(NSAttributedString(string: "\n")) }
                out.append(says(l["runs"], deep > 0 ? z * 0.84 : z, opening ? white : dark, mark: item ? ink : nil, leaves: deep * z * 1.4, before: k == 0 ? 0 : listed ? z * 0.45 : z * 0.6))
            }
            return out
        }
        var z: CGFloat = 26; while z > 10, high(body(z), box.width) > box.height || !whole(body(z), box.width - 60) { z -= 0.5 }
        put(body(z), c, box)
    }
    if numbered, !opening, place == nil { put(says([["\(n + 1)", false, false]], 12, gray, right: true), c, CGRect(x: size.width - edge - 90, y: 16, width: 90, height: 20)) }
}

/// How many pages, and which photo can't be opened (its number among the slides).
func slides(_ all: [[String: Any]], _ to: URL, title: String, colors: (UInt32, UInt32)) -> [String: Any]? {
    var page = CGRect(origin: .zero, size: size)
    guard let into = CGDataConsumer(url: to as CFURL), let c = CGContext(consumer: into, mediaBox: &page, [kCGPDFContextTitle: title] as CFDictionary) else { return nil }
    for (n, s) in all.enumerated() {
        c.beginPDFPage(nil); defer { c.endPDFPage() }
        var photo: CGImage?
        if let place = slidePhoto(s), let at = s["photo"] as? String {
            photo = autoreleasepool { around(at, place.width / place.height).flatMap(light) }
            if photo == nil { c.closePDF(); return ["photo": n] }
        }
        slide(s, n, on: c, photo: photo, colors: colors, numbered: true)
    }
    c.closePDF()
    return ["pages": all.count]
}

private func table(_ rows: [[Any]], _ right: [Bool], _ c: CGContext, _ box: CGRect, ink: CGColor, pale: CGColor, dark: CGColor, white: CGColor, bare: Bool) {
    let many = rows.map(\.count).max() ?? 0; if many == 0 { return }
    func cell(_ r: Int, _ k: Int, _ z: CGFloat) -> NSAttributedString { says(k < rows[r].count ? rows[r][k] : nil, z, r == 0 && !bare ? white : dark, bold: r == 0 && !bare, right: k < right.count && right[k]) }
    var z: CGFloat = 22, wides: [CGFloat] = [], highs: [CGFloat] = []
    while true {
        let want = (0..<many).map { k in rows.indices.map { width(cell($0, k, z)) }.max()! + 26 }, sum = want.reduce(0, +)
        if sum <= box.width { wides = want.map { $0 * max(1, box.width * 0.6 / sum) } } else {   // every column its longest word, and the rest to those that have more to say
            let least = (0..<many).map { k in rows.indices.map { longest(cell($0, k, z)) }.max()! + 26 }, need = least.reduce(0, +), more = zip(want, least).map { max(0, $0 - $1) }, all = max(more.reduce(0, +), 1)
            wides = need >= box.width ? least.map { $0 * box.width / need } : zip(least, more).map { $0 + (box.width - need) * $1 / all }
        }
        highs = rows.indices.map { r in (0..<many).map { high(cell(r, $0, z), wides[$0] - 24) }.max()! + z * 0.55 }
        if z <= 8 || highs.reduce(0, +) <= box.height && rows.indices.allSatisfy({ r in (0..<many).allSatisfy { whole(cell(r, $0, z), wides[$0] - 24) } }) { break }
        z -= 0.5
    }
    var y = box.maxY; let all = wides.reduce(0, +)
    for r in rows.indices {
        y -= highs[r]
        if r == 0, !bare { c.setFillColor(ink); c.fill(CGRect(x: box.minX, y: y, width: all, height: highs[r])) }
        else { c.setStrokeColor(pale); c.setLineWidth(1); c.move(to: CGPoint(x: box.minX, y: y)); c.addLine(to: CGPoint(x: box.minX + all, y: y)); c.strokePath() }
        var x = box.minX
        for k in 0..<many { let s = cell(r, k, z), h = high(s, wides[k] - 24); put(s, c, CGRect(x: x + 12, y: y + (highs[r] - h) / 2, width: wides[k] - 24, height: h)); x += wides[k] }
    }
}

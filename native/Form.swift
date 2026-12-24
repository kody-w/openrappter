// The fields of a PDF form, and a filled copy of it. Called from src/forms.rs for a file the person handed over. The form
// itself is never changed, and a signature is never written.
import AppKit
import PDFKit

private struct Field {
    let at: PDFAnnotation, kind: String, label: String, page: Int
}
private func words(_ page: PDFPage, _ r: CGRect) -> String {
    guard r.width > 3, r.height > 3, let s = page.selection(for: r)?.string else { return "" }
    return s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
}
/// What a field is for: its own hint, else what is printed beside it: before a line to write on, behind a box to tick; else above it.
private func label(_ a: PDFAnnotation, _ page: PDFPage, _ others: [CGRect], _ tick: Bool) -> String {
    if let own = a.value(forAnnotationKey: PDFAnnotationKey(rawValue: "/TU")) as? String, own.contains(where: \.isLetter) { return String(own.prefix(200)) }
    let b = a.bounds, row = others.filter { $0 != b && $0.midY > b.minY && $0.midY < b.maxY }
    let from = max(row.filter { $0.maxX <= b.minX + 1 }.map(\.maxX).max() ?? 0, b.minX - 260), to = min(row.filter { $0.minX >= b.maxX - 1 }.map(\.minX).min() ?? .infinity, b.maxX + 260)
    let line = { (x: CGFloat, w: CGFloat) in words(page, CGRect(x: x, y: b.midY - 5, width: w, height: 10)) }
    let before = line(from, b.minX - from - 1), behind = line(b.maxX + 1, to - b.maxX - 1)
    let above = words(page, CGRect(x: b.minX - 2, y: b.maxY + 1, width: max(b.width, 90), height: 13))
    return String(([tick ? behind : before, tick ? before : above, above].first { $0.contains(where: \.isLetter) } ?? "").suffix(200))
}
private func fields(_ doc: PDFDocument) -> [Field] {
    var out: [Field] = []
    for n in 0..<min(doc.pageCount, 60) {
        guard let page = doc.page(at: n) else { continue }
        let all = page.annotations.filter { $0.type == "Widget" }, places = all.map(\.bounds)
        for a in all.sorted(by: { abs($0.bounds.midY - $1.bounds.midY) > 4 ? $0.bounds.midY > $1.bounds.midY : $0.bounds.minX < $1.bounds.minX }) where !a.isReadOnly && out.count < 400 {
            let kind: String
            switch a.widgetFieldType {
            case .text: kind = "text"
            case .choice: kind = "choice"
            case .signature: kind = "signature"
            case .button: if a.widgetControlType == .pushButtonControl { continue }; kind = a.widgetControlType == .radioButtonControl ? "one of" : "tick"
            default: continue
            }
            out.append(Field(at: a, kind: kind, label: label(a, page, places, kind == "tick" || kind == "one of"), page: n + 1))
        }
    }
    return out
}
private func now(_ f: Field) -> String { f.kind == "tick" || f.kind == "one of" ? (f.at.buttonWidgetState == .onState ? "yes" : "") : f.at.widgetStringValue ?? "" }

/// A page without fields: the lines and boxes on it (Flat.swift), and a copy with the words set in.
private func onPaper(_ doc: PDFDocument, _ values: String?, _ to: String?) -> [String: Any] {
    straight(doc)
    let all = spots(doc)
    var now: [Int: String] = [:], small: Set<Int> = []
    if let values, let to {
        guard doc.allowsPrinting else { return ["error": "Whoever made this form does not allow a copy of it."] }
        let v = (try? JSONSerialization.jsonObject(with: Data(values.utf8))) as? [String: String] ?? [:]
        var some: [(Spot, String)] = []
        for (i, s) in all.enumerated() {
            guard let w = v[String(i + 1)] else { continue }
            if s.tick { if ["yes", "true", "x", "on", "1"].contains(w.lowercased()) { some.append((s, "")); now[i] = "yes" } } else {
                // A long answer runs on over the lines that go on from this one.
                let more = all[(i + 1)...].prefix { $0.label == s.label + " (goes on)" }
                let free = more.indices.allSatisfy { v[String($0 + 1)] == nil }
                if !more.isEmpty, free, (fits(w, s) ?? 0) < 9, let lines = flow(w, [s] + more) { some += lines; now[i] = w } else if fits(w, s) != nil { some.append((s, w)); now[i] = w } else { small.insert(i) }
            }
        }
        let bare = { (s: String) in s.filter { !$0.isWhitespace } }
        guard write(doc, some, URL(fileURLWithPath: to)), let made = PDFDocument(url: URL(fileURLWithPath: to)), made.pageCount == doc.pageCount else { return ["error": "I could not write the filled copy."] }
        // Only what can be read again in the copy counts as written.
        let all = bare(made.string ?? ""); for (i, v) in now where v != "yes" && !all.contains(bare(v)) { now[i] = nil }
    }
    return ["fields": all.enumerated().map { i, s in
        var o: [String: Any] = ["n": i + 1, "for": s.label, "kind": s.tick ? "tick" : "text", "page": s.page, "now": now[i] ?? "", "paper": true]
        if small.contains(i) { o["too long"] = true }
        return o
    }]
}

/// What was filled in, a line for each field, for whoever reads the file (Read.swift). The printed words do not hold it.
func filledIn(_ doc: PDFDocument) -> String {
    fields(doc).filter { $0.kind != "signature" && !now($0).isEmpty }.map { "\($0.label.isEmpty ? $0.at.fieldName ?? "?" : $0.label): \(now($0))" }.joined(separator: "\n")
}

/// Without `values`: {"fields": [...]}. With them ({"3": "Ada", "7": "yes"}) and a place for the copy: the same, as it stands
/// in the copy, read again from it. {"error"} when it can't. Free the words.
@_cdecl("rappter_form") public func rappterForm(_ path: UnsafePointer<CChar>, _ values: UnsafePointer<CChar>?, _ to: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>? {
    autoreleasepool {
        let say = { (o: Any) in strdup(String(decoding: (try? JSONSerialization.data(withJSONObject: o)) ?? Data("{}".utf8), as: UTF8.self)) }
        let at = URL(fileURLWithPath: String(cString: path))
        // A photo or a scan is a page like any other.
        let photo = { () -> PDFDocument? in
            // The way up that the camera noted is taken in, and a huge photo is made smaller.
            guard let i = CGImageSourceCreateWithURL(at as CFURL, nil), let p = CGImageSourceCreateThumbnailAtIndex(i, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 3300] as CFDictionary) else { return nil }
            return sheet(p)
        }
        guard var doc = PDFDocument(url: at) ?? photo() else { return say(["error": "That is not a PDF or a picture I can open."]) }
        if doc.isLocked { return say(["error": "It is locked with a password. Open it, save it without one, and give it to me again."]) }
        var all = fields(doc)
        if all.isEmpty { return say(onPaper(doc, values.map { String(cString: $0) }, to.map { String(cString: $0) })) }
        if let values, let to {
            guard doc.allowsFormFieldEntry else { return say(["error": "Whoever made this form does not allow it to be filled in by a program."]) }
            let v = (try? JSONSerialization.jsonObject(with: Data(String(cString: values).utf8))) as? [String: String] ?? [:]
            for (i, f) in all.enumerated() {
                guard let w = v[String(i + 1)], f.kind != "signature" else { continue }
                // The boxes are set in src/pdf_marks.rs: this writer takes their drawings away.
                if f.kind == "tick" || f.kind == "one of" { continue }
                if f.kind == "choice", let c = f.at.choices, !c.isEmpty {
                    if let one = c.first(where: { $0.caseInsensitiveCompare(w) == .orderedSame }) { f.at.widgetStringValue = one }
                } else if f.at.maximumLength <= 0 || w.count <= f.at.maximumLength { f.at.widgetStringValue = w }
            }
            let place = URL(fileURLWithPath: String(cString: to))
            guard doc.write(to: place), let copy = PDFDocument(url: place) else { return say(["error": "I could not write the filled copy."]) }
            doc = copy; all = fields(doc)
        }
        return say(["fields": all.enumerated().map { i, f -> [String: Any] in
            var o: [String: Any] = ["n": i + 1, "for": f.label.isEmpty ? (f.at.fieldName ?? "") : f.label, "kind": f.kind, "page": f.page, "now": now(f)]
            if let c = f.at.choices, !c.isEmpty, f.kind == "choice" { o["choices"] = Array(c.prefix(80)) }
            if f.kind == "tick" || f.kind == "one of" { let b = f.at.bounds; o["rect"] = [b.minX, b.minY, b.width, b.height]; o["group"] = f.at.fieldName ?? "" }
            if f.kind == "text", f.at.maximumLength > 0 { o["most letters"] = f.at.maximumLength }
            return o
        }])
    }
}

// The fields of a PDF form, and a filled copy of it. Called from src/forms.rs for a file the person handed over. The form
// itself is never changed, and a signature is never written.
import Foundation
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

/// Without `values`: {"fields": [...]}. With them ({"3": "Ada", "7": "yes"}) and a place for the copy: the same, as it stands
/// in the copy, read again from it. {"error"} when it can't. Free the words.
@_cdecl("rappter_form") public func rappterForm(_ path: UnsafePointer<CChar>, _ values: UnsafePointer<CChar>?, _ to: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>? {
    autoreleasepool {
        let say = { (o: Any) in strdup(String(decoding: (try? JSONSerialization.data(withJSONObject: o)) ?? Data("{}".utf8), as: UTF8.self)) }
        guard var doc = PDFDocument(url: URL(fileURLWithPath: String(cString: path))) else { return say(["error": "That is not a PDF I can open."]) }
        if doc.isLocked { return say(["error": "It is locked with a password. Open it, save it without one, and give it to me again."]) }
        var all = fields(doc)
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

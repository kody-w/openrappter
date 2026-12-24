import AppKit
import PDFKit
let a = CommandLine.arguments
if a[1] == "make" {
    let img = NSImage(size: NSSize(width: 612, height: 792)); img.lockFocus(); NSColor.white.setFill(); NSRect(x: 0, y: 0, width: 612, height: 792).fill(); img.unlockFocus()
    let data = NSMutableData(); var box = CGRect(x: 0, y: 0, width: 612, height: 792); let c = CGContext(consumer: CGDataConsumer(data: data)!, mediaBox: &box, nil)!
    c.beginPDFPage(nil); NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
    for (s, x, y) in [("APPLICATION", 50, 740), ("Your name", 50, 700), ("I own my home", 72, 660), ("I rent", 222, 660), ("How should we reach you?", 50, 630), ("Phone", 72, 610), ("Letter", 222, 610), ("Country", 50, 570), ("Notes", 50, 540)] as [(String, Int, Int)] { (s as NSString).draw(at: NSPoint(x: x, y: y), withAttributes: [.font: NSFont.systemFont(ofSize: 11)]) }
    c.endPDFPage(); c.closePDF()
    let d = PDFDocument(data: data as Data)!, p = d.page(at: 0)!
    func w(_ n: String, _ r: CGRect, _ t: PDFAnnotationWidgetSubtype) -> PDFAnnotation { let x = PDFAnnotation(bounds: r, forType: .widget, withProperties: nil); x.widgetFieldType = t; x.fieldName = n; x.backgroundColor = NSColor(white: 0.93, alpha: 1); return x }
    p.addAnnotation(w("name", CGRect(x: 160, y: 698, width: 250, height: 18), .text))
    for (n, x) in [("own", 50), ("rent", 200)] { let b = w(n, CGRect(x: x, y: 658, width: 16, height: 16), .button); b.widgetControlType = .checkBoxControl; p.addAnnotation(b) }
    for (n, x) in [("phone", 50), ("letter", 200)] { let b = w("reach", CGRect(x: x, y: 608, width: 16, height: 16), .button); b.widgetControlType = .radioButtonControl; b.buttonWidgetStateString = n; p.addAnnotation(b) }
    let ch = w("land", CGRect(x: 160, y: 568, width: 150, height: 18), .choice); ch.isListChoice = false; ch.choices = ["USA", "Canada", "Mexico"]; p.addAnnotation(ch)
    let t = w("notes", CGRect(x: 50, y: 440, width: 400, height: 90), .text); t.isMultiline = true; p.addAnnotation(t)
    d.write(toFile: a[2])
} else if let r = rappterForm(a[1], a.count > 3 ? a[2] : nil, a.count > 3 ? a[3] : nil) {
    let j = try! JSONSerialization.jsonObject(with: Data(String(cString: r).utf8)) as! [String: Any]
    if let e = j["error"] { print("ERROR", e) }
    for f in j["fields"] as? [[String: Any]] ?? [] { print(f["n"]!, f["kind"]!, "|", f["for"]!, "|", f["now"]!, f["choices"] ?? "") }
}

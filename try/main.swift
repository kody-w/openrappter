import AppKit
import PDFKit
for f in CommandLine.arguments.dropFirst() {
    guard let d = PDFDocument(url: URL(fileURLWithPath: f)), let p = d.page(at: 0) else { print(f, "DOES NOT OPEN"); continue }
    let W = 612, H = 792; var px = [UInt8](repeating: 255, count: W * H)
    let c = CGContext(data: &px, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
    c.setFillColor(gray: 1, alpha: 1); c.fill(CGRect(x: 0, y: 0, width: W, height: H)); p.draw(with: .mediaBox, to: c); c.flush()
    print("==", (f as NSString).lastPathComponent)
    for a in p.annotations where a.widgetFieldType == .button {
        var dark = 0; let b = a.bounds; for y in Int(b.minY)..<Int(b.maxY) { for x in Int(b.minX)..<Int(b.maxX) { if px[(H - 1 - y) * W + x] < 160 { dark += 1 } } }
        let k = a.annotationKeyValues
        print(a.fieldName ?? "-", "state", a.buttonWidgetState.rawValue, "called", a.buttonWidgetStateString, "dark", dark, "AS", k["/AS"] ?? "-", "V", k["/V"] ?? "-", "AP", String(describing: k["/AP"] ?? "-").replacingOccurrences(of: "\n", with: " ").prefix(260))
    }
}

// "Where do I turn this on?" (src/show_where.rs): what can be pressed in the front window, and a mark on one of them. Nothing
// here presses anything, takes the keyboard or moves the mouse. The mark goes as soon as what is under it changes.
import AppKit
import ApplicationServices

private func json(_ v: [String: Any]) -> UnsafeMutablePointer<CChar>? {
    guard let d = try? JSONSerialization.data(withJSONObject: v), let s = String(data: d, encoding: .utf8) else { return nil }
    return strdup(s)
}

private func read(_ e: AXUIElement, _ name: String) -> AnyObject? {
    var v: AnyObject?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
private func children(_ e: AXUIElement) -> [AXUIElement] { read(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
private func frame(_ e: AXUIElement) -> CGRect? {
    guard let p = read(e, kAXPositionAttribute), let s = read(e, kAXSizeAttribute), CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var at = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &at), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: at, size: size)
}
private func role(_ e: AXUIElement) -> String { read(e, kAXRoleAttribute) as? String ?? "" }

/// What a person would call it: its title, or what it is said to be. Of plain words, the words.
private func called(_ e: AXUIElement, _ role: String) -> String {
    var names = [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute]
    if role == "AXStaticText" { names.insert(kAXValueAttribute, at: 0) }
    for n in names { if let s = read(e, n) as? String { let t = s.trimmingCharacters(in: .whitespacesAndNewlines); if !t.isEmpty { return String(t.prefix(120)) } } }
    if let label = read(e, kAXTitleUIElementAttribute), CFGetTypeID(label) == AXUIElementGetTypeID() {
        let l = label as! AXUIElement
        if let s = (read(l, kAXValueAttribute) ?? read(l, kAXTitleAttribute)) as? String { return String(s.prefix(120)) }
    }
    return ""
}

private let kinds = ["AXButton": "button", "AXCheckBox": "checkbox", "AXRadioButton": "choice", "AXPopUpButton": "menu button", "AXMenuButton": "menu button", "AXLink": "link", "AXTextField": "field",
                     "AXSearchField": "field", "AXComboBox": "field", "AXSlider": "slider", "AXDisclosureTriangle": "arrow", "AXTabButton": "tab", "AXSwitch": "switch", "AXStaticText": "words"]

/// The front window that is not ours, from the system's own order. No picture of it is needed.
private struct Front { let pid: pid_t; let id: Int; let frame: CGRect; let app: String }
private func windows() -> [Front] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var found: [Front] = []
    for w in all {
        guard (w[kCGWindowLayer as String] as? Int) == 0, let pid = w[kCGWindowOwnerPID as String] as? pid_t, let id = w[kCGWindowNumber as String] as? Int,
              let b = w[kCGWindowBounds as String] as? NSDictionary, let f = CGRect(dictionaryRepresentation: b) else { continue }
        let app = w[kCGWindowOwnerName as String] as? String ?? ""
        if app.lowercased().hasPrefix("openrappter") || pid == getpid() || pid == getppid() { continue }
        found.append(Front(pid: pid, id: id, frame: f, app: app))
    }
    return found
}
private func front(_ only: pid_t) -> Front? { windows().first { $0.frame.width > 120 && $0.frame.height > 80 && (only == 0 || $0.pid == only) } }

/// Everything in the front window that has a name and can be seen, and its menus. `only`: this program's window, for a trial.
@_cdecl("rappter_look")
public func rappterLook(_ only: Int32) -> UnsafeMutablePointer<CChar>? {
    guard AXIsProcessTrusted() else { return json(["need": "accessibility"]) }
    guard let w = front(only) else { return json(["none": true]) }
    let app = AXUIElementCreateApplication(w.pid)
    AXUIElementSetMessagingTimeout(app, 0.5)
    // Programs built on a browser tell what is in them only when somebody asks for it.
    AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    let end = Date().addingTimeInterval(3)
    var things: [[String: Any]] = [], menus: [[String: Any]] = []
    let near = { (a: CGRect, b: CGRect) -> Bool in abs(a.minX - b.minX) < 3 && abs(a.minY - b.minY) < 3 && abs(a.width - b.width) < 3 && abs(a.height - b.height) < 3 }
    let its = read(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    if let root = its.first(where: { frame($0).map { near($0, w.frame) } ?? false }) {
        var line: [(AXUIElement, CGRect)] = [(root, w.frame)], at = 0
        while at < line.count, at < 6000, Date() < end {
            let (e, clip) = line[at]; at += 1
            let r = role(e)
            var inside = clip
            if r == "AXScrollArea" || r == "AXWebArea", let f = frame(e) { inside = clip.intersection(f) }
            if let kind = kinds[r], let f = frame(e), f.width > 3, f.height > 3 {
                let seen = f.intersection(inside), name = called(e, r)
                if !name.isEmpty, !seen.isNull, seen.width * seen.height >= f.width * f.height / 2 {
                    let on = (read(e, kAXEnabledAttribute) as? Bool) ?? true
                    things.append(["name": name, "kind": kind, "x": f.minX, "y": f.minY, "w": f.width, "h": f.height, "on": on])
                }
            }
            if !inside.isNull { for c in children(e) { line.append((c, inside)) } }
        }
    }
    if let bar = read(app, kAXMenuBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() {
        for top in children(bar as! AXUIElement).dropFirst() where Date() < end.addingTimeInterval(1.5) {
            guard let name = read(top, kAXTitleAttribute) as? String, !name.isEmpty, let f = frame(top) else { continue }
            let place: [String: Any] = ["x": f.minX, "y": f.minY, "w": f.width, "h": f.height]
            menus.append(["path": [name]].merging(place) { a, _ in a })
            for item in children(top).flatMap(children) {
                guard let t = read(item, kAXTitleAttribute) as? String, !t.isEmpty else { continue }
                let on = (read(item, kAXEnabledAttribute) as? Bool) ?? true
                menus.append(["path": [name, t], "on": on].merging(place) { a, _ in a })
                for sub in children(item).flatMap(children) {
                    guard let s = read(sub, kAXTitleAttribute) as? String, !s.isEmpty else { continue }
                    menus.append(["path": [name, t, s]].merging(place) { a, _ in a })
                }
            }
        }
    }
    let f = w.frame
    return json(["app": w.app, "pid": Int(w.pid), "window": w.id, "x": f.minX, "y": f.minY, "w": f.width, "h": f.height, "things": things, "menus": menus])
}

// ---- The mark ----

private final class Ring: NSView {
    override func draw(_ dirty: NSRect) {
        let b = NSBezierPath(roundedRect: bounds.insetBy(dx: 5, dy: 5), xRadius: 9, yRadius: 9)
        NSColor.white.setStroke(); b.lineWidth = 7; b.stroke()
        NSColor(red: 0.13, green: 0.62, blue: 0.33, alpha: 1).setStroke(); b.lineWidth = 4; b.stroke()
    }
}

/// The thing at this place, if it is still the one that was found: same name, same place.
private func still(_ app: AXUIElement, _ name: String, _ f: CGRect, menu: Bool) -> AXUIElement? {
    if menu {
        guard let bar = read(app, kAXMenuBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() else { return nil }
        return children(bar as! AXUIElement).first { (read($0, kAXTitleAttribute) as? String) == name }
    }
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(f.midX), Float(f.midY), &hit) == .success, var e = hit else { return nil }
    for _ in 0..<14 {
        if let g = frame(e), abs(g.minX - f.minX) < 2, abs(g.minY - f.minY) < 2, abs(g.width - f.width) < 2, called(e, role(e)) == name { return e }
        guard let up = read(e, kAXParentAttribute), CFGetTypeID(up) == AXUIElementGetTypeID() else { return nil }
        e = up as! AXUIElement
    }
    return nil
}

/// Puts the mark there for `seconds`, on the main thread. `shown` is called once it stands. 0: its time was over, 1: what is under it
/// changed, 2: it was not there any more, so there was no mark.
@_cdecl("rappter_mark")
public func rappterMark(_ pid: Int32, _ window: Int32, _ name: UnsafePointer<CChar>, _ menu: Int32, _ x: Double, _ y: Double, _ w: Double, _ h: Double, _ seconds: Double, _ shown: @convention(c) () -> Void) -> Int32 {
    let name = String(cString: name), f = CGRect(x: x, y: y, width: w, height: h), app = AXUIElementCreateApplication(pid), centre = CGPoint(x: f.midX, y: f.midY)
    AXUIElementSetMessagingTimeout(app, 0.4)
    // In a menu bar no window of a program lies over it. In a window: no other window may lie over the thing.
    let open = { () -> Bool in menu != 0 ? NSWorkspace.shared.frontmostApplication.map { $0.processIdentifier == pid } ?? false : windows().first { $0.frame.contains(centre) }?.id == Int(window) }
    guard open(), let thing = still(app, name, f, menu: menu != 0), let screen = NSScreen.screens.first else { return 2 }
    let me = NSApplication.shared
    me.setActivationPolicy(.accessory)
    let box = NSRect(x: f.minX, y: screen.frame.height - f.maxY, width: f.width, height: f.height).insetBy(dx: -9, dy: -9)
    let panel = NSPanel(contentRect: box, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = false; panel.ignoresMouseEvents = true; panel.level = .statusBar + 1
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
    panel.setAccessibilityElement(false)
    panel.contentView = Ring(frame: NSRect(origin: .zero, size: box.size))
    panel.orderFrontRegardless()
    shown()
    let end = Date().addingTimeInterval(seconds)
    while Date() < end {
        if let e = me.nextEvent(matching: .any, until: Date().addingTimeInterval(0.1), inMode: .default, dequeue: true) { me.sendEvent(e) }
        let g = frame(thing)
        let same = g.map { abs($0.minX - f.minX) < 2 && abs($0.minY - f.minY) < 2 } ?? false
        if !same || !open() || (menu == 0 && still(app, name, f, menu: false) == nil) { panel.orderOut(nil); return 1 }
    }
    panel.orderOut(nil)
    return 0
}

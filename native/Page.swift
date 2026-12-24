// The words of a web page that is drawn by a program, read in a web view that is never shown. Called from src/page_in.rs,
// in a process of its own that ends with it. It keeps nothing, knows no sign-in, and every connection goes through the gate
// in src/page_in.rs, which leads out to the web only.
import AppKit
import Network
import WebKit

/// The system takes `localhost` and the like straight to this computer, past any gate. So inside the view, too, only a host
/// with a real name on the web is let through: no numbers, no name without a dot, none that a home network gives out.
private func named(_ url: URL?) -> Bool {
    guard var h = url?.host(percentEncoded: false)?.lowercased() else { return false }
    if h.hasSuffix(".") { h.removeLast() }
    let parts = h.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count > 1, let last = parts.last, last.contains(where: { $0.isLetter }), !h.contains(":") else { return false }
    return !near.contains(String(last)) && !h.hasSuffix(".home.arpa")
}
private let near: Set<String> = ["localhost", "local", "internal", "lan", "home", "corp", "intranet", "private", "localdomain", "arpa"]
/// The same for all that a page fetches by itself.
private let rules: String = {
    let host = "^[^:]+:/+([^/@]*@)?"
    let not = [host + "[^/.:]+\\.?[:/]", host + "[0-9.]+[:/]", host + "\\["] + near.map { host + "[^/:]*\\.\($0)\\.?[:/]" }
    let all = not.map { ["trigger": ["url-filter": $0], "action": ["type": "block"]] }
    return String(decoding: (try? JSONSerialization.data(withJSONObject: all)) ?? Data(), as: UTF8.self)
}()

private final class Looker: NSObject, WKNavigationDelegate, WKUIDelegate {
    var over = false
    func webView(_ v: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let scheme = a.request.url?.scheme?.lowercased() ?? "", main = a.targetFrame?.isMainFrame ?? false
        // No new windows, no downloads, no other programs: only pages, and what stands inside a page.
        let fine = ((scheme == "https" || scheme == "http") && named(a.request.url)) || (!main && ["about", "data", "blob"].contains(scheme))
        decisionHandler(fine && a.targetFrame != nil && !a.shouldPerformDownload ? .allow : .cancel)
    }
    func webView(_ v: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(r.canShowMIMEType ? .allow : .cancel)
    }
    func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { over = true }
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) { over = true }
}

private let see = """
(function () {
  var links = [], a = document.links;
  for (var i = 0; i < a.length && links.length < 300; i++) { var w = (a[i].innerText || "").replace(/\\s+/g, " ").trim(); if (w && /^https?:/.test(a[i].href)) links.push([w.slice(0, 90), a[i].href.slice(0, 1500)]); }
  return JSON.stringify({ready: document.readyState === "complete", url: location.href, title: document.title.slice(0, 200), text: (document.body ? document.body.innerText : "").slice(0, 400000), links: links});
})()
"""

/// {"url", "title", "text", "links"} as JSON, or nil. On the main thread only; the caller frees it.
@MainActor @_cdecl("rappter_page_in")
public func rappter_page_in(_ url: UnsafePointer<CChar>, _ gate: UInt16, _ longest: Double) -> UnsafeMutablePointer<CChar>? {
    guard #available(macOS 14.0, *), let to = URL(string: String(cString: url)), named(to), let port = NWEndpoint.Port(rawValue: gate) else { return nil }
    NSApplication.shared.setActivationPolicy(.prohibited)
    let c = WKWebViewConfiguration(), store = WKWebsiteDataStore.nonPersistent()
    store.proxyConfigurations = [ProxyConfiguration(httpCONNECTProxy: .hostPort(host: "127.0.0.1", port: port))]
    c.websiteDataStore = store
    c.mediaTypesRequiringUserActionForPlayback = .all
    c.preferences.javaScriptCanOpenWindowsAutomatically = false
    c.preferences.isElementFullscreenEnabled = false
    // The one way for a page to talk past the gate.
    c.userContentController.addUserScript(WKUserScript(source: "for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) try { Object.defineProperty(window, n, {value: undefined}) } catch (e) {}", injectionTime: .atDocumentStart, forMainFrameOnly: false))
    let lists = FileManager.default.temporaryDirectory.appendingPathComponent("rappter-page-\(ProcessInfo.processInfo.processIdentifier)")
    defer { try? FileManager.default.removeItem(at: lists) }
    try? FileManager.default.createDirectory(at: lists, withIntermediateDirectories: true)
    var list: WKContentRuleList?, made = false
    WKContentRuleListStore(url: lists)?.compileContentRuleList(forIdentifier: "near", encodedContentRuleList: rules) { l, _ in list = l; made = true }
    let soon = Date().addingTimeInterval(10)
    while !made && Date() < soon { RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02)) }
    guard let list else { return nil }   // without the lock no page is opened
    c.userContentController.add(list)
    let v = WKWebView(frame: CGRect(x: 0, y: 0, width: 1280, height: 2400), configuration: c), looker = Looker()
    v.navigationDelegate = looker; v.uiDelegate = looker
    v.load(URLRequest(url: to, timeoutInterval: longest))
    let end = Date().addingTimeInterval(longest)
    var best: String?, before = -1, same = 0, asked = false, next = Date()
    while Date() < end && !looker.over {
        RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.05))
        guard !asked, Date() >= next else { continue }
        asked = true
        v.evaluateJavaScript(see, in: nil, in: .defaultClient) { r in
            asked = false; next = Date().addingTimeInterval(0.4)
            guard case .success(let any) = r, let s = any as? String, let j = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any], let text = j["text"] as? String else { return }
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { best = s }
            // Done when the page is there and its words have stood still for a while.
            same = text.count == before && j["ready"] as? Bool == true ? same + 1 : 0; before = text.count
        }
        if same >= (before > 400 ? 3 : 8) { break }
    }
    v.stopLoading()
    return best.flatMap { strdup($0) }
}

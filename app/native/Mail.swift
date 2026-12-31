// A finished mail with files opens in the person's mail program, filled in (src/mail.rs). They send it, or don't.
import AppKit

private var service: NSSharingService?   // it must live until its window is gone

/// 1: handed to the mail program. 0: this Mac has none that takes files so. Main thread.
@_cdecl("rappter_mail")
public func rappterMail(_ words: UnsafePointer<CChar>, _ only: Int32) -> Int32 {
    guard let d = String(cString: words).data(using: .utf8), let v = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], let s = NSSharingService(named: .composeEmail) else { return 0 }
    let items: [Any] = [v["text"] as? String ?? ""] + (v["files"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
    s.recipients = (v["to"] as? [String] ?? []) + (v["cc"] as? [String] ?? [])
    s.subject = v["subject"] as? String ?? ""
    guard s.canPerform(withItems: items) else { return 0 }
    if only != 0 { return 1 }   // only asked whether it could
    service = s
    s.perform(withItems: items)
    return 1
}

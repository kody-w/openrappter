// What stands in the calendars of this Mac, for "what is on my week?" (src/dates.rs). Reading only. macOS asks the person
// the first time; without their yes nothing is read. Notes, guests and links of a date are not taken along.
import EventKit
import Foundation

private func out(_ v: [String: Any]) -> UnsafeMutablePointer<CChar>? { (try? JSONSerialization.data(withJSONObject: v)).flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) } }

/// `from` and `to` are days like 2027-05-15, both taken in. `ask`: the person is there, so macOS may ask them now.
@_cdecl("rappter_days")
public func rappterDays(_ from: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>, _ ask: Int32) -> UnsafeMutablePointer<CChar>? {
    let store = EKEventStore()
    func may() -> Bool { let s = EKEventStore.authorizationStatus(for: .event); if #available(macOS 14.0, *) { return s == .fullAccess }; return s == .authorized }
    if !may() {
        guard EKEventStore.authorizationStatus(for: .event) == .notDetermined else { return out(["need": "settings"]) }
        // Without this sentence in the app's own list macOS ends a program that asks.
        let key: String; if #available(macOS 14.0, *) { key = "NSCalendarsFullAccessUsageDescription" } else { key = "NSCalendarsUsageDescription" }
        guard Bundle.main.object(forInfoDictionaryKey: key) != nil else { return out(["need": "app"]) }
        guard ask != 0 else { return out(["need": "person"]) }
        let done = DispatchSemaphore(value: 0)
        if #available(macOS 14.0, *) { store.requestFullAccessToEvents { _, _ in done.signal() } } else { store.requestAccess(to: .event) { _, _ in done.signal() } }
        if done.wait(timeout: .now() + 60) == .timedOut { return out(["need": "answer"]) }
        guard may() else { return out(["need": "settings"]) }
        store.reset()
    }
    let day = DateFormatter(); day.locale = Locale(identifier: "en_US_POSIX"); day.dateFormat = "yyyy-MM-dd"
    let time = DateFormatter(); time.locale = day.locale; time.dateFormat = "yyyy-MM-dd HH:mm"
    guard let a = day.date(from: String(cString: from)), let last = day.date(from: String(cString: to)), let b = Calendar.current.date(byAdding: .day, value: 1, to: last), a < b else { return out(["error": "These are no days."]) }
    let all = store.events(matching: store.predicateForEvents(withStart: a, end: b, calendars: nil)).filter { $0.status != .canceled }.sorted { $0.startDate < $1.startDate }
    return out(["days": all.prefix(400).map { e -> [String: Any] in
        // A whole day ends at its last second; as a day it is that day.
        var o: [String: Any] = ["what": e.title ?? "", "from": e.isAllDay ? day.string(from: e.startDate) : time.string(from: e.startDate), "to": e.isAllDay ? day.string(from: e.endDate.addingTimeInterval(-1)) : time.string(from: e.endDate), "in": e.calendar?.title ?? ""]
        if e.isAllDay { o["whole day"] = true }
        if let w = e.location, !w.isEmpty { o["where"] = w }
        return o
    }, "more": all.count > 400])
}

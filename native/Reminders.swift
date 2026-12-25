// A reminder in the Mac's own Reminders, which an iPhone with the same iCloud account shows and rings by itself
// (src/phone.rs). Only when the person wants one on their phone; macOS asks them the first time. Nothing there is read
// but the names of the lists, and only what was put there by this app is taken out again.
import EventKit
import Foundation

private func out(_ v: [String: Any]) -> UnsafeMutablePointer<CChar>? { (try? JSONSerialization.data(withJSONObject: v)).flatMap { String(data: $0, encoding: .utf8) }.flatMap { strdup($0) } }
private func may() -> Bool {
    let s = EKEventStore.authorizationStatus(for: .reminder)
    if #available(macOS 14.0, *) { return s == .fullAccess }
    return s == .authorized
}
/// A list that iCloud or another server carries on. One "On My Mac" never leaves this computer.
private func travels(_ c: EKCalendar) -> Bool {
    guard let s = c.source else { return false }
    return s.sourceType == .calDAV || s.sourceType == .exchange || s.sourceType == .mobileMe
}

/// `what`, `at` (2027-05-15 09:00:00), and when it comes again `weekdays` (Monday is 1), `month` (days of it) or `year`.
/// `ask`: the person is there, so macOS may ask them now.
@_cdecl("rappter_remind")
public func rappterRemind(_ said: UnsafePointer<CChar>, _ ask: Int32) -> UnsafeMutablePointer<CChar>? {
    guard let data = String(cString: said).data(using: .utf8), let v = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return out(["error": "nothing"]) }
    let store = EKEventStore()
    if !may() {
        guard EKEventStore.authorizationStatus(for: .reminder) == .notDetermined else { return out(["need": "settings"]) }
        // Without this sentence in the app's own list macOS ends a program that asks.
        let key: String
        if #available(macOS 14.0, *) { key = "NSRemindersFullAccessUsageDescription" } else { key = "NSRemindersUsageDescription" }
        guard Bundle.main.object(forInfoDictionaryKey: key) != nil else { return out(["need": "app"]) }
        guard ask != 0 else { return out(["need": "person"]) }
        let done = DispatchSemaphore(value: 0)
        if #available(macOS 14.0, *) { store.requestFullAccessToReminders { _, _ in done.signal() } } else { store.requestAccess(to: .reminder) { _, _ in done.signal() } }
        if done.wait(timeout: .now() + 25) == .timedOut { return out(["need": "answer"]) }
        guard may() else { return out(["need": "settings"]) }
        store.reset()
    }
    let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH:mm:ss"
    guard let at = f.date(from: v["at"] as? String ?? "") else { return out(["error": "time"]) }
    let lists: [EKCalendar] = store.calendars(for: .reminder).filter { $0.allowsContentModifications }
    // The list their own new reminders go to, when it leaves this Mac; else another that does.
    let usual: EKCalendar? = store.defaultCalendarForNewReminders()
    var list: EKCalendar? = usual
    if usual == nil || !travels(usual!) { list = lists.first(where: travels) ?? usual ?? lists.first }
    guard let into = list else { return out(["error": "list"]) }
    let r = EKReminder(eventStore: store)
    r.calendar = into
    r.title = v["what"] as? String ?? ""
    r.dueDateComponents = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: at)
    r.addAlarm(EKAlarm(absoluteDate: at))
    let week: [EKRecurrenceDayOfWeek] = (v["weekdays"] as? [Int] ?? []).compactMap { EKWeekday(rawValue: $0 % 7 + 1) }.map { EKRecurrenceDayOfWeek($0) }
    let month: [Int] = v["month"] as? [Int] ?? []
    var rule: EKRecurrenceRule? = nil
    if week.count == 7 { rule = EKRecurrenceRule(recurrenceWith: .daily, interval: 1, end: nil) }
    else if !week.isEmpty { rule = EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: week, daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: nil) }
    else if !month.isEmpty {
        // The 30th of a month that has none is its last day: of 28, 29 and 30 the last one there is.
        var days: [NSNumber] = month.map { NSNumber(value: $0) }
        var last: [NSNumber]? = nil
        if month.count == 1 && month[0] > 28 { days = (28...min(month[0], 31)).map { NSNumber(value: $0) }; last = [NSNumber(value: -1)] }
        rule = EKRecurrenceRule(recurrenceWith: .monthly, interval: 1, daysOfTheWeek: nil, daysOfTheMonth: days, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: last, end: nil)
    } else if v["year"] as? Bool == true { rule = EKRecurrenceRule(recurrenceWith: .yearly, interval: 1, end: nil) }
    if let one = rule { r.addRecurrenceRule(one) }
    do { try store.save(r, commit: true) } catch { return out(["error": "save"]) }
    return out(["id": r.calendarItemIdentifier, "list": into.title, "travels": travels(into)])
}

/// Takes out one that was put there. 0: gone.
@_cdecl("rappter_unremind")
public func rappterUnremind(_ id: UnsafePointer<CChar>) -> Int32 {
    guard may() else { return 1 }
    let store = EKEventStore()
    guard let r = store.calendarItem(withIdentifier: String(cString: id)) as? EKReminder else { return 0 }
    do { try store.remove(r, commit: true); return 0 } catch { return 1 }
}

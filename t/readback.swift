import EventKit
import Foundation
let store = EKEventStore(); let done = DispatchSemaphore(value: 0)
print("leave:", EKEventStore.authorizationStatus(for: .reminder).rawValue)
for c in store.calendars(for: .reminder) { print("list:", c.title, "source:", c.source?.title ?? "-", c.source?.sourceType.rawValue ?? -1) }
store.fetchReminders(matching: store.predicateForReminders(in: nil)) { all in
    for r in all ?? [] { print("there:", r.title ?? "", "| due", r.dueDateComponents.map { "\($0.year ?? 0)-\($0.month ?? 0)-\($0.day ?? 0) \($0.hour ?? -1):\($0.minute ?? -1)" } ?? "-", "| rings", r.alarms?.first?.absoluteDate.map { "\($0)" } ?? "-", "| again", r.recurrenceRules?.first.map { "\($0)" } ?? "no") }
    done.signal()
}
_ = done.wait(timeout: .now() + 20)

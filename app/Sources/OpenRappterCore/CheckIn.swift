import Foundation

/// One gentle card a day, so the creature comes to its owner (the companion-app lesson: "it texts you first"), with a
/// one-press way to stop them. Morning only, never twice a day, off by one press.
public enum CheckIn {
    public static let off = "setting:checkin-off"
    /// Off until the owner turns it on: nothing is scheduled that they did not ask for.
    public static func on(_ d: UserDefaults = .standard) -> Bool { d.bool(forKey: "checkinOn") }
    public static func turnOn(_ d: UserDefaults = .standard) { d.set(true, forKey: "checkinOn") }
    public static func turnOff(_ d: UserDefaults = .standard) { d.set(false, forKey: "checkinOn") }
    static func day(_ t: Date) -> String { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f.string(from: t) }

    /// Due from 9 to 11 in the morning, once a day, when on.
    public static func due(now: Date, lastDay: String?, on: Bool, cal: Calendar = .current) -> Bool {
        let h = cal.component(.hour, from: now)
        return on && (9..<12).contains(h) && lastDay != day(now)
    }

    public static func card(now: Date, name: String?) -> Need {
        Need(id: "checkin-" + day(now), title: "Good morning\(name.map { ", it's \($0)" } ?? ""). Pick today's one thing together?",
             opts: [NeedOption(label: "Yes", rec: true, action: "ask:Good morning. Help me pick the one thing that matters most today. Ask me one short question first."),
                    NeedOption(label: "Not today"),
                    NeedOption(label: "Stop these", action: off)],
             source: "checkin", created: now.timeIntervalSince1970)
    }
}

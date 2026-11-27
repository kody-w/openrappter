import Foundation

/// The name the owner gave the creature. Kept in the app's settings; told to the mind before every ask.
public enum CreatureName {
    public static func get(_ d: UserDefaults = .standard) -> String? {
        let n = (ProcessInfo.processInfo.environment["OPENRAPPTER_NAME"] ?? d.string(forKey: "creatureName") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return n.isEmpty ? nil : n
    }
    public static func set(_ name: String, _ d: UserDefaults = .standard) {
        let n = String(name.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ").prefix(40))
        n.isEmpty ? d.removeObject(forKey: "creatureName") : d.set(n, forKey: "creatureName")
    }
    /// The line put before an ask: empty until the owner names it.
    public static func line(_ d: UserDefaults = .standard) -> String {
        get(d).map { "(Your owner named you \($0). It is your name: answer to it and use it when asked who you are. You are still the OpenRappter creature in the notch.)\n" } ?? ""
    }
}

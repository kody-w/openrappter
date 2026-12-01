import Foundation

/// The cardinal sin of a notch app is slowing the Mac down. Over the limit for a minute, it turns itself off.
public enum CPUGuard {
    public static let limit = 20.0
    public static func percent(used: Double, over seconds: Double) -> Double { seconds > 0 ? used / seconds * 100 : 0 }
    public static func hot(_ pct: Double) -> Bool { pct > limit }
    /// Stop the login job from restarting it; the owner turns it back on by opening the app.
    public static func disable(home: URL = FileManager.default.homeDirectoryForCurrentUser) {
        let p = home.appendingPathComponent("Library/LaunchAgents/com.openrappter.app.plist")
        let t = Process(); t.launchPath = "/bin/launchctl"; t.arguments = ["bootout", "gui/\(getuid())", p.path]
        try? t.run(); t.waitUntilExit()
        try? FileManager.default.moveItem(at: p, to: p.appendingPathExtension("off"))
    }
}

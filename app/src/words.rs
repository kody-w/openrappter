//! The creature's words were first written for the Mac. This says the same things for the device it is on.
//! The states keep one set of words (so both builds pass the same tests); a face passes each line through here.

/// Whole lines that need different words on Windows, most specific first.
const WINDOWS: [(&str, &str); 13] = [
    ("Hold Option and Space and talk to me.", "Hold Ctrl, Alt and Space and talk to me."),
    ("Ready. Hold Option and Space again to talk.", "Ready. Hold Ctrl, Alt and Space again to talk."),
    ("Hold Option and Space to talk. Add Control to type for you, or Shift to ask about your screen.", "Hold Ctrl, Alt and Space to talk, or click my icon by the clock and type."),
    ("Speech recognition isn't available right now. Hold Option and Space to try again, or choose Type to me.", "Windows has no speech recognition here that I can use, so type to me."),
    (" Hold Option and Space to try again, or choose Type to me.", " Hold Ctrl, Alt and Space to try again, or type to me."),
    ("Hold Option and Space and try again.", "Hold Ctrl, Alt and Space and try again."),
    ("Move OpenRappter to your Applications folder, then open it there so I can return when you sign in.", "Keep OpenRappter where you installed it so I can return when you sign in."),
    ("Open Applications", "OK"),
    ("I need Apple's tools to get ready. Choose Install, finish Apple's steps, then choose Find my mind.", "I need a few tools to get ready. Choose Install, finish the steps, then choose Find my mind."),
    ("open:x-apple.systempreferences:com.apple.Sound-Settings.extension", "open:ms-settings:sound"),
    ("open:x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone", "open:ms-settings:privacy-microphone"),
    ("open:x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition", "open:ms-settings:privacy-speech"),
    ("open:file:///Applications", "open:ms-settings:appsfeatures"),
];

pub fn for_windows(line: &str) -> String {
    let mut s = line.to_string();
    for (mac, win) in WINDOWS { s = s.replace(mac, win); }
    if let Some(i) = s.find("open:x-apple.systempreferences:") { s.replace_range(i.., "open:ms-settings:privacy"); }
    s.replace("this Mac", "this computer").replace("your Mac", "your computer").replace("the Mac", "the computer").replace("Apple's ", "")
}

/// The line as this device should say it.
pub fn for_this_device(line: &str) -> String { if cfg!(windows) { for_windows(line) } else { line.to_string() } }

/// An answer as plain words: the marks some minds put around words for emphasis are not shown on a card.
pub fn plain(line: &str) -> String { line.replace("**", "").replace("__", "").replace('`', "") }

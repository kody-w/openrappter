// The parts of the Mac that only Apple's frameworks reach: hold keys, hearing, the front window's words, and typing where
// the cursor is. Built into the program by build.rs and called from src/senses.rs. Everything is done on this Mac: when
// speech cannot be turned into words here, it says so and sends nothing anywhere.
import AppKit
import ApplicationServices
import AVFoundation
import Carbon
import NaturalLanguage
import ScreenCaptureKit
import Speech
import Vision

private func copied(_ text: String) -> UnsafeMutablePointer<CChar>? { strdup(text) }

/// Wait for async work from a plain thread. Never called on the main thread.
private final class Box<T>: @unchecked Sendable { var value: T; init(_ v: T) { value = v } }

// ---- Hold keys. These need no permission, and tell press from release. ----

public typealias KeyCallback = @convention(c) (UInt32, Bool) -> Void
private var onKey: KeyCallback?
private var askKey = false
/// 1 when Option Space is ours; another program may have it.
@_cdecl("rappter_ask_key") public func rappterAskKey() -> Int32 { askKey ? 1 : 0 }

/// Option Space (1), Control Option Space (2), Option Shift Space (3). Main thread. How many the system took.
@_cdecl("rappter_keys") public func rappterKeys(_ callback: @escaping KeyCallback) -> Int32 {
    guard onKey == nil else { return 0 }
    onKey = callback
    var specs = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
                 EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))]
    InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
        var key = EventHotKeyID()
        guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                                MemoryLayout<EventHotKeyID>.size, nil, &key) == noErr, key.signature == 0x5250_5054 else { return OSStatus(eventNotHandledErr) }
        onKey?(key.id, GetEventKind(event) == UInt32(kEventHotKeyPressed))
        return noErr
    }, specs.count, &specs, nil, nil)
    var taken: Int32 = 0
    for (id, more) in [(UInt32(1), 0), (2, controlKey), (3, shiftKey)] {
        var ref: EventHotKeyRef?
        if RegisterEventHotKey(UInt32(kVK_Space), UInt32(optionKey | more), EventHotKeyID(signature: 0x5250_5054, id: id),
                               GetApplicationEventTarget(), 0, &ref) == noErr { taken += 1; if id == 1 { askKey = true } }
    }
    return taken
}

// ---- Hearing ----

/// 0 allowed, 1 no microphone, 2 no speech recognition. Asks the first time, and then waits for the person.
@_cdecl("rappter_may_hear") public func rappterMayHear() -> Int32 {
    let wait = DispatchSemaphore(value: 0), allowed = Box(false)
    AVCaptureDevice.requestAccess(for: .audio) { allowed.value = $0; wait.signal() }
    wait.wait()
    if !allowed.value { return 1 }
    SFSpeechRecognizer.requestAuthorization { allowed.value = $0 == .authorized; wait.signal() }
    wait.wait()
    return allowed.value ? 0 : 2
}

public typealias WordsCallback = @convention(c) (Int64, UnsafePointer<CChar>) -> Void

private final class Ears: @unchecked Sendable {
    static let one = Ears()
    private let lock = NSLock()
    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var latest = "", settled = "", turn: Int64 = -1
    private var over = DispatchSemaphore(value: 0)

    /// The person's own language when this Mac understands it by itself, else English.
    private static func recognizer() -> SFSpeechRecognizer? {
        [Locale.current, Locale(identifier: "en-US")].lazy.compactMap { SFSpeechRecognizer(locale: $0) }
            .first { $0.supportsOnDeviceRecognition && $0.isAvailable }
    }

    func start(_ id: Int64, _ partial: @escaping WordsCallback) -> Int32 {
        cancel()
        guard let recognizer = Self.recognizer() else { return 2 }
        recognizer.queue = OperationQueue()
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        // A new engine each time: one kept from before still points at the microphone that was there then.
        let engine = AVAudioEngine(), input = engine.inputNode, format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { return 1 }   // No input: a tap would end the program.
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); return 1 }
        let over = DispatchSemaphore(value: 0)
        lock.lock()
        (self.engine, self.request, self.over, latest, settled, turn) = (engine, request, over, "", "", id)
        lock.unlock()
        let task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self else { return }
            if let result {
                let words = result.bestTranscription.formattedString
                self.lock.lock()
                let mine = self.turn == id
                // After a pause on-device recognition may begin anew and drop what came before.
                if mine {
                    if words.count + 12 < self.latest.count, !self.latest.lowercased().hasPrefix(words.lowercased().prefix(8)) { self.settled += self.latest + " " }
                    self.latest = words
                }
                let all = self.settled + self.latest
                self.lock.unlock()
                if mine { all.withCString { partial(id, $0) } }
                if result.isFinal { over.signal() }
            }
            if error != nil { over.signal() }
        }
        lock.lock(); self.task = task; lock.unlock()
        return 0
    }

    private func quiet() {
        lock.lock(); let engine = self.engine; self.engine = nil; lock.unlock()
        engine?.stop(); engine?.inputNode.removeTap(onBus: 0)
    }

    /// Stop the microphone; the words, after at most a second and a half for the last of them.
    func stop(_ id: Int64) -> String {
        quiet()
        lock.lock(); let (request, over, mine) = (self.request, self.over, turn == id); lock.unlock()
        guard mine else { return "" }
        request?.endAudio()
        _ = over.wait(timeout: .now() + 1.5)
        lock.lock(); let words = settled + latest; lock.unlock()
        cancel()
        return words.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func cancel() {
        quiet()
        lock.lock(); let task = self.task; (self.task, request, turn, latest, settled) = (nil, nil, -1, "", ""); lock.unlock()
        task?.cancel()
    }
}

/// 0 listening, 1 no microphone, 2 this Mac cannot turn speech into words by itself.
@_cdecl("rappter_listen") public func rappterListen(_ id: Int64, _ partial: @escaping WordsCallback) -> Int32 { Ears.one.start(id, partial) }
@_cdecl("rappter_heard") public func rappterHeard(_ id: Int64) -> UnsafeMutablePointer<CChar>? { copied(Ears.one.stop(id)) }
@_cdecl("rappter_deaf") public func rappterDeaf() { Ears.one.cancel() }
@_cdecl("rappter_free") public func rappterFree(_ text: UnsafeMutablePointer<CChar>?) { free(text) }

// ---- Typing where the cursor is ----

/// 0 typed, 1 not allowed, 2 a password field has the keyboard.
@_cdecl("rappter_type") public func rappterType(_ words: UnsafePointer<CChar>) -> Int32 {
    let text = String(cString: words)
    guard AXIsProcessTrusted() else { return 1 }
    if IsSecureEventInputEnabled() { return 2 }
    if insert(text) { return 0 }
    // Terminals and some other programs do not show their text field. There: the clipboard for a moment, and paste.
    let board = NSPasteboard.general
    let kept = (board.pasteboardItems ?? []).map { item -> NSPasteboardItem in
        let copy = NSPasteboardItem()
        for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
        return copy
    }
    board.clearContents()
    let item = NSPasteboardItem()
    item.setString(text, forType: .string)
    item.setData(Data(), forType: .init("org.nspasteboard.TransientType"))   // Clipboard histories leave this one out.
    board.writeObjects([item])
    let ours = board.changeCount
    Thread.sleep(forTimeInterval: 0.15)   // Let the hold keys come up.
    let source = CGEventSource(stateID: .combinedSessionState)
    for down in [true, false] {
        let key = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(kVK_ANSI_V), keyDown: down)
        key?.flags = .maskCommand
        key?.post(tap: .cghidEventTap)
    }
    Thread.sleep(forTimeInterval: 0.6)
    // Whoever copied something meanwhile keeps it.
    if board.changeCount == ours { board.clearContents(); if !kept.isEmpty { board.writeObjects(kept) } }
    return 0
}

/// Sets the selected text of the field that has the keyboard, which puts it at the cursor. True only when it went in.
private func insert(_ text: String) -> Bool {
    var found: AnyObject?
    guard AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedUIElementAttribute as CFString, &found) == .success,
          let found, CFGetTypeID(found) == AXUIElementGetTypeID() else { return false }
    let field = found as! AXUIElement
    var settable = DarwinBoolean(false), before: AnyObject?, after: AnyObject?
    guard AXUIElementIsAttributeSettable(field, kAXSelectedTextAttribute as CFString, &settable) == .success, settable.boolValue,
          AXUIElementCopyAttributeValue(field, kAXNumberOfCharactersAttribute as CFString, &before) == .success,
          AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, text as CFString) == .success else { return false }
    // Some programs say yes and do nothing.
    guard AXUIElementCopyAttributeValue(field, kAXNumberOfCharactersAttribute as CFString, &after) == .success else { return true }
    return (before as? Int) != (after as? Int) || text.isEmpty
}

// ---- The front window: its words, and how it looks ----

/// The picture the words were just read off, until somebody fetches it. In memory only: it is never written down.
private let lastPicture = Box<String>("")
private let pictureLock = NSLock()

/// The picture `rappter_read_window` took, as a JPEG in base64, once. Empty when there is none. Free it.
@_cdecl("rappter_window_picture") public func rappterWindowPicture() -> UnsafeMutablePointer<CChar>? {
    pictureLock.lock(); defer { pictureLock.unlock() }
    let p = lastPicture.value; lastPicture.value = ""
    return copied(p)
}

/// No more than 1568 dots on its long side, which is what an AI looks at.
private func small(_ i: CGImage) -> String {
    let most: Double = 1568
    let long = Double(max(i.width, i.height))
    let by: Double = min(1, most / long)
    let w = Int(Double(i.width) * by), h = Int(Double(i.height) * by)
    guard w > 0, h > 0, let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return "" }
    c.interpolationQuality = .high
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
    let d = NSMutableData()
    guard let done = c.makeImage(), let out = CGImageDestinationCreateWithData(d, "public.jpeg" as CFString, 1, nil) else { return "" }
    CGImageDestinationAddImage(out, done, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    return CGImageDestinationFinalize(out) ? (d as Data).base64EncodedString() : ""
}

/// 0 read, 1 not allowed, 2 no window. The words go to `out`; free them. A chart may have none: then it is the program's name alone.
@_cdecl("rappter_read_window") public func rappterReadWindow(_ out: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>) -> Int32 {
    // A trial looks at its own window and at no other, and never makes the Mac ask the person anything.
    let only: pid_t? = ProcessInfo.processInfo.environment["OPENRAPPTER_WINDOW_OF"].map { pid_t($0) ?? -1 }
    guard CGPreflightScreenCaptureAccess() else { if only == nil { CGRequestScreenCaptureAccess() }; return 1 }
    guard #available(macOS 14.0, *) else { return 2 }
    let wait = DispatchSemaphore(value: 0), found = Box<(Int32, String)>((2, ""))
    Task.detached {
        defer { wait.signal() }
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
            let mine = ProcessInfo.processInfo.processIdentifier, front = only ?? NSWorkspace.shared.frontmostApplication?.processIdentifier
            let real = content.windows.filter { (w: SCWindow) -> Bool in
                guard let owner = w.owningApplication?.processID, owner != mine else { return false }
                return w.windowLayer == 0 && w.frame.width > 200 && w.frame.height > 100 && (only == nil || owner == only)
            }
            // SCShareableContent does not promise an order, so without a front program's window the window list decides.
            let order = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? [])
                .compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
            let rank = { (w: SCWindow) in order.firstIndex(of: w.windowID) ?? Int.max }
            let window = real.filter { $0.owningApplication?.processID == front }.min { rank($0) < rank($1) } ?? real.min { rank($0) < rank($1) }
            guard let window else { return }
            let setup = SCStreamConfiguration()
            setup.width = Int(window.frame.width) * 2; setup.height = Int(window.frame.height) * 2; setup.showsCursor = false
            let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: setup)
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate; request.usesLanguageCorrection = true
            try VNImageRequestHandler(cgImage: image).perform([request])
            let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            let seen = small(image)
            guard !lines.isEmpty || !seen.isEmpty else { return }
            pictureLock.withLock { lastPicture.value = seen }
            found.value = (0, "\(window.owningApplication?.applicationName ?? "The front program")\n" + lines.joined(separator: "\n"))
        } catch { found.value = (1, "") }
    }
    guard wait.wait(timeout: .now() + 20) == .success else { return 2 }
    out.pointee = copied(found.value.1)
    return found.value.0
}

// ---- The voice that reads a text (src/aloud.rs). ----

/// "de" and the name of a voice, on two lines. No name: the voice the Mac speaks with is right. "?": there is none.
@_cdecl("rappter_voice_for")
public func rappterVoiceFor(_ words: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    let r = NLLanguageRecognizer(); r.processString(String(String(cString: words).replacingOccurrences(of: #"\[\[[^\]]*\]\]"#, with: "", options: .regularExpression).prefix(20_000)))
    let own = String((NSSpeechSynthesizer.attributes(forVoice: NSSpeechSynthesizer.defaultVoice)[.localeIdentifier] as? String ?? "en").prefix(2))
    // A few words may look like any language: then it is the Mac's own.
    guard let l = r.dominantLanguage?.rawValue, r.languageHypotheses(withMaximum: 1).values.first ?? 0 > 0.6 else { return copied("\(own)\n") }
    let lang = String(l.prefix(2))
    if lang == own { return copied("\(lang)\n") }
    let toys = ["Eddy", "Flo", "Grandma", "Grandpa", "Reed", "Rocko", "Sandy", "Shelley"]
    let all = NSSpeechSynthesizer.availableVoices.map { ($0.rawValue, NSSpeechSynthesizer.attributes(forVoice: $0)) }.filter { ($0.1[.localeIdentifier] as? String ?? "").prefix(2) == lang }
    let good = { (v: (String, [NSSpeechSynthesizer.VoiceAttributeKey: Any])) -> Int in
        let name = v.1[.name] as? String ?? "", id = v.0.lowercased()
        return (id.contains("premium") ? 4 : id.contains("enhanced") ? 3 : 0) + (toys.contains { name.hasPrefix($0) } ? 0 : 2)
    }
    guard let best = all.max(by: { good($0) < good($1) }), let name = best.1[.name] as? String else { return copied("\(lang)\n?") }
    return copied("\(lang)\n\(name)")
}

/// The same words slower or faster, at the same pitch: `say -r` bends the newer voices only a little. 0: it stands at `to`.
@_cdecl("rappter_pace")
public func rappterPace(_ from: UnsafePointer<CChar>, _ to: UnsafePointer<CChar>, _ pace: Float) -> Int32 {
    do {
        let file = try AVAudioFile(forReading: URL(fileURLWithPath: String(cString: from))), form = file.processingFormat
        let engine = AVAudioEngine(), player = AVAudioPlayerNode(), bend = AVAudioUnitTimePitch()
        bend.rate = pace; bend.overlap = 16
        engine.attach(player); engine.attach(bend)
        engine.connect(player, to: bend, format: form); engine.connect(bend, to: engine.mainMixerNode, format: form)
        // Counted, not played: no loudspeaker is touched.
        try engine.enableManualRenderingMode(.offline, format: form, maximumFrameCount: 4096)
        try engine.start(); player.scheduleFile(file, at: nil); player.play()
        guard let b = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 4096) else { return 1 }
        let out = try AVAudioFile(forWriting: URL(fileURLWithPath: String(cString: to)), settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: form.sampleRate, AVNumberOfChannelsKey: form.channelCount])
        let all = AVAudioFramePosition(Double(file.length) / Double(pace))
        while engine.manualRenderingSampleTime < all {
            guard try engine.renderOffline(min(4096, AVAudioFrameCount(all - engine.manualRenderingSampleTime)), to: b) == .success else { return 1 }
            try out.write(from: b)
        }
        player.stop(); engine.stop()
        return 0
    } catch { return 1 }
}

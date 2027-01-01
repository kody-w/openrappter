//! The opening on the Mac (opening.rs says what, ui/opening.html draws it): its window, the questions to macOS, and the
//! tile that goes along into System Settings and is dragged into the list there. macOS decides; this only asks, watches
//! whether the answer changed, and comes back by itself. Part of mac_face.rs.
//!
//! Proofs: `OPENRAPPTER_OPENING=<step>` opens it at that step ("new" for the start, "auto" by the rule for a new computer)
//! also where nothing may surface; `OPENRAPPTER_BEHIND=1` keeps its windows behind everybody else's;
//! `OPENRAPPTER_PERMS_FAKE=@<file>` reads what is granted from a file at each look, so a proof can turn it on meanwhile;
//! `OPENRAPPTER_OPENING_HEARS=<words>` is heard in place of a person; `OPENRAPPTER_OPENING_DO=<js>` runs in the page.
use super::*;
use objc2::DefinedClass;
use objc2_app_kit::{NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource, NSEvent, NSImage, NSImageView, NSWorkspace};
use objc2_foundation::NSURL;
use openrappter::opening::{self as plan, Act, Opening, Tried, Trying};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU8, Ordering::SeqCst};
use std::sync::Mutex;

const SIZE: (f64, f64) = (720.0, 596.0);
const STRIP: (f64, f64) = (660.0, 158.0);
const TILE_SIZE: (f64, f64) = (500.0, 112.0);

pub(super) static HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
/// The page, for the threads that hear and ask.
static WIN: Mutex<Option<ChatWin>> = Mutex::new(None);
/// What the hold keys mean now: 0 as always, 1 nothing (it listens itself), 2 they are being learned, 3 they are practiced.
static KEYS: AtomicU8 = AtomicU8::new(0);
static TRIED: Mutex<Vec<TalkMode>> = Mutex::new(Vec::new());
/// Said by other threads; told on the next tick, with what is allowed by then.
static SAID: Mutex<Vec<Value>> = Mutex::new(Vec::new());
static MINDS: Mutex<Option<(Vec<String>, bool)>> = Mutex::new(None);
static HEARING: AtomicI64 = AtomicI64::new(0);
static ENGLISH: AtomicBool = AtomicBool::new(true);
/// A new copy of this program says macOS lets it look at the screen, which this one only learns when it starts again.
static SEES: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Default)]
pub(super) struct State {
    pub(super) plan: Opening, only: bool, shown: bool, strip: bool, tile: Option<Tile>, kind: Option<Perm>,
    looked: Option<Instant>, asked_child: Option<Instant>, forgot: Vec<Perm>, trying: Option<Trying>, minds: (Vec<String>, bool), done_js: bool,
}
impl State { pub(super) fn load(root: &std::path::Path) -> State { State { plan: Opening::load(root), ..Default::default() } } }

struct Tile { panel: Retained<NSPanel>, icon: Retained<DragIcon>, title: Retained<NSTextField>, text: Retained<NSTextField>, nudged: Instant }

/// The keys go to the opening while it teaches them. True: nobody else hears of it.
pub(super) fn key(e: &CreatureEvent) -> bool {
    let (mode, down) = match e { CreatureEvent::KeyDown(m) => (*m, true), CreatureEvent::KeyUp(m) => (*m, false), _ => return false };
    match KEYS.load(SeqCst) {
        1 => true,
        2 => { tell(json!({"type": "pressed", "down": down})); true }
        3 => { if down { if let Ok(mut t) = TRIED.lock() { t.push(mode); } } false }
        _ => false,
    }
}
fn tell(ev: Value) { if let Ok(w) = WIN.lock() { if let Some(w) = w.as_ref() { let _ = w.eval(plan::event(ev)); } } }
fn say(ev: Value) { if let Ok(mut q) = SAID.lock() { q.push(ev); } }
fn proof(name: &str) -> Option<String> { std::env::var(name).ok().filter(|s| !s.is_empty()) }

/// Turning speech into words is asked for apart from the microphone.
fn speech_allowed() -> bool {
    objc2::runtime::AnyClass::get(c"SFSpeechRecognizer").map(|c| { let n: isize = unsafe { msg_send![c, authorizationStatus] }; n == 3 }).unwrap_or(false)
}
fn now(a: &App) -> Granted { let mut g = granted(a); if a.perms_fake.is_none() { g.mic = g.mic && speech_allowed(); } g }
fn facts(a: &App) -> Value {
    let g = now(a);
    // A proof runs beside the app that has the keys already.
    let keys = openrappter::senses::ask_key_taken() || !openrappter::no_ui::allowed();
    json!({"perms": plan::perms(g), "tasks": plan::tasks(g, a.opening.plan.typing, keys), "keys": keys})
}
fn told(a: &App, mut ev: Value) { if let (Some(e), Value::Object(f)) = (ev.as_object_mut(), facts(a)) { e.extend(f); } tell(ev); }

/// A new computer: it opens by itself, once. Whoever was here before is left alone.
pub(super) fn first(a: &mut App) {
    let asked = proof("OPENRAPPTER_OPENING");
    if let Some(step) = asked.as_deref().filter(|s| *s != "auto") { if step != "new" { a.opening.plan.moved(step); } return open(a, None); }
    if (openrappter::no_ui::allowed() || asked.is_some()) && a.opening.plan.by_itself(perms::opened(&a.root)) { openrappter::onboard::opening_instead(&creature_home()); openrappter::spoke_first::note(&creature_home(), "The opening, on a new computer", false); open(a, None); }
}
/// Showing, and not the strip: no other card of ours gets in the way.
pub(super) fn busy(a: &App) -> bool { (a.opening.shown || a.opening.kind.is_some()) && !a.opening.strip }

fn window() -> Option<ChatWin> { WIN.lock().ok()?.clone() }
fn ns(w: &ChatWin) -> Option<&NSWindow> { w.ns_window().ok().map(|p| unsafe { &*p.cast::<NSWindow>() }) }

/// Open it, or bring it back. `step`: somewhere else than where the person was (the menu, for access that is off).
pub(super) fn open(a: &mut App, step: Option<&str>) {
    let Some(handle) = HANDLE.get() else { return };
    if let Some(s) = step { a.opening.plan.step = s.into(); }
    a.opening.only = step == Some("access") && perms::opened(&a.root);
    a.opening.plan.closed = false;
    if let Some(w) = window() { let h = hello(a); tell(h); a.opening.shown = true; if let Some(w) = ns(&w) { bring_forward(w, true); } return; }
    let made = tauri::WebviewWindowBuilder::new(handle, "opening", tauri::WebviewUrl::App("opening.html".into()))
        .title(openrappter::brand::NAME).inner_size(SIZE.0, SIZE.1).resizable(false).maximizable(false)
        .title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).accept_first_mouse(true)
        .visible(false).focused(false).disable_drag_drop_handler()
        .on_navigation(|url| url.as_str() == "tauri://localhost/opening.html")
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build();
    let Ok(w) = made else { super::super::log_line("the opening could not open its window"); return };
    w.on_window_event(|e| if let tauri::WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); by_person(close); });
    // A covered window is not drawn, which is right, except when a proof takes its picture there.
    if behind() { let _ = w.with_webview(|v| unsafe { let v = &*v.inner().cast::<AnyObject>(); let _: () = msg_send![v, _setWindowOcclusionDetectionEnabled: false]; }); }
    if let Ok(mut at) = WIN.lock() { *at = Some(w); }
    let lang = objc2_foundation::NSLocale::currentLocale().localeIdentifier().to_string();
    ENGLISH.store(lang.starts_with("en"), SeqCst);
    // Who can think here already: looked up while the first screens are read.
    let home = creature_home();
    std::thread::spawn(move || { let found = openrappter::minds::signed_in(&home); if let Ok(mut m) = MINDS.lock() { *m = Some((found, openrappter::here_mind::ready())); } });
    super::super::log_line("the opening opened");
}

fn hello(a: &App) -> Value {
    let o = &a.opening;
    let mut more = facts(a);
    more["found"] = json!(o.minds.0); more["here"] = json!(o.minds.1); more["only"] = json!(o.only);
    more["at_login"] = json!(openrappter::cpu_guard::login_file(&home()).exists());
    plan::hello(&o.plan, now(a), more)
}

/// Where it stands: the middle for the steps, the bottom of the screen for the practice.
fn settle(a: &mut App, strip: bool) {
    let Some(w) = window() else { return };
    let (Some(win), Some(screen)) = (ns(&w), NSScreen::mainScreen(mtm())) else { return };
    let room = screen.visibleFrame();
    let changed = a.opening.strip != strip;
    a.opening.strip = strip;
    // On a small screen it shrinks, to 80% at most.
    let scale = if strip { 1.0 } else { (room.size.width / (SIZE.0 + 32.0)).min(room.size.height / (SIZE.1 + 32.0)).clamp(0.8, 1.0) };
    let (wide, tall) = if strip { (STRIP.0.min(room.size.width - 40.0), STRIP.1) } else { (SIZE.0 * scale, SIZE.1 * scale) };
    let _ = w.set_zoom(scale);
    let x = room.origin.x + (room.size.width - wide) / 2.0;
    let y = if strip { room.origin.y + 22.0 } else { room.origin.y + ((room.size.height - tall) * 0.5).max(0.0) };
    for b in [objc2_app_kit::NSWindowButton::CloseButton, objc2_app_kit::NSWindowButton::MiniaturizeButton, objc2_app_kit::NSWindowButton::ZoomButton] {
        if let Some(b) = win.standardWindowButton(b) { b.setHidden(strip); }
    }
    win.setLevel(if strip && !behind() { NSFloatingWindowLevel } else { objc2_app_kit::NSNormalWindowLevel });
    let still = NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion();
    win.setFrame_display_animate(NSRect::new(NSPoint::new(x, y), NSSize::new(wide, tall)), true, changed && a.opening.shown && !still);
}

/// In front, without taking the keyboard from anybody: nothing here needs it, and a first click already counts.
fn show(a: &mut App) {
    a.opening.shown = true;
    if std::env::var("OPENRAPPTER_UNSEEN").is_ok() { return; }
    let Some(w) = window() else { return };
    let Some(w) = ns(&w) else { return };
    if behind() { w.orderBack(None) } else { bring_forward(w, false) }
    if std::env::var("OPENRAPPTER_WINDOW_IDS").is_ok() { println!("opening window: {}", w.windowNumber()); }
}
fn behind() -> bool { proof("OPENRAPPTER_BEHIND").is_some() }
fn hide(a: &mut App) { a.opening.shown = false; if let Some(w) = window() { if let Some(w) = ns(&w) { w.orderOut(None); } } }

/// Closed by the person. What is done stays done, and the menu goes on from the same step.
pub(super) fn close(a: &mut App) {
    a.opening.plan.closed = true;
    a.opening.plan.save(&a.root);
    gone(a);
}
fn gone(a: &mut App) {
    quiet();
    end_tile(a);
    KEYS.store(0, SeqCst);
    (a.opening.shown, a.opening.strip, a.opening.trying, a.opening.kind) = (false, false, None, None);
    let w = WIN.lock().ok().and_then(|mut w| w.take());
    if let Some(w) = w { let _ = w.destroy(); }
}

#[tauri::command]
pub(super) fn opening_request(window: ChatWin, raw: String) -> Result<(), String> {
    if window.label() != "opening" { return Err("Unknown window".into()); }
    window.run_on_main_thread(move || by_person(move |a| msg(a, &raw))).map_err(|e| e.to_string())
}

fn msg(a: &mut App, raw: &str) {
    if let Some(js) = proof("OPENRAPPTER_OPENING_DO").and_then(|_| raw.strip_prefix("{\"t\":\"saw\",")) { println!("SAW {js}"); }
    let Some(act) = plan::act(raw) else { return };
    if proof("OPENRAPPTER_OPENING").is_some() { println!("opening: {act:?}"); }
    match act {
        Act::Hello => { settle(a, false); let h = hello(a); tell(h); show(a); }
        Act::Step(s) => step(a, &s),
        Act::Mic => { a.opening.plan.typing = false; a.opening.plan.save(&a.root); ask_to_hear(a); }
        Act::MicSettings => {
            let pane = if granted(a).mic { "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition" } else { Perm::Microphone.settings_url() };
            open_url(pane);
        }
        Act::Typing => { a.opening.plan.typing = true; a.opening.plan.save(&a.root); }
        Act::Listen => listen(),
        Act::Quiet => quiet(),
        Act::Access(p) => access(a, p),
        Act::NotNow => { let g = now(a); a.opening.plan.not_now(g); a.opening.plan.save(&a.root); }
        Act::SignIn => {
            let job = openrappter::thread_bridge::sign_in_job(creature_home(), openrappter::premium::Curl, Duration::from_secs(1));
            // Its events are the chat's own (chat.rs, `event_script`): the same words, for this page.
            std::thread::spawn(move || { let sink: openrappter::thread_bridge::Sink = Box::new(|js| if let Some(ev) = openrappter::chat::event_in(&js) { tell(ev); }); job(&sink); });
        }
        Act::Copy(t) => if openrappter::no_ui::allow_or_say(&format!("copied {t:?} to the clipboard")) {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard(); pb.clearContents(); unsafe { pb.setString_forType(&NSString::from_str(&t), objc2_app_kit::NSPasteboardTypeString); }
        },
        Act::OpenUrl(u) => open_url(&u),
        Act::AtLogin(on) => if openrappter::no_ui::allow_or_say(if on { "set it to open at login" } else { "set it not to open at login" }) {
            // `--dry`: the file for the next sign-in, and nothing about the copy that runs now.
            if let Ok(me) = std::env::current_exe() { std::thread::spawn(move || { let _ = std::process::Command::new(me).args(["--at-sign-in", if on { "on" } else { "off" }, "--dry"]).output(); }); }
        },
        Act::Task(t) => { if let Ok(mut q) = TRIED.lock() { q.clear(); } a.opening.trying = (!t.is_empty()).then(|| Trying::at(&t)); }
        Act::Drag => if let Some(w) = window() { let _ = w.start_dragging(); },
        Act::Close => close(a),
        Act::Finish => {
            let _ = perms::mark_opened(&a.root);
            a.opening.plan.done = true;
            a.opening.plan.save(&a.root);
            gone(a);
            a.perms_at = None;
            super::super::log_line("the opening is finished");
            chat_open(a, openrappter::no_ui::allowed());
        }
    }
}

fn step(a: &mut App, s: &str) {
    if !a.opening.only {
        a.opening.plan.moved(s);
        a.opening.plan.save(&a.root);
        if a.opening.plan.done && !perms::opened(&a.root) { let _ = perms::mark_opened(&a.root); }
    }
    KEYS.store(match s { "mic" | "voice" => 1, "shortcut" => 2, "practice" => 3, _ => 0 }, SeqCst);
    if s != "practice" { a.opening.trying = None; }
    if a.opening.strip != (s == "practice") { settle(a, s == "practice"); }
}

// ---------- hearing ----------
fn ears() -> Arc<dyn openrappter::senses::Senses> { if openrappter::no_ui::allowed() { Arc::new(openrappter::senses::MacSenses) } else { Arc::new(openrappter::senses::NoSenses) } }
/// macOS's own two questions, waited for beside the window.
fn ask_to_hear(a: &App) {
    if a.perms_fake.is_some() { println!("ask: Microphone (fake: macOS not asked)"); return say(json!({"type": "mic", "on": granted(a).mic})); }
    std::thread::spawn(|| { let on = ears().may_hear() == openrappter::creature::HearingPermission::Allowed; say(json!({"type": "mic", "on": on})); });
}
/// The same ears as later. Nothing it hears here reaches an AI, or does anything outside the page.
fn listen() {
    let turn = HEARING.fetch_add(1, SeqCst) + 1 + (1 << 41);
    let heard = move |id: i64, words: String| {
        if id != turn || HEARING.load(SeqCst) + (1 << 41) != turn { return; }
        let english = ENGLISH.load(SeqCst);
        tell(json!({"type": "heard", "words": plan::tail(&words), "woke": plan::woke(&words, true) || !english && plan::woke(&words, false)}));
    };
    if let Some(w) = proof("OPENRAPPTER_OPENING_HEARS") { std::thread::spawn(move || for words in w.split('|') { std::thread::sleep(Duration::from_millis(900)); heard(turn, words.into()); }); return; }
    std::thread::spawn(move || { openrappter::voice::stop(); if ears().listen(turn, Arc::new(heard)).is_err() { say(json!({"type": "deaf"})); } });
}
fn quiet() { HEARING.fetch_add(1, SeqCst); std::thread::spawn(|| ears().cancel()); }

// ---------- the two lists in System Settings ----------
/// Ask for one of them: its page in System Settings, with the tile to drag in front of it.
pub(super) fn access(a: &mut App, p: Perm) {
    if now(a).has(p) { return on(a, p); }
    // At most once each time it runs: macOS may tell of new access only after a restart, and a second time could take that away.
    if !a.opening.forgot.contains(&p) { a.opening.forgot.push(p); forget_old(a, p); }
    if a.perms_fake.is_some() { println!("ask: {p:?} (fake: macOS not asked)"); } else if p == Perm::Screen { open_url(p.settings_url()); } else { ask_for(a, p); }
    if let Ok(mut s) = SEES.lock() { *s = None; }
    a.opening.kind = Some(p);
    show_tile(a, p);
    hide(a);
}
fn forget_old(a: &App, p: Perm) {
    if a.perms_fake.is_some() || !openrappter::no_ui::allowed() { return; }
    let id = std::env::current_exe().ok().and_then(|e| plan::bundle(&e)).and_then(|b| std::fs::read_to_string(b.join("Contents/Info.plist")).ok()).and_then(|t| plan::bundle_id(&t));
    if let Some(args) = id.and_then(|id| plan::forget_old(p, &id)) { let _ = std::process::Command::new("/usr/bin/tccutil").args(args).output(); }
}
/// Whether this differs from what the page was told last.
fn looks_new(g: Granted) -> bool {
    static LAST: Mutex<Option<(bool, bool, bool)>> = Mutex::new(None);
    let is = (g.mic, g.screen, g.ax);
    LAST.lock().ok().and_then(|mut l| l.replace(is)).is_some_and(|b| b != is)
}
/// It is on: the tile goes, and the window is back by itself.
fn on(a: &mut App, p: Perm) {
    end_tile(a);
    a.opening.kind = None;
    a.perms_at = None;
    super::super::log_line(&format!("macOS allowed: {}", p.key()));
    looks_new(now(a));   // told right here, not a second time by the next look
    if window().is_some() { show(a); told(a, json!({"type": "granted", "kind": p.key()})); }
}
/// "Not now" on the tile.
pub(super) fn tile_later(a: &mut App) {
    end_tile(a);
    a.opening.kind = None;
    if window().is_none() { return perm_later(a); }
    let g = now(a);
    a.opening.plan.not_now(g); a.opening.plan.save(&a.root);
    show(a); told(a, json!({"type": "later"}));
}
fn end_tile(a: &mut App) { if let Some(t) = a.opening.tile.take() { t.panel.orderOut(None); } }

struct DragVars { app: PathBuf, image: Retained<NSImage>, dragged: std::cell::Cell<bool> }
define_class!(
    /// The icon on the tile. Dragged, it is the app itself, which the lists in System Settings take. Only pressed, it
    /// shows the app in Finder, so nobody has to be able to drag.
    #[unsafe(super(NSView, NSResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenRappterDragIcon"]
    #[ivars = DragVars]
    struct DragIcon;

    unsafe impl NSObjectProtocol for DragIcon {}

    unsafe impl NSDraggingSource for DragIcon {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn may(&self, _s: &NSDraggingSession, _c: NSDraggingContext) -> NSDragOperation { NSDragOperation::Copy | NSDragOperation::Link | NSDragOperation::Generic }
    }

    impl DragIcon {
        #[unsafe(method(acceptsFirstMouse:))]
        fn first_mouse(&self, _e: Option<&NSEvent>) -> bool { true }
        #[unsafe(method(mouseDownCanMoveWindow))]
        fn moves_window(&self) -> bool { false }
        #[unsafe(method(resetCursorRects))]
        fn cursor(&self) { self.addCursorRect_cursor(self.bounds(), &objc2_app_kit::NSCursor::openHandCursor()); }
        #[unsafe(method(mouseDown:))]
        fn down(&self, _e: &NSEvent) { self.ivars().dragged.set(false); }
        #[unsafe(method(mouseDragged:))]
        fn dragged(&self, e: &NSEvent) {
            if self.ivars().dragged.replace(true) { return; }
            let url = NSURL::fileURLWithPath(&NSString::from_str(&self.ivars().app.display().to_string()));
            let item = NSDraggingItem::initWithPasteboardWriter(<NSDraggingItem as objc2::AnyThread>::alloc(), ProtocolObject::from_ref(&*url));
            unsafe { item.setDraggingFrame_contents(self.bounds(), Some(&self.ivars().image)); }
            self.beginDraggingSessionWithItems_event_source(&NSArray::from_retained_slice(&[item]), e, ProtocolObject::from_ref(self));
        }
        #[unsafe(method(mouseUp:))]
        fn up(&self, _e: &NSEvent) { if !self.ivars().dragged.get() { let app = self.ivars().app.clone(); by_person(move |a| reveal(a, &app)); } }
    }
);
impl DragIcon {
    fn new(app: PathBuf, frame: NSRect) -> Retained<Self> {
        let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(&app.display().to_string()));
        image.setSize(frame.size);
        let this = Self::alloc(mtm()).set_ivars(DragVars { app, image: image.clone(), dragged: Default::default() });
        let this: Retained<Self> = unsafe { msg_send![super(this), initWithFrame: frame] };
        let v = NSImageView::imageViewWithImage(&image, mtm());
        v.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), frame.size));
        v.unregisterDraggedTypes();
        this.addSubview(&v);
        this.setToolTip(Some(&NSString::from_str("Drag me into the list, or press me to see me in Finder")));
        this
    }
    /// The whole icon is one thing to take hold of, not the picture inside it.
    fn whole(&self) { for v in self.subviews().iter() { unsafe { let _: () = msg_send![&*v, setRefusesFirstResponder: true]; } } }
}
fn reveal(a: &mut App, app: &std::path::Path) {
    if let Some(t) = &a.opening.tile { t.text.setStringValue(&NSString::from_str("Press + below the list, then choose OpenRappter. Finder shows where it is.")); }
    if openrappter::no_ui::allow_or_say("shown the app in Finder") { let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(app).spawn(); }
}

fn words(text: &str, size: f64, bold: bool, frame: NSRect, soft: bool) -> Retained<NSTextField> {
    let t = NSTextField::wrappingLabelWithString(&NSString::from_str(text), mtm());
    let font = if bold { NSFont::boldSystemFontOfSize(size) } else { NSFont::systemFontOfSize(size) };
    t.setFont(Some(&font));
    if soft { t.setTextColor(Some(&NSColor::secondaryLabelColor())); }
    t.setSelectable(false);
    t.setFrame(frame);
    t
}
fn show_tile(a: &mut App, p: Perm) {
    end_tile(a);
    let Some(screen) = NSScreen::mainScreen(mtm()) else { return };
    let room = screen.visibleFrame();
    let size = NSSize::new(TILE_SIZE.0, TILE_SIZE.1);
    let at = NSRect::new(NSPoint::new(room.origin.x + (room.size.width - size.width) / 2.0, room.origin.y + 28.0), size);
    let panel = NSPanel::initWithContentRect_styleMask_backing_defer(NSPanel::alloc(mtm()), at, NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel, objc2_app_kit::NSBackingStoreType::Buffered, false);
    unsafe { panel.setReleasedWhenClosed(false); }
    panel.setLevel(NSFloatingWindowLevel);
    panel.setOpaque(false); panel.setBackgroundColor(Some(&NSColor::clearColor())); panel.setHasShadow(true); panel.setHidesOnDeactivate(false);
    panel.setCollectionBehavior(objc2_app_kit::NSWindowCollectionBehavior::CanJoinAllSpaces | objc2_app_kit::NSWindowCollectionBehavior::FullScreenAuxiliary | objc2_app_kit::NSWindowCollectionBehavior::IgnoresCycle);
    if let Some(dark) = objc2_app_kit::NSAppearance::appearanceNamed(unsafe { objc2_app_kit::NSAppearanceNameDarkAqua }) { use objc2_app_kit::NSAppearanceCustomization; panel.setAppearance(Some(&dark)); }
    // Night, not glass: it has to be read in front of any window.
    let glass = NSView::initWithFrame(NSView::alloc(mtm()), NSRect::new(NSPoint::new(0.0, 0.0), size));
    glass.setWantsLayer(true);
    let (night, edge) = (NSColor::colorWithSRGBRed_green_blue_alpha(0.055, 0.09, 0.149, 1.0), NSColor::colorWithSRGBRed_green_blue_alpha(1.0, 1.0, 1.0, 0.16));
    unsafe { let layer: *mut AnyObject = msg_send![&*glass, layer]; if !layer.is_null() {
        let (fill, line): (*const std::ffi::c_void, *const std::ffi::c_void) = (msg_send![&*night, CGColor], msg_send![&*edge, CGColor]);
        let _: () = msg_send![layer, setBackgroundColor: fill]; let _: () = msg_send![layer, setBorderColor: line]; let _: () = msg_send![layer, setBorderWidth: 1.0f64];
        let _: () = msg_send![layer, setCornerRadius: 24.0f64]; let _: () = msg_send![layer, setMasksToBounds: true]; } }
    let r = |x: f64, y: f64, w: f64, h: f64| NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
    let app = std::env::current_exe().map(|e| plan::bundle(&e).unwrap_or(e)).unwrap_or_default();
    let icon = DragIcon::new(app, r(18.0, 19.0, 74.0, 74.0));
    icon.whole();
    let title = words("Drag me into the list", 17.0, true, r(108.0, 66.0, 280.0, 24.0), false);
    let text = words(match p {
        Perm::Screen => "This turns on \u{201c}See your screen\u{201d}. If your Mac offers \u{201c}Quit & Reopen\u{201d}, choose it.",
        _ => "This turns on \u{201c}Type for you\u{201d}. Am I in the list already? Then turn on my switch.",
    }, 13.0, false, r(108.0, 24.0, 290.0, 38.0), true);
    let later = unsafe { NSButton::buttonWithTitle_target_action(&NSString::from_str("Not now"), Some(&a.face), Some(sel!(pressed:)), mtm()) };
    later.setTag(TILE); later.setBordered(false); later.setFrame(r(410.0, 40.0, 76.0, 30.0));
    // Two dots: which of the two are done.
    let g = now(a);
    for (i, p) in [Perm::Accessibility, Perm::Screen].into_iter().enumerate() {
        let d = words("\u{25cf}", 9.0, false, r(436.0 + 12.0 * i as f64, 18.0, 12.0, 13.0), false);
        let color = if g.has(p) { NSColor::systemGreenColor() } else { NSColor::tertiaryLabelColor() };
        d.setTextColor(Some(&color));
        glass.addSubview(&d);
    }
    glass.addSubview(&title); glass.addSubview(&text); glass.addSubview(&later); glass.addSubview(&icon);
    panel.setContentView(Some(&glass));
    if behind() { panel.setLevel(objc2_app_kit::NSNormalWindowLevel); panel.orderBack(None); } else if std::env::var("OPENRAPPTER_UNSEEN").is_err() { panel.orderFrontRegardless(); }
    println!("tile: {} for {p:?}", panel.windowNumber());
    a.opening.tile = Some(Tile { panel, icon, title, text, nudged: Instant::now() });
}
/// Now and then the icon lifts a little toward the list: this is the thing to take hold of.
fn nudge(a: &mut App) {
    let Some(t) = &mut a.opening.tile else { return };
    if NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion() { return; }
    let since = t.nudged.elapsed().as_millis();
    let up = (2800..3300).contains(&since);
    if since >= 3300 { t.nudged = Instant::now(); }
    let to = NSPoint::new(18.0, if up { 27.0 } else { 19.0 });
    if t.icon.frame().origin != to { unsafe { let moving: Retained<AnyObject> = msg_send![&*t.icon, animator]; let _: () = msg_send![&*moving, setFrameOrigin: to]; } }
}

/// `openrappter --may-see`: whether macOS lets a copy that starts now look at the screen. A program that runs already
/// keeps the answer it got at its start.
pub(crate) fn may_see() -> bool { #[link(name = "CoreGraphics", kind = "framework")] unsafe extern "C" { fn CGPreflightScreenCaptureAccess() -> bool; } unsafe { CGPreflightScreenCaptureAccess() } }
fn ask_a_new_copy(a: &mut App) {
    if a.perms_fake.is_some() || a.opening.asked_child.is_some_and(|t| t.elapsed() < Duration::from_millis(1500)) { return; }
    a.opening.asked_child = Some(Instant::now());
    let Ok(me) = std::env::current_exe() else { return };
    std::thread::spawn(move || {
        let yes = std::process::Command::new(me).arg("--may-see").output().is_ok_and(|o| o.stdout.starts_with(b"yes"));
        if let Ok(mut s) = SEES.lock() { if yes { s.get_or_insert_with(Instant::now); } else { *s = None; } }
    });
}
/// Start again by itself: the step is kept, so it opens where it was.
fn reopen(a: &mut App) {
    let Some(app) = std::env::current_exe().ok().and_then(|e| plan::bundle(&e)) else { return };
    a.opening.plan.closed = false; a.opening.plan.save(&a.root);
    super::super::log_line("starting again, so that macOS lets it see the screen");
    let script = format!("n=0; while kill -0 {} 2>/dev/null && [ $n -lt 50 ]; do sleep .2; n=$((n+1)); done; exec /usr/bin/open \"$0\"", std::process::id());
    if std::process::Command::new("/bin/sh").arg("-c").arg(script).arg(&app).spawn().is_ok() { std::process::exit(0); }
}

/// Four times a second.
pub(super) fn tick(a: &mut App) {
    if let Some(m) = MINDS.lock().ok().and_then(|mut m| m.take()) { a.opening.minds = m; tell(json!({"type": "minds", "found": a.opening.minds.0, "here": a.opening.minds.1})); }
    for ev in SAID.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default() { told(a, ev); }
    for m in TRIED.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default() { if let Some(t) = &mut a.opening.trying { t.key(m); } }
    let posture = a.creature.view().posture;
    if let Some(r) = a.opening.trying.as_mut().and_then(|t| t.saw(posture)) { tell(json!({"type": "tried", "ok": r == Tried::Done})); }
    nudge(a);
    if window().is_some() && !a.opening.done_js && a.opening.shown {
        if let (Some(js), true) = (proof("OPENRAPPTER_OPENING_DO"), a.started.elapsed() > Duration::from_secs(3)) { a.opening.done_js = true; if let Some(w) = window() { let _ = w.eval(js); } }
    }
    if a.opening.looked.is_some_and(|t| t.elapsed() < Duration::from_millis(500)) || window().is_none() && a.opening.kind.is_none() { return; }
    a.opening.looked = Some(Instant::now());
    let g = now(a);
    if a.opening.plan.noticed(g) { a.opening.plan.save(&a.root); }
    if let Some(p) = a.opening.kind {
        if g.has(p) { return on(a, p); }
        if p == Perm::Screen {
            ask_a_new_copy(a);
            // macOS offers "Quit & Reopen" itself; only when that was not taken does it start again by itself.
            let since = SEES.lock().ok().and_then(|s| *s).map(|t| t.elapsed());
            if let (Some(s), Some(t)) = (since, &a.opening.tile) {
                t.title.setStringValue(&NSString::from_str("That’s on"));
                t.text.setStringValue(&NSString::from_str("I start again once, so that your Mac lets me see. Then we go on from here."));
                if s > Duration::from_secs(6) { reopen(a); }
            }
        }
        return;
    }
    // Turned on in System Settings meanwhile, without the tile: noticed all the same.
    if looks_new(g) { told(a, json!({"type": "perms"})); }
}

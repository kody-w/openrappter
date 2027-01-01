//! OpenRappter on the Mac, the same face as on Windows: an icon in the menu bar, one small card when something needs
//! you, and a box to type to it when you click the icon. The box hangs from the icon like Spotlight: Return asks,
//! the answer shows under the box, Escape or a click elsewhere closes it. A card never takes the keyboard from what
//! you are doing; clicking the icon does, because then you asked for it. The creature and its runner are shared
//! (creature.rs, driver.rs); this file only draws what `view()` says and sends events back.
//!
//! Proofs run from the environment: `OPENRAPPTER_TYPE="<question>"` opens the box, types and asks;
//! `OPENRAPPTER_PRESS="<button>"` presses that button on the card; `OPENRAPPTER_DEMO_EXIT=1` quits
//! `OPENRAPPTER_DEMO_HOLD` seconds (default 2) after the answer shows. A proof run prints where the icon and the
//! panel are, so a screenshot can take only them.
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSButton, NSColor, NSFloatingWindowLevel, NSFont, NSLayoutAttribute,
    NSPanel, NSResponder, NSScreen, NSStackView, NSStatusBar, NSStatusItem, NSTextField, NSUserInterfaceLayoutOrientation,
    NSView, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindow, NSWindowDelegate, NSWindowStyleMask,
};
use objc2_foundation::{NSArray, NSEdgeInsets, NSNotification, NSPoint, NSRect, NSSize, NSString, NSTimer};
use openrappter::creature::{CreatureEvent, Posture, TalkMode};
use openrappter::doors::{Approval, DoorAllowList, DoorServer, Record};
use openrappter::driver::{look, title, Brainstems, Driver, Look, PROUD_FOR_MS};
use openrappter::line::DoorLine;
use openrappter::needs::home;
use openrappter::perms::{self, Granted, Perm, Show};
use openrappter::words::{for_this_device, plain};
use objc2_web_kit::{WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate};
use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[path = "mac_opening.rs"]
pub(crate) mod opening;

const WIDTH: f64 = 360.0;
const ASK: isize = 51;
const STEER: isize = 52;
const TILE: isize = 53;
const FIX: isize = 54;
const DONE: isize = 55;
const DETAILS: isize = 56;
const SWITCH_OFF: isize = 57;
const UNDO: isize = 58;
const PIN: isize = 68;
const REC: isize = 69;
const EXPORT: isize = 59;
const LATER: isize = 61;
const BACK: isize = 62;
const OLDER: isize = 63;
const NEWER: isize = 66;
const TESTS: isize = 67;
const ROW: isize = 1000;
const AGAIN: isize = 64;
const EARLIER: isize = 65;
const TICK: isize = 200;
const ITEM_WIDTH: f64 = 44.0;
const PERCH_W: f64 = 60.0;
const PERCH_H: f64 = 26.0;
const EAR_W: f64 = 64.0;       // visible width beside the notch, two emoji
const EAR_OVERLAP: f64 = 12.0; // tucked under the notch so no seam shows

/// Lines the creature says that this face cannot keep (the hold key is not built here; the box says how to type).
fn worth_showing(line: &str) -> bool { !line.is_empty() && !line.contains("Option and Space") && !line.starts_with("Type a question below") }

/// What a proof run asked for, and how far it has got.
#[derive(Default)]
struct Proof { ask: Option<String>, press: Option<String>, steer: Option<String>, exit: bool, hold: f64, sent: bool, saw_thinking: bool, done_at: Option<Instant>, card_at: Option<Instant>, pressed: bool, last: String, told: bool }

struct App {
    creature: Driver, open: bool, shown: String, item: Option<Retained<NSStatusItem>>, dino: Retained<NSButton>, _perch: Option<Retained<NSPanel>>, root: PathBuf, perm: Option<Show>, perms_fake: Option<Granted>, perms_at: Option<Instant>, perms_later: Vec<Show>, ids_told: String,   // held so its window stays up
    panel: Retained<Panel>,
    input: Option<Retained<NSTextField>>, shown_title: String, steer_field: Option<Retained<NSTextField>>, proud_since: Option<Instant>, idle_since: Instant, pokes: u32, poked_at: Option<Instant>, seed: u64, face: Retained<Face>, started: Instant, proof: Proof, asked: String, shot: std::collections::HashSet<&'static str>,
    /// The Your AIs or Tidy card while it is open: None inside until the look finishes.
    ais: Option<Arc<std::sync::Mutex<Option<Sheet>>>>, details: bool,
    /// Pinned: a click elsewhere leaves the card up until the person unpins it or closes it themselves.
    pinned: bool,
    rec_saved: Option<(String, Instant)>,
    rec_seen: (Option<Instant>, u64, (i64, i64)),
    /// The frame's one web view, made the first time a page is shown, and what it holds.
    web: Option<Retained<objc2_web_kit::WKWebView>>, frame: FrameState,
    /// The page shown with an answer (ui_page.rs): its own web view and shell, apart from the frame's.
    page_web: Option<Retained<objc2_web_kit::WKWebView>>, page_bridge: Option<Retained<PageBridge>>, page: PageState,
    /// The same mind the creature talks to, for a page's own questions (tools/call, rapp:chat): through /chat.
    mind: Arc<Brainstems>,
    /// The card on screen showed by itself (the person did not open it), and quiet cards (quiet.rs).
    unasked: bool, quiet: openrappter::quiet::Quiet,
    /// What is typed in the HTML card's box so far, so a redraw never loses it.
    draft: String,
    /// Pages popped out into windows of their own (page_window.rs), and windows closing (let go on the next tick).
    pops: openrappter::page_window::Windows, wins: Vec<PopWin>, closing: Vec<PopWin>,
    /// U1 (steady.rs): the card on screen, when the person last acted, and swaps held back until they act.
    steady: Steady,
    /// The one chat window (chat.rs, ui/chat.html) once opened, and how many finished items wait in its inbox.
    chat: Option<ChatWin>, chat_card: Option<openrappter::needs::Need>, chat_badge: usize, chat_seen: Vec<String>,
    /// The opening (opening.rs, ui/opening.html): how far it got, its window and its tile.
    opening: opening::State,
}
#[derive(Default)]
struct Steady { writing: openrappter::steady::Writing, /** The box that was drawn takes words: not while it listens or thinks. */ can_write: bool, shown_need: Option<String>, came: Option<Instant>, card: Option<openrappter::needs::Need>, acted: Option<Instant>, held: usize, held_key: String, health: Option<openrappter::steady::Health>, health_at: Option<Instant> }
type ChatWin = tauri::WebviewWindow;
/// Replies for the chat page, made off the main thread and handed to it on the next tick.
static CHAT_JS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
/// The chat window for the hold keys' own thread, whether the person is in it, and whether its round button hears.
static CHAT_WIN: std::sync::OnceLock<ChatWin> = std::sync::OnceLock::new();
static CHAT_FRONT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static CHAT_HEARS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// A page in its own window: the window, its web view (same shell, same sandbox, same bridge), and the checked page.
struct PopWin { key: String, sha: String, look: serde_json::Value, window: Retained<NSWindow>, web: Retained<objc2_web_kit::WKWebView>, _bridge: Retained<PageBridge> }
/// What the page view holds: which page and shell are loaded, how tall it is, and whether its web content died.
#[derive(Default)]
struct PageState { hidden_since: Option<Instant>, field: bool, told: String, key: String, sha: String, height: f64, look: Option<(String, serde_json::Value)>, crashed: bool, hc: Option<Retained<objc2_app_kit::NSLayoutConstraint>> }
/// Answers for a page's questions, made off the main thread and handed to the shell on the next tick.
/// Each with where it goes: None is the card, Some(key) the page window for that page.
static PAGE_JS: std::sync::Mutex<Vec<(Option<String>, String)>> = std::sync::Mutex::new(Vec::new());
static PAGE_ASKING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
#[derive(Default)]
struct FrameState { hc: Option<Retained<objc2_app_kit::NSLayoutConstraint>>, height: f64, name: &'static str, loaded: String, user: bool, factory_only: bool, data: serde_json::Value, expect: Vec<String>, shown: Vec<String>, errors: Vec<String>, reports: usize }
thread_local! { static APP: RefCell<Option<App>> = const { RefCell::new(None) }; }

define_class!(
    /// A borderless panel that can still take typing, and closes on Escape.
    #[unsafe(super(NSPanel, NSWindow, NSResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenRappterPanel"]
    struct Panel;

    impl Panel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key(&self) -> bool { true }
        #[unsafe(method(cancelOperation:))]
        fn cancel(&self, _s: Option<&AnyObject>) { by_person(close); }
    }
);

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenRappterFace"]
    struct Face;

    impl Face {
        #[unsafe(method(tick:))]
        fn tick(&self, _t: &AnyObject) {
            let later: Vec<isize> = DEFERRED.lock().map(|mut l| std::mem::take(&mut *l)).unwrap_or_default();
            for tag in later { if tag == EXPORT { export_record(); } }
            do_waiting();
            send_waiting(); look_for_left_running(); check_layers_and_updates(); with_app(|a| { rec_tick(a); dev_rec_tick(); page_tick(a); check_perms(a); opening::tick(a); find_card_proof(a); refresh(a, false); if a.panel.isVisible() { place(a); } tell_ids(a); prove(a); }); }
        #[unsafe(method(iconClicked:))]
        fn icon_clicked(&self, _s: &AnyObject) {
            let app = NSApplication::sharedApplication(mtm());
            let secondary = app.currentEvent().map(|e| e.r#type() == objc2_app_kit::NSEventType::RightMouseUp
                || e.modifierFlags().contains(objc2_app_kit::NSEventModifierFlags::Control)).unwrap_or(false);
            if secondary { menu_open(); return; }
            by_person(|a| {
                a.pokes += 1;
                a.poked_at = Some(Instant::now());
                if a.open { close(a); }
                // A second click puts it away again, like Spotlight.
                if chat_window(a).is_some_and(|w| w.isVisible() && w.isKeyWindow()) { chat_hide(a); } else { chat_open(a, true); }
            });
        }
        #[unsafe(method(waitingCards:))]
        fn waiting_cards(&self, _s: &AnyObject) { by_person(|a| { open_box(a); show_waiting(a); }); }
        #[unsafe(method(yourAis:))]
        fn your_ais(&self, _s: &AnyObject) { by_person(show_ais); }
        #[unsafe(method(openChat:))]
        fn open_chat(&self, _s: &AnyObject) { by_person(|a| chat_open(a, true)); }
        #[unsafe(method(openSetup:))]
        fn open_setup(&self, _s: &AnyObject) { by_person(|a| { let step = a.opening.plan.from_menu(perms::opened(&a.root)).to_string(); opening::open(a, Some(&step)); }); }
        #[unsafe(method(tidyUp:))]
        fn tidy_up(&self, _s: &AnyObject) { by_person(show_tidy); }
        #[unsafe(method(theRecord:))]
        fn the_record(&self, _s: &AnyObject) { by_person(show_record); }
        #[unsafe(method(queryRecord:))]
        fn query_record(&self, _s: &AnyObject) { std::thread::spawn(|| { let _ = openrappter::record::query(&openrappter::record::default_home(), true); }); }
        #[unsafe(method(nameMe:))]
        fn name_me(&self, _s: &AnyObject) { by_person(name_me); }
        #[unsafe(method(remembered:))]
        fn remembered(&self, _s: &AnyObject) { open_fact_book(); }
        #[unsafe(method(checkIn:))]
        fn check_in(&self, _s: &AnyObject) {
            let h = openrappter::record::default_home();
            let r = if openrappter::checkin::on(&h) { openrappter::checkin::turn_off(&h) } else { openrappter::checkin::turn_on(&h) };
            match r {
                Ok(()) => super::log_line(&format!("morning check-in {} by the owner", if openrappter::checkin::on(&h) { "on" } else { "off" })),
                Err(e) => super::log_line(&format!("could not change the morning check-in: {e}")),
            }
        }
        #[unsafe(method(summonFromRar:))]
        fn summon_from_rar(&self, _s: &AnyObject) { summon_from_rar(); }
        #[unsafe(method(letCardsPop:))]
        fn let_cards_pop(&self, _s: &AnyObject) { by_person(|a| { a.quiet.resume(); a.quiet.save(&creature_home()); super::log_line("cards pop up again, by the owner"); }); }
        #[unsafe(method(aboutPack:))]
        fn about_pack(&self, _s: &AnyObject) { by_person(show_about); }
        #[unsafe(method(quit:))]
        fn quit(&self, _s: &AnyObject) { stay_closed(); openrappter::premium::stop_pack(); std::process::exit(0); }
        #[unsafe(method(pressed:))]
        fn pressed(&self, sender: &NSButton) {
            let tag = sender.tag();
            // The save panel waits for the person, so it runs outside the app's borrow.
            if tag == EXPORT { export_record(); return; }
            by_person(move |a| { engaged(a); press(a, tag) });
        }
    }

    unsafe impl NSObjectProtocol for Face {}

    unsafe impl NSWindowDelegate for Face {
        /// A page window's close button: remember where it was, and let it go.
        #[unsafe(method(windowWillClose:))]
        fn will_close(&self, n: &NSNotification) { if let Some(w) = window_of(n) { with_app(|a| win_closed(a, &w)); } }
        #[unsafe(method(windowDidMove:))]
        fn did_move(&self, n: &NSNotification) { if let Some(w) = window_of(n) { with_app(|a| win_remember(a, &w)); } }
        #[unsafe(method(windowDidEndLiveResize:))]
        fn did_resize(&self, n: &NSNotification) { if let Some(w) = window_of(n) { with_app(|a| win_remember(a, &w)); } }
        /// A click anywhere else closes the box. A card stays until it is answered.
        /// The card became the active window: the person clicked into it (a button, the page, the box). A look.
        #[unsafe(method(windowDidBecomeKey:))]
        fn did_become_key(&self, n: &NSNotification) {
            if !is_panel(n) { return; }
            // Proofs tell a person's click (a fine reason) from the card taking the keyboard by itself (never fine).
            if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() {
                let clicked = NSApplication::sharedApplication(mtm()).currentEvent().map(|e| matches!(e.r#type(), objc2_app_kit::NSEventType::LeftMouseDown | objc2_app_kit::NSEventType::RightMouseDown | objc2_app_kit::NSEventType::OtherMouseDown | objc2_app_kit::NSEventType::LeftMouseUp)).unwrap_or(false);
                println!("became key: {}", if clicked { "a click" } else { "by itself" });
            }
            with_app(engaged);
        }
        #[unsafe(method(windowDidResignKey:))]
        fn did_resign_key(&self, n: &NSNotification) { if !is_panel(n) { return; } with_app(|a| if a.open && !a.pinned && a.proof.ask.is_none() && std::env::var("OPENRAPPTER_FIND_CARD").is_err() && std::env::var("OPENRAPPTER_KEEP_CARD").is_err() && a.creature.view().need.is_none() { close(a) }); }
    }
);

define_class!(
    /// Takes messages from the frame's page (window.webkit.messageHandlers.rapp) and hands them to frame_msg.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenRappterFrameBridge"]
    struct FrameBridge;

    unsafe impl NSObjectProtocol for FrameBridge {}

    unsafe impl WKScriptMessageHandler for FrameBridge {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn did_receive(&self, _c: &objc2_web_kit::WKUserContentController, m: &objc2_web_kit::WKScriptMessage) {
            let body = unsafe { m.body() };
            let Ok(s) = body.downcast::<NSString>() else { return };
            let raw = s.to_string();
            by_person(move |a| frame_msg(a, &raw));
        }
    }
);
impl FrameBridge {
    fn new(mtm: MainThreadMarker) -> Retained<Self> { let this = Self::alloc(mtm).set_ivars(()); unsafe { msg_send![super(this), init] } }
}

define_class!(
    /// The page view's one way in (ui_page.rs). Only the shell is heard: a message from any frame inside it (the
    /// page itself) is dropped here, whatever it says. It also keeps the view where it belongs: nothing but the shell
    /// and its page load, camera and microphone are refused, and a crashed page falls back to the words alone.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenRappterPageBridge"]
    struct PageBridge;

    unsafe impl NSObjectProtocol for PageBridge {}

    unsafe impl WKScriptMessageHandler for PageBridge {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn did_receive(&self, _c: &objc2_web_kit::WKUserContentController, m: &objc2_web_kit::WKScriptMessage) {
            if !unsafe { m.frameInfo().isMainFrame() } { return; }
            let body = unsafe { m.body() };
            let Ok(s) = body.downcast::<NSString>() else { return };
            let raw = s.to_string();
            let from = unsafe { m.webView() };
            by_person(move |a| { let to = from.and_then(|w| win_of_web(a, &w)); page_msg(a, &raw, to.as_deref()) });
        }
    }

    unsafe impl WKNavigationDelegate for PageBridge {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(&self, _w: &objc2_web_kit::WKWebView, action: &objc2_web_kit::WKNavigationAction, handler: &block2::DynBlock<dyn Fn(objc2_web_kit::WKNavigationActionPolicy)>) {
            let url = unsafe { action.request() }.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
            let ok = openrappter::ui_page::may_load(&url);
            if !ok { super::log_line(&format!("a page tried to load {}; refused", url.chars().take(80).collect::<String>())); if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: navigation refused: {url}"); } }
            handler.call((if ok { objc2_web_kit::WKNavigationActionPolicy::Allow } else { objc2_web_kit::WKNavigationActionPolicy::Cancel },));
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn crashed(&self, w: &objc2_web_kit::WKWebView) {
            let mut win = false;
            with_app(|a| if let Some(k) = win_of_web(a, w) { win = true; win_load(a, &k); });
            if win { super::log_line("a page window's web content stopped; loaded it again"); return; }
            super::log_line("a page's web content stopped; showing the words alone");
            with_app(|a| { a.page.crashed = true; a.shown.clear(); refresh(a, false); });
        }
    }

    unsafe impl WKUIDelegate for PageBridge {
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(&self, _w: &objc2_web_kit::WKWebView, _o: &objc2_web_kit::WKSecurityOrigin, _f: &objc2_web_kit::WKFrameInfo, _t: objc2_web_kit::WKMediaCaptureType, handler: &block2::DynBlock<dyn Fn(objc2_web_kit::WKPermissionDecision)>) {
            handler.call((objc2_web_kit::WKPermissionDecision::Deny,));
        }
    }
);
impl PageBridge {
    fn new(mtm: MainThreadMarker) -> Retained<Self> { let this = Self::alloc(mtm).set_ivars(()); unsafe { msg_send![super(this), init] } }
}

#[tauri::command]
fn chat_request(window: ChatWin, raw: String) -> Result<(), String> {
    if window.label() != "chat" { return Err("Unknown window".into()); }
    window.run_on_main_thread(move || by_person(move |a| chat_msg(a, &raw))).map_err(|e| e.to_string())
}

fn setup_chat(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    let _ = opening::HANDLE.set(app.handle().clone());
    let chat = tauri::WebviewWindowBuilder::new(app, "chat", tauri::WebviewUrl::App("chat.html".into()))
        .title(openrappter::brand::NAME)
        .inner_size(640., 720.).min_inner_size(380., 420.).center()
        .visible(false).focused(false).disable_drag_drop_handler()
        // Besides the window itself only a page in its frame (ui_page.rs, `framed`); it cannot lead anywhere else.
        .on_navigation(|url| openrappter::ui_page::window_may_load(url.as_str()))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    let handle = chat.clone();
    chat.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = handle.hide();
        }
    });
    with_app(|a| {
        let _ = openrappter::thread_bridge::new_items(&creature_home(), &mut a.chat_seen);
        let _ = CHAT_WIN.set(chat.clone());
        a.chat = Some(chat);
        let size = openrappter::chat::text_size(&creature_home());
        if size != 1.0 { sized(a, size); }
        if std::env::var("OPENRAPPTER_CHAT").is_ok() { chat_open(a, false); }
        opening::first(a);
    });
    Ok(())
}

/// The one way a window comes forward. `focus`: the person asked for it, so it takes the keyboard;
/// otherwise it is shown without ever taking focus.
fn bring_forward(w: &NSWindow, focus: bool) {
    if focus && w.isMiniaturized() { w.deminiaturize(None); }
    // In front first, whatever macOS says to the wish to become the active app: a window that stays behind another
    // looks like a click that did nothing.
    w.orderFrontRegardless();
    if focus { take_keyboard(w); }
}

/// The only place where the keyboard is taken from the program the person is in (tests/keyboard.rs holds it to that), and
/// only for something they asked for: a click, a line in the menu. What comes by itself is shown and leaves the keyboard alone.
fn take_keyboard(w: &NSWindow) {
    if !openrappter::no_ui::allow_or_say("taken the keyboard") { return; }
    NSApplication::sharedApplication(mtm()).activate();
    w.makeKeyAndOrderFront(None);
}

/// The one chat window. `focus`: the person asked for it (menu), so it may come forward and take the keyboard;
/// otherwise (a proof run) it is shown without ever taking focus.
fn chat_open(a: &mut App, focus: bool) {
    let Some(window) = chat_window(a) else { return };
    // The first time it drops from the dino. After that it stays where the person put it.
    static PLACED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !PLACED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        if let Some(at) = under_dino(a, window.frame().size) { window.setFrameOrigin(at); }
    }
    // It comes to where the person is, also over an app that fills the screen; it does not wait in another space.
    window.setCollectionBehavior(objc2_app_kit::NSWindowCollectionBehavior::MoveToActiveSpace | objc2_app_kit::NSWindowCollectionBehavior::FullScreenAuxiliary);
    bring_forward(window, focus);
    if std::env::var("OPENRAPPTER_WINDOW_IDS").is_ok() { println!("chat window: {}", window.windowNumber()); }
    if focus { chat_js(a, "window.rappter&&rappter.event({\"type\":\"shown\"})"); }
    super::log_line("the chat window opened");
}

/// Its words as large as the person wants them. The window never gets too narrow for them.
fn sized(a: &App, s: f64) {
    let Some(w) = a.chat.as_ref() else { return };
    let _ = w.set_zoom(s);
    let (wide, tall) = (380. * s.max(1.), 420. * s.max(1.));
    let _ = w.set_min_size(Some(tauri::LogicalSize::new(wide, tall)));
    if let (Ok(now), Ok(f)) = (w.inner_size(), w.scale_factor()) {
        let now = now.to_logical::<f64>(f);
        if now.width < wide || now.height < tall { let _ = w.set_size(tauri::LogicalSize::new(now.width.max(wide), now.height.max(tall))); }
    }
}

fn chat_window(a: &App) -> Option<&NSWindow> {
    // The retained Tauri window outlives this main-thread borrow. Proof runs must not activate it.
    a.chat.as_ref()?.ns_window().ok().map(|p| unsafe { &*p.cast::<NSWindow>() })
}

/// It goes away, and the program the person came from is in front again (unless something else of ours still shows).
fn chat_hide(a: &App) {
    if let Some(w) = chat_window(a) { w.orderOut(None); }
    if !a.panel.isVisible() && openrappter::no_ui::allowed() { NSApplication::sharedApplication(mtm()).hide(None); }
}

/// What `chat_now` last told the page. Forgotten when the page says hello: one that was not loaded yet heard nothing.
static TOLD: std::sync::Mutex<(String, String)> = std::sync::Mutex::new((String::new(), String::new()));

/// What it is doing and the card that asks, for the window: told only when it changes.
fn chat_now(a: &mut App) {
    let (seen, front) = chat_window(a).map_or((false, false), |w| (w.isVisible(), w.isVisible() && w.isKeyWindow()));
    CHAT_FRONT.store(front, std::sync::atomic::Ordering::SeqCst);
    let mut v = a.creature.view();
    // As in the small window: the card they look at stays while it waits, and the steps of a sign-in follow in its place.
    openrappter::steady::keep(&mut v, a.chat_card.as_ref(), seen);
    let state = match v.posture { Posture::Listening => "listening", Posture::Thinking => "thinking", Posture::Speaking => "speaking", _ => "awake" };
    // A suggestion stays out of the talk; it is in the dino's box when the person looks there.
    a.chat_card = v.need.take().filter(|n| !n.is_quiet());
    let need = a.chat_card.as_ref().map(|n| serde_json::json!({"id": n.id, "line": n.title, "why": openrappter::needs::told_here(&creature_home(), n), "options": n.opts.iter().map(|o| &o.label).collect::<Vec<_>>(), "more": openrappter::steady::more(n, &v.asking)}));
    let now = (openrappter::chat::event_script(&serde_json::json!({"type": "now", "state": state})), openrappter::chat::event_script(&serde_json::json!({"type": "need", "need": need})));
    let Ok(mut told) = TOLD.lock() else { return };
    if told.0 != now.0 { chat_js(a, &now.0); }
    if told.1 != now.1 { chat_js(a, &now.1); }
    *told = now;
    drop(told);
    // How many long jobs are under way (play.rs), looked up every other second.
    static JOBS: std::sync::Mutex<(Option<std::time::Instant>, (usize, usize))> = std::sync::Mutex::new((None, (0, 0)));
    let Ok(mut jobs) = JOBS.lock() else { return };
    if jobs.0.is_some_and(|t| t.elapsed() < Duration::from_secs(2)) { return; }
    let n = (openrappter::play::all(&creature_home()).iter().filter(|p| p.live()).count(), openrappter::clock::all(&creature_home()).len());
    if jobs.0.is_none() || n != jobs.1 { chat_js(a, &openrappter::chat::event_script(&serde_json::json!({"type": "jobs", "n": n.0, "planned": n.1}))); }
    *jobs = (Some(std::time::Instant::now()), n);
}

fn chat_js(a: &App, js: &str) { if let Some(c) = &a.chat { let _ = c.eval(js); } }

/// One message from ui/chat.html: thread_bridge.rs decides, the face only does what it is told.
fn chat_msg(a: &mut App, raw: &str) {
    use openrappter::thread_bridge::Effect;
    if serde_json::from_str::<serde_json::Value>(raw).is_ok_and(|m| m["t"] == "hello") { if let Ok(mut t) = TOLD.lock() { *t = Default::default(); } }
    for e in openrappter::thread_bridge::handle(&creature_home(), raw) {
        match e {
            Effect::Js(js) => chat_js(a, &js),
            Effect::Page(sha) if !openrappter::no_ui::allow_or_say(&format!("opened the page {sha} in a window")) => {}
            Effect::Page(sha) => pop_page(a, sha, None),
            // A file or receipt opens only when the person presses it, to look at it: it comes to the front.
            Effect::OpenPath(p) if !openrappter::no_ui::allow_or_say(&format!("opened {}", p.display())) => {}
            Effect::OpenUrl(u) if !openrappter::no_ui::allow_or_say(&format!("opened {u}")) => {}
            Effect::Copy(t) if !openrappter::no_ui::allow_or_say(&format!("copied {t:?} to the clipboard")) => {}
            Effect::Mail(d) if !openrappter::no_ui::allow_or_say(&format!("opened a mail: {}", d.json())) => {}
            Effect::Mail(d) => if d.files.is_empty() || !openrappter::senses::mail(&d.json(), false) { let _ = std::process::Command::new("/usr/bin/open").arg(d.link()).spawn(); }
            Effect::OpenPath(p) => { let _ = std::process::Command::new("/usr/bin/open").arg(&p).spawn(); }
            Effect::OpenUrl(u) => {
                // The control panel was asked for to be looked at, so it comes to the front; a sign-in page stays behind.
                let mut open = std::process::Command::new("/usr/bin/open");
                if !u.starts_with("http://127.0.0.1:") { open.arg("-g"); }
                let _ = open.arg(&u).spawn();
            }
            Effect::Copy(t) => { let pb = objc2_app_kit::NSPasteboard::generalPasteboard(); pb.clearContents(); unsafe { pb.setString_forType(&NSString::from_str(&t), objc2_app_kit::NSPasteboardTypeString); } }
            Effect::Size(s) => sized(a, s),
            Effect::Badge(n) => { a.chat_badge = n; a.shown_title.clear(); set_icon(a); }
            Effect::Ears(on, id) => {
                CHAT_HEARS.store(on, std::sync::atomic::Ordering::SeqCst);
                let senses: Arc<dyn openrappter::senses::Senses> = if openrappter::no_ui::allowed() { Arc::new(openrappter::senses::MacSenses) } else { Arc::new(openrappter::senses::NoSenses) };
                chat_job(openrappter::thread_bridge::ears(senses, on, id));
            }
            Effect::SayOver(words, id) => {
                let senses: Arc<dyn openrappter::senses::Senses> = if openrappter::no_ui::allowed() { Arc::new(openrappter::senses::MacSenses) } else { Arc::new(openrappter::senses::NoSenses) };
                chat_job(openrappter::thread_bridge::say_over(senses, creature_home(), words, id));
            }
            Effect::Answer { need, label } => {
                let v = a.creature.view();
                if let Some(n) = openrappter::steady::meant(a.chat_card.as_ref(), v.need.as_ref(), &v.waiting).filter(|n| n.id == need) {
                    if let Some(o) = n.opts.iter().find(|o| o.label == label).cloned() { answer_need(a, &n, &o); }
                }
            }
            Effect::Settings(pane) => open_url(pane),
            Effect::Hide => chat_hide(a),
            Effect::Background(job) => chat_job(job),
        }
    }
}
fn chat_job(job: openrappter::thread_bridge::Job) {
    std::thread::spawn(move || { let sink: openrappter::thread_bridge::Sink = Box::new(|js| if let Ok(mut q) = CHAT_JS.lock() { q.push(js); }); job(&sink); });
}

/// Every tick: hand finished replies to the page; every few seconds, look for newly finished work.
fn chat_tick(a: &mut App) {
    let ready: Vec<String> = CHAT_JS.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default();
    for js in ready { chat_js(a, &js); }
    // Of the words heard since the last look, only the newest line counts.
    let heard = openrappter::thread_bridge::HEARD.lock().ok().and_then(|mut q| std::mem::take(&mut *q).pop());
    if let Some(js) = heard { chat_js(a, &js); }
    chat_now(a);
    static LAST: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);
    { let mut l = LAST.lock().unwrap(); if l.map(|t| t.elapsed() < Duration::from_secs(4)).unwrap_or(false) { return; } *l = Some(Instant::now()); }
    let (done, n) = openrappter::thread_bridge::new_items(&creature_home(), &mut a.chat_seen);
    if a.chat.is_some() { for js in done { chat_js(a, &js); } }
    if n != a.chat_badge { a.chat_badge = n; a.shown_title.clear(); }
    // Proof only: `OPENRAPPTER_CHAT_DO=<js>` runs once in the chat page, 2 s after it opens (drives a state for a picture).
    if let (Some(js), Some(_)) = (std::env::var("OPENRAPPTER_CHAT_DO").ok(), &a.chat) {
        static DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if a.started.elapsed() > Duration::from_secs(3) && !DONE.swap(true, std::sync::atomic::Ordering::SeqCst) { chat_js(a, &js); }
    }
}

/// The window a notification is about, unless it is the card's panel.
fn window_of(n: &NSNotification) -> Option<Retained<NSWindow>> {
    if is_panel(n) { return None; }
    n.object().and_then(|o| o.downcast::<NSWindow>().ok())
}
/// The notification is about the card's panel (not a page window).
fn is_panel(n: &NSNotification) -> bool {
    let Some(o) = n.object() else { return true };
    let mut yes = true;
    APP.with(|c| if let Ok(g) = c.try_borrow() { if let Some(a) = g.as_ref() { yes = std::ptr::eq(Retained::as_ptr(&o) as *const u8, Retained::as_ptr(&a.panel) as *const u8); } });
    yes
}
fn win_of_web(a: &App, w: &objc2_web_kit::WKWebView) -> Option<String> {
    a.wins.iter().find(|p| std::ptr::eq(Retained::as_ptr(&p.web), w)).map(|p| p.key.clone())
}

/// "Open in a window" on the card's page: the same checked page in a window of its own, one window per page.
/// Only ever on the person's press, so the window may take the keyboard: they asked for it.
fn pop_out(a: &mut App) {
    let sha = a.page.sha.clone();
    if sha.is_empty() { return; }
    let file = match a.ais.as_ref().and_then(|s| s.lock().ok().and_then(|g| g.clone())) { Some(Sheet::Page(s, t)) if s == sha => Some(t), _ => None };
    pop_page(a, sha, file);
}

/// One kept page in a window of its own; `file`: the name of the file it came from.
fn pop_page(a: &mut App, sha: String, file: Option<String>) {
    use openrappter::page_window::{key_for, place, remembered, Step};
    let key = key_for(&sha, file.as_deref());
    let look = match &a.page.look { Some((s, v)) if *s == sha => v.clone(), _ => openrappter::ui_page::look(&creature_home(), &sha) };
    let named = look["app_name"].as_str().or(look["title"].as_str()).map(str::trim).filter(|t| !t.is_empty()).map(String::from);
    let title = file.clone().or(named).unwrap_or_else(|| "A page".into());
    if a.pops.press(&key, &sha, &title) == Step::Focus {
        if a.wins.iter().any(|p| p.key == key && p.sha != sha) { win_load(a, &key); }
        if let Some(p) = a.wins.iter().find(|p| p.key == key) { bring_forward(&p.window, true); }
        if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page window: focused {key}"); }
        return;
    }
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
    let screen = NSScreen::mainScreen(mtm()).map(|s| s.visibleFrame()).unwrap_or(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1440.0, 900.0)));
    let [x, y, w, h] = place(remembered(&creature_home(), &key), [screen.origin.x, screen.origin.y, screen.size.width, screen.size.height]);
    let rect = NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
    let style = NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Miniaturizable | NSWindowStyleMask::Resizable;
    let window = unsafe { NSWindow::initWithContentRect_styleMask_backing_defer(NSWindow::alloc(mtm()), rect, style, objc2_app_kit::NSBackingStoreType::Buffered, false) };
    unsafe { window.setReleasedWhenClosed(false); }
    window.setTitle(&NSString::from_str(&title));
    window.setCollectionBehavior(objc2_app_kit::NSWindowCollectionBehavior::FullScreenPrimary);
    window.setMinSize(NSSize::new(openrappter::page_window::MIN_W, openrappter::page_window::MIN_H));
    window.setFrame_display(rect, false);
    let bridge = PageBridge::new(mtm());
    let web = unsafe {
        let conf = WKWebViewConfiguration::new(mtm());
        conf.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm()));
        conf.userContentController().addScriptMessageHandler_name(ProtocolObject::from_ref(&*bridge), &NSString::from_str("rappter"));
        let w = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm()), rect, &conf);
        w.setNavigationDelegate(Some(ProtocolObject::from_ref(&*bridge)));
        w.setUIDelegate(Some(ProtocolObject::from_ref(&*bridge)));
        w
    };
    window.setContentView(Some(&web));
    window.setDelegate(Some(ProtocolObject::from_ref(&*a.face)));
    a.wins.push(PopWin { key: key.clone(), sha: String::new(), look, window: window.clone(), web, _bridge: bridge });
    win_load(a, &key);
    bring_forward(&window, true);
    super::log_line(&format!("the person opened a page in a window: {title}"));
    if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page window: {} {key} \"{title}\"", window.windowNumber()); }
}

/// Load the page window for `key` with the page it should show now (a newer copy of the file, or after Allow).
fn win_load(a: &mut App, key: &str) {
    let home = creature_home();
    let Some(sha) = a.pops.get(key).map(|o| o.sha.clone()) else { return };
    let Some(p) = a.wins.iter_mut().find(|p| p.key == key) else { return };
    if p.sha != sha { p.look = openrappter::ui_page::look(&home, &sha); p.sha = sha.clone(); }
    let look = &p.look;
    let net: Vec<String> = look["network"].as_array().map(|n| n.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    let peers = look["peers"].as_bool().unwrap_or(false);
    let allowed = look["form"] == "app" && (!net.is_empty() || peers) && openrappter::ui_page::granted(&home, look["page_hash"].as_str().unwrap_or(""), &net, peers);
    let html = openrappter::ui_page::window(part_for(&home, &sha, look, "", "", allowed));
    unsafe { let _ = p.web.loadHTMLString_baseURL(&NSString::from_str(&html), None); }
    if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page window: showing {sha} in {key}"); }
}

fn win_remember(a: &App, w: &NSWindow) {
    let Some(p) = a.wins.iter().find(|p| std::ptr::eq(Retained::as_ptr(&p.window), w)) else { return };
    if w.styleMask().contains(NSWindowStyleMask::FullScreen) { return; }
    let f = w.frame();
    openrappter::page_window::remember(&creature_home(), &p.key, [f.origin.x, f.origin.y, f.size.width, f.size.height]);
}

fn win_closed(a: &mut App, w: &NSWindow) {
    win_remember(a, w);
    let Some(i) = a.wins.iter().position(|p| std::ptr::eq(Retained::as_ptr(&p.window), w)) else { return };
    let p = a.wins.remove(i);
    a.pops.closed(&p.key);
    unsafe { p.web.configuration().userContentController().removeScriptMessageHandlerForName(&NSString::from_str("rappter")); }
    if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page window: closed {}", p.key); }
    a.closing.push(p);   // let go on the next tick, not while the window is still closing
}

/// The tallest a page may make the card.
/// The tallest a card may grow: the screen below the menu bar, less a small margin. Taller content scrolls inside it.
fn page_max() -> f64 { NSScreen::mainScreen(mtm()).map(|s| (s.visibleFrame().size.height - 80.0).max(240.0)).unwrap_or(640.0) }

/// The page view, made once: its own throwaway website data, the shell's one message handler, and the bridge as its
/// navigation and UI delegate. It draws no background of its own, so the card's glass shows through.
fn page_web(a: &mut App) -> Retained<objc2_web_kit::WKWebView> {
    if let Some(w) = &a.page_web { return w.clone(); }
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
    let bridge = PageBridge::new(mtm());
    let w = unsafe {
        let conf = WKWebViewConfiguration::new(mtm());
        conf.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm()));
        conf.userContentController().addScriptMessageHandler_name(ProtocolObject::from_ref(&*bridge), &NSString::from_str("rappter"));
        let w = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm()), NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(WIDTH, 160.0)), &conf);
        w.setNavigationDelegate(Some(ProtocolObject::from_ref(&*bridge)));
        w.setUIDelegate(Some(ProtocolObject::from_ref(&*bridge)));
        let no = objc2_foundation::NSNumber::new_bool(false);
        let _: () = msg_send![&*w, setValue: &*no, forKey: &*NSString::from_str("drawsBackground")];
        w
    };
    w.widthAnchor().constraintEqualToConstant(WIDTH).setActive(true);
    let hc = w.heightAnchor().constraintEqualToConstant(160.0); hc.setActive(true);
    a.page.hc = Some(hc); a.page.height = 160.0;
    a.page_bridge = Some(bridge); a.page_web = Some(w.clone());
    w
}

/// Show page `sha` in the shell, checked first by the pinned reader (its verdict is kept beside the page). None when
/// the page's web content died: then the card shows the words alone.
fn page_show(a: &mut App, sha: &str, asked: &str, answer: &str) -> Option<Retained<NSView>> {
    if a.page.crashed { return None; }
    let home = creature_home();
    let look = match &a.page.look { Some((s, v)) if s == sha => v.clone(), _ => { let v = openrappter::ui_page::look(&home, sha); a.page.look = Some((sha.to_string(), v.clone())); v } };
    let net: Vec<String> = look["network"].as_array().map(|n| n.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    let peers = look["peers"].as_bool().unwrap_or(false);
    let allowed = look["form"] == "app" && (!net.is_empty() || peers) && openrappter::ui_page::granted(&home, look["page_hash"].as_str().unwrap_or(""), &net, peers);
    let web = page_web(a);
    let key = format!("{sha}/{allowed}/{}", openrappter::premium::sha256_hex(format!("{asked}\u{0}{answer}").as_bytes()));
    if a.page.key != key {
        a.page.key = key; a.page.sha = sha.to_string();
        if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: showing {sha} as {} (allowed: {allowed}){}", look["form"].as_str().unwrap_or("?"), look["why"].as_str().map(|w| format!(", why: {w}")).unwrap_or_default()); }
        let html = openrappter::ui_page::shell(&look, asked, answer, allowed);
        unsafe { let _ = web.loadHTMLString_baseURL(&NSString::from_str(&html), None); }
    }
    Some(unsafe { Retained::cast_unchecked(web) })
}

fn page_js(a: &App, js: &str) { if let Some(w) = &a.page_web { unsafe { w.evaluateJavaScript_completionHandler(&NSString::from_str(js), None) } } }
/// To the card (None) or to the page window for `to`.
fn js_to(a: &App, to: Option<&str>, js: &str) {
    match to {
        None => page_js(a, js),
        Some(k) => if let Some(p) = a.wins.iter().find(|p| p.key == k) { unsafe { p.web.evaluateJavaScript_completionHandler(&NSString::from_str(js), None) } },
    }
}

/// The card's web content, let go after the card has been hidden this long (OPENRAPPTER_RELEASE_AFTER seconds for
/// proofs): nothing of WebKit stays in memory while the card is away. The next card makes it again.
fn release_after() -> Duration { Duration::from_secs(std::env::var("OPENRAPPTER_RELEASE_AFTER").ok().and_then(|s| s.parse().ok()).unwrap_or(90)) }

/// The web content process behind the card's web view, for proofs (WebKit's own number for it).
fn web_pid(w: &objc2_web_kit::WKWebView) -> i32 { unsafe { msg_send![w, _webProcessIdentifier] } }

fn release_web(a: &mut App) {
    let Some(w) = a.page_web.take() else { return };
    let pid = web_pid(&w);
    w.removeFromSuperview();
    unsafe { w.configuration().userContentController().removeScriptMessageHandlerForName(&NSString::from_str("rappter")); }
    a.page_bridge = None;
    a.page = PageState { crashed: a.page.crashed, ..Default::default() };
    // The hidden card holds the old views: give it an empty one so nothing keeps the web view alive.
    a.panel.setContentView(Some(&NSView::new(mtm()))); a.shown.clear();
    if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: web view let go (web content {pid})"); }
}

/// Every tick: hand finished answers to the shell, and open the card for a page the person asked to see.
/// Development recording, only while the owner keeps ~/.openrappter/dev-record: the card recorder stays on and
/// keeps the last hour; once a minute it is written to ~/.openrappter/dev/last-hour.html (replace, never grows).
/// "Save recording" still saves to Downloads; the rolling recorder starts again on the next tick.
fn dev_rec_tick() {
    static LAST: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);
    let home = std::path::PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".openrappter");
    if !home.join("dev-record").exists() { return; }
    if !openrappter::trace::on() { openrappter::trace::start_rolling(3600.0); }
    let mut last = LAST.lock().unwrap();
    if last.map(|t| t.elapsed() >= Duration::from_secs(60)).unwrap_or(true) {
        *last = Some(Instant::now());
        openrappter::trace::snapshot(&home.join("dev/last-hour.html"));
    }
}

fn page_tick(a: &mut App) {
    chat_tick(a);
    if a.panel.isVisible() { a.page.hidden_since = None; }
    else if a.page_web.is_some() {
        let since = *a.page.hidden_since.get_or_insert_with(Instant::now);
        if since.elapsed() > release_after() { release_web(a); }
    }
    if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() {
        static TOLD: std::sync::Mutex<i32> = std::sync::Mutex::new(0);
        if let Some(w) = &a.page_web { let pid = web_pid(w); let mut t = TOLD.lock().unwrap(); if pid > 0 && *t != pid { *t = pid; println!("page: web content {pid}"); } }
    }
    // Proof only: `OPENRAPPTER_CARD_DO=<js>` runs once in the card (the tray's face), 2 s after it first shows.
    if let Ok(js) = std::env::var("OPENRAPPTER_CARD_DO") {
        static SHOWN: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);
        static DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if a.panel.isVisible() && a.page_web.is_some() {
            let at = *SHOWN.lock().unwrap().get_or_insert_with(Instant::now);
            if at.elapsed() > Duration::from_secs(2) && !DONE.swap(true, std::sync::atomic::Ordering::SeqCst) { page_js(a, &js); }
        }
    }
    // Proof only: `OPENRAPPTER_PAGE_DISMISS=1` closes each card that showed by itself, 1.5 s after it shows, without a
    // look (the same close a click elsewhere does), and says what waits once cards are quiet.
    if std::env::var("OPENRAPPTER_PAGE_DISMISS").is_ok() {
        static SEEN: std::sync::Mutex<Option<(String, Instant)>> = std::sync::Mutex::new(None);
        static TOLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        let mut seen = SEEN.lock().unwrap();
        if a.unasked && a.panel.isVisible() && !a.page.key.is_empty() {
            let since = match &*seen { Some((k, t)) if *k == a.page.key => *t, _ => { *seen = Some((a.page.key.clone(), Instant::now())); Instant::now() } };
            if since.elapsed() > Duration::from_millis(1500) { println!("dismissed a card without a look"); *seen = None; a.ais = None; close(a); }
        } else if a.quiet.quiet && !TOLD.swap(true, std::sync::atomic::Ordering::SeqCst) {
            let w = openrappter::ui_page::waiting(&creature_home());
            println!("quiet: {w} waiting; card showing: {}; icon: {:?}", a.panel.isVisible(), a.shown_title);
        }
    }
    // Proof only: `OPENRAPPTER_PAGE_ASK="<words>"` asks once, the way a page's ask does: the card shows the answer,
    // and the keyboard and pointer stay where the person is (unlike OPENRAPPTER_TYPE, which opens the typing box).
    if let (Ok(q), true) = (std::env::var("OPENRAPPTER_PAGE_ASK"), a.started.elapsed() > Duration::from_secs(2)) {
        static ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        let v = a.creature.view();
        if v.posture == Posture::Idle && v.need.is_none() && !ASKED.swap(true, std::sync::atomic::Ordering::SeqCst) {
            println!("asked quietly: {q}");
            a.ais = None; a.asked = q.clone(); a.open = true; a.creature.send(CreatureEvent::Submit(TalkMode::Ask, q)); refresh(a, false);
        }
    }
    // Proof only: `OPENRAPPTER_CARD_TYPE="<words>"` types into the card's field and presses Return there, once the
    // card has drawn, with no keyboard taken (the words go in by script, as a person's typing would arrive).
    if let (Ok(words), true) = (std::env::var("OPENRAPPTER_CARD_TYPE"), a.page.height != 160.0 && !a.page.key.is_empty() && a.panel.isVisible()
        && a.page.field) {
        static TYPED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if !TYPED.swap(true, std::sync::atomic::Ordering::SeqCst) {
            println!("card: typing {words}");
            page_js(a, &format!("(function(){{var f=document.querySelector('input.field:not([disabled])');if(f){{f.value={};f.dispatchEvent(new KeyboardEvent('keydown',{{key:'Enter',bubbles:true}}));}}}})()", serde_json::json!(words)));
        }
    }
    // Proof only: `OPENRAPPTER_PAGE_PRESS="<button>"` presses that button in the shell once the page has drawn, the
    // way a person's click would (pressed again after a reload, e.g. after Allow, when the button is there again).
    if let (Ok(label), true) = (std::env::var("OPENRAPPTER_PAGE_PRESS"), a.page.height != 160.0 && !a.page.key.is_empty()) {
        static PRESSED: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
        let mut done = PRESSED.lock().unwrap();
        if *done != a.page.key {
            *done = a.page.key.clone();
            println!("page: pressing {label}");
            page_js(a, &format!("(function(){{var b=Array.prototype.find.call(document.querySelectorAll('button'),function(x){{return x.textContent=={}}});if(b)b.click();}})()", serde_json::json!(label)));
        }
    }
    // Proof only: `OPENRAPPTER_OPEN_PAST=<words>` opens Earlier asks and the newest ask with those words (or the
    // newest ask, for 1), once.
    if let (Ok(want), true) = (std::env::var("OPENRAPPTER_OPEN_PAST"), a.started.elapsed() > Duration::from_secs(2)) {
        static DONE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
        match DONE.load(std::sync::atomic::Ordering::Relaxed) {
            0 => { DONE.store(1, std::sync::atomic::Ordering::Relaxed);
                show_sheet_with(a, || Sheet::Past(PastView { turns: openrappter::past::read(&creature_home().join("chats"), 30), page: 0, tests: false, open: None, today: openrappter::driver::stamp_for_tests().0 }), false); }
            1 => if let Some(mut p) = past_now(a) { if let Some(newest) = p.turns.iter().rposition(|t| want == "1" || t.asked == want) {
                DONE.store(2, std::sync::atomic::Ordering::Relaxed); println!("opened past ask: {}", p.turns[newest].asked);
                p.open = Some(newest);
                if let Some(slot) = a.ais.as_ref() { if let Ok(mut g) = slot.lock() { *g = Some(Sheet::Past(p)); } }
                refresh(a, false);
            } },
            _ => {}
        }
    }
    let ready: Vec<(Option<String>, String)> = PAGE_JS.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default();
    for (to, js) in ready { js_to(a, to.as_deref(), &js); }
    a.closing.clear();
    if a.ais.is_none() && a.creature.view().need.is_none() && !a.quiet.quiet {
        if let Some((sha, title)) = openrappter::ui_page::next_shown(&creature_home()) {
            a.page.crashed = false;
            // A newer copy of a file that has a window: the window shows it too.
            let key = openrappter::page_window::key_for(&sha, Some(&title));
            if a.pops.refreshed(&key, &sha) { win_load(a, &key); }
            let t = if title.trim().is_empty() { "A page".to_string() } else { title };
            openrappter::spoke_first::note(&creature_home(), &t, false);
            show_sheet_with(a, move || Sheet::Page(sha, t), false);   // sent from elsewhere: never take the keyboard
            a.unasked = true;
        }
    }
}

/// Ask the mind for a page, off the main thread, through the same /chat as every ask. At most two at a time.
fn page_chat(a: &App, to: Option<&str>, id: String, words: String) {
    use std::sync::atomic::Ordering;
    if PAGE_ASKING.fetch_add(1, Ordering::SeqCst) >= 2 {
        PAGE_ASKING.fetch_sub(1, Ordering::SeqCst);
        js_to(a, to, &openrappter::ui_page::reply_script(&id, false, "Busy: two questions are already out. Try again in a moment."));
        return;
    }
    let mind = a.mind.clone();
    let to = to.map(String::from);
    std::thread::spawn(move || {
        use openrappter::driver::MindLink;
        let (ok, text) = match mind.chat(&words, None, &[]) { Ok(r) => (true, r.text), Err(e) => (false, format!("The mind did not answer ({e:?}).")) };
        if let Ok(mut q) = PAGE_JS.lock() { q.push((to, openrappter::ui_page::reply_script(&id, ok, &text))); }
        PAGE_ASKING.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    });
}

/// One message from the shell (never from the page: PageBridge drops those). `to`: it came from the page window for
/// that page (None: the card). A window holds only its page, so only the page's own messages count from there.
fn page_msg(a: &mut App, raw: &str, to: Option<&str>) {
    use openrappter::ui_page::Msg;
    let Some(m) = openrappter::ui_page::parse(raw) else { return };
    if openrappter::trace::on() && !matches!(m, Msg::Size(_)) {
        let v: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
        openrappter::trace::note(if to.is_some() { "window" } else { "shell" }, v);
    }
    if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() && !matches!(m, Msg::Size(_)) { println!("page{}: {m:?}", if to.is_some() { " window" } else { "" }); }
    // The page these messages are about, and its check: the window's own, or the card's.
    let (sha, look) = match to {
        Some(k) => match a.wins.iter().find(|p| p.key == k) { Some(p) => (p.sha.clone(), Some(p.look.clone())), None => return },
        None => (a.page.sha.clone(), a.page.look.as_ref().filter(|(s, _)| *s == a.page.sha).map(|(_, v)| v.clone())),
    };
    if to.is_some() && matches!(m, Msg::Size(_) | Msg::Press(_) | Msg::Choose { .. } | Msg::Type { .. } | Msg::Draft(_) | Msg::Close | Msg::PopOut) { return; }
    match m {
        Msg::PopOut => pop_out(a),
        Msg::Trace => {}
        Msg::Size(h) => {
            if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: shell is {h} tall"); }
            // Beside the past-asks view the two share the screen, so the card never runs off it.
            let beside = if past_now(a).is_some() { a.frame.height } else { 0.0 };
            let h = h.min((page_max() - beside).max(200.0));
            if (h - a.page.height).abs() >= 1.0 {
                a.page.height = h;
                if let Some(c) = &a.page.hc { c.setConstant(h); }
                a.shown.clear(); refresh(a, false);
                if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: height {h}"); tell_where(a); }
            }
        }
        // Asked by a page: shown in the card, but the keyboard and pointer stay where the person is.
        Msg::Ask(t) if to.is_none() && is_ask_home(&sha) && app_do(a, &t) => { println!("asked by the Ask home: {t}"); acted(a); }
        Msg::Ask(t) => { println!("asked by a page: {t}"); a.ais = None; a.asked = t.clone(); a.open = true; a.creature.send(CreatureEvent::Submit(TalkMode::Ask, t)); refresh(a, false); }
        Msg::Tool { id, name, args } => match openrappter::ui_page::tool_words(&name, &args) {
            Some(w) => page_chat(a, to, id, w),
            None => js_to(a, to, &openrappter::ui_page::reply_script(&id, false, "That is not a tool name.")),
        },
        Msg::Chat { id, message } => page_chat(a, to, id, message),
        // Web pages only: a page never gets a file on this computer shown or opened.
        Msg::Link(u) => { if u.starts_with("https://") && !u.chars().any(char::is_whitespace) { open_url(&u); } }
        Msg::Allow => {
            if let Some(v) = &look {
                let net: Vec<String> = v["network"].as_array().map(|n| n.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
                let ok = openrappter::ui_page::grant(&creature_home(), v["page_hash"].as_str().unwrap_or(""), &net, v["peers"].as_bool().unwrap_or(false));
                super::log_line(&format!("the person allowed {} for a page", net.join(", ")));
                if ok { match to { Some(k) => win_load(a, k), None => { a.page.key.clear(); a.shown.clear(); refresh(a, false); } } }
            }
        }
        Msg::Reveal => { if let Some(p) = openrappter::ui_page::page_path(&creature_home(), &sha).filter(|p| p.exists()) { if openrappter::no_ui::allow_or_say(&format!("shown {} in the Finder", p.display())) { let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(&p).spawn(); } } }
        Msg::Add => {
            // Only what the shell showed after the check: the kept file, whose name is the fingerprint of its bytes.
            // cartridge::add checks those bytes again and adds only if they are still exactly these (SPEC section 5).
            let shown = look.as_ref().map(openrappter::ui_page::installable).unwrap_or_default();
            let path = openrappter::ui_page::page_path(&creature_home(), &sha).filter(|p| p.exists());
            match (shown.is_empty(), path) {
                (false, Some(p)) => {
                    super::log_line(&format!("the person said yes to adding {} from a page", shown.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join(", ")));
                    let home = creature_home();
                    let to = to.map(String::from);
                    std::thread::spawn(move || {
                        let r = openrappter::cartridge::add(&home, &p, "the page in the card", Some(&sha));
                        if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: add said: {:?}", r); }
                        let js = match r { Ok(lines) => openrappter::ui_page::added_script(true, &lines), Err(e) => openrappter::ui_page::added_script(false, &[e]) };
                        if let Ok(mut q) = PAGE_JS.lock() { q.push((to, js)); }
                    });
                }
                _ => js_to(a, to, &openrappter::ui_page::added_script(false, &["There is nothing here to add.".to_string()])),
            }
        }
        Msg::Workspace { id, op, msg } => {
            let key = look.as_ref().and_then(|v| openrappter::ui_page::workspace_key(v, &sha));
            let r = match key { Some(k) => openrappter::ui_page::workspace(&creature_home(), &k, &op, &msg), None => serde_json::json!({"error": "no_workspace"}) };
            if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page: workspace {op} -> {r}"); }
            js_to(a, to, &openrappter::ui_page::workspace_script(&id, &r));
        }
        // Only an option the card already offers; the note rides along in the answer ("Approve: 1,3").
        Msg::Choose { label, note } => {
            engaged(a);
            if let Some(n) = on_screen(a) { if let Some(o) = n.opts.iter().find(|o| o.label == label) {
                let mut o = o.clone();
                if !note.trim().is_empty() { o.label = format!("{}: {}", o.label, note.trim()); }
                println!("chose: {} on {}", o.label, n.id);
                a.creature.send(CreatureEvent::Answer(n.clone(), o));
            } }
        }
        Msg::Press(tag) => {
            engaged(a);
            if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("card: pressed {tag}"); }
            if tag == EXPORT { if let Ok(mut l) = DEFERRED.lock() { l.push(tag); } } else { press(a, tag); }
        }
        Msg::Type { tag, text } => {
            engaged(a);
            if tag == ASK { println!("typed: {text}"); submit_text(a, text); } else if tag == STEER { send_steer(a, &text); }
        }
        Msg::Draft(t) => a.draft = t,
        Msg::Close => close(a),
        Msg::Error(m) => { if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("page said: {m}"); } super::log_line(&format!("a page's shell said: {m}")); }
    }
}

impl Face {
    fn new(mtm: MainThreadMarker) -> Retained<Self> { let this = Self::alloc(mtm).set_ivars(()); unsafe { msg_send![super(this), init] } }
}

fn with_app(f: impl FnOnce(&mut App)) { APP.with(|c| if let Ok(mut g) = c.try_borrow_mut() { if let Some(a) = g.as_mut() { f(a) } }); }
type Doing = Box<dyn FnOnce(&mut App)>;
thread_local! { static WAITING: RefCell<Vec<Doing>> = const { RefCell::new(Vec::new()) }; }
/// What a person does (a click, a line in the menu, a word in the chat) is never dropped: when the app is busy at
/// that moment, it is done on the next tick.
fn by_person(f: impl FnOnce(&mut App) + 'static) {
    if APP.with(|c| c.try_borrow_mut().is_ok()) { with_app(f); return; }
    super::log_line("busy at a click: doing it in a moment");
    WAITING.with(|w| w.borrow_mut().push(Box::new(f)));
}
fn do_waiting() {
    if APP.with(|c| c.try_borrow_mut().is_err()) { return; }
    for f in WAITING.with(|w| std::mem::take(&mut *w.borrow_mut())) { with_app(f); }
}
fn mtm() -> MainThreadMarker { MainThreadMarker::new().expect("the face runs on the main thread") }

/// The icon is the creature: the dino of the old OpenRappterBar as the bar's title (14 pt, no image), one set of
/// frames per look (driver::Look), little life when nothing is going on, and a poke reaction to a click.
fn set_icon(a: &mut App) {
    let v = a.creature.view();
    let proud = matches!(v.mood, Some((openrappter::creature::Mood::Proud, _)));
    if proud { a.proud_since.get_or_insert_with(Instant::now); } else { a.proud_since = None; }
    let fresh = a.proud_since.map(|t| t.elapsed().as_millis() < PROUD_FOR_MS).unwrap_or(false);
    let answer_open = a.open && v.need.is_none() && !a.asked.is_empty() && v.posture != openrappter::creature::Posture::Thinking;
    let l = look(&v, fresh, answer_open);
    if l != Look::Asleep || a.open { a.idle_since = Instant::now(); }
    let still = objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion();
    let life = openrappter::driver::little_life(a.idle_since.elapsed().as_millis(), a.seed);
    let t = title(l, a.started.elapsed().as_millis(), life, (a.pokes, a.poked_at.map(|p| p.elapsed().as_millis())), still);
    // How much waits (cards, pages and finished chat items), for the tooltip.
    let waiting = openrappter::ui_page::waiting(&creature_home()) + a.chat_badge + usize::from(v.need.as_ref().map(|n| !a.open || a.steady.shown_need.as_deref() != Some(n.id.as_str())).unwrap_or(false));
    if a.steady.health_at.map(|t| t.elapsed() > Duration::from_secs(5)).unwrap_or(true) {
        a.steady.health = openrappter::steady::health(&creature_home(), Duration::from_secs(6 * 3600));
        a.steady.health_at = Some(Instant::now());
    }
    // Owner, 2026-12-23: the bar shows just the dino. What waits, is held or is broken is in its tooltip and its box.
    if a.shown_title == t { return; }
    a.shown_title = t.clone();
    let said = match &v.mood { Some((_, w)) if !w.is_empty() && matches!(l, Look::Busy | Look::Proud) => w.clone(), _ => format!("{}: {}", openrappter::brand::NAME, l.word()) };
    let said = if a.steady.held > 0 { format!("{} new behind this card. They show after you act on it.", a.steady.held) } else if waiting > 0 { format!("{waiting} waiting for you. Click to see.") } else { said };
    let said = match &a.steady.health { Some(h) if !h.ok => format!("Not ready: {}. {said}", h.failed.join("; ")), _ => said };
    if let Some(b) = Some(a.dino.clone()) {
        b.setImage(None);
        b.setFont(Some(&NSFont::systemFontOfSize(14.0)));
        b.setTitle(&NSString::from_str(&t));
        b.setAlphaValue(if l == Look::Asleep { 0.7 } else { 1.0 });   // asleep is dim
        b.setToolTip(Some(&NSString::from_str(&said)));
    }
    // Proof: `OPENRAPPTER_MOOD_SHOTS=<folder>` saves the icon itself, drawn from the live menu-bar button (not the
    // screen, so nothing else on the screen is ever in the picture), once per look, and once for little life.
    if let Some(dir) = std::env::var("OPENRAPPTER_MOOD_SHOTS").ok().filter(|s| !s.is_empty()) {
        let name = if l == Look::Asleep && life.is_some() && !still { "little life" } else if a.poked_at.map(|p| p.elapsed().as_millis() < 1_500).unwrap_or(false) { "poke" } else { l.word() };
        if a.shot.insert(name) {
            let Some(b) = Some(a.dino.clone()) else { return };
            b.display();
            let bounds = b.bounds();
            if let Some(rep) = b.bitmapImageRepForCachingDisplayInRect(bounds) {
                b.cacheDisplayInRect_toBitmapImageRep(bounds, &rep);
                let props = objc2_foundation::NSDictionary::new();
                if let Some(png) = unsafe { rep.representationUsingType_properties(objc2_app_kit::NSBitmapImageFileType::PNG, &props) } {
                    let file = format!("{dir}/mood-{}.png", name.replace(' ', "-"));
                    let _ = std::fs::write(&file, png.to_vec());
                    println!("mood shot: {file} ({t})");
                }
            }
        }
    }
}

fn view_of<T: objc2::Message>(v: Retained<T>) -> Retained<NSView> { unsafe { Retained::cast_unchecked(v) } }   // every part is an NSView
fn label(text: &str, size: f64, bold: bool, lines: isize) -> Retained<NSView> {
    let t = NSTextField::wrappingLabelWithString(&NSString::from_str(text), mtm());
    let font = if bold { NSFont::boldSystemFontOfSize(size) } else { NSFont::systemFontOfSize(size) }; t.setFont(Some(&font));
    t.setPreferredMaxLayoutWidth(WIDTH);
    t.setMaximumNumberOfLines(lines);
    t.setSelectable(true);
    view_of(t)
}
fn button(a: &App, title: &str, tag: isize, first: bool) -> Retained<NSView> {
    let b = unsafe { NSButton::buttonWithTitle_target_action(&NSString::from_str(title), Some(&a.face), Some(sel!(pressed:)), mtm()) };
    b.setTag(tag);
    // The one primary choice draws its own blue fill and white words, so it reads as primary even though the card is
    // never the active window. No Return key: a card never takes the keyboard.
    if first {
        b.setBordered(false);
        b.setWantsLayer(true);
        let words = unsafe { objc2_foundation::NSAttributedString::new_with_attributes(&NSString::from_str(title), &*{
            objc2_foundation::NSDictionary::from_slices(&[objc2_app_kit::NSForegroundColorAttributeName, objc2_app_kit::NSFontAttributeName],
                &[&*Retained::into_super(NSColor::whiteColor()) as &AnyObject, &*Retained::into_super(NSFont::systemFontOfSize_weight(13.0, objc2_app_kit::NSFontWeightSemibold)) as &AnyObject])
        }) };
        b.setAttributedTitle(&words);
        unsafe {
            let layer: *mut AnyObject = msg_send![&*b, layer];
            if !layer.is_null() {
                let fill: *const std::ffi::c_void = msg_send![&*NSColor::systemBlueColor(), CGColor];
                let _: () = msg_send![layer, setBackgroundColor: fill];
                let _: () = msg_send![layer, setCornerRadius: 6.0f64];
            }
        }
        b.heightAnchor().constraintEqualToConstant(28.0).setActive(true);
    }
    view_of(b)
}

/// Draw what the creature wants seen: a card that needs an answer, or (after a click on the icon) the box with the
/// creature's line or answer under it. Called on a short timer, like the Windows face.
/// A label, on the native card and as a part of the HTML one.
fn put_label(parts: &mut Vec<Retained<NSView>>, spec: &mut Vec<serde_json::Value>, text: &str, size: f64, bold: bool, lines: isize) {
    parts.push(label(text, size, bold, lines));
    spec.push(serde_json::json!({"kind": "label", "text": text, "size": size, "bold": bold, "lines": lines}));
}
/// A button, on the native card and as a part of the HTML one (the same tag either way).
fn put_button(a: &App, parts: &mut Vec<Retained<NSView>>, spec: &mut Vec<serde_json::Value>, title: &str, tag: isize, first: bool) {
    parts.push(button(a, title, tag, first));
    spec.push(serde_json::json!({"kind": "button", "text": title, "tag": tag, "primary": first}));
}
/// The card is HTML, unless its web view stopped (then the native card, as before) or a run asks for the native one.
fn card_html(a: &App) -> bool { !a.page.crashed && std::env::var("OPENRAPPTER_NATIVE_CARD").is_err() }

/// A page as a part of the card: checked by the pinned reader first (its verdict kept beside it).
fn page_spec(a: &mut App, sha: &str, asked: &str, answer: &str) -> serde_json::Value {
    let home = creature_home();
    let look = match &a.page.look { Some((s, v)) if s == sha => v.clone(), _ => { let v = openrappter::ui_page::look(&home, sha); a.page.look = Some((sha.to_string(), v.clone())); v } };
    let net: Vec<String> = look["network"].as_array().map(|n| n.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default();
    let peers = look["peers"].as_bool().unwrap_or(false);
    let allowed = look["form"] == "app" && (!net.is_empty() || peers) && openrappter::ui_page::granted(&home, look["page_hash"].as_str().unwrap_or(""), &net, peers);
    if a.page.told != format!("{sha}/{allowed}") && std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { a.page.told = format!("{sha}/{allowed}"); println!("page: showing {sha} as {} (allowed: {allowed}){}", look["form"].as_str().unwrap_or("?"), look["why"].as_str().map(|w| format!(", why: {w}")).unwrap_or_default()); }
    a.page.sha = sha.to_string();
    part_for(&home, sha, &look, asked, answer, allowed)
}

/// A checked page as a part: with what it kept last time (its localStorage), so it opens as it was left.
fn part_for(home: &std::path::Path, sha: &str, look: &serde_json::Value, asked: &str, answer: &str, allowed: bool) -> serde_json::Value {
    let mut part = openrappter::ui_page::page_part(look, asked, answer, allowed);
    // What the page kept with localStorage last time (its own files), so it opens as it was left.
    if let Some(k) = openrappter::ui_page::workspace_key(look, sha) {
        if let Some(c) = openrappter::ui_page::workspace(home, &k, "read", &serde_json::json!({"name": "localStorage.json"}))["content"].as_str() { part["storage"] = serde_json::json!(c); }
    }
    part
}

/// The whole card in its web view: loaded only when it changed; the typing field gets the keyboard on `focus`, or when
/// it had it (`in_box`) and is loaded again.
fn card_show(a: &mut App, spec: &[serde_json::Value], focus: bool, in_box: bool) -> Retained<NSView> {
    let web = page_web(a);
    let key = openrappter::ui_page::card_key(spec);
    if a.page.key != key {
        a.page.key = key;
        a.page.field = spec.iter().any(|p| p["kind"] == "input" && p["enabled"] != serde_json::json!(false));
        if !spec.iter().any(|p| p["kind"] == "page") { a.page.sha.clear(); }
        unsafe { let _ = web.loadHTMLString_baseURL(&NSString::from_str(&openrappter::ui_page::card(spec, focus || in_box)), None); }
    } else if focus { page_js(a, "window.rappter && window.rappter.focusInput && window.rappter.focusInput();"); }
    unsafe { Retained::cast_unchecked(web) }
}

/// Another card waits behind the one on screen: counted once, and the icon says so.
fn held_back(a: &mut App, next: &Option<String>) {
    if next.is_none() { return; }   // The card on screen is over and stays until they act: nothing waits behind it.
    let held_key = format!("{next:?}");
    if a.steady.held_key == held_key { return; }
    a.steady.held_key = held_key; a.steady.held += 1;
    openrappter::trace::note("held", serde_json::json!({"shown": a.steady.shown_need, "next": next, "held": a.steady.held}));
    println!("held: {:?} waits behind {:?} ({} held)", next, a.steady.shown_need, a.steady.held);
    a.shown_title.clear(); set_icon(a);
}

/// Draw the same card again after a press that changes only how it looks (Pin, Record, Details): no other one comes for it.
fn redraw(a: &mut App) { a.shown.clear(); let none = a.steady.card.is_none(); refresh(a, none); }

fn refresh(a: &mut App, focus: bool) {
    set_icon(a);
    let mut v = a.creature.view();
    let behind = v.need.as_ref().map(|n| n.id.clone());
    let kept = openrappter::steady::keep(&mut v, a.steady.card.as_ref(), a.panel.isVisible() && !focus);
    if kept == openrappter::steady::Kept::Stays { held_back(a, &behind); }
    let words = a.input.as_ref().filter(|t| t.window().is_some()).map_or_else(|| a.draft.clone(), |t| t.stringValue().to_string());
    let writing = a.steady.writing.keeps_out(&words, v.need.as_ref(), Instant::now());
    if behind.is_none() && a.steady.held > 0 { a.steady.held = 0; a.steady.held_key.clear(); a.shown_title.clear(); }   // It is over.
    let ais_now: Option<Option<Sheet>> = a.ais.as_ref().map(|s| s.lock().map(|g| g.clone()).unwrap_or(None));
    let key = format!("{:?}|{}|{:?}|{:?}|{}|{}|{}|{:?}", ais_now.as_ref().map(|o| o.as_ref().map(Sheet::key)), a.details, a.perm, v.need.as_ref().map(|n| &n.id), v.line, a.open, v.accepts_input, v.posture);
    if key == a.shown && !focus { return; }
    // U1: a different card never replaces the one the person is looking at by itself; it waits for their next act.
    let next = v.need.as_ref().map(|n| n.id.clone());
    let acted = a.steady.acted.map(|t| t.elapsed() < openrappter::steady::ACTED_GRACE).unwrap_or(false);
    if openrappter::steady::hold(a.panel.isVisible(), focus || kept == openrappter::steady::Kept::GoesOn, acted, a.pinned, a.steady.shown_need.as_deref(), next.as_deref()) {
        held_back(a, &next);
        return;
    }
    // Nor does a card take the place of the box while they write in it.
    if writing && !focus && a.panel.isVisible() && a.input.is_some() && a.steady.can_write && a.steady.card.is_none() && a.perm.is_none() { held_back(a, &next); return; }
    if a.steady.held > 0 && a.steady.held_key == format!("{next:?}") { a.steady.held = 0; a.steady.held_key.clear(); a.shown_title.clear(); }   // It comes now.
    let card = v.need.clone().filter(|_| a.perm.is_none());   // A permission is drawn over it.
    if a.steady.card.as_ref().map(|c| &c.id) != card.as_ref().map(|c| &c.id) || !a.panel.isVisible() { a.steady.came = Some(Instant::now()); }
    a.steady.shown_need = next; a.steady.card = card;
    // What they are typing: in the box itself while that is on the screen, else what the drawn card told of each letter.
    let seen = a.input.as_ref().filter(|t| t.window().is_some()).map(|t| t.stringValue().to_string());
    if let Some(t) = seen { a.draft = t; }
    let keep = a.draft.clone();
    // A redraw takes the keyboard from the view that has it, and the next letters would go nowhere: it gets it back below.
    let typing_in = Some(()).filter(|_| a.panel.isVisible() && a.panel.isKeyWindow()).and_then(|_| a.panel.firstResponder())
        .and_then(|r| [a.page_web.clone(), a.web.clone()].into_iter().flatten().find(|w| std::ptr::eq(Retained::as_ptr(w).cast::<u8>(), Retained::as_ptr(&r).cast::<u8>())));
    // A card that is loaded again has its cursor in the box, unless they may have been typing in a page inside it.
    let in_box = a.input.is_some() && (a.page.sha.is_empty() || !a.draft.is_empty())
        && typing_in.as_ref().zip(a.page_web.as_ref()).is_some_and(|(t, w)| Retained::as_ptr(t) == Retained::as_ptr(w));
    a.shown = key; a.input = None; a.steer_field = None; a.steady.can_write = v.accepts_input;
    // A suggestion never pops open by itself: it is there when the person opens the box.
    if a.perm.is_none() && v.need.as_ref().map(|n| n.waits_for_click()).unwrap_or(true) && !a.open { a.panel.orderOut(None); return; }
    // The opening is on the screen: one thing at a time.
    if !a.open && opening::busy(a) { a.panel.orderOut(None); return; }
    // Quiet (quiet.rs): nothing shows by itself; it waits for a click on the creature.
    // But what they asked to be reminded of shows at its time.
    let reminds = v.need.as_ref().is_some_and(|n| n.reminds());
    if a.quiet.quiet && !a.open && !reminds { a.panel.orderOut(None); return; }
    // One place to look: while the person is in the window, the card that asks waits there.
    if a.perm.is_none() && !a.open && CHAT_FRONT.load(std::sync::atomic::Ordering::SeqCst) { a.panel.orderOut(None); return; }
    if !a.open && !a.panel.isVisible() { a.unasked = true; }
    let mut parts: Vec<Retained<NSView>> = vec![];
    // The same card as parts the shell draws (ui/shell.html): the card is HTML unless its web view stopped.
    let mut spec: Vec<serde_json::Value> = vec![];
    let mut embeds: Vec<Retained<NSView>> = vec![];
    let html = card_html(a);
    if let (Some(list), None, None) = (&ais_now, a.perm, &v.need) {
        // Your AIs: one line per kind, the where behind Details. Tidy: what could be switched off, and why.
        match list {
            None => put_label(&mut parts, &mut spec, "Looking at this computer\u{2026}", 15.0, true, 2),
            Some(Sheet::Ais(found, plugs)) => {
                put_label(&mut parts, &mut spec, &openrappter::find::headline(found.len()), 15.0, true, 2);
                for l in openrappter::find::summary(found, plugs) { put_label(&mut parts, &mut spec, &l, 13.0, false, 2); }
                for l in DOING.lock().map(|l| l.clone()).unwrap_or_default() { put_label(&mut parts, &mut spec, &l, 13.0, false, 2); }
                let accounts = ACCOUNTS.lock().map(|l| l.clone()).unwrap_or_default();
                if let Some(l) = accounts.first() { put_label(&mut parts, &mut spec, l, 13.0, false, 2); }
                if a.details { for l in accounts.iter().skip(1) { put_label(&mut parts, &mut spec, l, 11.0, false, 2); } }
                if a.details { for f in found { put_label(&mut parts, &mut spec, &openrappter::find::line(f), 11.0, false, 3); } }
                put_button(a, &mut parts, &mut spec, "Done", DONE, true);
                put_button(a, &mut parts, &mut spec, if a.details { "Hide details" } else { "Details" }, DETAILS, false);
            }
            Some(Sheet::Tidy(items)) => {
                put_label(&mut parts, &mut spec, &openrappter::tidy::headline(items.len()), 15.0, true, 2);
                // One checkbox per thing, named in plain words; only temporary-folder leftovers start ticked.
                for (n, i) in items.iter().enumerate() {
                    let c = unsafe { NSButton::checkboxWithTitle_target_action(&NSString::from_str(&i.what), Some(&a.face), Some(sel!(pressed:)), mtm()) };
                    c.setTag(TICK + n as isize);
                    c.setState(if i.ticked { 1 } else { 0 });
                    parts.push(view_of(c));
                    spec.push(serde_json::json!({"kind": "check", "text": i.what, "tag": TICK + n as isize, "on": i.ticked}));
                    put_label(&mut parts, &mut spec, &i.why, 11.0, false, 3);
                }
                if items.is_empty() { put_button(a, &mut parts, &mut spec, "Done", DONE, true); }
                else {
                    let n = items.iter().filter(|i| i.ticked).count();
                    let t = match n { 0 => "Tick what to switch off".to_string(), 1 => "Switch off the ticked one".into(), n => format!("Switch off the {n} ticked") };
                    put_button(a, &mut parts, &mut spec, &t, SWITCH_OFF, true); put_button(a, &mut parts, &mut spec, "Not now", DONE, false);
                }
            }
            Some(Sheet::Record(text)) => {
                put_label(&mut parts, &mut spec, "The Record: the last 24 hours", 15.0, true, 2);
                put_label(&mut parts, &mut spec, text, 11.0, false, 30);
                put_button(a, &mut parts, &mut spec, "Done", DONE, true);
                put_button(a, &mut parts, &mut spec, "Export\u{2026}", EXPORT, false);
            }
            Some(Sheet::Past(pv)) => {
                // Past asks are drawn by the frame: the history page (ui/history.html, or the person's own copy) and
                // its data from past.rs. Done stays a real button so the card always closes, whatever the page does.
                let d = openrappter::past::data(&pv.turns, pv.page, pv.tests, pv.open, &pv.today);
                { let fv = frame_show(a, "history", d); embeds.push(fv.clone()); parts.push(fv); }
                // The opened ask's page, when one came with it.
                if let Some(t) = pv.open.and_then(|i| pv.turns.get(i)) {
                    if let Some(sha) = openrappter::ui_page::for_answer(&creature_home(), &t.said) {
                        if html { spec.push(page_spec(a, &sha, &t.asked, &t.said)); } else if let Some(p) = page_show(a, &sha, &t.asked, &t.said) { parts.push(p); }
                    }
                }
                put_button(a, &mut parts, &mut spec, "Done", DONE, false);
            }
            Some(Sheet::Page(sha, title)) => {
                put_label(&mut parts, &mut spec, title, 15.0, true, 2);
                if html { spec.push(page_spec(a, sha, "", "")); }
                else { match page_show(a, sha, "", "") { Some(p) => parts.push(p), None => put_label(&mut parts, &mut spec, "This page could not be shown here.", 13.0, false, 2) } }
                put_button(a, &mut parts, &mut spec, "Done", DONE, true);
            }
            Some(Sheet::About) => {
                put_label(&mut parts, &mut spec, openrappter::brand::NAME, 15.0, true, 2);
                put_label(&mut parts, &mut spec, &openrappter::brand::about(), 13.0, false, 8);
                put_button(a, &mut parts, &mut spec, "Done", DONE, true);
            }
            Some(Sheet::Tidied(items, said)) => {
                put_label(&mut parts, &mut spec, &said, 15.0, true, 3);
                put_button(a, &mut parts, &mut spec, "Done", DONE, true);
                if !items.is_empty() { put_button(a, &mut parts, &mut spec, "Undo", UNDO, false); }
            }
        }
    } else if let Some(show) = a.perm {
        // The one card for the first thing macOS took away.
        match show {
            Show::Open => {}   // the opening has a window of its own (mac_opening.rs)
            Show::Fix(p) => {
                let (t, line) = perms::fix_words(p);
                let w = label("Needs you", 12.0, false, 1); unsafe { let _: () = msg_send![&*w, setTextColor: &*NSColor::systemOrangeColor()]; } parts.push(w); spec.push(serde_json::json!({"kind": "label", "text": "Needs you", "size": 12, "tone": "attention"}));
                put_label(&mut parts, &mut spec, &t, 15.0, true, 2);
                put_label(&mut parts, &mut spec, &line, 13.0, false, 4);
                put_button(a, &mut parts, &mut spec, "Turn it back on", FIX, true);
                put_button(a, &mut parts, &mut spec, "Later", LATER, false);
            }
        }
    } else if let Some(n) = &v.need {
        // The words "needs you" live on the card (and in the tooltip), never in the bar. A job's receipt is not a need.
        // Quiet sources (habits, sense, check-ins, follow-ups) and FYIs only tell; the orange "Needs you" is kept for real decisions.
        if look(&v, false, false) == Look::NeedsYou {
            let quiet = n.is_quiet() || n.only_tells() || n.id.starts_with("fyi-");
            let (word, tone) = if quiet { ("For your info", "info") } else { ("Needs you", "attention") };
            let w = label(word, 12.0, false, 1);
            unsafe { let c = if quiet { NSColor::secondaryLabelColor() } else { NSColor::systemOrangeColor() }; let _: () = msg_send![&*w, setTextColor: &*c]; }
            parts.push(w); spec.push(serde_json::json!({"kind": "label", "text": word, "size": 12, "tone": tone}));
        }
        put_label(&mut parts, &mut spec, &for_this_device(&n.title), 15.0, true, 4);
        let page = n.page.as_deref().filter(|p| html && !p.trim().is_empty() && p.len() <= openrappter::ui_page::MAX)
            .and_then(|p| openrappter::ui_page::keep(&creature_home(), p.as_bytes()));
        if let Some(sha) = page { spec.push(page_spec(a, &sha, "", "")); }
        else if let Some(ctx) = openrappter::needs::told_here(&creature_home(), n) { put_label(&mut parts, &mut spec, &for_this_device(&ctx), 13.0, false, if n.id.starts_with("done-") { 14 } else { 6 }); }
        let first = n.opts.iter().position(|o| o.rec == Some(true)).unwrap_or(0);
        for (i, o) in n.opts.iter().enumerate() { put_button(a, &mut parts, &mut spec, &for_this_device(&o.label), 100 + i as isize, i == first); }
        // A card that can be steered takes one typed line too; Return sends it. It gets the keyboard only when clicked.
        if n.steer.is_some() {
            let t = NSTextField::textFieldWithString(&NSString::from_str(""), mtm());
            t.setPlaceholderString(Some(&NSString::from_str("Or say what to do instead")));
            unsafe { t.setTarget(Some(&a.face)); t.setAction(Some(sel!(pressed:))); }
            t.setTag(STEER);
            parts.push(view_of(t.clone()));
            a.steer_field = Some(t);
            spec.push(serde_json::json!({"kind": "input", "tag": STEER, "placeholder": "Or say what to do instead", "size": 13, "clears": true}));
        }
    } else {
        let t = NSTextField::textFieldWithString(&NSString::from_str(&keep), mtm());
        t.setPlaceholderString(Some(&NSString::from_str("Ask me anything")));
        t.setFont(Some(&NSFont::systemFontOfSize(18.0)));
        t.setBezeled(false); t.setDrawsBackground(false); t.setFocusRingType(objc2_app_kit::NSFocusRingType::None);
        unsafe { t.setTarget(Some(&a.face)); t.setAction(Some(sel!(pressed:))); }   // Return asks
        t.setTag(ASK);
        t.setEditable(v.accepts_input);
        parts.push(view_of(t.clone()));
        a.input = Some(t);
        spec.push(serde_json::json!({"kind": "input", "tag": ASK, "placeholder": "Ask me anything", "value": keep, "enabled": v.accepts_input, "size": 18, "clears": true, "draft": true}));
        let line = plain(&for_this_device(&v.line));
        if v.posture == Posture::Thinking || worth_showing(&line) {
            let rule = objc2_app_kit::NSBox::new(mtm()); rule.setBoxType(objc2_app_kit::NSBoxType::Separator);
            parts.push(view_of(rule));
            spec.push(serde_json::json!({"kind": "rule"}));
        }
        if !a.asked.is_empty() && (v.posture == Posture::Thinking || worth_showing(&line)) {
            let q = NSTextField::wrappingLabelWithString(&NSString::from_str(&a.asked), mtm());
            q.setFont(Some(&NSFont::systemFontOfSize(13.0))); q.setTextColor(Some(&NSColor::secondaryLabelColor()));
            q.setPreferredMaxLayoutWidth(WIDTH); q.setMaximumNumberOfLines(2);
            parts.push(view_of(q));
            spec.push(serde_json::json!({"kind": "label", "text": a.asked, "size": 13, "tone": "secondary", "lines": 2}));
        }
        // It thinks about no question of theirs (they can still type one): then it looks for its mind, and says so.
        let busy = if v.accepts_input && worth_showing(&line) { line.as_str() } else { "Thinking\u{2026}" };
        if v.posture == Posture::Thinking { put_label(&mut parts, &mut spec, busy, 13.0, false, 2); }
        else if worth_showing(&line) {
            put_label(&mut parts, &mut spec, &line, 14.0, false, 10);
            // The page that came with this answer, drawn under it (ui_page.rs). The words stay: they are the answer.
            if let Some(sha) = openrappter::ui_page::for_answer(&creature_home(), &v.line) {
                let asked = a.asked.clone();
                if html { spec.push(page_spec(a, &sha, &asked, &v.line)); } else if let Some(p) = page_show(a, &sha, &asked, &v.line) { parts.push(p); }
            }
        }
        if v.posture != Posture::Thinking { put_button(a, &mut parts, &mut spec, "Earlier asks", EARLIER, false); }
        // Ask mode at rest (ui-contract U3): nothing asked and nothing to answer, so the box shows what can be done now,
        // one tap each (~/.openrappter/ask/home.html, kept fresh by the clock and glance-checked before it is written).
        if html && v.posture != Posture::Thinking && !worth_showing(&line) {
            if let Some(sha) = std::fs::read(creature_home().join("ask").join("home.html")).ok().and_then(|b| openrappter::ui_page::keep(&creature_home(), &b)) {
                spec.push(page_spec(a, &sha, "", ""));
            }
        }
    }
    put_button(a, &mut parts, &mut spec, if a.pinned { "\u{1F4CC} Unpin" } else { "\u{1F4CC} Pin" }, PIN, false);
    put_button(a, &mut parts, &mut spec, if openrappter::trace::on() { "\u{23F9} Save recording" } else { "\u{23FA} Record" }, REC, false);
    if let Some((t, at)) = &a.rec_saved { if at.elapsed().as_secs() < 20 { let t = t.clone(); put_label(&mut parts, &mut spec, &t, 12.0, false, 2); } else { a.rec_saved = None; } }
    if openrappter::trace::on() { openrappter::trace::card(&serde_json::json!({"need": v.need.as_ref().map(|n| &n.id), "line": v.line, "pinned": a.pinned, "parts": spec})); }
    // A card that came in place of the box never gets the cursor: its line for an answer waits for a click.
    // The HTML card: the shell draws every part (the past-asks view, already HTML, sits above it).
    let parts = if html { let mut v = embeds; let still = in_box && a.input.is_some(); v.push(card_show(a, &spec, focus, still)); v } else { parts };
    let views = NSArray::from_retained_slice(&parts);
    let stack = NSStackView::stackViewWithViews(&views, mtm());
    stack.setOrientation(NSUserInterfaceLayoutOrientation::Vertical);
    stack.setAlignment(NSLayoutAttribute::Leading);
    stack.setSpacing(12.0);
    stack.setEdgeInsets(NSEdgeInsets { top: 16.0, left: 18.0, bottom: 16.0, right: 18.0 });
    for p in &parts { p.setTranslatesAutoresizingMaskIntoConstraints(false); p.widthAnchor().constraintEqualToConstant(WIDTH).setActive(true); }
    stack.setTranslatesAutoresizingMaskIntoConstraints(false);
    stack.widthAnchor().constraintEqualToConstant(WIDTH + 36.0).setActive(true);
    stack.layoutSubtreeIfNeeded();
    let size = stack.fittingSize();
    stack.setTranslatesAutoresizingMaskIntoConstraints(true);
    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(WIDTH + 36.0, size.height));
    // The frosted, rounded look of a menu-bar popover.
    let glass = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm()), frame);
    glass.setMaterial(NSVisualEffectMaterial::Popover);
    glass.setState(NSVisualEffectState::Active);
    glass.setWantsLayer(true);
    unsafe {
        let layer: *mut AnyObject = msg_send![&*glass, layer];
        if !layer.is_null() { let _: () = msg_send![layer, setCornerRadius: 12.0f64]; let _: () = msg_send![layer, setMasksToBounds: true]; }
    }
    stack.setFrame(frame);
    glass.addSubview(&stack);
    a.panel.setContentView(Some(&glass));
    a.panel.setContentSize(frame.size);
    place(a);
    // It comes by itself: counted, on this computer only (spoke_first.rs).
    if !focus && !a.open && !a.panel.isVisible() {
        if let Some(n) = &v.need { openrappter::spoke_first::note(&creature_home(), &n.title, n.reminds()); }
        else if a.perm.is_some() { openrappter::spoke_first::note(&creature_home(), "Something I need is switched off", false); }
    }
    if focus {
        a.panel.orderFrontRegardless();
        take_keyboard(&a.panel);
        if let Some(t) = a.input.as_ref().filter(|_| !html) { a.panel.makeFirstResponder(Some(t)); }
        else if let (true, Some(w)) = (html, a.page_web.clone()) { a.panel.makeFirstResponder(Some(&w)); }
    } else {
        a.panel.orderFrontRegardless();   // seen, but the keyboard stays where the person is working
        if let (Some(t), true) = (a.input.as_ref().filter(|_| !html), a.panel.isKeyWindow()) { a.panel.makeFirstResponder(Some(t)); }
        else if let Some(w) = typing_in.filter(|w| w.window().is_some()) { a.panel.makeFirstResponder(Some(&w)); }
    }
}

/// Hanging from the icon.
fn place(a: &App) { if let Some(at) = under_dino(a, a.panel.frame().size) { a.panel.setFrameOrigin(at); } }
/// Where something of this size hangs from the dino, whole on the screen.
fn under_dino(a: &App, size: NSSize) -> Option<NSPoint> {
    let area = NSScreen::mainScreen(mtm())?.visibleFrame(); let f = NSRect { origin: area.origin, size };
    let icon = Some(a.dino.clone()).and_then(|b| b.window()).map(|w| w.frame());
    let x = icon.map(|i| i.origin.x + i.size.width / 2.0 - f.size.width / 2.0).unwrap_or(area.origin.x + area.size.width - f.size.width - 16.0);
    let x = x.min(area.origin.x + area.size.width - f.size.width - 8.0).max(area.origin.x + 8.0);
    let top = icon.map(|i| i.origin.y).unwrap_or(area.origin.y + area.size.height).min(area.origin.y + area.size.height);
    Some(NSPoint { x, y: (top - f.size.height - 4.0).max(area.origin.y) })
}

/// What the Your AIs / Tidy card shows.
#[derive(Clone)]
enum Sheet {
    Ais(Vec<openrappter::find::Found>, Vec<openrappter::find::Plug>),
    Tidy(Vec<openrappter::tidy::Item>),
    /// What was switched off (for Undo), and what to say.
    Tidied(Vec<openrappter::tidy::Item>, String),
    /// The Record's last 24 hours, in plain words.
    Record(String),
    /// Past asks: the list (a page of rows) or one ask opened from it.
    Past(PastView),
    /// A file the person asked to see (`openrappter --show`): its fingerprint and its name.
    Page(String, String),
    /// Who it is: the name, the tagline and what the pack words mean.
    About,
}
impl Sheet {
    fn key(&self) -> String { match self { Sheet::Ais(f, _) => format!("ais{}", f.len()), Sheet::Tidy(i) => format!("tidy{:?}", i.iter().map(|x| x.ticked).collect::<Vec<_>>()), Sheet::Tidied(i, s) => format!("done{}{s}", i.len()), Sheet::Record(t) => format!("record{}", t.len()), Sheet::Past(p) => format!("past{}/{}/{}/{:?}", p.turns.len(), p.page, p.tests, p.open), Sheet::Page(sha, _) => format!("page{sha}"), Sheet::About => "about".into() } }
}

/// What the past-asks card shows: every ask read (read-only), which page, test asks on or off, and the open one.
#[derive(Clone)]
struct PastView { turns: Vec<openrappter::past::Turn>, page: usize, tests: bool, open: Option<usize>, today: String }
impl PastView { fn hidden(&self) -> usize { self.turns.iter().filter(|t| t.check).count() } }

/// The frame (frame.rs): one web view, any page in ui/ with its data. Messages come in through FrameBridge.
const HISTORY_ACTIONS: &[&str] = &["open_ask", "ask_again", "show_test_asks", "older", "newer", "back"];
fn frame_show(a: &mut App, name: &'static str, data: serde_json::Value) -> Retained<NSView> {
    use objc2_web_kit::{WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration};
    let web = a.web.get_or_insert_with(|| unsafe {
        let conf = WKWebViewConfiguration::new(mtm());
        let ucc = conf.userContentController();
        ucc.addUserScript(&WKUserScript::initWithSource_injectionTime_forMainFrameOnly(WKUserScript::alloc(mtm()), &NSString::from_str(openrappter::frame::BRIDGE), WKUserScriptInjectionTime::AtDocumentStart, true));
        let bridge = FrameBridge::new(mtm());
        ucc.addScriptMessageHandler_name(ProtocolObject::from_ref(&*bridge), &NSString::from_str("rapp"));
        let w = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm()), NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(WIDTH, 440.0)), &conf);
        w.widthAnchor().constraintEqualToConstant(WIDTH).setActive(true);
        w
    }).clone();
    // Its height follows what the page shows (rapp:frame:size), so a short list leaves no empty space.
    if a.frame.hc.is_none() { let hc = web.heightAnchor().constraintEqualToConstant(440.0); hc.setActive(true); a.frame.hc = Some(hc); a.frame.height = 440.0; }
    let (mut html, mut user) = if a.frame.factory_only { (openrappter::frame::factory(name).unwrap_or("").to_string(), false) }
        else { openrappter::frame::page(&creature_home(), name).unwrap_or_default() };
    // The static check first: a page of the person's that is not one self-contained file is not loaded.
    if user { if let Err(why) = openrappter::frame::self_contained(&html) {
        super::log_line(&format!("the {name} page was not used ({why}); using the factory page"));
        if a.proof.press.is_some() { println!("frame: your page refused before loading: {why}"); }
        html = openrappter::frame::factory(name).unwrap_or("").to_string(); user = false; a.frame.factory_only = true;
    } }
    let which = format!("{name}/{user}/{}", html.len());
    a.frame.expect = openrappter::past::keys(&data);
    a.frame.data = data; a.frame.name = name;
    if a.frame.loaded != which {
        a.frame.loaded = which; a.frame.user = user; a.frame.errors.clear();
        web.setHidden(true);   // shown only once the page has passed the check in the view (seal, no errors)
        unsafe { let _ = web.loadHTMLString_baseURL(&NSString::from_str(&openrappter::frame::wrap(&html)), None); }
    } else { frame_post(a); }
    unsafe { Retained::cast_unchecked(web) }
}
fn frame_post(a: &App) {
    let msg = openrappter::frame::cartridge(a.frame.name, &a.frame.data);
    frame_js(a, &openrappter::frame::post_script(&msg));
}
fn frame_js(a: &App, js: &str) { if let Some(w) = &a.web { unsafe { w.evaluateJavaScript_completionHandler(&NSString::from_str(js), None) } } }
/// One message from the page: hand over the data, run an allowed action, or check the seal.
fn frame_msg(a: &mut App, raw: &str) {
    use openrappter::frame::Msg;
    match openrappter::frame::parse(raw, HISTORY_ACTIONS) {
        Some(Msg::GetCartridge) => frame_post(a),
        Some(Msg::Size(h)) => {
            let h = h.min(page_max());
            if (h - a.frame.height).abs() >= 1.0 { a.frame.height = h; if let Some(c) = &a.frame.hc { c.setConstant(h); } a.shown.clear(); refresh(a, false); }
        }
        Some(Msg::Error(m)) => { if a.proof.press.is_some() { println!("frame: script error: {m}"); } a.frame.errors.push(m); }
        Some(Msg::Refused { id }) => { frame_js(a, &openrappter::frame::post_script(&openrappter::frame::result(&id, false))); }
        Some(Msg::Invoke { id, action, args }) => {
            frame_js(a, &openrappter::frame::post_script(&openrappter::frame::result(&id, true)));
            let n = args["n"].as_u64().map(|n| n as usize);
            match action.as_str() {
                "open_ask" => past_set(a, |p| { if n.map(|n| n < p.turns.len()).unwrap_or(false) { p.open = n; } }),
                "ask_again" => { past_set(a, |p| { if n.is_some() { p.open = n; } }); ask_again(a) }
                "show_test_asks" => past_tests(a),
                "older" => past_page(a, true),
                "newer" => past_page(a, false),
                "back" => past_back(a),
                _ => {}
            }
        }
        Some(Msg::Shown(items)) => {
            let ok = openrappter::frame::sealed(&a.frame.expect, &items) && a.frame.errors.is_empty();
            a.frame.shown = items; a.frame.reports += 1;
            if ok { if let Some(w) = &a.web { w.setHidden(false); } }
            if a.proof.press.is_some() { println!("frame: {} page shows {} of {} asks, sealed: {ok}, errors: {}", if a.frame.user { "your" } else { "factory" }, a.frame.shown.len(), a.frame.expect.len(), a.frame.errors.len()); }
            if !ok && !a.frame.user { if let Some(w) = &a.web { w.setHidden(false); } }   // the factory page is the floor
            if !ok && a.frame.user {
                // The person's page dropped, added or moved an ask: show the factory page instead (their file stays).
                super::log_line("the history page did not show the same asks as its data; using the factory page");
                a.frame.factory_only = true; a.frame.loaded.clear();
                let d = a.frame.data.clone(); let _ = frame_show(a, "history", d);
            }
        }
        None => {}
    }
}

/// "Earlier asks": the list of past asks, newest first (the last 30 days of chat files).
fn show_past(a: &mut App) { show_sheet(a, || Sheet::Past(PastView { turns: openrappter::past::read(&creature_home().join("chats"), 30), page: 0, tests: false, open: None, today: openrappter::driver::stamp_for_tests().0 })); }
fn past_now(a: &App) -> Option<PastView> {
    a.ais.as_ref().and_then(|s| s.lock().ok().and_then(|g| match &*g { Some(Sheet::Past(p)) => Some(p.clone()), _ => None }))
}
/// Change the past-asks card in place, then draw it again.
fn past_set(a: &mut App, f: impl FnOnce(&mut PastView)) {
    let Some(mut p) = past_now(a) else { return };
    f(&mut p);
    if let Some(slot) = a.ais.as_ref() { if let Ok(mut g) = slot.lock() { *g = Some(Sheet::Past(p)); } }
    refresh(a, true);
}
fn past_page(a: &mut App, older: bool) { past_set(a, |p| { let n = openrappter::past::pages(openrappter::past::rows(&p.turns, p.tests).len()); if older { if p.page + 1 < n { p.page += 1; } } else { p.page = p.page.saturating_sub(1); } }); }
fn past_open(a: &mut App, k: usize) { past_set(a, |p| { let r = openrappter::past::rows(&p.turns, p.tests); p.open = openrappter::past::page(&r, p.page).get(k).map(|r| r.turn); }); }
fn past_back(a: &mut App) { past_set(a, |p| p.open = None); }
fn past_tests(a: &mut App) { past_set(a, |p| { p.tests = !p.tests; p.page = 0; }); }
/// The card as plain text, for proofs: the list page, or the opened ask.
fn past_text(p: &PastView) -> String {
    let rows = openrappter::past::rows(&p.turns, p.tests);
    match p.open.and_then(|i| p.turns.get(i)) {
        Some(t) => format!("{} | {}", openrappter::past::day_label(t.at.get(0..10).unwrap_or(""), &p.today), t.asked.chars().take(60).collect::<String>()),
        None => openrappter::past::render(&rows, p.page, &p.today, if p.tests { 0 } else { p.hidden() }),
    }
}
/// "Ask again": the same words, asked now, as if typed.
fn ask_again(a: &mut App) {
    let Some(p) = past_now(a) else { return };
    let Some(q) = p.open.and_then(|i| p.turns.get(i)).map(|x| x.asked.clone()) else { return };
    println!("asked again: {q}");
    a.ais = None; a.asked = q.clone(); a.open = true;
    a.creature.send(CreatureEvent::Submit(TalkMode::Ask, q));
    refresh(a, true);
}

/// Look at this computer off the main thread, then show what `work` made of it.
fn show_sheet(a: &mut App, work: impl FnOnce() -> Sheet + Send + 'static) { show_sheet_with(a, work, true) }
/// `focus` false: the card shows, but the keyboard and pointer stay where the person is (nothing they pressed here).
fn show_sheet_with(a: &mut App, work: impl FnOnce() -> Sheet + Send + 'static, focus: bool) {
    let slot = Arc::new(std::sync::Mutex::new(None));
    let fill = slot.clone();
    std::thread::spawn(move || { let s = work(); if let Ok(mut g) = fill.lock() { *g = Some(s); } });
    a.ais = Some(slot); a.details = false; a.open = true; refresh(a, focus);
}

fn plugs() -> Vec<openrappter::find::Plug> { openrappter::find::load(&home().join(".openrappter").join("plugs")).0 }

/// "Your AIs": one card listing every AI on this computer (find.rs).
fn show_ais(a: &mut App) { show_sheet(a, || { let p = plugs(); let f = openrappter::find::find_all(&p); openrappter::find::record_run(&f, &p);
    // The accounts line is looked up here, off the screen's thread, and shown with the list.
    let all = openrappter::accounts::look(&home(), &openrappter::record::default_home());
    let mut lines: Vec<String> = openrappter::accounts::summary(&all).into_iter().collect();
    lines.extend(openrappter::accounts::card_lines(&all, openrappter::jobs::now()));
    let doing = openrappter::doing::find_lines(&openrappter::record::default_home(), openrappter::jobs::now());
    if let Ok(mut d) = DOING.lock() { *d = doing; }
    if let Ok(mut l) = ACCOUNTS.lock() { *l = lines; }
    Sheet::Ais(f, p) }); }

/// Once a minute: if a waiting job's time has come, send it off the screen's thread. One sender at a time.
/// Every ten minutes: a card for each short job an AI started that is still running after a day.
fn look_for_left_running() {
    use std::sync::atomic::{AtomicU64, Ordering};
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = openrappter::jobs::now() as u64;
    if now < LAST.load(Ordering::Relaxed) + 600 { return; }
    LAST.store(now, Ordering::Relaxed);
    std::thread::spawn(|| { let _ = openrappter::doing::look_for_left_running(&openrappter::record::default_home()); });
    // Nothing listens for websites on its own (rule 3935): Summon from RAR starts only when the person picks it in the menu.
}

fn send_waiting() {
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    static LAST: AtomicU64 = AtomicU64::new(0);
    static GOING: AtomicBool = AtomicBool::new(false);
    let now = openrappter::jobs::now();
    if (now as u64) < LAST.load(Ordering::Relaxed) + 60 { return; }
    LAST.store(now as u64, Ordering::Relaxed);
    let root = openrappter::record::default_home();
    if !openrappter::accounts::anything_due(&root, now) || GOING.swap(true, Ordering::SeqCst) { return; }
    std::thread::spawn(move || { let _ = openrappter::accounts::go_now(&home(), &root); GOING.store(false, Ordering::SeqCst); });
}

/// The last "Claude Code: N accounts" line, then one line per account (shown with Details), when there is more than one.
/// Who is working right now, and services that stopped: shown on the Your AIs card.
static DOING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
static ACCOUNTS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// "Tidy up": what could be switched off (tidy.rs). Pressing the button is the owner asking, so it acts for real.
fn show_tidy(a: &mut App) { show_sheet(a, || { let p = plugs(); Sheet::Tidy(openrappter::tidy::list(&openrappter::find::find_all(&p), &p)) }); }

fn creature_home() -> std::path::PathBuf { openrappter::record::default_home() }

/// "Record": take in answered cards, then show the last 24 hours on one card (record.rs).
fn show_about(a: &mut App) { show_sheet(a, || Sheet::About); }

fn show_record(a: &mut App) {
    show_sheet(a, || {
        let h = creature_home();
        openrappter::record::sweep_answers(&h);
        Sheet::Record(openrappter::record::plain_all(&openrappter::record::read_since(&h, 86400.0)))
    });
}

/// Export…: a save panel, then the last 24 hours as one JSON file (or Markdown when the name ends .md).
fn export_record() {
    let panel = objc2_app_kit::NSSavePanel::savePanel(mtm());
    panel.setNameFieldStringValue(&NSString::from_str("openrappter-record.json"));
    if panel.runModal() != objc2_app_kit::NSModalResponseOK { return; }
    let Some(path) = panel.URL().and_then(|u| u.path()) else { return };
    let r = openrappter::record::read_since(&creature_home(), 86400.0);
    let _ = openrappter::record::export(&r, std::path::Path::new(&path.to_string()));
}

fn tick(a: &mut App, n: usize) {
    if let Some(slot) = &a.ais { if let Ok(mut g) = slot.lock() { if let Some(Sheet::Tidy(items)) = g.as_mut() { if let Some(i) = items.get_mut(n) { i.ticked = !i.ticked; } } } }
    refresh(a, true);
}

/// Only what the owner ticked, each one named on the card, is switched off.
fn switch_off(a: &mut App) {
    let Some(Some(Sheet::Tidy(items))) = a.ais.as_ref().map(|s| s.lock().map(|g| g.clone()).unwrap_or(None)) else { return };
    let items: Vec<_> = items.into_iter().filter(|i| i.ticked).collect();
    if items.is_empty() { return; }
    show_sheet(a, move || {
        let asked = items.len();
        let done: Vec<_> = items.into_iter().filter(|i| openrappter::tidy::apply(i).is_ok()).collect();
        let said = openrappter::tidy::switched_words(done.len(), asked);
        Sheet::Tidied(done, said)
    });
}

fn undo_tidy(a: &mut App) {
    let Some(Some(Sheet::Tidied(items, _))) = a.ais.as_ref().map(|s| s.lock().map(|g| g.clone()).unwrap_or(None)) else { return };
    show_sheet(a, move || {
        let back = items.iter().filter(|i| openrappter::tidy::undo(i).is_ok()).count();
        Sheet::Tidied(vec![], if back == items.len() { "Everything is back on.".into() } else { format!("{back} of {} are back on.", items.len()) })
    });
}

/// Proof: `OPENRAPPTER_FIND_CARD=1` (or `details`, `tidy`, `record`, `about`) opens that card once nothing else is showing, as the menu does.
fn find_card_proof(a: &mut App) {
    static DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let which = std::env::var("OPENRAPPTER_FIND_CARD").unwrap_or_default();
    if which.is_empty() || a.perm.is_some() || a.started.elapsed() < Duration::from_secs(2) { return; }
    if !DONE.swap(true, std::sync::atomic::Ordering::Relaxed) {
        if which == "about" { show_sheet_with(a, || Sheet::About, false) } else if which == "tidy" { show_tidy(a) } else if which == "record" { show_record(a) } else { show_ais(a); if which == "details" { a.details = true; } }
    }
}

/// Right-click or Control-click on the icon: Your AIs first, then Quit.
/// The person closed it: it stays closed until they open it again. Whatever keeps the app open (a LaunchAgent with
/// `PathState`) looks at this file, so a crash brings it back and Quit does not.
fn closed_mark() -> std::path::PathBuf { creature_home().join("closed") }
fn stay_closed() { let _ = std::fs::write(closed_mark(), "The person quit OpenRappter. It opens again when they open it.\n"); }

/// The menu waits for the person, so it opens outside the app's borrow: while it was held, every line chosen in the
/// menu found the app busy and was dropped without a word (24 December 2026).
#[allow(deprecated)]   // the plain way to drop a menu from a status item that also opens the box on a click
fn menu_open() {
    let mut made = None;
    with_app(|a| made = Some((more_menu(a), a.item.clone(), a.dino.clone())));
    let Some((menu, item, dino)) = made else { return };
    OPEN_MENU.with(|m| *m.borrow_mut() = Some(menu.clone()));
    match item {
        Some(item) => item.popUpStatusItemMenu(&menu),
        None => { let _ = menu.popUpMenuPositioningItem_atLocation_inView(None, NSPoint::new(0.0, 0.0), Some(&dino)); }
    }
}

fn more_menu(a: &mut App) -> Retained<objc2_app_kit::NSMenu> {
    use objc2_app_kit::{NSMenu, NSMenuItem};
    let menu = NSMenu::new(mtm());
    // Every line goes in here. scripts/try-menu.sh chooses each one and fails for a line it has no rule for.
    let line = |title: &str, does: objc2::runtime::Sel, key: &str| {
        let it = unsafe { NSMenuItem::initWithTitle_action_keyEquivalent(NSMenuItem::alloc(mtm()), &NSString::from_str(title), Some(does), &NSString::from_str(key)) };
        unsafe { it.setTarget(Some(&a.face)); }
        menu.addItem(&it); it
    };
    // Something in the opening is left to do: it says so here, first, and nowhere else.
    if let Some(words) = a.opening.plan.menu_words(perms::opened(&a.root), granted(a)) { line(words, sel!(openSetup:), ""); }
    line(&if a.chat_badge > 0 { format!("Chat · Inbox ({})", a.chat_badge) } else { "Chat".into() }, sel!(openChat:), "");
    line("Waiting cards", sel!(waitingCards:), "");
    line("Your helpers", sel!(yourAis:), "");
    line("Tidy up", sel!(tidyUp:), "");
    line("Record", sel!(theRecord:), "");
    line("Record as a table", sel!(queryRecord:), "");
    menu.addItem(&NSMenuItem::separatorItem(mtm()));
    // Companion pieces: a name, what it remembers (yours to fix), one morning check-in only if you ask for it.
    line("Name me…", sel!(nameMe:), "");
    line("What I remember about you", sel!(remembered:), "");
    line("Morning check-in", sel!(checkIn:), "").setState(if openrappter::checkin::on(&openrappter::record::default_home()) { 1 } else { 0 });
    if a.quiet.quiet { line("Let cards pop up again", sel!(letCardsPop:), ""); }
    menu.addItem(&NSMenuItem::separatorItem(mtm()));
    line("Summon from RAR…", sel!(summonFromRar:), "");
    line(&format!("About {}", openrappter::brand::NAME), sel!(aboutPack:), "");
    line(&format!("Quit {}", openrappter::brand::NAME), sel!(quit:), "q");
    menu
}

fn check_layers_and_updates() {
    use std::sync::atomic::{AtomicU64, Ordering};
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = openrappter::jobs::now() as u64;
    let last = LAST.load(Ordering::Relaxed);
    if last != 0 && now.saturating_sub(last) < 3600 { return; }
    LAST.store(now, Ordering::Relaxed);
    let first = last == 0;
    // A downloaded layer that wants something not yet allowed: one card each (the card's id names what it asks).
    {
        let home = openrappter::record::default_home();
        let dir = home.join("needs");
        let mut q = openrappter::needs::NeedsQueue::new(Some(dir.clone()));
        for (name, want) in openrappter::layers::waiting(&home) {
            let c = openrappter::layers::allow_card(&name, &want);
            // Asked once: an answered card ("Not now" too) is not asked again until the layer wants something new.
            if !dir.join(format!("{}.json", c.id)).exists() && !dir.join(format!("{}.answer.json", c.id)).exists() { q.add(&c); }
        }
    }
    // A newer OpenRappter: one card, at most one look a day (OPENRAPPTER_UPDATE_FROM acts as an older version in proofs).
    std::thread::spawn(|| {
        let home = openrappter::record::default_home();
        let stamp = home.join("update-checked");
        let now = openrappter::jobs::now();
        if !openrappter::version::update_check_due(&stamp, now) { return; }
        let _ = std::fs::write(&stamp, format!("{now}"));
        let out = std::process::Command::new("curl").args(["-sI", "-o", "/dev/null", "-w", "%{redirect_url}", "https://github.com/kody-w/openrappter/releases/latest"]).output();
        let Some(latest) = out.ok().and_then(|o| openrappter::version::tag_from_redirect(&String::from_utf8_lossy(&o.stdout))) else { return };
        let mine = std::env::var("OPENRAPPTER_UPDATE_FROM").unwrap_or_else(|_| env!("CARGO_PKG_VERSION").to_string());
        if let Some(n) = openrappter::version::update_offer(&latest, &format!("v{}", mine.trim_start_matches('v'))) {
            super::log_line(&format!("update offered: {latest}"));
            openrappter::needs::NeedsQueue::new(Some(home.join("needs"))).add(&n);
        }
    });
    std::thread::spawn(move || {
        use openrappter::premium as p;
        let home = p::PaidHome::of_this_device();
        if first && home.current().is_some() { p::start_pack(&home); }
        if home.due(openrappter::jobs::now()) && !p::chosen_stacks(&p::stacks_dir(&home)).is_empty() {
            p::refresh_layers(&p::Curl, &home, openrappter::jobs::now());
        }
    });
}

/// "Name me…": the box opens with the start of the line already typed; the person adds the name and presses Return.
fn name_me(a: &mut App) {
    open_box(a);
    match a.input.clone().filter(|t| t.window().is_some()) { Some(t) => t.setStringValue(&NSString::from_str("Call yourself ")), None => { a.draft = "Call yourself ".into(); a.page.key.clear(); a.shown.clear(); refresh(a, true); } }
}

/// "What I remember about you": the fact book, opened in TextEdit, one fact per line, to read and fix.
fn open_fact_book() {
    let book = openrappter::factbook::FactBook::for_this_mind(&openrappter::record::default_home());
    if !book.path.exists() { book.write(&[]); }
    if openrappter::no_ui::allow_or_say(&format!("opened {} in TextEdit", book.path.display())) { let _ = std::process::Command::new("/usr/bin/open").arg("-e").arg(&book.path).spawn(); }
}

/// A click anywhere outside OpenRappter closes the card, as it does for any popover; the card never needed the
/// keyboard to be shown, so losing it cannot be the signal. Only mouse presses in other apps are seen (a global
/// monitor sees no keys and needs no permission); a click on the card or the icon is the card's own. A card that is
/// waiting for an answer stays, as it always has.
fn click_elsewhere_closes() {
    use objc2_app_kit::{NSEvent, NSEventMask};
    let handler = block2::RcBlock::new(|_e: std::ptr::NonNull<NSEvent>| {
        // Proofs keep their card (OPENRAPPTER_FIND_CARD, OPENRAPPTER_KEEP_CARD), whatever someone clicks meanwhile.
        with_app(|a| if a.panel.isVisible() && !a.pinned && a.creature.view().need.is_none() && a.perm.is_none() && std::env::var("OPENRAPPTER_FIND_CARD").is_err() && std::env::var("OPENRAPPTER_KEEP_CARD").is_err() {
            if std::env::var("OPENRAPPTER_PAGE_PROOF").is_ok() { println!("closed: a click elsewhere"); }
            a.ais = None; close(a);
        });
    });
    let mask = NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown | NSEventMask::OtherMouseDown;
    // Kept for the life of the app: the monitor stops if it is let go.
    if let Some(m) = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &handler) { std::mem::forget(m); }
}

/// The person clicked the creature: a page that waited (quiet) shows now, the oldest first. A card that waits shows
/// by itself in the open box, as always.
fn show_waiting(a: &mut App) {
    a.unasked = false;
    if !a.quiet.quiet || a.creature.view().need.is_some() { return; }
    if let Some((sha, title)) = openrappter::ui_page::next_shown(&creature_home()) {
        a.page.crashed = false;
        let t = if title.trim().is_empty() { "A page".to_string() } else { title };
        show_sheet(a, move || Sheet::Page(sha, t));
    }
}
/// The person did something in the card: a look, so the count of cards closed without one starts again.
fn engaged(a: &mut App) {
    a.unasked = false;
    if a.quiet.in_row > 0 { a.quiet.engaged(); a.quiet.save(&creature_home()); }
}

/// A button or box on the card, by its tag (the native card's buttons and the HTML card's both come here).
fn press(a: &mut App, tag: isize) {
    acted(a);
    if tag == ASK { send_typed(a) } else if tag == STEER { steer(a) } else if tag == TILE { opening::tile_later(a) } else if tag == FIX { fix_perm(a) } else if tag == LATER { perm_later(a) } else if tag == EARLIER { show_past(a) } else if tag == BACK { past_back(a) } else if tag == OLDER { past_page(a, true) } else if tag == NEWER { past_page(a, false) } else if tag == TESTS { past_tests(a) } else if (ROW..ROW + 100).contains(&tag) { past_open(a, (tag - ROW) as usize) } else if tag == AGAIN { ask_again(a) } else if tag == DONE { a.ais = None; close(a) } else if tag == DETAILS { a.details = !a.details; redraw(a) } else if tag == PIN { a.pinned = !a.pinned; openrappter::trace::note("pin", serde_json::json!({"pinned": a.pinned})); redraw(a) } else if tag == REC { record_toggle(a) } else if tag == SWITCH_OFF { switch_off(a) } else if tag == UNDO { undo_tidy(a) } else if tag >= TICK { tick(a, (tag - TICK) as usize) } else { choose(a, tag - 100) }
}

/// The app's own actions (the right-click menu's items), asked in words or tapped on the Ask home. True when done.
fn app_do(a: &mut App, text: &str) -> bool {
    use openrappter::app_action::{app_action, AppAction as A};
    let Some(act) = app_action(text) else { return false };
    super::log_line(&format!("asked the app: {act:?}"));
    let h = openrappter::record::default_home();
    match act {
        A::Helpers => show_ais(a),
        A::Record => show_record(a),
        A::QueryRecord => { std::thread::spawn(|| { let _ = openrappter::record::query(&openrappter::record::default_home(), true); }); }
        A::NameMe => name_me(a),
        A::FactBook => open_fact_book(),
        A::CheckInOn | A::CheckInOff => {
            let r = if act == A::CheckInOn { openrappter::checkin::turn_on(&h) } else { openrappter::checkin::turn_off(&h) };
            match r {
                Ok(()) => super::log_line(&format!("morning check-in {} by the owner", if openrappter::checkin::on(&h) { "on" } else { "off" })),
                Err(e) => super::log_line(&format!("could not change the morning check-in: {e}")),
            }
        }
        A::CardsPop => { a.quiet.resume(); a.quiet.save(&creature_home()); super::log_line("cards pop up again, by the owner"); }
        A::Summon => summon_from_rar(),
        A::About => show_about(a),
        A::Quit => { openrappter::premium::stop_pack(); std::process::exit(0); }
        A::Chat => chat_open(a, true),
        A::Tidy => show_tidy(a),
    }
    true
}

/// "Summon from RAR": the person asked by name, so only now answer "Summon it" from this Mac's browser (loopback, pairing key).
fn summon_from_rar() {
    std::thread::spawn(|| { let _ = openrappter::summon::serve(openrappter::record::default_home(), openrappter::summon::port()); });
    let k = openrappter::summon::key(&openrappter::record::default_home());
    open_url(&openrappter::summon::pair_link(openrappter::summon::port(), &k));
    open_url(&format!("{}/distros.html", openrappter::summon::RAR));
}

/// The Ask home page (controllers/ask writes it) is the only page whose taps may run the app's own actions.
fn is_ask_home(sha: &str) -> bool {
    !sha.is_empty() && std::fs::read(creature_home().join("ask").join("home.html")).ok().and_then(|b| openrappter::ui_page::keep(&creature_home(), &b)).as_deref() == Some(sha)
}

/// Asked from the HTML card's box: the same as Return in the native one.
fn submit_text(a: &mut App, text: String) {
    let text = text.trim().to_string();
    if text.is_empty() { return; }
    acted(a);
    a.draft.clear();   // First: "Name me" puts words of its own there.
    if app_do(a, &text) { return; }
    a.asked = text.clone();
    a.creature.send(CreatureEvent::Submit(TalkMode::Ask, text));
}

/// The person did something: what was held back may now take the card's place (U1).
fn acted(a: &mut App) {
    a.steady.acted = Some(Instant::now());
    if a.steady.held > 0 { a.steady.held = 0; a.steady.held_key.clear(); a.shown_title.clear(); }
}

/// Presses that wait for the person (a save panel) or open a page run outside the face's own borrow, on the tick.
static DEFERRED: std::sync::Mutex<Vec<isize>> = std::sync::Mutex::new(Vec::new());

fn open_box(a: &mut App) { acted(a); a.open = true; a.creature.send(CreatureEvent::ShowInput); refresh(a, true); }
/// The card recorder (trace.rs): on, or off and saved to Downloads as one file to hand over.
fn record_toggle(a: &mut App) {
    if openrappter::trace::on() {
        let dir = std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join("Downloads")).unwrap_or_else(std::env::temp_dir);
        match openrappter::trace::stop(&dir) {
            Some(p) => { super::log_line(&format!("card recording saved: {}", p.display())); println!("recording saved: {}", p.display()); a.rec_saved = Some((format!("\u{2713} Saved to Downloads: {}", p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()), Instant::now())); }
            None => a.rec_saved = Some(("The recording could not be saved.".into(), Instant::now())),
        }
    } else { openrappter::trace::start(); }
    redraw(a);
}

fn close(a: &mut App) {
    // While recording, say who closed the card (the calls that led here), so a card that vanished can be traced.
    let by = if openrappter::trace::on() { std::backtrace::Backtrace::force_capture().to_string().lines().filter(|l| l.contains("mac_face::") && !l.contains("close")).take(4).map(|l| l.trim().to_string()).collect::<Vec<_>>().join(" < ") } else { String::new() };
    openrappter::trace::note("closed", serde_json::json!({"pinned": a.pinned, "by": by}));
    a.pinned = false;
    if std::mem::take(&mut a.unasked) {
        if a.quiet.dismissed() { super::log_line("three cards in a row closed without a look: cards now wait for a click"); println!("quiet: cards now wait for a click"); }
        a.quiet.save(&creature_home());
    }
    let v = a.creature.view();
    match openrappter::steady::put_away(a.steady.card.as_ref(), v.need.as_ref(), &v.waiting) {
        Some(n) => a.creature.send(CreatureEvent::Later(n)),   // Escape on a card means "not now"; nothing is answered
        None => { a.open = false; a.ais = None; a.creature.send(CreatureEvent::DismissLine); }
    }
    a.panel.orderOut(None); a.shown.clear(); a.steady.shown_need = None; a.steady.card = None; acted(a);
}

fn send_typed(a: &mut App) {
    let Some(t) = a.input.clone() else { return };
    let text = t.stringValue().to_string().trim().to_string();
    if text.is_empty() { return; }
    // The box empties for the next question; the one just asked shows above its answer.
    t.setStringValue(&NSString::from_str(""));
    if app_do(a, &text) { return; }
    a.asked = text.clone();

    a.creature.send(CreatureEvent::Submit(TalkMode::Ask, text));
}

/// The typed line on a card goes back as the answer: its label is the words, its action the card's steer.
fn steer(a: &mut App) {
    let Some(t) = a.steer_field.clone() else { return };
    let words = t.stringValue().to_string().trim().to_string();
    if words.is_empty() { return; }
    send_steer(a, &words);
}
fn send_steer(a: &mut App, words: &str) {
    if let Some(n) = on_screen(a) { if let Some(action) = n.steer.clone() {
        println!("steered: {words} on {}", n.id);
        a.creature.send(CreatureEvent::Answer(n.clone(), openrappter::needs::NeedOption::new(words).action(&action)));
    } }
}

/// U1: the card on screen may have been handled elsewhere while it was held; its buttons never answer the next one.
/// None (and the next card shown) when that happened.
fn on_screen(a: &mut App) -> Option<openrappter::needs::Need> {
    if openrappter::steady::unread(a.steady.came.map(|t| t.elapsed())) { println!("pressed as {:?} came: not taken", a.steady.shown_need); return None; }
    let v = a.creature.view();
    let card = openrappter::steady::meant(a.steady.card.as_ref(), v.need.as_ref(), &v.waiting);
    if card.is_none() && a.steady.shown_need.is_some() {
        println!("pressed on {:?}, already handled; showing the next card", a.steady.shown_need);
        refresh(a, true);
    }
    card
}

fn choose(a: &mut App, i: isize) {
    if let Some(n) = on_screen(a) { if let Some(o) = n.opts.get(i.max(0) as usize) { answer_need(a, &n, o); } }
}
/// The person's answer to a card, from its panel or from the window.
fn answer_need(a: &mut App, n: &openrappter::needs::Need, o: &openrappter::needs::NeedOption) {
        println!("pressed: {} on {}", o.label, n.id);
        a.creature.send(CreatureEvent::Answer(n.clone(), o.clone()));
        if let Some(tag) = o.action.as_deref().and_then(|x| x.strip_prefix("update:")) { update_now(tag); }
        if let Some((name, ms)) = o.action.as_deref().and_then(|x| x.strip_prefix("layer-allow:")).and_then(|x| x.split_once(':')) {
            let ms: Vec<String> = ms.split(',').map(str::to_string).collect();
            if openrappter::layers::allow(&creature_home(), name, &ms).is_ok() { super::log_line(&format!("layer allowed: {name} {}", ms.join(","))); }
        }
}

/// "Update": the same updater as `--update` (the whole notarized app), then open the new one and step aside.
fn update_now(tag: &str) {
    let tag = tag.to_string();
    std::thread::spawn(move || {
        let Ok(me) = std::env::current_exe() else { return };
        super::log_line(&format!("updating to {tag}"));
        // The updater ends this app, opens the new one, and brings this one back when the new one does not answer.
        let ok = std::process::Command::new(&me).arg("--update").status().map(|s| s.success()).unwrap_or(false);
        if !ok { super::log_line("update did not finish; nothing changed"); }
    });
}

/// What the creature has right now: faked for proofs, else read without ever prompting.
fn granted(a: &App) -> Granted {
    if let Some(f) = std::env::var("OPENRAPPTER_PERMS_FAKE").ok().as_deref().and_then(|f| f.strip_prefix('@')) { return Granted::parse(&std::fs::read_to_string(f).unwrap_or_default()); }
    if let Some(g) = a.perms_fake { return g; }
    #[link(name = "ApplicationServices", kind = "framework")] unsafe extern "C" { fn AXIsProcessTrusted() -> bool; }
    #[link(name = "CoreGraphics", kind = "framework")] unsafe extern "C" { fn CGPreflightScreenCaptureAccess() -> bool; }
    #[link(name = "AVFoundation", kind = "framework")] unsafe extern "C" {}
    let mic = objc2::runtime::AnyClass::get(c"AVCaptureDevice").map(|c| { let n: isize = unsafe { msg_send![c, authorizationStatusForMediaType: &*NSString::from_str("soun")] }; n == 3 }).unwrap_or(false);
    Granted { mic, screen: unsafe { CGPreflightScreenCaptureAccess() }, ax: unsafe { AXIsProcessTrusted() } }
}

/// Every few seconds: is there a screen or one card to show? (perms::what_to_show holds the whole rule.)
fn check_perms(a: &mut App) {
    if a.perms_at.map(|t| t.elapsed() < Duration::from_secs(5)).unwrap_or(false) { return; }
    a.perms_at = Some(Instant::now());
    // What was put off in the opening is not asked for again; it stays in the menu. While the opening shows, it asks.
    let g = granted(a);
    if a.opening.plan.noticed(g) { a.opening.plan.save(&a.root); }
    let later: Vec<Show> = a.perms_later.iter().copied().chain(a.opening.plan.put_off().into_iter().map(Show::Fix)).collect();
    let show = perms::what_to_show_unless(perms::opened(&a.root), g, &later).filter(|s| *s != Show::Open && !opening::busy(a));
    if show != a.perm { println!("perms: {:?}", show); a.perm = show; }
}

/// Ask for one thing, as Setup.swift did: microphone = macOS's box the first time; typing = macOS's box and its
/// Settings pane; screen = macOS's box, Settings only if that didn't take; anything else = its Settings pane.
fn ask_for(a: &App, p: Perm) {
    if a.perms_fake.is_some() { println!("ask: {:?} (fake: macOS not asked)", p); return; }
    #[link(name = "CoreGraphics", kind = "framework")] unsafe extern "C" { fn CGRequestScreenCaptureAccess() -> bool; }
    #[link(name = "ApplicationServices", kind = "framework")] unsafe extern "C" { fn AXIsProcessTrustedWithOptions(o: *const AnyObject) -> bool; }
    match p {
        Perm::Microphone if mic_never_asked() => ask_mic(),
        Perm::Accessibility => {
            let opts = objc2_foundation::NSDictionary::from_slices(&[&*NSString::from_str("AXTrustedCheckOptionPrompt")], &[&*Retained::into_super(Retained::into_super(objc2_foundation::NSNumber::new_bool(true)))]);
            unsafe { AXIsProcessTrustedWithOptions(Retained::as_ptr(&opts) as *const AnyObject); }
            open_url(p.settings_url());
        }
        Perm::Screen => { if !unsafe { CGRequestScreenCaptureAccess() } { open_url(p.settings_url()); } }
        _ => open_url(p.settings_url()),
    }
}

/// "Later": the card goes away until the app next starts.
fn perm_later(a: &mut App) {
    if let Some(s) = a.perm { a.perms_later.push(s); println!("perms: later {:?}", s); }
    a.perm = None; close(a);
}

/// Has macOS never been asked about the microphone? (Then only asking puts OpenRappter in the Microphone list.)
fn mic_never_asked() -> bool {
    objc2::runtime::AnyClass::get(c"AVCaptureDevice").map(|c| { let n: isize = unsafe { msg_send![c, authorizationStatusForMediaType: &*NSString::from_str("soun")] }; n == 0 }).unwrap_or(false)
}
/// Ask macOS for the microphone: its own "allow" box, which also adds OpenRappter to the Microphone list.
fn ask_mic() {
    if let Some(c) = objc2::runtime::AnyClass::get(c"AVCaptureDevice") {
        let done = block2::RcBlock::new(|ok: objc2::runtime::Bool| { println!("mic asked: {}", if ok.as_bool() { "allowed" } else { "not allowed" }); });
        unsafe { let _: () = msg_send![c, requestAccessForMediaType: &*NSString::from_str("soun"), completionHandler: &*done]; }
    }
}

/// The one fix card's button: ask for that one thing (ask_for).
fn fix_perm(a: &mut App) { if let Some(Show::Fix(p)) = a.perm { opening::access(a, p); } }
fn open_url(u: &str) { if !openrappter::no_ui::allow_or_say(&format!("opened {u}")) { return; } let _ = std::process::Command::new("/usr/bin/open").arg(u).spawn(); }

/// Proof: `OPENRAPPTER_WINDOW_IDS=1` prints the creature's own window numbers when what is shown changes, so a
/// picture can take only those windows (`screencapture -l`), never the rest of the screen.
fn tell_ids(a: &mut App) {
    if std::env::var("OPENRAPPTER_WINDOW_IDS").is_err() { return; }
    let dino = a.dino.window().map(|w| w.windowNumber()).unwrap_or(0);
    let now = format!("dino={} panel={} shown={} look={}", dino, if a.panel.isVisible() { a.panel.windowNumber() } else { 0 }, a.panel.isVisible(), a.shown_title);
    if now != a.ids_told { println!("windows: {now}"); a.ids_told = now; }
}

/// Where the icon and the panel are, top-left based, for `screencapture -R`.
fn tell_where(a: &App) {
    let Some(screen) = NSScreen::mainScreen(mtm()) else { return };
    let h = screen.frame().size.height;
    let top = |r: NSRect| (r.origin.x, h - r.origin.y - r.size.height, r.size.width, r.size.height);
    if let Some(i) = Some(a.dino.clone()).and_then(|b| b.window()) { let r = top(i.frame()); println!("icon at {:.0},{:.0},{:.0},{:.0}", r.0, r.1, r.2, r.3); }
    let r = top(a.panel.frame()); println!("panel at {:.0},{:.0},{:.0},{:.0}", r.0, r.1, r.2, r.3); eprintln!("panel shown: {} key: {}", a.panel.isVisible(), a.panel.isKeyWindow());
}

thread_local! { static OPEN_MENU: RefCell<Option<Retained<objc2_app_kit::NSMenu>>> = const { RefCell::new(None) }; }

/// Proof only, on a computer nobody sits at (`OPENRAPPTER_MENU_MOUSE`): a real right click on the dino. macOS 26 shuts a menu
/// at once that was opened without one, and then the check said of every line that nothing happens (25 December 2026).
fn right_click() {
    #[repr(C)] #[derive(Clone, Copy)] struct At { x: f64, y: f64 }
    #[link(name = "CoreGraphics", kind = "framework")] unsafe extern "C" {
        fn CGEventCreateMouseEvent(source: *const std::ffi::c_void, kind: u32, at: At, button: u32) -> *mut std::ffi::c_void;
        fn CGEventPost(tap: u32, event: *mut std::ffi::c_void);
    }
    let mut at = None;
    with_app(|a| if let (Some(s), Some(w)) = (NSScreen::mainScreen(mtm()), a.dino.window()) {
        let f = w.frame(); at = Some(At { x: f.origin.x + f.size.width / 2.0, y: s.frame().size.height - f.origin.y - f.size.height / 2.0 });
    });
    let Some(at) = at else { println!("menu: no dino to click"); return };
    // The pointer goes there, then the right button down and up.
    std::thread::spawn(move || for kind in [5, 3, 4] { unsafe { CGEventPost(0, CGEventCreateMouseEvent(std::ptr::null(), kind, at, 1)); } std::thread::sleep(Duration::from_millis(60)); });
}

/// Proof only: `OPENRAPPTER_MENU_DO="Chat"` opens the creature's own menu after 3 s, the way a right click does, and
/// chooses that line while the menu is open. Then it says what is on the screen, and quits. `?` only tells the lines.
fn menu_proof() {
    let Some(pick) = std::env::var("OPENRAPPTER_MENU_DO").ok().filter(|s| !s.is_empty()) else { return };
    let after = |secs: f64, f: Box<dyn Fn()>| {
        let block = block2::RcBlock::new(move |_t: std::ptr::NonNull<NSTimer>| f());
        // Common modes: it also fires while a menu is open.
        unsafe { let t = NSTimer::timerWithTimeInterval_repeats_block(secs, false, &block); objc2_foundation::NSRunLoop::mainRunLoop().addTimer_forMode(&t, objc2_foundation::NSRunLoopCommonModes); }
    };
    if pick == "?" {
        return after(3.0, Box::new(|| {
            with_app(|a| for i in more_menu(a).itemArray().iter().filter(|i| !i.isSeparatorItem()) { println!("line: {}", i.title()); });
            std::process::exit(0);
        }));
    }
    after(3.0, Box::new(|| if std::env::var("OPENRAPPTER_MENU_MOUSE").is_ok() { right_click() } else { menu_open() }));
    after(4.0, Box::new(move || OPEN_MENU.with(|m| {
        let Some(menu) = m.borrow().clone() else { println!("menu: never opened"); return };
        let i = menu.indexOfItemWithTitle(&NSString::from_str(&pick));
        println!("menu: open with {} lines, chose \"{pick}\" ({i})", menu.numberOfItems());
        if i < 0 { menu.cancelTracking(); return; }
        with_app(|a| println!("menu: chosen at {:.1}s", a.started.elapsed().as_secs_f64()));
        // Real keys into the open menu: down to the line, then Return.
        let app = NSApplication::sharedApplication(mtm());
        let lines = (0..=i).filter(|k| menu.itemAtIndex(*k).is_some_and(|m| !m.isSeparatorItem())).count();
        let key = |chars: &str, code: u16| for kind in [objc2_app_kit::NSEventType::KeyDown, objc2_app_kit::NSEventType::KeyUp] {
            let c = NSString::from_str(chars);
            if let Some(e) = objc2_app_kit::NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(kind, NSPoint::new(0.0, 0.0), objc2_app_kit::NSEventModifierFlags::empty(), 0.0, 0, None, &c, &c, false, code) { app.postEvent_atStart(&e, false); }
        };
        for _ in 0..lines { key("\u{F701}", 125); }
        key("\r", 36);
    })));
    after(7.0, Box::new(|| {
        with_app(|a| {
            let chat = a.chat.as_ref().and_then(|c| c.ns_window().ok()).map(|p| { let w = unsafe { &*p.cast::<NSWindow>() }; w.isVisible() && w.isOnActiveSpace() }).unwrap_or(false);
            println!("after the menu: looking at {}", a.ais.as_ref().and_then(|s| s.lock().ok().and_then(|g| g.as_ref().map(|s| s.key()))).unwrap_or_else(|| "no sheet".into()));
            println!("after the menu: check-in {}", if openrappter::checkin::on(&creature_home()) { "on" } else { "off" });
            println!("after the menu: cards {}", if a.quiet.quiet { "stay in line" } else { "pop up" });
            println!("after the menu: setup {}", if opening::busy(a) { "shown" } else { "not shown" });
            println!("after the menu: chat {}, card {}", if chat { "shown" } else { "not shown" }, if a.panel.isVisible() { "shown" } else { "not shown" });
        });
        std::process::exit(0);
    }));
}

/// The proof hooks: drive the real box and the real buttons, exactly as a click would.
fn prove(a: &mut App) {
    // Proof only: `OPENRAPPTER_CLICK=<s>` clicks the creature once after s seconds (open the box, as the person would).
    static CLICKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if let Some(s) = std::env::var("OPENRAPPTER_CLICK").ok().and_then(|s| s.parse::<f64>().ok()) {
        if a.started.elapsed().as_secs_f64() > s && !CLICKED.swap(true, std::sync::atomic::Ordering::Relaxed) { println!("clicked the creature"); open_box(a); show_waiting(a); }
    }
    // A bare proof run stays 12 s (long enough for little life at 8 s); `OPENRAPPTER_POKE=<n>` pokes it n times at 2 s.
    if a.proof.ask.is_none() && a.proof.press.is_none() {
        if let Some(n) = std::env::var("OPENRAPPTER_POKE").ok().and_then(|s| s.parse::<u32>().ok()) { if a.poked_at.is_none() && a.started.elapsed() > Duration::from_secs(2) { a.pokes = n; a.poked_at = Some(Instant::now()); } }
        let lived = a.shot.contains("little life") || std::env::var("OPENRAPPTER_MOOD_SHOTS").is_err();
        if a.proof.exit && ((lived && a.started.elapsed() > Duration::from_secs(12)) || a.started.elapsed() > Duration::from_secs(100)) { std::process::exit(0); }
        return;
    }
    // `OPENRAPPTER_PRESS="Earlier asks"`: open past asks and print the list page; press Older and print it; open the
    // first row and print it; Back; Show test asks and print; then quit. Plumbing for proofs only.
    if a.proof.press.as_deref() == Some("Earlier asks") {
        use std::sync::atomic::{AtomicU8, Ordering}; static STAGE: AtomicU8 = AtomicU8::new(0);
        let t = a.started.elapsed().as_secs_f64(); let st = STAGE.load(Ordering::Relaxed);
        // Each step waits for the page to report what it shows (the seal line), then prints the page's own items.
        let say = |a: &App, what: &str| if let Some(p) = past_now(a) {
            let asks: Vec<String> = a.frame.shown.iter().filter_map(|k| k.parse::<usize>().ok()).filter_map(|i| p.turns.get(i)).map(|t| openrappter::past::one_line(&t.asked, 50)).collect();
            println!("=== {what} ===\n{}\n[page shows: {}]", past_text(&p), asks.join(" | "));
        };
        // A step runs once the page has reported what it shows for the step before (and 1.5 s have passed).
        static SEEN: std::sync::Mutex<(usize, f64)> = std::sync::Mutex::new((0, 0.0));
        let (seen, at) = *SEEN.lock().unwrap();
        let fresh = a.frame.reports > seen && t - at > 1.5;
        let next = |a: &App, n: u8| { *SEEN.lock().unwrap() = (a.frame.reports, t); STAGE.store(n, Ordering::Relaxed); };
        let steps: [(&str, &str); 6] = [
            ("shown", "window.postMessage({type:'rapp:invoke',id:'p1',args:{action:'older'}},'*')"),
            ("older", "window.postMessage({type:'rapp:invoke',id:'p0',args:{action:'delete_everything'}},'*'); window.postMessage({type:'rapp:invoke',id:'p2',args:{action:'newer'}},'*')"),
            ("newer", "document.querySelector('[data-item]').click()"),
            ("opened first row", "window.postMessage({type:'rapp:invoke',id:'p3',args:{action:'back'}},'*')"),
            ("back", "window.postMessage({type:'rapp:invoke',id:'p4',args:{action:'show_test_asks'}},'*')"),
            ("show test asks", ""),
        ];
        if st == 0 && t > 2.0 { show_past(a); next(a, 1); }
        else if (1..=6).contains(&st) && fresh { let (what, js) = steps[st as usize - 1]; say(a, what); if !js.is_empty() { frame_js(a, js); } next(a, st + 1); }
        else if st == 7 && a.proof.exit { std::process::exit(0); }
        else if t > 50.0 { println!("proof timed out at step {st}"); std::process::exit(1); }
        return;
    }
    let v = a.creature.view();
    let now = format!("{:?} {}", v.posture, v.line.replace('\n', " "));
    if a.proof.last != now { eprintln!("seen: {now}"); a.proof.last = now; }
    if let Some(q) = a.proof.ask.clone() {
        if !a.proof.sent && a.started.elapsed() > Duration::from_secs(2) && v.posture == Posture::Idle && v.need.is_none() {
            open_box(a);
            match &a.input { Some(t) if !card_html(a) => { t.setStringValue(&NSString::from_str(&q)); send_typed(a); } _ => submit_text(a, q.clone()) }
            a.proof.sent = true; println!("typed: {q}");
        } else if a.proof.sent && v.posture == Posture::Thinking { a.proof.saw_thinking = true; }
        else if a.proof.saw_thinking && v.posture != Posture::Thinking && a.proof.done_at.is_none() {
            println!("answered: {}", v.line.replace('\n', " "));
            a.proof.done_at = Some(Instant::now());
        }
    }
    if let Some(p) = a.proof.press.clone() {
        if let Some(n) = &v.need {
            let at = *a.proof.card_at.get_or_insert_with(Instant::now);
            if !a.proof.told && at.elapsed().as_secs_f64() > 0.5 { println!("card: {}", n.title); tell_where(a); a.proof.told = true; }
            if !a.proof.pressed && at.elapsed().as_secs_f64() > a.proof.hold.max(0.6) {   // As late as a person: a card that has just come takes no press.
                if let (Some(w), true) = (a.proof.steer.clone(), n.steer.is_some()) { send_steer(a, &w); a.proof.pressed = true; }
                else if let Some(i) = n.opts.iter().position(|o| o.label == p) { choose(a, i as isize); a.proof.pressed = true; }
            }
        } else if a.proof.pressed && a.proof.done_at.is_none() { println!("card answered and gone"); a.proof.done_at = Some(Instant::now()); }
    }
    if !a.proof.told && a.proof.done_at.map(|t| t.elapsed().as_secs_f64() > 0.5).unwrap_or(false) { tell_where(a); a.proof.told = true; }
    let hold = if a.proof.press.is_some() { 0.5 } else { a.proof.hold };
    if a.proof.exit && a.proof.done_at.map(|t| t.elapsed().as_secs_f64() > hold).unwrap_or(false) { std::process::exit(0); }
    if a.proof.exit && a.started.elapsed() > Duration::from_secs(240) { println!("gave up: nothing answered in time"); std::process::exit(1); }
}

pub fn run() {
    super::log_line("started on the Mac");
    openrappter::spoke_first::begin(&creature_home());
    let mtm = mtm();
    // `--box <folder>` points at another needs box (for trying it out without touching the real one).
    let args: Vec<String> = std::env::args().collect();
    let given = args.iter().position(|a| a == "--box").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let root = given.as_ref().and_then(|b| b.parent().map(|p| p.to_path_buf())).unwrap_or_else(|| home().join(".openrappter"));
    // A copy given its own box keeps its own Record too (record::default_home reads this).
    if given.is_some() { unsafe { std::env::set_var("OPENRAPPTER_HOME", &root); } }
    let needs = given.unwrap_or_else(|| root.join("needs"));
    let _ = std::fs::create_dir_all(&needs);
    // One copy per home: a second launch leaves quietly (three copies once stacked up on the owner's menu bar).
    let lock = std::fs::OpenOptions::new().create(true).write(true).open(root.join("face.lock"));
    let _held = match lock { Ok(f) => match f.try_lock() { Ok(()) => Some(f), Err(_) => { eprintln!("OpenRappter is already running here."); return; } }, Err(_) => None };
    let _ = std::fs::remove_file(closed_mark());
    // It must never be the reason the Mac is slow: over 20% of the processor for a minute, it switches itself off.
    openrappter::cpu_guard::watch(|| { super::log_line("over 20% of the processor for a minute: switched myself off"); openrappter::cpu_guard::disable(&home()); stay_closed(); std::process::exit(0); });
    // Decide and Ask run here, in the app's own controllers: nothing outside the app keeps them going.
    let _ = openrappter::mind::controllers_home(&root);
    openrappter::steady::keep_controllers(root.clone());
    // The doors: a knock from a new caller becomes a card in the same box. If another OpenRappter already answers
    // the door on this Mac, it keeps it; this face just reads the same box.
    let sock = root.join("doors.sock");
    let _line = if openrappter::line::call(&sock, r#"{"op":"ping"}"#).is_ok() { None } else {
        let record = if root == home().join(".openrappter") { Record::of_this_device() } else { Record::in_dir(&root) };
        let server = DoorServer::new(DoorAllowList::new(root.join("doors-allow.json")), record.clone());
        let ask = Approval::new(needs.clone(), Duration::from_secs(120), record);
        server.set_approve(move |c, door| ask.ask(c, door));
        openrappter::device::install(&server);
        DoorLine::start(server, &sock).ok()
    };
    // The mind named for this run, else this creature's own Brainstem. On the Mac a named mind is the only one tried,
    // so a run can show the creature hungry without stopping any Brainstem.
    let named = std::env::var("OPENRAPPTER_MIND").ok().filter(|s| !s.is_empty());
    let own = named.is_none();
    let mut minds = Brainstems::new(named.map(|m| vec![m]).unwrap_or_else(|| vec![openrappter::mind::own_mind_url()]));
    // Not pinned to one mind: the Brainstem the person chose (estate.rs) comes first, and every other Brainstem on
    // this Mac is offered once, on load, so the person only ever talks to the creature.
    if own { minds.choice = Some(root.clone()); openrappter::estate::offer_on_load(root.clone()); }
    // Its own mind lives in this program (one_mind.rs) and opens at once, so the first question is quick.
    if own {
        minds.start = Some(Box::new(openrappter::one_mind::wake));
        std::thread::spawn(openrappter::one_mind::wake);
    }
    // Working with the person's other computers, once they turned that on (hive.rs).
    if own { openrappter::hive::keep(root.clone()); }
    openrappter::stack::keep_in_step(root.clone(), std::time::Duration::from_secs(30));
    // Proof: `OPENRAPPTER_ERRAND="<words>"` gives it one errand to do on its own, the way a person would.
    if let Some(w) = std::env::var("OPENRAPPTER_ERRAND").ok().filter(|s| !s.is_empty()) { let j = openrappter::jobs::JobBox::new(&root).add(&w, None); println!("errand queued: {}", j.id); }
    let mind = Arc::new(minds);
    let creature = Driver::start_with_hands(mind.clone(), needs, root.join("chats"), Arc::new(|| {}), Arc::new(openrappter::driver::DeviceHands),
        if openrappter::no_ui::allowed() { Arc::new(openrappter::senses::MacSenses) } else { Arc::new(openrappter::senses::NoSenses) });
    // While the person is in the window, holding the keys is holding its round button: one talk, not two.
    let (tell, hears) = (creature.teller(), creature.listening_probe());
    let held = std::sync::atomic::AtomicBool::new(false);
    let keys = openrappter::senses::follow_keys(move |e| {
        use std::sync::atomic::Ordering::SeqCst;
        if opening::key(&e) { return; }
        let down = match e { CreatureEvent::KeyDown(TalkMode::Ask) => true, CreatureEvent::KeyUp(TalkMode::Ask) => false, e => return tell(e) };
        let here = if down { CHAT_FRONT.load(SeqCst) } else { held.load(SeqCst) };
        held.store(down && here, SeqCst);
        match CHAT_WIN.get().filter(|_| here) {
            Some(w) => { let _ = w.eval(openrappter::chat::event_script(&serde_json::json!({"type": "hold", "down": down}))); }
            None => tell(if down { CreatureEvent::KeyDown(TalkMode::Ask) } else { CreatureEvent::KeyUp(TalkMode::Ask) }),
        }
    }, move || hears() || CHAT_HEARS.load(std::sync::atomic::Ordering::SeqCst));
    // The first win: once its mind is ready, one card shows what it can be fed (feed.rs).
    if own { openrappter::feed::offer_when_ready(root.clone(), creature.ready_probe()); }
    if own { openrappter::given::warm(root.clone()); }

    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![chat_request, opening::opening_request])
        // The pages it drew, for the frames in the window (ui_page.rs, `PLACE`): only a kept page that passed its check.
        .register_asynchronous_uri_scheme_protocol("drawn", |ctx, ask, answer| {
            let sha = if ctx.webview_label() == "chat" { ask.uri().path().trim_start_matches('/').to_string() } else { String::new() };
            std::thread::spawn(move || {
                let page = openrappter::ui_page::framed(&creature_home(), &sha);
                let r = tauri::http::Response::builder().status(if page.is_some() { 200 } else { 404 })
                    .header("Content-Type", "text/html; charset=utf-8").header("Content-Security-Policy", openrappter::ui_page::csp(&[])).header("Cache-Control", "no-store");
                if let Ok(r) = r.body(page.unwrap_or_default().into_bytes()) { answer.respond(r); }
            });
        })
        .setup(setup_chat)
        .build(tauri::generate_context!())
        .expect("OpenRappter desktop");
    match openrappter::senses::hold_keys(keys) { 3 => {} n => eprintln!("openrappter: {n} of 3 hold keys are mine") }
    let face = Face::new(mtm);
    // Where it lives: on a Mac with a notch, its own small window just under the notch (a full menu bar would hide a
    // menu-bar item there). Otherwise, as a fallback, a menu-bar item: one fixed width, two emoji wide.
    let screen = NSScreen::mainScreen(mtm).expect("a screen");
    // Owner 2026-12-05: "make it a real menu bar". A real menu-bar icon always; the notch spot only when asked for.
    let notched = screen.safeAreaInsets().top > 0.0 && std::env::var("OPENRAPPTER_NOTCH").is_ok();
    let (item, dino, perch) = if notched {
        let f = screen.frame(); let bar = f.origin.y + f.size.height - screen.visibleFrame().origin.y - screen.visibleFrame().size.height;
        let (l, r) = (screen.auxiliaryTopLeftArea(), screen.auxiliaryTopRightArea());
        let _ = l;
        let (x, y, w, h) = openrappter::driver::ear_frame((f.origin.x, f.origin.y, f.size.width, f.size.height), r.origin.x, bar, EAR_W, EAR_OVERLAP);
        let size = (w, h);
        let perch = NSPanel::initWithContentRect_styleMask_backing_defer(NSPanel::alloc(mtm), NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)),
            NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel, objc2_app_kit::NSBackingStoreType::Buffered, false);
        perch.setLevel(objc2_app_kit::NSStatusWindowLevel);   // above windows, never in the menu bar's way
        perch.setOpaque(false); perch.setBackgroundColor(Some(&NSColor::clearColor())); perch.setHasShadow(false);   // see-through: it sits in the menu bar like any icon
        perch.setHidesOnDeactivate(false);
        perch.setCollectionBehavior(objc2_app_kit::NSWindowCollectionBehavior::CanJoinAllSpaces | objc2_app_kit::NSWindowCollectionBehavior::Stationary
            | objc2_app_kit::NSWindowCollectionBehavior::IgnoresCycle | objc2_app_kit::NSWindowCollectionBehavior::FullScreenAuxiliary);
        let b = unsafe { NSButton::buttonWithTitle_target_action(&NSString::from_str(""), Some(&face), Some(sel!(iconClicked:)), mtm) };
        b.setBordered(false);
        b.sendActionOn(objc2_app_kit::NSEventMask::LeftMouseUp | objc2_app_kit::NSEventMask::RightMouseUp);
        b.setFrame(NSRect::new(NSPoint::new(EAR_OVERLAP, 0.0), NSSize::new(size.0 - EAR_OVERLAP, size.1)));
        let holder = NSView::initWithFrame(NSView::alloc(mtm), NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(size.0, size.1)));
        holder.addSubview(&b);
        perch.setContentView(Some(&holder));
        perch.orderFrontRegardless();
        (None, b, Some(perch))
    } else {
        let item = NSStatusBar::systemStatusBar().statusItemWithLength(ITEM_WIDTH);
        // A trial beside a person at work (scripts/proof-chat-window.sh) puts no second dino in their bar.
        if std::env::var("OPENRAPPTER_UNSEEN").is_ok() && !openrappter::no_ui::allowed() { item.setVisible(false); }
        else { item.setAutosaveName(Some(&NSString::from_str("OpenRappterCreature"))); }   // keeps its place in the bar
        let b = item.button(mtm).expect("a menu-bar button");
        unsafe { b.setTarget(Some(&face)); b.setAction(Some(sel!(iconClicked:))); }
        b.sendActionOn(objc2_app_kit::NSEventMask::LeftMouseUp | objc2_app_kit::NSEventMask::RightMouseUp);
        (Some(item), Retained::into_super(b), None)
    };
    let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
    let panel: Retained<Panel> = unsafe { msg_send![Panel::alloc(mtm), initWithContentRect: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(WIDTH + 36.0, 60.0)), styleMask: style, backing: objc2_app_kit::NSBackingStoreType::Buffered, defer: false] };
    panel.setLevel(NSFloatingWindowLevel);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(true);
    panel.setHidesOnDeactivate(false);
    unsafe { panel.setReleasedWhenClosed(false); }
    panel.setDelegate(Some(ProtocolObject::from_ref(&*face)));
    let env = |k: &str| std::env::var(k).ok().filter(|s| !s.is_empty());
    let proof = Proof { ask: env("OPENRAPPTER_TYPE"), press: env("OPENRAPPTER_PRESS"), steer: env("OPENRAPPTER_STEER"), exit: env("OPENRAPPTER_DEMO_EXIT").is_some(), hold: env("OPENRAPPTER_DEMO_HOLD").and_then(|s| s.parse().ok()).unwrap_or(2.0), ..Default::default() };
    let timer_target = face.clone();
    APP.with(|c| *c.borrow_mut() = Some(App { creature, open: false, shown: String::new(), item, dino, _perch: perch, root: root.clone(), perm: None, perms_fake: env("OPENRAPPTER_PERMS_FAKE").map(|s| Granted::parse(&s)), perms_at: None, perms_later: vec![], ids_told: String::new(), panel, input: None, steer_field: None, shown_title: String::new(), proud_since: None, idle_since: Instant::now(), pokes: 0, poked_at: None, seed: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(7), face, started: Instant::now(), proof, asked: String::new(), shot: Default::default(), ais: None, details: false, pinned: false, rec_saved: None, rec_seen: (None, 0, (-1, -1)), web: None, frame: Default::default(), page_web: None, page_bridge: None, page: Default::default(), mind, unasked: false, quiet: openrappter::quiet::Quiet::load(&root), draft: String::new(), pops: Default::default(), wins: vec![], closing: vec![], steady: Default::default(), chat: None, chat_card: None, chat_badge: 0, chat_seen: vec![], opening: opening::State::load(&root) }));
    // The very first launch of a new install is the opening's (mac_opening.rs, `first`); it opens when the app is ready.
    // Where nothing may surface, the welcome waits in the card as before.
    if !openrappter::no_ui::allowed() && openrappter::onboard::first_launch(&creature_home()) { println!("first launch: the welcome is waiting"); }
    click_elsewhere_closes();
    menu_proof();
    unsafe { NSTimer::scheduledTimerWithTimeInterval_target_selector_userInfo_repeats(0.25, &timer_target, sel!(tick:), None, true); }
    // Command-Q, or Quit in the window's own menu.
    app.run(|_, e| if let tauri::RunEvent::Exit = e { stay_closed(); });
}


#[repr(C)]
#[derive(Clone, Copy)]
struct CgRect { x: f64, y: f64, w: f64, h: f64 }
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGWindowListCreateImage(bounds: CgRect, list: u32, window: u32, image: u32) -> *mut std::ffi::c_void;
    fn CGImageRelease(image: *mut std::ffi::c_void);
}

/// The card window as a JPEG: only this app's own window, by its number (no other window is ever captured).
fn panel_jpeg(a: &App) -> Option<Vec<u8>> {
    let null = CgRect { x: f64::INFINITY, y: f64::INFINITY, w: 0.0, h: 0.0 };
    // including-window only (1<<3); ignore framing (1<<0) | nominal resolution (1<<4)
    let img = unsafe { CGWindowListCreateImage(null, 1 << 3, a.panel.windowNumber() as u32, (1 << 0) | (1 << 4)) };
    if img.is_null() { return None; }
    let out = unsafe {
        let rep: *mut AnyObject = msg_send![objc2::class!(NSBitmapImageRep), alloc];
        let rep: *mut AnyObject = msg_send![rep, initWithCGImage: img as *const std::ffi::c_void];
        let mut bytes = None;
        if !rep.is_null() {
            let q: *mut AnyObject = msg_send![objc2::class!(NSNumber), numberWithDouble: 0.55f64];
            let key = NSString::from_str("NSImageCompressionFactor");
            let props: *mut AnyObject = msg_send![objc2::class!(NSDictionary), dictionaryWithObject: q, forKey: &*key];
            let data: *mut AnyObject = msg_send![rep, representationUsingType: 3usize, properties: props];
            if !data.is_null() {
                let len: usize = msg_send![data, length];
                let ptr: *const u8 = msg_send![data, bytes];
                if !ptr.is_null() && len > 0 { bytes = Some(std::slice::from_raw_parts(ptr, len).to_vec()); }
            }
            let _: () = msg_send![rep, release];
        }
        bytes
    };
    unsafe { CGImageRelease(img) };
    out
}

/// While recording: the pointer anywhere over the card (native buttons too) and a picture of the card when it changed.
fn rec_tick(a: &mut App) {
    if let Ok(secs) = std::env::var("OPENRAPPTER_TRACE_PROOF").map(|v| v.parse::<u64>().unwrap_or(4)) {
        let up = a.started.elapsed();
        if up > Duration::from_secs(3) && up < Duration::from_secs(4) && !openrappter::trace::on() { openrappter::trace::start(); }
        if up > Duration::from_secs(3 + secs) && openrappter::trace::on() {
            if let Some(p) = openrappter::trace::stop(&std::env::temp_dir()) { println!("trace proof: {}", p.display()); }
        }
    }
    if !openrappter::trace::on() || !a.panel.isVisible() { a.rec_seen.0 = None; return; }
    let f = a.panel.frame();
    let m = objc2_app_kit::NSEvent::mouseLocation();
    let (x, y) = (m.x - f.origin.x, f.size.height - (m.y - f.origin.y));
    let at = (x.round() as i64, y.round() as i64);
    if x >= 0.0 && y >= 0.0 && x <= f.size.width && y <= f.size.height && at != a.rec_seen.2 {
        a.rec_seen.2 = at;
        openrappter::trace::note("native-move", serde_json::json!({"x": at.0, "y": at.1}));
    }
    if a.rec_seen.0.is_some_and(|t| t.elapsed() < Duration::from_millis(450)) { return; }
    a.rec_seen.0 = Some(Instant::now());
    let Some(jpg) = panel_jpeg(a) else { return };
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    jpg.hash(&mut h);
    let k = h.finish();
    if k == a.rec_seen.1 { return; }
    a.rec_seen.1 = k;
    let web = a.page_web.as_ref().map(|w| {
        let r = w.convertRect_toView(w.bounds(), None);
        serde_json::json!({"x": r.origin.x, "y": f.size.height - r.origin.y - r.size.height, "w": r.size.width, "h": r.size.height})
    });
    openrappter::trace::frame(f.size.width, f.size.height, &jpg, web);
}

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
    NSApplication, NSApplicationActivationPolicy, NSButton, NSColor, NSFloatingWindowLevel, NSFont, NSLayoutAttribute,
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
use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

const WIDTH: f64 = 360.0;
const ASK: isize = 51;
const STEER: isize = 52;
const OPEN: isize = 53;
const FIX: isize = 54;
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
    creature: Driver, open: bool, shown: String, item: Option<Retained<NSStatusItem>>, dino: Retained<NSButton>, _perch: Option<Retained<NSPanel>>, root: PathBuf, perm: Option<Show>, perms_fake: Option<Granted>, perms_at: Option<Instant>, ids_told: String,   // held so its window stays up
    panel: Retained<Panel>,
    input: Option<Retained<NSTextField>>, shown_title: String, steer_field: Option<Retained<NSTextField>>, proud_since: Option<Instant>, idle_since: Instant, pokes: u32, poked_at: Option<Instant>, seed: u64, face: Retained<Face>, started: Instant, proof: Proof, asked: String, shot: std::collections::HashSet<&'static str>,
}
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
        fn cancel(&self, _s: Option<&AnyObject>) { with_app(close); }
    }
);

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenRappterFace"]
    struct Face;

    impl Face {
        #[unsafe(method(tick:))]
        fn tick(&self, _t: &AnyObject) { with_app(|a| { check_perms(a); refresh(a, false); if a.panel.isVisible() { place(a); } tell_ids(a); prove(a); }); }
        #[unsafe(method(iconClicked:))]
        fn icon_clicked(&self, _s: &AnyObject) {
            let app = NSApplication::sharedApplication(mtm());
            let secondary = app.currentEvent().map(|e| e.r#type() == objc2_app_kit::NSEventType::RightMouseUp
                || e.modifierFlags().contains(objc2_app_kit::NSEventModifierFlags::Control)).unwrap_or(false);
            if secondary { with_app(more_menu); return; }
            with_app(|a| { a.pokes += 1; a.poked_at = Some(Instant::now()); if a.open { close(a) } else { open_box(a) } });
        }
        #[unsafe(method(quit:))]
        fn quit(&self, _s: &AnyObject) { std::process::exit(0); }
        #[unsafe(method(pressed:))]
        fn pressed(&self, sender: &NSButton) {
            let tag = sender.tag();
            with_app(|a| if tag == ASK { send_typed(a) } else if tag == STEER { steer(a) } else if tag == OPEN { open_rappter(a) } else if tag == FIX { fix_perm(a) } else { choose(a, tag - 100) });
        }
    }

    unsafe impl NSObjectProtocol for Face {}

    unsafe impl NSWindowDelegate for Face {
        /// A click anywhere else closes the box. A card stays until it is answered.
        #[unsafe(method(windowDidResignKey:))]
        fn did_resign_key(&self, _n: &NSNotification) { with_app(|a| if a.open && a.proof.ask.is_none() && a.creature.view().need.is_none() { close(a) }); }
    }
);

impl Face {
    fn new(mtm: MainThreadMarker) -> Retained<Self> { let this = Self::alloc(mtm).set_ivars(()); unsafe { msg_send![super(this), init] } }
}

fn with_app(f: impl FnOnce(&mut App)) { APP.with(|c| if let Ok(mut g) = c.try_borrow_mut() { if let Some(a) = g.as_mut() { f(a) } }); }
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
    if a.shown_title == t { return; }
    a.shown_title = t.clone();
    let said = match &v.mood { Some((_, w)) if !w.is_empty() && matches!(l, Look::Busy | Look::Proud) => w.clone(), _ => format!("OpenRappter: {}", l.word()) };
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
fn refresh(a: &mut App, focus: bool) {
    set_icon(a);
    let v = a.creature.view();
    let key = format!("{:?}|{:?}|{}|{}|{}|{:?}", a.perm, v.need.as_ref().map(|n| &n.id), v.line, a.open, v.accepts_input, v.posture);
    if key == a.shown && !focus { return; }
    let keep = a.input.as_ref().map(|t| t.stringValue().to_string()).unwrap_or_default();
    a.shown = key; a.input = None; a.steer_field = None;
    if a.perm.is_none() && v.need.is_none() && !a.open { a.panel.orderOut(None); return; }
    let mut parts: Vec<Retained<NSView>> = vec![];
    if let Some(show) = a.perm {
        // "Open the rappter": the one time it asks, saying plainly what each thing lets it do. Or, after that, the
        // one card for the first thing macOS took away.
        match show {
            Show::Open => {
                parts.push(label("Open the rappter", 17.0, true, 1));
                parts.push(label("macOS will ask you once for three things. After that I won't ask again.", 13.0, false, 3));
                for p in perms::ALL { parts.push(label(&format!("{}: lets me {}.", p.name(), p.lets_me()), 13.0, false, 3)); }
                parts.push(button(a, "Open the rappter", OPEN, true));
            }
            Show::Fix(p) => {
                let (t, line) = perms::fix_words(p);
                let w = label("Needs you", 12.0, false, 1); unsafe { let _: () = msg_send![&*w, setTextColor: &*NSColor::systemOrangeColor()]; } parts.push(w);
                parts.push(label(&t, 15.0, true, 2));
                parts.push(label(&line, 13.0, false, 4));
                parts.push(button(a, "Turn it back on", FIX, true));
            }
        }
    } else if let Some(n) = &v.need {
        // The words "needs you" live on the card (and in the tooltip), never in the bar. A job's receipt is not a need.
        if look(&v, false, false) == Look::NeedsYou { let w = label("Needs you", 12.0, false, 1); unsafe { let _: () = msg_send![&*w, setTextColor: &*NSColor::systemOrangeColor()]; } parts.push(w); }
        parts.push(label(&for_this_device(&n.title), 15.0, true, 4));
        if let Some(ctx) = n.ctx.as_deref().filter(|c| !c.is_empty()) { parts.push(label(&for_this_device(ctx), 13.0, false, 6)); }
        let first = n.opts.iter().position(|o| o.rec == Some(true)).unwrap_or(0);
        for (i, o) in n.opts.iter().enumerate() { parts.push(button(a, &for_this_device(&o.label), 100 + i as isize, i == first)); }
        // A card that can be steered takes one typed line too; Return sends it. It gets the keyboard only when clicked.
        if n.steer.is_some() {
            let t = NSTextField::textFieldWithString(&NSString::from_str(""), mtm());
            t.setPlaceholderString(Some(&NSString::from_str("Or say what to do instead")));
            unsafe { t.setTarget(Some(&a.face)); t.setAction(Some(sel!(pressed:))); }
            t.setTag(STEER);
            parts.push(view_of(t.clone()));
            a.steer_field = Some(t);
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
        let line = plain(&for_this_device(&v.line));
        if v.posture == Posture::Thinking || worth_showing(&line) {
            let rule = objc2_app_kit::NSBox::new(mtm()); rule.setBoxType(objc2_app_kit::NSBoxType::Separator);
            parts.push(view_of(rule));
        }
        if !a.asked.is_empty() && (v.posture == Posture::Thinking || worth_showing(&line)) {
            let q = NSTextField::wrappingLabelWithString(&NSString::from_str(&a.asked), mtm());
            q.setFont(Some(&NSFont::systemFontOfSize(13.0))); q.setTextColor(Some(&NSColor::secondaryLabelColor()));
            q.setPreferredMaxLayoutWidth(WIDTH); q.setMaximumNumberOfLines(2);
            parts.push(view_of(q));
        }
        if v.posture == Posture::Thinking { parts.push(label("Thinking\u{2026}", 13.0, false, 1)); }
        else if worth_showing(&line) { parts.push(label(&line, 14.0, false, 10)); }
    }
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
    if focus {
        NSApplication::sharedApplication(mtm()).activate();
        a.panel.makeKeyAndOrderFront(None);
        if let Some(t) = &a.input { a.panel.makeFirstResponder(Some(t)); }
    } else {
        a.panel.orderFrontRegardless();   // seen, but the keyboard stays where the person is working
        if let (Some(t), true) = (&a.input, a.panel.isKeyWindow()) { a.panel.makeFirstResponder(Some(t)); }
    }
}

/// Hanging from the icon.
fn place(a: &App) {
    let Some(screen) = NSScreen::mainScreen(mtm()) else { return };
    let area = screen.visibleFrame(); let f = a.panel.frame();
    let icon = Some(a.dino.clone()).and_then(|b| b.window()).map(|w| w.frame());
    let x = icon.map(|i| i.origin.x + i.size.width / 2.0 - f.size.width / 2.0).unwrap_or(area.origin.x + area.size.width - f.size.width - 16.0);
    let x = x.min(area.origin.x + area.size.width - f.size.width - 8.0).max(area.origin.x + 8.0);
    let top = icon.map(|i| i.origin.y).unwrap_or(area.origin.y + area.size.height).min(area.origin.y + area.size.height);
    a.panel.setFrameOrigin(NSPoint { x, y: top - f.size.height - 4.0 });
}

/// Right-click or Control-click on the icon: the few things behind it. Just Quit for now.
#[allow(deprecated)]   // the plain way to drop a menu from a status item that also opens the box on a click
fn more_menu(a: &mut App) {
    let menu = objc2_app_kit::NSMenu::new(mtm());
    let quit = unsafe { objc2_app_kit::NSMenuItem::initWithTitle_action_keyEquivalent(objc2_app_kit::NSMenuItem::alloc(mtm()), &NSString::from_str("Quit OpenRappter"), Some(sel!(quit:)), &NSString::from_str("q")) };
    unsafe { quit.setTarget(Some(&a.face)); }
    menu.addItem(&quit);
    match &a.item {
        Some(item) => item.popUpStatusItemMenu(&menu),
        None => { let _ = menu.popUpMenuPositioningItem_atLocation_inView(None, NSPoint::new(0.0, 0.0), Some(&a.dino)); }
    }
}

fn open_box(a: &mut App) { a.open = true; a.creature.send(CreatureEvent::ShowInput); refresh(a, true); }
fn close(a: &mut App) {
    match a.creature.view().need {
        Some(n) => a.creature.send(CreatureEvent::Later(n)),   // Escape on a card means "not now"; nothing is answered
        None => { a.open = false; a.creature.send(CreatureEvent::DismissLine); }
    }
    a.panel.orderOut(None); a.shown.clear();
}

fn send_typed(a: &mut App) {
    let Some(t) = a.input.clone() else { return };
    let text = t.stringValue().to_string().trim().to_string();
    if text.is_empty() { return; }
    // The box empties for the next question; the one just asked shows above its answer.
    t.setStringValue(&NSString::from_str("")); a.asked = text.clone();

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
    if let Some(n) = a.creature.view().need { if let Some(action) = n.steer.clone() {
        println!("steered: {words} on {}", n.id);
        a.creature.send(CreatureEvent::Answer(n.clone(), openrappter::needs::NeedOption::new(words).action(&action)));
    } }
}

fn choose(a: &mut App, i: isize) {
    if let Some(n) = a.creature.view().need { if let Some(o) = n.opts.get(i.max(0) as usize) {
        println!("pressed: {} on {}", o.label, n.id);
        a.creature.send(CreatureEvent::Answer(n.clone(), o.clone()));
    } }
}

/// What the creature has right now: faked for proofs, else read without ever prompting.
fn granted(a: &App) -> Granted {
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
    let show = perms::what_to_show(perms::opened(&a.root), granted(a));
    if show != a.perm { println!("perms: {:?}", show); a.perm = show; }
}

/// The one button: ask macOS for all three at once, remember it was opened, never show this screen again.
fn open_rappter(a: &mut App) {
    let _ = perms::mark_opened(&a.root);
    let g = granted(a);
    if a.perms_fake.is_some() { println!("opened (fake: macOS not asked)"); }
    else {
        #[link(name = "CoreGraphics", kind = "framework")] unsafe extern "C" { fn CGRequestScreenCaptureAccess() -> bool; }
        #[link(name = "ApplicationServices", kind = "framework")] unsafe extern "C" { fn AXIsProcessTrustedWithOptions(o: *const AnyObject) -> bool; }
        if !g.screen { unsafe { CGRequestScreenCaptureAccess(); } }
        if !g.ax {
            let opts = objc2_foundation::NSDictionary::from_slices(&[&*NSString::from_str("AXTrustedCheckOptionPrompt")], &[&*Retained::into_super(Retained::into_super(objc2_foundation::NSNumber::new_bool(true)))]);
            unsafe { AXIsProcessTrustedWithOptions(Retained::as_ptr(&opts) as *const AnyObject); }
        }
        if !g.mic { open_url(Perm::Microphone.settings_url()); }
    }
    a.perms_at = None; check_perms(a);
}

/// The one fix card's button: straight to the right place in System Settings.
fn fix_perm(a: &mut App) {
    if let Some(Show::Fix(p)) = a.perm {
        if a.perms_fake.is_some() { println!("fix: would open {}", p.settings_url()); } else { open_url(p.settings_url()); }
    }
}
fn open_url(u: &str) { let _ = std::process::Command::new("/usr/bin/open").arg(u).spawn(); }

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

/// The proof hooks: drive the real box and the real buttons, exactly as a click would.
fn prove(a: &mut App) {
    // A bare proof run stays 12 s (long enough for little life at 8 s); `OPENRAPPTER_POKE=<n>` pokes it n times at 2 s.
    if a.proof.ask.is_none() && a.proof.press.is_none() {
        if let Some(n) = std::env::var("OPENRAPPTER_POKE").ok().and_then(|s| s.parse::<u32>().ok()) { if a.poked_at.is_none() && a.started.elapsed() > Duration::from_secs(2) { a.pokes = n; a.poked_at = Some(Instant::now()); } }
        let lived = a.shot.contains("little life") || std::env::var("OPENRAPPTER_MOOD_SHOTS").is_err();
        if a.proof.exit && ((lived && a.started.elapsed() > Duration::from_secs(12)) || a.started.elapsed() > Duration::from_secs(100)) { std::process::exit(0); }
        return;
    }
    // `OPENRAPPTER_PRESS="Open the rappter"` presses the one button on the opening screen (with OPENRAPPTER_PERMS_FAKE,
    // so macOS is never really asked); the run then quits once nothing is left to show.
    if a.proof.press.as_deref() == Some("Open the rappter") {
        if a.perm == Some(Show::Open) && a.started.elapsed() > Duration::from_secs(1) { open_rappter(a); }
        else if a.perm != Some(Show::Open) && a.started.elapsed() > Duration::from_secs(1) && a.proof.exit { println!("after opening: {:?}", a.perm); std::process::exit(0); }
        return;
    }
    let v = a.creature.view();
    let now = format!("{:?} {}", v.posture, v.line.replace('\n', " "));
    if a.proof.last != now { eprintln!("seen: {now}"); a.proof.last = now; }
    if let Some(q) = a.proof.ask.clone() {
        if !a.proof.sent && a.started.elapsed() > Duration::from_secs(2) && v.posture == Posture::Idle && v.need.is_none() {
            open_box(a);
            if let Some(t) = &a.input { t.setStringValue(&NSString::from_str(&q)); }
            send_typed(a); a.proof.sent = true; println!("typed: {q}");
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
            if !a.proof.pressed && at.elapsed().as_secs_f64() > a.proof.hold {
                if let (Some(w), Some(t)) = (a.proof.steer.clone(), a.steer_field.clone()) { t.setStringValue(&NSString::from_str(&w)); steer(a); a.proof.pressed = true; }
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
    let mtm = mtm();
    // `--box <folder>` points at another needs box (for trying it out without touching the real one).
    let args: Vec<String> = std::env::args().collect();
    let given = args.iter().position(|a| a == "--box").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let root = given.as_ref().and_then(|b| b.parent().map(|p| p.to_path_buf())).unwrap_or_else(|| home().join(".openrappter"));
    let needs = given.unwrap_or_else(|| root.join("needs"));
    let _ = std::fs::create_dir_all(&needs);
    // One copy per home: a second launch leaves quietly (three copies once stacked up on the owner's menu bar).
    let lock = std::fs::OpenOptions::new().create(true).write(true).open(root.join("face.lock"));
    let _held = match lock { Ok(f) => match f.try_lock() { Ok(()) => Some(f), Err(_) => { eprintln!("OpenRappter is already running here."); return; } }, Err(_) => None };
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
    let minds = Brainstems::new(named.map(|m| vec![m]).unwrap_or_else(|| vec!["http://127.0.0.1:18790".to_string()]));
    // Proof: `OPENRAPPTER_ERRAND="<words>"` gives it one errand to do on its own, the way a person would.
    if let Some(w) = std::env::var("OPENRAPPTER_ERRAND").ok().filter(|s| !s.is_empty()) { let j = openrappter::jobs::JobBox::new(&root).add(&w, None); println!("errand queued: {}", j.id); }
    let creature = Driver::start(Arc::new(minds), needs, root.join("chats"), Arc::new(|| {}));

    let app = NSApplication::sharedApplication(mtm);
    app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);   // no Dock icon: it lives in the menu bar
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
        item.setAutosaveName(Some(&NSString::from_str("OpenRappterCreature")));   // keeps its place in the bar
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
    APP.with(|c| *c.borrow_mut() = Some(App { creature, open: false, shown: String::new(), item, dino, _perch: perch, root: root.clone(), perm: None, perms_fake: env("OPENRAPPTER_PERMS_FAKE").map(|s| Granted::parse(&s)), perms_at: None, ids_told: String::new(), panel, input: None, steer_field: None, shown_title: String::new(), proud_since: None, idle_since: Instant::now(), pokes: 0, poked_at: None, seed: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(7), face, started: Instant::now(), proof, asked: String::new(), shot: Default::default() }));
    unsafe { NSTimer::scheduledTimerWithTimeInterval_target_selector_userInfo_repeats(0.25, &timer_target, sel!(tick:), None, true); }
    app.run();
}

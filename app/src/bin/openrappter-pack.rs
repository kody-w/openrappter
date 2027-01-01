//! OpenRappter Pack.app: one window with the Pack view of `~/.openrappter/synapse`, opening on the starter-pack
//! picker when no Brainstems are there yet. The view is served on 127.0.0.1 (a free port, never 7071).
//!
//!   openrappter-pack                 the window
//!   openrappter-pack --serve         no window; prints the address (for checks and for a browser)
//!   openrappter-pack --try <pack>    the window, starting <pack> as if it were picked
//!   openrappter-pack --version
//!
//! Update check: off unless `~/.openrappter/pack/settings.json` has `"update_check": true`. When on, it asks GitHub
//! once per launch which release is newest and shows a line in the window; it never downloads anything.
use std::path::PathBuf;

const REPO: &str = "kody-w/openrappter";

fn root() -> PathBuf { openrappter::record::default_home().join("synapse") }

fn update_check_on() -> bool {
    let f = openrappter::record::default_home().join("pack/settings.json");
    std::fs::read_to_string(f).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.get("update_check").and_then(|b| b.as_bool())).unwrap_or(false)
}

fn update_check() {
    let mine = format!("v{}", env!("CARGO_PKG_VERSION"));
    let Ok(out) = std::process::Command::new("curl").args(["-sI", "--max-time", "10", "-o", "/dev/null", "-w", "%{redirect_url}"])
        .arg(format!("https://github.com/{REPO}/releases/latest")).output() else { eprintln!("update check: curl did not run"); return };
    let Some(latest) = openrappter::version::tag_from_redirect(&String::from_utf8_lossy(&out.stdout)) else {
        eprintln!("update check: no release found ({})", String::from_utf8_lossy(&out.stdout)); return };
    let v = serde_json::json!({"mine": mine, "latest": latest, "newer": openrappter::version::is_newer(&latest, &mine),
        "checked": openrappter::synapse::now_secs()});
    let f = openrappter::pack::update_file();
    if let Some(d) = f.parent() { let _ = std::fs::create_dir_all(d); }
    let _ = std::fs::write(f, v.to_string());
}

fn start_server() -> String {
    let root = root();
    let _ = std::fs::create_dir_all(&root);
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap_or_else(|e| { eprintln!("could not open the Pack view: {e}"); std::process::exit(1) });
    let addr = l.local_addr().map(|a| a.to_string()).unwrap_or_default();
    let home = openrappter::record::default_home();
    std::thread::spawn(move || { let _ = openrappter::pack::serve_listener(l, &root, openrappter::pack_engine::load(&home)); });
    if update_check_on() { std::thread::spawn(update_check); }
    format!("http://{addr}/")
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version") { println!("OpenRappter Pack {}", env!("CARGO_PKG_VERSION")); return; }
    let url = start_server();
    if args.iter().any(|a| a == "--serve") {
        println!("Pack view: {url}");
        loop { std::thread::park(); }
    }
    let pick = args.iter().position(|a| a == "--try").and_then(|i| args.get(i + 1))
        .filter(|p| p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let url = match pick { Some(p) => format!("{url}#try={p}"), None => url };
    #[cfg(target_os = "macos")]
    window::run(&url);
    #[cfg(not(target_os = "macos"))]
    { println!("Pack view: {url}"); loop { std::thread::park(); } }
}

#[cfg(target_os = "macos")]
mod window {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{msg_send, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration};

    pub fn run(url: &str) {
        let mtm = MainThreadMarker::new().expect("main thread");
        let app = NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
        let rect = NSRect::new(NSPoint::new(120.0, 120.0), NSSize::new(1100.0, 760.0));
        let style = NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Miniaturizable | NSWindowStyleMask::Resizable;
        let window = unsafe { NSWindow::initWithContentRect_styleMask_backing_defer(NSWindow::alloc(mtm), rect, style, NSBackingStoreType::Buffered, false) };
        unsafe { window.setReleasedWhenClosed(false) };
        window.setTitle(&NSString::from_str("OpenRappter Pack"));
        let conf = unsafe { WKWebViewConfiguration::new(mtm) };
        let web = unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), rect, &conf) };
        unsafe {
            let s = NSString::from_str(url);
            let nsurl: *mut AnyObject = msg_send![AnyClass::get(c"NSURL").expect("NSURL"), URLWithString: &*s];
            let req: *mut AnyObject = msg_send![AnyClass::get(c"NSURLRequest").expect("NSURLRequest"), requestWithURL: nsurl];
            let _: *mut AnyObject = msg_send![&*web, loadRequest: req];
        }
        window.setContentView(Some(&web));
        // Shown without taking focus: macOS brings it forward when the person opens the app from Finder or the Dock.
        window.orderFrontRegardless();
        println!("window {}", window.windowNumber());
        if let Ok(f) = std::env::var("OPENRAPPTER_PACK_WINDOW_FILE") { let _ = std::fs::write(f, window.windowNumber().to_string()); }
        // Closing the window quits, like a one-window app should.
        let quit = block2::RcBlock::new(|_n: std::ptr::NonNull<objc2_foundation::NSNotification>| {
            NSApplication::sharedApplication(MainThreadMarker::new().expect("main thread")).terminate(None);
        });
        let center = objc2_foundation::NSNotificationCenter::defaultCenter();
        let _obs = unsafe { center.addObserverForName_object_queue_usingBlock(Some(objc2_app_kit::NSWindowWillCloseNotification), Some(&window), None, &quit) };
        let _keep: (Retained<NSWindow>, Retained<WKWebView>) = (window, web);
        app.run();
    }
}

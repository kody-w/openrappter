//! The AI that lives on this computer: Apple's own model on a Mac that has it (native/Home.swift). What is private is
//! answered by it and by nobody else, and it answers anything when no account can. It is asked like any other account
//! that is a program: the ask on its standard input, one JSON object on its output (synapse/worker.py).
use crate::minds::Mind;

/// `openrappter --here-mind`: one ask in, one answer out.
pub const FLAG: &str = "--here-mind";

#[cfg(target_os = "macos")]
extern "C" {
    fn rappter_home_ready() -> i32;
    fn rappter_home_think(ask: *const std::os::raw::c_char) -> *mut std::os::raw::c_char;
    fn rappter_free(text: *mut std::os::raw::c_char);
}

#[cfg(target_os = "macos")]
pub fn ready() -> bool { unsafe { rappter_home_ready() == 1 } }
#[cfg(not(target_os = "macos"))]
pub fn ready() -> bool { false }

#[cfg(target_os = "macos")]
fn think(ask: &str) -> String {
    let Ok(c) = std::ffi::CString::new(ask) else { return r#"{"error":"unreadable"}"#.into() };
    unsafe {
        let p = rappter_home_think(c.as_ptr());
        if p.is_null() { return r#"{"error":"no answer"}"#.into(); }
        let s = std::ffi::CStr::from_ptr(p).to_string_lossy().into_owned();
        rappter_free(p);
        s
    }
}
#[cfg(not(target_os = "macos"))]
fn think(_: &str) -> String { r#"{"error":"this computer has no AI of its own yet"}"#.into() }

/// This computer's own AI as one of the accounts, when it can answer.
pub fn mind() -> Option<Mind> {
    let me = std::env::current_exe().ok()?;
    ready().then(|| Mind { name: "this-computer".into(), label: "Apple, on this computer".into(), argv: Some(vec![me.display().to_string(), FLAG.into()]), env: Default::default(), here: true, reach: None })
}

pub fn cli(args: &[String]) -> Option<i32> {
    args.iter().position(|a| a == FLAG)?;
    let mut ask = String::new();
    let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut ask);
    let said = think(&ask);
    let failed = serde_json::from_str::<serde_json::Value>(&said).ok().and_then(|v| v["error"].as_str().map(String::from));
    match failed { Some(e) => { eprintln!("{e}"); Some(1) } None => { println!("{said}"); Some(0) } }
}

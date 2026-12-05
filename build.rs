// On Windows the program carries a small note for the system: draw sharp on big screens, use today's button look,
// and never ask for administrator rights.
fn main() {
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default(); let env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    println!("cargo:rerun-if-changed=windows/openrappter.manifest");
    if os == "windows" && env == "msvc" {
        let m = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("windows").join("openrappter.manifest");
        println!("cargo:rustc-link-arg-bins=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-bins=/MANIFESTINPUT:{}", m.display());
    }
}

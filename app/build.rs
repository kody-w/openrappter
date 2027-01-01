// On Windows the program carries a small note for the system: draw sharp on big screens, use today's button look,
// and never ask for administrator rights.
fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        tauri_build::build();
        senses();
    }
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default(); let env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    println!("cargo:rerun-if-changed=windows/openrappter.manifest");
    if os == "windows" && env == "msvc" {
        let m = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("windows").join("openrappter.manifest");
        println!("cargo:rustc-link-arg-bins=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-bins=/MANIFESTINPUT:{}", m.display());
    }
}

/// Hearing, typing and reading the front window are written in Swift (native/Senses.swift) and become part of the program.
#[cfg(target_os = "macos")]
fn senses() {
    use std::process::Command;
    println!("cargo:rerun-if-changed=native/Senses.swift");
    println!("cargo:rerun-if-changed=native/Home.swift");
    println!("cargo:rerun-if-changed=native/Over.swift");
    println!("cargo:rerun-if-changed=native/Read.swift");
    println!("cargo:rerun-if-changed=native/Page.swift");
    println!("cargo:rerun-if-changed=native/page_more.js");
    println!("cargo:rerun-if-changed=native/Form.swift");
    println!("cargo:rerun-if-changed=native/Flat.swift");
    println!("cargo:rerun-if-changed=native/Unseen.swift");
    println!("cargo:rerun-if-changed=native/Days.swift");
    println!("cargo:rerun-if-changed=native/Reminders.swift");
    println!("cargo:rerun-if-changed=native/Mail.swift");
    println!("cargo:rerun-if-changed=native/Paper.swift");
    println!("cargo:rerun-if-changed=native/Pages.swift");
    println!("cargo:rerun-if-changed=native/Hear.swift");
    println!("cargo:rerun-if-changed=native/Alike.swift");
    println!("cargo:rerun-if-changed=native/Photo.swift");
    println!("cargo:rerun-if-changed=native/Slides.swift");
    println!("cargo:rerun-if-changed=native/Film.swift");
    println!("cargo:rerun-if-changed=native/Cut.swift");
    println!("cargo:rerun-if-changed=native/Show.swift");
    let out = std::env::var("OUT_DIR").unwrap();
    let arch = if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64") { "x86_64" } else { "arm64" };
    let sdk = Command::new("xcrun").args(["--sdk", "macosx", "--show-sdk-path"]).output().expect("Xcode's command line tools (xcode-select --install)");
    let sdk = String::from_utf8(sdk.stdout).unwrap().trim().to_string();
    let built = Command::new("xcrun").args(["swiftc", "-parse-as-library", "-emit-library", "-static", "-whole-module-optimization", "-O", "-swift-version", "5", "-module-name", "RappterSenses",
        "-runtime-compatibility-version", "none", "-target", &format!("{arch}-apple-macosx13.0"), "-sdk", &sdk, "native/Senses.swift", "native/Home.swift", "native/Over.swift", "native/Read.swift", "native/Page.swift", "native/Form.swift", "native/Flat.swift", "native/Unseen.swift", "native/Days.swift", "native/Reminders.swift", "native/Mail.swift", "native/Paper.swift", "native/Pages.swift", "native/Hear.swift", "native/Alike.swift", "native/Photo.swift", "native/Slides.swift", "native/Film.swift", "native/Cut.swift", "native/Show.swift", "-o", &format!("{out}/librappter_senses.a")])
        .status().expect("swiftc");
    assert!(built.success(), "native/Senses.swift did not build");
    println!("cargo:rustc-link-search=native={out}");
    println!("cargo:rustc-link-search=native={sdk}/usr/lib/swift");
    println!("cargo:rustc-link-lib=static=rappter_senses");
    // For macOS 13 and up Swift asks for parts of itself by this path; they are part of the system.
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}

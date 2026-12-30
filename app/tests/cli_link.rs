//! `--cli`: the program can be used from a terminal by name, without ever replacing what is not its own.
#![cfg(unix)]
use openrappter::cli_link::*;
use std::path::PathBuf;

fn scratch(tag: &str) -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let d = std::env::temp_dir().join(format!("cli-{tag}-{n}")); std::fs::create_dir_all(&d).unwrap(); d
}

#[test]
fn links_the_program_and_adds_the_path_line_once() {
    let home = scratch("home"); let prog = scratch("app").join("openrappter"); std::fs::write(&prog, "").unwrap();
    install(&home, &prog).unwrap();
    assert_eq!(std::fs::read_link(link_path(&home)).unwrap(), prog);
    assert_eq!(std::fs::read_to_string(home.join(".zshrc")).unwrap().matches(".local/bin").count(), 1);
    install(&home, &prog).unwrap();
    assert_eq!(std::fs::read_to_string(home.join(".zshrc")).unwrap().matches(".local/bin").count(), 1, "never twice");
    assert!(remove(&home));
    assert!(!link_path(&home).exists());
}

#[test]
fn a_shell_that_already_has_the_folder_is_left_alone_and_a_stranger_file_is_never_replaced() {
    let home = scratch("named"); let prog = scratch("app2").join("openrappter"); std::fs::write(&prog, "").unwrap();
    std::fs::write(home.join(".zshrc"), "export PATH=\"$HOME/.local/bin:$PATH\"\nalias ll='ls -l'\n").unwrap();
    install(&home, &prog).unwrap();
    assert_eq!(std::fs::read_to_string(home.join(".zshrc")).unwrap(), "export PATH=\"$HOME/.local/bin:$PATH\"\nalias ll='ls -l'\n");

    let other = scratch("other");
    std::fs::create_dir_all(link_path(&other).parent().unwrap()).unwrap();
    std::fs::write(link_path(&other), "#!/bin/sh\necho someone else\n").unwrap();
    assert!(install(&other, &prog).is_err());
    assert!(!remove(&other));
    assert_eq!(std::fs::read_to_string(link_path(&other)).unwrap(), "#!/bin/sh\necho someone else\n");
}

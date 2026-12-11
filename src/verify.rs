//! Fingerprint-checked files. `--verify` says whether a file's SHA-256 is the one expected. `--install` puts a
//! file into a folder only when its bytes match, in one step (staged beside the target, then renamed over it),
//! keeping the old version as `<name>.before-<first 8 of its SHA-256>`. The bytes checked are the bytes written.
use crate::premium::sha256_hex;
use std::io::Write;
use std::path::{Path, PathBuf};

fn expected(hex: &str) -> Result<String, String> {
    let h = hex.trim().to_ascii_lowercase();
    if h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()) { Ok(h) } else { Err("--sha256 takes 64 hex digits.".into()) }
}

fn expand(p: &Path) -> PathBuf {
    match p.to_str().and_then(|s| s.strip_prefix("~/")) { Some(rest) => crate::needs::home().join(rest), None => p.to_path_buf() }
}

/// The file's bytes, only if they match.
pub fn verify(file: &Path, sha256: &str) -> Result<Vec<u8>, String> {
    let want = expected(sha256)?;
    let data = std::fs::read(expand(file)).map_err(|e| format!("Could not read {}: {e}", file.display()))?;
    let got = sha256_hex(&data);
    if got != want { return Err(format!("{} does not match its fingerprint (it is {}).", file.display(), &got[..12])); }
    Ok(data)
}

#[derive(Debug, PartialEq)]
pub struct Installed { pub target: PathBuf, pub backup: Option<PathBuf>, pub same: bool }

pub fn install(file: &Path, to: &Path, sha256: &str) -> Result<Installed, String> {
    let data = verify(file, sha256)?;
    let name = file.file_name().ok_or("The file has no name.")?;
    let to = expand(to);
    std::fs::create_dir_all(&to).map_err(|e| format!("Could not make {}: {e}", to.display()))?;
    let dest = to.canonicalize().map_err(|e| e.to_string())?;
    let target = dest.join(name);
    if target.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) { return Err("The target must not be a link.".into()); }
    let before = match std::fs::read(&target) { Ok(b) => Some(b), Err(e) if e.kind() == std::io::ErrorKind::NotFound => None, Err(e) => return Err(e.to_string()) };
    if before.as_deref() == Some(&data[..]) { return Ok(Installed { target, backup: None, same: true }); }
    let mut backup = None;
    let mut made_backup = false;
    if let Some(old) = &before {
        let b = dest.join(format!("{}.before-{}", name.to_string_lossy(), &sha256_hex(old)[..8]));
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&b) {
            Ok(mut f) => { made_backup = true; f.write_all(old).and_then(|_| f.sync_all()).map_err(|e| { let _ = std::fs::remove_file(&b); e.to_string() })?; }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if std::fs::read(&b).ok().as_deref() != Some(&old[..]) { return Err("An older backup with that name has different bytes.".into()); }
            }
            Err(e) => return Err(e.to_string()),
        }
        backup = Some(b);
    }
    let staged = dest.join(format!(".{}.{}-{}.install", name.to_string_lossy(), std::process::id(), crate::hold::now_iso().replace([':', '+'], "")));
    let r = (|| -> std::io::Result<()> {
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&staged)?;
        f.write_all(&data)?;
        f.sync_all()?;
        // The target must still be what was backed up, or a change made meanwhile would be lost.
        let now = match std::fs::read(&target) { Ok(b) => Some(b), Err(e) if e.kind() == std::io::ErrorKind::NotFound => None, Err(e) => return Err(e) };
        if now != before { return Err(std::io::Error::other("the target changed while installing; try again")); }
        std::fs::rename(&staged, &target)
    })();
    if let Err(e) = r {
        let _ = std::fs::remove_file(&staged);
        if made_backup { if let Some(b) = &backup { let _ = std::fs::remove_file(b); } }
        return Err(e.to_string());
    }
    Ok(Installed { target, backup, same: false })
}

/// `--verify <file> --sha256 <hex>` and `--install <file> --to <folder> --sha256 <hex>`. Some(exit code) when given.
pub fn cli(args: &[String]) -> Option<i32> {
    let has = |f: &str| args.iter().any(|a| a == f);
    if !has("--verify") && !has("--install") { return None; }
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).filter(|a| !a.starts_with("--")).cloned();
    let Some(sha) = after("--sha256") else { eprintln!("Say the --sha256 it must match."); return Some(2) };
    if has("--verify") {
        let Some(file) = after("--verify") else { eprintln!("Say which file to --verify."); return Some(2) };
        return Some(match verify(Path::new(&file), &sha) { Ok(_) => { println!("ok"); 0 } Err(e) => { eprintln!("Refused: {e}"); 1 } });
    }
    let (Some(file), Some(to)) = (after("--install"), after("--to")) else { eprintln!("Say which file to --install and the folder --to."); return Some(2) };
    match install(Path::new(&file), Path::new(&to), &sha) {
        Ok(i) if i.same => { println!("Already there: {}", i.target.display()); Some(0) }
        Ok(i) => {
            match i.backup { Some(b) => println!("Installed {} ({}). The old one is kept as {}.", i.target.display(), &sha[..12.min(sha.len())], b.display()), None => println!("Installed {} ({}).", i.target.display(), &sha[..12.min(sha.len())]) }
            Some(0)
        }
        Err(e) => { eprintln!("Refused: {e}"); Some(1) }
    }
}

//! Keys by rappid (the RAPP identity standard): `rappid:@<owner>/<slug>:<64 hex>`. The 64 hex is the identity and is
//! what memory and abilities are filed under (the kernel's userguid takes one plain path part, so never the whole
//! string). A key's abilities are exactly the saved chats (brainstem.json transcripts) in its folder: each turn names
//! its agent by fingerprint, so nothing else can load. A device's own key is a child of a distro's key:
//! sha256(parent · device key · name), the standard's derivation, so it traces back to the distro and not the person.
use std::path::{Path, PathBuf};

/// The 64-hex identity inside any rappid form (or a bare 64-hex), lowercased.
pub fn hash_of(rappid: &str) -> Option<String> {
    let h = rappid.trim().rsplit(':').next()?.to_lowercase();
    (h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())).then_some(h)
}

/// `rappid:@owner/slug:<hex>`
pub fn compose(owner: &str, slug: &str, hex: &str) -> String { format!("rappid:@{owner}/{slug}:{hex}") }

fn owner_of(rappid: &str) -> String {
    rappid.split('@').nth(1).and_then(|s| s.split('/').next()).unwrap_or("local").to_string()
}

/// A child: sha256(parent · 0 · key · 0 · name), full 256 bits. Same parent, key and name always give the same child.
pub fn child(parent: &str, key: &[u8], name: &str) -> String {
    let mut b = parent.as_bytes().to_vec(); b.push(0); b.extend_from_slice(key);
    if !name.is_empty() { b.push(0); b.extend_from_slice(name.as_bytes()); }
    compose(&owner_of(parent), name, &crate::premium::sha256_hex(&b))
}

/// This device's own secret lineage key (made once, kept private, never shared).
pub fn device_key(home: &Path) -> Vec<u8> {
    let p = home.join(".lineage_key");
    if let Ok(k) = std::fs::read(&p) { if k.len() >= 32 { return k; } }
    let mut k = vec![0u8; 32];
    let filled = std::fs::File::open("/dev/urandom").and_then(|mut f| std::io::Read::read_exact(&mut f, &mut k)).is_ok();
    if !filled {
        let seed = format!("{:?}{}{:?}", std::time::SystemTime::now(), std::process::id(), home);
        k = crate::premium::sha256_hex(seed.as_bytes()).into_bytes()[..32].to_vec();
    }
    let _ = std::fs::create_dir_all(home);
    let _ = std::fs::write(&p, &k);
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600)); }
    k
}

/// Where a key's saved chats live (its abilities). Agent files are shared once, by fingerprint, in `still/agents`.
pub fn folder(home: &Path, rappid: &str) -> Option<PathBuf> { Some(home.join("still").join("keys").join(hash_of(rappid)?)) }

/// The userguid to hand the kernel for this key's memory: the 64 hex (one plain path part).
pub fn user_guid(rappid: &str) -> Option<String> { hash_of(rappid) }

/// The fingerprints a key's saved chats name: the only agents it can ever load.
pub fn named_agents(dir: &Path) -> Vec<String> {
    let mut out = vec![];
    for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if !f.file_name().to_string_lossy().ends_with(".brainstem.json") { continue; }
        let v: serde_json::Value = std::fs::read_to_string(f.path()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        for t in v["turns"].as_array().into_iter().flatten() {
            for c in t["agent_calls"].as_array().into_iter().flatten() {
                if let Some(h) = c["agent_sha256"].as_str() { if !out.contains(&h.to_string()) { out.push(h.to_string()); } }
            }
        }
    }
    out.sort(); out
}

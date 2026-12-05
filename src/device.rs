//! Doors this device offers on every desktop. Each is a named thing a caller may do once the person has said yes.
use crate::doors::DoorServer;
use serde_json::{json, Map, Value};

/// `device.about`: what this computer is, and how many folders sit in one place. Counts only, never names.
pub fn about(args: &Map<String, Value>) -> Result<Value, String> {
    let name = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "this computer".into());
    let mut out = json!({"name": name, "system": std::env::consts::OS});
    if let Some(place) = args.get("where").and_then(Value::as_str).filter(|p| !p.is_empty()) {
        let seen = std::fs::read_dir(place).map_err(|_| format!("there is no folder at {place}"))?;
        out["folders"] = json!(seen.flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && !e.file_name().to_string_lossy().starts_with('.')).count());
        out["where"] = json!(place);
    }
    Ok(out)
}

pub fn install(server: &DoorServer) { server.door("device.about", about); }

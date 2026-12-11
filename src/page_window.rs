//! A card's page, popped out into its own window (the Mac face draws it; this is what it decides).
//! One window per page: a file shown with `openrappter --show` is the same page by its name, so a newer copy of the
//! file updates the window it already has; a page that came with an answer is the same page by its fingerprint.
//! Where each window was is remembered in `ui/windows.json`, so it opens there again.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// A window's place on screen: x, y (bottom left, as the Mac counts), width, height.
pub type Frame = [f64; 4];

pub const DEFAULT_W: f64 = 900.0;
pub const DEFAULT_H: f64 = 700.0;
pub const MIN_W: f64 = 320.0;
pub const MIN_H: f64 = 240.0;

/// The page a window holds: what makes it the same page, which checked file it shows now, and its title.
#[derive(Debug, Clone, PartialEq)]
pub struct Open { pub key: String, pub sha: String, pub title: String }

/// What pressing "Open in a window" does.
#[derive(Debug, PartialEq)]
pub enum Step { Open, Focus }

/// The windows that are up, by page.
#[derive(Debug, Default)]
pub struct Windows { pub list: Vec<Open> }

/// What makes two pages the same page: a shown file's name, else the page's own fingerprint.
pub fn key_for(sha: &str, file_name: Option<&str>) -> String {
    match file_name.map(str::trim).filter(|n| !n.is_empty()) { Some(n) => format!("file:{n}"), None => format!("page:{sha}") }
}

impl Windows {
    /// The person pressed the control: focus the window this page already has, or open one.
    pub fn press(&mut self, key: &str, sha: &str, title: &str) -> Step {
        if let Some(w) = self.list.iter_mut().find(|w| w.key == key) {
            if w.sha != sha { w.sha = sha.to_string(); }
            return Step::Focus;
        }
        self.list.push(Open { key: key.into(), sha: sha.into(), title: title.into() });
        Step::Open
    }
    /// A newer copy of a shown file arrived: the window that has it should load `sha` (true), unless it already does.
    pub fn refreshed(&mut self, key: &str, sha: &str) -> bool {
        match self.list.iter_mut().find(|w| w.key == key) {
            Some(w) if w.sha != sha => { w.sha = sha.to_string(); true }
            _ => false,
        }
    }
    pub fn closed(&mut self, key: &str) { self.list.retain(|w| w.key != key); }
    pub fn get(&self, key: &str) -> Option<&Open> { self.list.iter().find(|w| w.key == key) }
}

/// Where a window opens: where it was last (kept whole and on the screen), else a comfortable size in the middle.
/// `screen` is the visible part of the screen.
pub fn place(saved: Option<Frame>, screen: Frame) -> Frame {
    let [sx, sy, sw, sh] = screen;
    let ok = |f: &Frame| f.iter().all(|v| v.is_finite()) && f[2] > 0.0 && f[3] > 0.0;
    let (w, h, at) = match saved.filter(ok) {
        Some([x, y, w, h]) => (w, h, Some((x, y))),
        None => (DEFAULT_W, DEFAULT_H, None),
    };
    let w = w.max(MIN_W).min(sw.max(MIN_W));
    let h = h.max(MIN_H).min(sh.max(MIN_H));
    let (x, y) = at.unwrap_or((sx + (sw - w) / 2.0, sy + (sh - h) / 2.0));
    [x.clamp(sx, (sx + sw - w).max(sx)), y.clamp(sy, (sy + sh - h).max(sy)), w, h]
}

pub fn frames_path(home: &Path) -> PathBuf { home.join("ui").join("windows.json") }

/// The remembered place of the window for `key`.
pub fn remembered(home: &Path, key: &str) -> Option<Frame> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(frames_path(home)).ok()?).ok()?;
    let a = v[key].as_array()?;
    let f: Vec<f64> = a.iter().filter_map(Value::as_f64).collect();
    (f.len() == 4).then(|| [f[0], f[1], f[2], f[3]])
}

/// Remember where the window for `key` is now.
pub fn remember(home: &Path, key: &str, f: Frame) -> bool {
    if !f.iter().all(|v| v.is_finite()) { return false; }
    let p = frames_path(home);
    let mut v: Value = std::fs::read_to_string(&p).ok().and_then(|s| serde_json::from_str(&s).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
    v[key] = json!(f);
    p.parent().map(std::fs::create_dir_all);
    std::fs::write(&p, v.to_string()).is_ok()
}

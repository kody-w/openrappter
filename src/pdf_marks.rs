//! Sets the boxes and circles of a PDF form (`forms.rs`). Apple's writer puts the words in well, but takes the drawings of the
//! boxes away; so they are set here, as the PDF standard has it: the state of the box and the value of its field, written
//! behind the end of the file. It reads only what Apple's writer makes: a plain table of plain objects.
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq)]
enum Obj { Raw(Vec<u8>), Dict(Vec<(String, Obj)>), Arr(Vec<Obj>), Ref(u32) }
impl Obj {
    fn get(&self, k: &str) -> Option<&Obj> { match self { Obj::Dict(d) => d.iter().find(|(n, _)| n == k).map(|(_, v)| v), _ => None } }
    fn set(&mut self, k: &str, v: Obj) { if let Obj::Dict(d) = self { d.retain(|(n, _)| n != k); d.push((k.into(), v)); } }
    fn num(&self) -> Option<f64> { match self { Obj::Raw(r) => std::str::from_utf8(r).ok()?.parse().ok(), _ => None } }
    fn write(&self, out: &mut Vec<u8>) {
        match self {
            Obj::Raw(r) => out.extend(r),
            Obj::Ref(n) => out.extend(format!("{n} 0 R").bytes()),
            Obj::Arr(a) => { out.extend(b"["); for o in a { o.write(out); out.push(b' '); } out.extend(b"]"); }
            Obj::Dict(d) => { out.extend(b"<<"); for (k, v) in d { out.extend(format!("/{k} ").bytes()); v.write(out); out.push(b'\n'); } out.extend(b">>"); }
        }
    }
}
fn name(s: &str) -> Obj { Obj::Raw(format!("/{s}").into_bytes()) }

struct Read<'a> { b: &'a [u8], at: usize }
impl Read<'_> {
    fn space(&mut self) { while let Some(c) = self.b.get(self.at) { if c.is_ascii_whitespace() || *c == 0 { self.at += 1; } else if *c == b'%' { while self.b.get(self.at).is_some_and(|c| *c != b'\n' && *c != b'\r') { self.at += 1; } } else { break; } } }
    fn word(&mut self) -> &[u8] {
        let from = self.at;
        while self.b.get(self.at).is_some_and(|c| !c.is_ascii_whitespace() && *c != 0 && !b"()<>[]{}/%".contains(c)) { self.at += 1; }
        &self.b[from..self.at]
    }
    fn obj(&mut self, deep: usize) -> Option<Obj> {
        if deep > 40 { return None; }
        self.space();
        let from = self.at;
        match *self.b.get(self.at)? {
            b'/' => { self.at += 1; self.word(); Some(Obj::Raw(self.b[from..self.at].to_vec())) }
            b'(' => {
                let mut open = 0;
                loop { match *self.b.get(self.at)? { b'\\' => self.at += 1, b'(' => open += 1, b')' => open -= 1, _ => {} } self.at += 1; if open == 0 { break; } }
                Some(Obj::Raw(self.b.get(from..self.at)?.to_vec()))
            }
            b'<' if self.b.get(self.at + 1) == Some(&b'<') => {
                self.at += 2;
                let mut d = vec![];
                loop {
                    self.space();
                    if self.b.get(self.at..self.at + 2)? == b">>" { self.at += 2; return Some(Obj::Dict(d)); }
                    if self.b[self.at] != b'/' { return None; }
                    self.at += 1;
                    let k = String::from_utf8_lossy(self.word()).into_owned();
                    d.push((k, self.obj(deep + 1)?));
                }
            }
            b'<' => { while *self.b.get(self.at)? != b'>' { self.at += 1; } self.at += 1; Some(Obj::Raw(self.b[from..self.at].to_vec())) }
            b'[' => { self.at += 1; let mut a = vec![]; loop { self.space(); if *self.b.get(self.at)? == b']' { self.at += 1; return Some(Obj::Arr(a)); } a.push(self.obj(deep + 1)?); } }
            _ => {
                let w = self.word().to_vec();
                if w.is_empty() { return None; }
                // "12 0 R" leads to another object.
                if let Some(n) = std::str::from_utf8(&w).ok().and_then(|w| w.parse::<u32>().ok()) {
                    let back = self.at;
                    self.space(); let zero = self.word() == b"0"; self.space();
                    if zero && self.word() == b"R" { return Some(Obj::Ref(n)); }
                    self.at = back;
                }
                Some(Obj::Raw(w))
            }
        }
    }
}

struct Pdf<'a> { b: &'a [u8], at: BTreeMap<u32, usize>, trailer: Obj, table: usize, new: BTreeMap<u32, Obj> }
impl<'a> Pdf<'a> {
    fn open(b: &'a [u8]) -> Option<Self> {
        let tail = b.len().saturating_sub(1024);
        let i = tail + b[tail..].windows(9).rposition(|w| w == b"startxref")? + 9;
        let mut r = Read { b, at: i }; r.space();
        let table: usize = std::str::from_utf8(r.word()).ok()?.parse().ok()?;
        let mut r = Read { b, at: table }; r.space();
        if r.word() != b"xref" { return None; }
        let mut at = BTreeMap::new();
        loop {
            r.space();
            let w = std::str::from_utf8(r.word()).ok()?.to_string();
            if w == "trailer" { break; }
            let first: u32 = w.parse().ok()?;
            r.space(); let n: u32 = std::str::from_utf8(r.word()).ok()?.parse().ok()?;
            for k in 0..n {
                r.space(); let place: usize = std::str::from_utf8(r.word()).ok()?.parse().ok()?;
                r.space(); r.word(); r.space();
                if r.word() == b"n" { at.insert(first.checked_add(k)?, place); }
            }
        }
        let trailer = r.obj(0)?;
        // One table for all, and nothing locked: else it is not what Apple's writer makes for us.
        if trailer.get("Prev").is_some() || trailer.get("Encrypt").is_some() { return None; }
        Some(Pdf { b, at, trailer, table, new: BTreeMap::new() })
    }
    fn load(&self, n: u32) -> Option<Obj> {
        if let Some(o) = self.new.get(&n) { return Some(o.clone()); }
        let mut r = Read { b: self.b, at: *self.at.get(&n)? };
        r.space(); if r.word() != n.to_string().as_bytes() { return None; }
        r.space(); r.word(); r.space(); if r.word() != b"obj" { return None; }
        r.obj(0)
    }
    /// What stands there, followed when it leads elsewhere.
    fn real(&self, o: &Obj) -> Option<Obj> { match o { Obj::Ref(n) => self.load(*n), o => Some(o.clone()) } }
    fn pages(&self, n: u32, out: &mut Vec<Obj>, deep: usize) {
        if deep > 40 || out.len() > 5000 { return; }
        let Some(o) = self.load(n) else { return };
        match o.get("Kids").and_then(|k| self.real(k)) { Some(Obj::Arr(k)) => for k in k { if let Obj::Ref(k) = k { self.pages(k, out, deep + 1); } }, _ => out.push(o) }
    }
    /// All fields of the form's own list, also those in groups.
    fn fields(&self, of: &Obj, out: &mut Vec<u32>, deep: usize) {
        if deep > 40 || out.len() > 20_000 { return; }
        let Some(Obj::Arr(all)) = self.real(of) else { return };
        for o in all { if let Obj::Ref(n) = o { out.push(n); if let Some(k) = self.load(n).and_then(|o| o.get("Kids").cloned()) { self.fields(&k, out, deep + 1); } } }
    }
    fn add(&mut self, o: Obj) -> u32 { let n = self.at.keys().chain(self.new.keys()).max().map_or(1, |n| n + 1); self.new.insert(n, o); n }
    fn done(mut self) -> Vec<u8> {
        let mut out = self.b.to_vec();
        out.push(b'\n');
        let mut rows = String::from("xref\n");
        for (n, o) in &self.new {
            rows += &format!("{n} 1\n{:010} 00000 n \n", out.len());
            out.extend(format!("{n} 0 obj\n").bytes());
            o.write(&mut out);
            out.extend(b"\nendobj\n");
        }
        let size = self.at.keys().chain(self.new.keys()).max().map_or(1, |n| n + 1);
        self.trailer.set("Size", Obj::Raw(size.to_string().into_bytes()));
        self.trailer.set("Prev", Obj::Raw(self.table.to_string().into_bytes()));
        let table = out.len();
        out.extend(rows.bytes());
        out.extend(b"trailer\n"); self.trailer.write(&mut out);
        out.extend(format!("\nstartxref\n{table}\n%%EOF\n").bytes());
        out
    }
}

/// A box on a page (the first is 1), by where it stands, and whether it is on.
pub struct Mark { pub page: usize, pub rect: [f64; 4], pub on: bool }

/// The same file with these boxes set. None when it is not laid out as expected; then nothing is changed.
pub fn set(b: &[u8], marks: &[Mark]) -> Option<Vec<u8>> {
    let mut pdf = Pdf::open(b)?;
    let Obj::Ref(root) = pdf.trailer.get("Root")?.clone() else { return None };
    let Obj::Ref(tree) = pdf.load(root)?.get("Pages")?.clone() else { return None };
    let mut pages = vec![]; pdf.pages(tree, &mut pages, 0);
    // macOS 26 writes a field twice, for the page and for the form's list, and reads the second: so both are set.
    let mut listed = vec![];
    if let Some(f) = pdf.load(root)?.get("AcroForm").and_then(|f| pdf.real(f)).and_then(|f| f.get("Fields").cloned()) { pdf.fields(&f, &mut listed, 0); }
    // First what goes off, so that one of several that goes on has the last word.
    for m in marks.iter().filter(|m| !m.on).chain(marks.iter().filter(|m| m.on)) {
        let Obj::Arr(all) = pdf.real(pages.get(m.page.checked_sub(1)?)?.get("Annots")?)? else { return None };
        let n = all.iter().filter_map(|a| match a { Obj::Ref(n) => Some(*n), _ => None }).find(|n| pdf.load(*n).is_some_and(|w| {
            let Some(Obj::Arr(r)) = w.get("Rect") else { return false };
            let r: Vec<f64> = r.iter().filter_map(Obj::num).collect();
            w.get("Subtype") == Some(&name("Widget")) && r.len() == 4 && [r[0].min(r[2]), r[1].min(r[3]), (r[2] - r[0]).abs(), (r[3] - r[1]).abs()].iter().zip(m.rect).all(|(a, b)| (a - b).abs() < 0.6)
        }))?;
        let mut w = pdf.load(n)?;
        let twins: Vec<u32> = listed.iter().copied().filter(|t| *t != n && pdf.load(*t).is_some_and(|o| ["T", "Parent", "Rect"].iter().all(|k| o.get(k) == w.get(k)))).collect();
        let looks = w.get("AP").and_then(|a| pdf.real(a)).and_then(|a| a.get("N").cloned()).and_then(|n| pdf.real(&n));
        // What it is called when it is on: the name of its drawing that is not "Off".
        let is_stream = |o: &Obj| o.get("BBox").is_some();
        let on = match &looks { Some(d @ Obj::Dict(all)) if !is_stream(d) => all.iter().map(|(k, _)| k.clone()).find(|k| k != "Off"), _ => None };
        let state = if m.on { on.clone().unwrap_or_else(|| "Yes".into()) } else { "Off".into() };
        if on.is_none() {
            // It brings no drawing of its own: a frame, and a cross when it is on.
            let (x, y) = (m.rect[2].max(4.0), m.rect[3].max(4.0));
            let mut look = |more: String| { let c = format!("q 0.7 w 0.5 0.5 {} {} re S {more}Q", x - 1.0, y - 1.0); pdf.add(Obj::Raw(format!("<</Type/XObject/Subtype/Form/BBox[0 0 {x} {y}]/Length {}>>\nstream\n{c}\nendstream", c.len()).into_bytes())) };
            let (yes, off) = (look(format!("1.4 w 3 3 m {0} {1} l S 3 {1} m {0} 3 l S ", x - 3.0, y - 3.0)), look(String::new()));
            w.set("AP", Obj::Dict(vec![("N".into(), Obj::Dict(vec![("Yes".into(), Obj::Ref(yes)), ("Off".into(), Obj::Ref(off))]))]));
        }
        w.set("AS", name(&state));
        // The value belongs to the field: to this box, or to the group it is one of.
        let above = match w.get("Parent") { Some(Obj::Ref(p)) if w.get("T").is_none() => Some(*p), _ => None };
        match above {
            Some(p) => { let mut group = pdf.load(p)?; if m.on || group.get("V") == Some(&name(on.as_deref().unwrap_or("Yes"))) { group.set("V", name(&state)); pdf.new.insert(p, group); } }
            None => w.set("V", name(&state)),
        }
        for t in twins { pdf.new.insert(t, w.clone()); }
        pdf.new.insert(n, w);
    }
    Some(pdf.done())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_field_that_stands_there_twice_is_set_twice() {
        let box_at = |t: &str, y: u32| format!("<</Type/Annot/Subtype/Widget{t}/Rect[10 {y} 24 {}]/FT/Btn/AS/Off/AP<</N<</Mine 12 0 R/Off 12 0 R>>>>>>", y + 14);
        let parts = ["<</Type/Catalog/Pages 2 0 R/AcroForm 4 0 R>>".to_string(), "<</Type/Pages/Kids[3 0 R]/Count 1>>".into(), "<</Type/Page/Parent 2 0 R/Annots[5 0 R 6 0 R 7 0 R]>>".into(), "<</Fields[8 0 R 9 0 R]>>".into(),
            box_at("/T(a)", 10), box_at("/Parent 9 0 R", 40), box_at("/Parent 9 0 R", 70), box_at("/T(a)", 10), "<</T(g)/FT/Btn/V/Off/Kids[10 0 R 11 0 R]>>".into(), box_at("/Parent 9 0 R", 40), box_at("/Parent 9 0 R", 70), "<</BBox[0 0 14 14]/Length 0>>stream\n\nendstream".into()];
        let (mut pdf, mut at) = (String::from("%PDF-1.4\n"), vec![]);
        for (n, p) in parts.iter().enumerate() { at.push(pdf.len()); pdf += &format!("{} 0 obj{p}endobj\n", n + 1); }
        let x = pdf.len();
        pdf += &format!("xref\n0 13\n0000000000 65535 f \n{}trailer<</Size 13/Root 1 0 R>>\nstartxref\n{x}\n%%EOF", at.iter().map(|a| format!("{a:010} 00000 n \n")).collect::<String>());
        let on = |y: f64| Mark { page: 1, rect: [10.0, y, 14.0, 14.0], on: true };
        let out = set(pdf.as_bytes(), &[on(10.0), on(70.0)]).unwrap();
        // The table of the update says where the new ones stand.
        let words = String::from_utf8(out[pdf.len()..].to_vec()).unwrap();
        let new = |n: u32| words.split(&format!("\n{n} 0 obj\n")).nth(1).map(|w| w.split("endobj").next().unwrap().to_string());
        for n in [5, 8, 7, 11] { assert!(new(n).is_some_and(|w| w.contains("/AS /Mine")), "{n}: {words}"); }
        assert!(new(6).is_none() && new(10).is_none() && new(9).unwrap().contains("/V /Mine") && new(5).unwrap() == new(8).unwrap());
    }
}

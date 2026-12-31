//! Forms: what they ask for, and a filled copy (`agents/fill_form_agent.py`, the FillForm ability). A PDF with fields has them
//! filled (native/Form.swift); on one that is only a page to print, a scan or a photo, the words are set on its lines (native/Flat.swift).
//!
//! Only a form the person handed over can be filled. The form itself stays as it is; the copy lies in `<home>/given/`, stands
//! under the answer to open with one press, and is sent nowhere. What only the person should write (a signature, a number that
//! opens their money or their name to others) is left empty and named.
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// Fields the person writes themselves.
fn theirs(field: &Value) -> bool {
    if field["kind"] == "signature" { return true; }
    let plain: String = field["for"].as_str().unwrap_or("").to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    let words = format!(" {} ", plain.split_whitespace().collect::<Vec<_>>().join(" "));
    ["signature", "sign here", "signed by", "social security", "ssn", "taxpayer identification", "tin", "passport n", "passport number", "driver s license n", "card number", "card no", "cvv", "cvc", "security code", "pin", "password", "routing n", "routing number", "account number", "account no", "iban"]
        .iter().any(|w| words.contains(&if w.ends_with(" n") { format!(" {w}") } else { format!(" {w} ") }))
}
fn ask(form: &Path, values: Option<(&Map<String, Value>, &Path)>) -> Result<Vec<Value>, String> {
    let v = crate::senses::form(form, values.map(|(v, to)| (Value::Object(v.clone()).to_string(), to))).ok_or("I can only do this on a Mac for now.")?;
    let v: Value = serde_json::from_str(&v).map_err(|_| "I could not read this form.")?;
    if let Some(e) = v["error"].as_str() { return Err(e.into()); }
    let mut all = v["fields"].as_array().cloned().unwrap_or_default();
    if all.is_empty() { return Err("I found no fields on this, and no lines to write on. Say what belongs where instead.".into()); }
    for f in all.iter_mut() { if theirs(f) { f["left to the person"] = true.into(); f["now"] = "".into(); } }
    Ok(all)
}
const YES: [&str; 5] = ["yes", "true", "x", "on", "1"];
/// The boxes to set. One of several that goes on turns the others off.
fn marks(fields: &[Value], values: &Map<String, Value>) -> Vec<crate::pdf_marks::Mark> {
    let one = |f: &Value, on: bool| { let r: Vec<f64> = f["rect"].as_array()?.iter().filter_map(Value::as_f64).collect(); Some(crate::pdf_marks::Mark { page: f["page"].as_u64()? as usize, rect: r.try_into().ok()?, on }) };
    let mut out = vec![];
    for (n, v) in values {
        let Some(i) = n.parse::<usize>().ok().and_then(|n| n.checked_sub(1)) else { continue };
        let Some(f) = fields.get(i).filter(|f| f["rect"].is_array()) else { continue };
        let on = v.as_str().is_some_and(|v| YES.contains(&v.to_lowercase().as_str()));
        if on && f["kind"] == "one of" { out.extend(fields.iter().enumerate().filter(|(k, o)| *k != i && o["kind"] == "one of" && o["group"] == f["group"]).filter_map(|(_, o)| one(o, false))); }
        out.extend(one(f, on));
    }
    out
}
/// Without what only this program needs.
fn told(mut fields: Vec<Value>) -> Vec<Value> { for f in fields.iter_mut() { if let Some(f) = f.as_object_mut() { f.remove("rect"); f.remove("group"); f.remove("paper"); } } fields }
/// What was written on which clean form, beside a copy of one without fields.
fn note(copy: &Path) -> PathBuf { copy.with_extension("form.json") }
/// A new file beside no other of its name, where everything lies that is made for the person to look at.
pub fn place(home: &Path, stem: &str, ext: &str) -> std::io::Result<PathBuf> {
    let dir = home.join("given").join("filled");
    std::fs::create_dir_all(&dir)?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?; }
    Ok((1..).map(|n| dir.join(if n == 1 { format!("{stem}.{ext}") } else { format!("{stem} {n}.{ext}") })).find(|p| !p.exists()).expect("one is free"))
}
fn work(home: &Path, to: &str, name: &str, values: &Value) -> Result<Value, String> {
    let form = crate::given::file(home, to, name).ok_or("That form was not handed to me. Ask the person to drop it on the window.")?;
    // A page that was written on before: its lines are looked for on the clean form again, and what was written is written anew.
    let before: Value = std::fs::read(note(&form)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let clean = before["from"].as_str().map(PathBuf::from);
    if clean.as_ref().is_some_and(|c| !c.is_file()) { return Err("The empty form this copy was made from is gone. Ask the person for it.".into()); }
    let mut fields = ask(clean.as_ref().unwrap_or(&form), None)?;
    if let Some(v) = before["values"].as_object() { for (n, v) in v { if let Some(f) = n.parse::<usize>().ok().and_then(|n| fields.get_mut(n.wrapping_sub(1))) { f["now"] = v.clone(); } } }
    let paper = fields[0]["paper"] == true;
    let Some(values) = values.as_object().filter(|v| !v.is_empty()) else { return Ok(json!({"form": name, "fields": told(fields)})) };
    let (mut fine, mut not) = (Map::new(), vec![]);
    for (n, v) in values {
        let v = match v { Value::String(s) => s.trim().to_string(), Value::Bool(b) => if *b { "yes" } else { "no" }.into(), Value::Null => continue, v => v.to_string() };
        match n.parse::<usize>().ok().and_then(|n| fields.get(n.wrapping_sub(1))) {
            None => not.push(json!({"n": n, "why": "There is no such field."})),
            Some(f) if theirs(f) => not.push(json!({"n": n, "for": f["for"], "why": "The person writes this one themselves."})),
            Some(_) => { fine.insert(n.clone(), v.into()); }
        }
    }
    if fine.is_empty() { return Err("None of these can be filled in by me. Signatures, passwords and numbers of cards, accounts and identity are the person's to write.".into()); }
    let at = place(home, &format!("{} filled", form.file_stem().unwrap_or_default().to_string_lossy().trim_end_matches(" filled")), "pdf").map_err(|e| e.to_string())?;
    let mut all = before["values"].as_object().cloned().unwrap_or_default();
    all.extend(fine.clone());
    let from = clean.as_ref().unwrap_or(&form);
    let mut after = ask(from, Some((if paper { &all } else { &fine }, &at)))?;
    if paper {
        all.retain(|n, _| n.parse::<usize>().ok().and_then(|n| after.get(n.wrapping_sub(1))).is_some_and(|f| f["now"] != ""));
        let _ = std::fs::write(note(&at), json!({"from": from, "values": all}).to_string());
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(note(&at), std::fs::Permissions::from_mode(0o600)); }
    }
    let marks = marks(&fields, &fine);
    if !marks.is_empty() {
        if let Some(b) = std::fs::read(&at).ok().and_then(|b| crate::pdf_marks::set(&b, &marks)) { std::fs::write(&at, b).map_err(|e| e.to_string())?; after = ask(&at, None)?; }
    }
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&at, std::fs::Permissions::from_mode(0o600)); }
    // What really stands in the copy, read again from it.
    let same = |f: &Value, v: &str| { let is = f["now"].as_str().unwrap_or(""); is.eq_ignore_ascii_case(v) || (matches!(f["kind"].as_str(), Some("tick" | "one of")) && (is == "yes") == YES.contains(&v.to_lowercase().as_str())) };
    for (n, v) in &fine {
        let f = &after[n.parse::<usize>().unwrap_or(1) - 1];
        if !same(f, v.as_str().unwrap_or("")) { not.push(json!({"n": n, "for": f["for"], "why": match (&f["choices"], &f["most letters"]) { (Value::Array(c), _) => format!("It takes only one of these: {}.", c.iter().filter_map(|c| c.as_str()).collect::<Vec<_>>().join(", ")), (_, Value::Number(m)) => format!("It takes at most {m} letters."), _ if f["too long"] == true => "There is no room for that much on this line. Say it shorter.".into(), _ => "It did not take it.".into() }})); }
    }
    let _ = crate::given::hand(home, to, &[at.to_string_lossy().into_owned()]);
    let empty: Vec<&Value> = after.iter().filter(|f| f["now"] == "" && matches!(f["kind"].as_str(), Some("text" | "choice" | "signature"))).map(|f| &f["for"]).collect();
    let mut out = json!({"made": at.file_name().unwrap_or_default().to_string_lossy(), "filled": after.iter().filter(|f| f["now"] != "").map(|f| json!({"for": f["for"], "now": f["now"]})).collect::<Vec<_>>(), "not taken": not, "still empty": empty});
    if paper { out["how"] = "It had no fields, so I set the words on its lines. The person should look at the copy: a word may sit beside its place.".into(); }
    Ok(out)
}
/// `openrappter --form <name>`: what it asks for, or with values on standard input (they never stand in a list of programs) a filled copy.
pub fn cli(home: &Path, args: &[String]) -> Option<i32> {
    let i = args.iter().position(|a| a == "--form")?;
    let mut said = String::new();
    let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 400_000), &mut said);
    let (to, _) = crate::play::who_here(home);
    let (v, code) = match work(home, &to, args.get(i + 1).map_or("", String::as_str), &serde_json::from_str(&said).unwrap_or(Value::Null)) { Ok(v) => (v, 0), Err(e) => (json!({"error": e}), 1) };
    println!("{v}");
    Some(code)
}

/// `openrappter --paper <new.pdf>`: draw what stands on the input there (agents/make_file_agent.py). Only where such files are made.
pub fn paper_cli(home: &Path, args: &[String]) -> Option<i32> {
    if let Some(code) = crate::aloud::cli(home, args) { return Some(code); }
    let photo = args.iter().position(|a| a == "--photo");   // `--photo <new.jpg>`: a photo changed, or several as one (agents/photo_agent.py)
    let i = photo.or_else(|| args.iter().position(|a| a == "--paper"))?;
    let mut what = String::new();
    let _ = std::io::Read::read_to_string(&mut std::io::Read::take(std::io::stdin(), 8 << 20), &mut what);
    let to = PathBuf::from(args.get(i + 1).map_or("", String::as_str));
    if photo.is_some() {
        let r = if to.extension().is_some_and(|e| e == "jpg" || e == "png" || e == "mp4") && crate::filing::made_here(home, &to) { crate::senses::photo(&what, &to) } else { None };
        let r = r.unwrap_or_else(|| json!({"error": "I can do that only on a Mac for now."}).to_string());
        println!("{r}");
        return Some(i32::from(serde_json::from_str::<Value>(&r).map_or(true, |v| !v["error"].is_null())));
    }
    Some(i32::from(!(to.extension().is_some_and(|e| e == "pdf") && crate::filing::made_here(home, &to) && crate::senses::paper(&what, &to))))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A form as a program writes it: what is printed, and the fields over it.
    #[cfg(target_os = "macos")]
    fn form() -> Vec<u8> {
        let print = "BT /F 11 Tf 50 700 Td (Full name) Tj 0 -40 Td (Social Security Number) Tj 0 -40 Td (State) Tj 90 -40 Td (I rent my home) Tj -90 -40 Td (Signature) Tj 90 -40 Td (By phone) Tj 0 -20 Td (By letter) Tj 0 -30 Td (I have a dog) Tj ET";
        let field = |t: &str, y: i32, x: i32, w: i32, more: &str| format!("<</Type/Annot/Subtype/Widget/T({t})/Rect[{x} {y} {} {}]/F 4/P 3 0 R/DA(/F 11 Tf 0 g){more}>>", x + w, y + 16);
        let kid = |y: i32, on: &str| format!("<</Type/Annot/Subtype/Widget/Parent 13 0 R/Rect[120 {y} 134 {}]/F 4/P 3 0 R/AS/Off/AP<</N<</{on} 11 0 R/Off 12 0 R>>>>>>", y + 14);
        let parts = [
            "<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[6 0 R 7 0 R 8 0 R 9 0 R 10 0 R 13 0 R 16 0 R]/DR<</Font<</F 5 0 R>>>>/DA(/F 11 Tf 0 g)>>>>".to_string(),
            "<</Type/Pages/Kids[3 0 R]/Count 1>>".into(),
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>/Annots[6 0 R 7 0 R 8 0 R 9 0 R 10 0 R 14 0 R 15 0 R 16 0 R]>>".into(),
            format!("<</Length {}>>stream\n{print}\nendstream", print.len()),
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".into(),
            field("f1", 696, 200, 200, "/FT/Tx"),
            field("f2", 656, 200, 200, "/FT/Tx"),
            field("f3", 616, 200, 60, "/FT/Tx/MaxLen 2"),
            field("c1", 576, 120, 14, "/FT/Btn/AS/Off/V/Off/AP<</N<</Mine 11 0 R/Off 12 0 R>>>>"),
            field("s1", 536, 200, 200, "/FT/Sig"),
            "<</Type/XObject/Subtype/Form/BBox[0 0 14 14]/Length 13>>stream\n1 1 12 12 re f\nendstream".into(),
            "<</Type/XObject/Subtype/Form/BBox[0 0 14 14]/Length 13>>stream\n1 1 12 12 re S\nendstream".into(),
            // One of two, and a box that brings no drawing.
            "<</FT/Btn/Ff 49152/T(reach)/V/Off/Kids[14 0 R 15 0 R]>>".into(),
            kid(496, "phone"), kid(476, "letter"),
            field("c2", 446, 120, 14, "/FT/Btn"),
        ];
        let (mut out, mut at) = (String::from("%PDF-1.7\n"), vec![]);
        for (i, p) in parts.iter().enumerate() { at.push(out.len()); out += &format!("{} 0 obj\n{p}\nendobj\n", i + 1); }
        let x = out.len();
        out += &format!("xref\n0 {}\n0000000000 65535 f \n", parts.len() + 1);
        for a in at { out += &format!("{a:010} 00000 n \n"); }
        out += &format!("trailer<</Size {}/Root 1 0 R>>\nstartxref\n{x}\n%%EOF\n", parts.len() + 1);
        out.into_bytes()
    }
    #[test]
    #[cfg(target_os = "macos")]
    fn a_form_is_filled_as_a_copy_and_what_is_theirs_stays_empty() {
        let h = std::env::temp_dir().join(format!("forms-{}", std::process::id())); let _ = std::fs::remove_dir_all(&h);
        std::fs::create_dir_all(&h).unwrap();
        let f = h.join("lease.pdf"); std::fs::write(&f, form()).unwrap();
        assert!(work(&h, "a", "lease.pdf", &Value::Null).unwrap_err().contains("not handed"));
        crate::given::hand(&h, "a", &[f.to_string_lossy().into()]);
        let v = work(&h, "a", "lease.pdf", &Value::Null).unwrap();
        let asks: Vec<(&str, &str)> = v["fields"].as_array().unwrap().iter().map(|f| (f["for"].as_str().unwrap(), f["kind"].as_str().unwrap())).collect();
        assert_eq!(asks, [("Full name", "text"), ("Social Security Number", "text"), ("State", "text"), ("I rent my home", "tick"), ("Signature", "signature"), ("By phone", "one of"), ("By letter", "one of"), ("I have a dog", "tick")]);
        assert!(v["fields"][3].get("rect").is_none());
        let r = work(&h, "a", "lease.pdf", &json!({"1": "Ada Fern", "2": "900-12-3456", "3": "Ohio", "4": true, "5": "Ada", "9": "x"})).unwrap();
        assert_eq!((r["made"].as_str().unwrap(), &r["filled"]), ("lease filled.pdf", &json!([{"for": "Full name", "now": "Ada Fern"}, {"for": "I rent my home", "now": "yes"}])), "{r}");
        assert_eq!(r["not taken"].as_array().unwrap().len(), 4, "{r}"); assert!(r.to_string().contains("at most 2 letters") && !r.to_string().contains("900-12"));
        assert_eq!(r["still empty"], json!(["Social Security Number", "State", "Signature"]));
        assert_eq!(std::fs::read(&f).unwrap(), form(), "the form itself is as it was");
        // The copy is a file of theirs now: it can be read, with what was filled in, and filled in further.
        let read = crate::senses::words_in(&h.join("given/filled/lease filled.pdf")).unwrap();
        assert!(read.contains("[filled in]\nFull name: Ada Fern\nI rent my home: yes") && !crate::senses::words_in(&f).unwrap().contains("[filled in]"), "{read}");
        let r = work(&h, "a", "lease filled.pdf", &json!({"3": "OH"})).unwrap();
        assert_eq!((r["made"].as_str().unwrap(), r["filled"].as_array().unwrap().len()), ("lease filled 2.pdf", 3), "{r}");
        // The boxes, as every viewer reads them: the state of the box, and the value of its field.
        let boxes = |f: &str| { let v = work(&h, "a", f, &Value::Null).unwrap(); v["fields"].as_array().unwrap().iter().filter(|f| f["kind"] == "tick" || f["kind"] == "one of").map(|f| f["now"] == "yes").collect::<Vec<_>>() };
        let r = work(&h, "a", "lease.pdf", &json!({"1": "Ada", "4": "yes", "6": "yes", "8": "yes"})).unwrap(); let one = r["made"].as_str().unwrap().to_string();
        assert_eq!((boxes(&one), r["not taken"].as_array().unwrap().len()), (vec![true, true, false, true], 0), "{r}");
        let raw = |f: &str| String::from_utf8_lossy(&std::fs::read(h.join("given/filled").join(f)).unwrap()).into_owned();
        assert!(["/AS /Mine", "/V /Mine", "/AS /phone", "/V /phone", "/AS /Yes"].iter().all(|w| raw(&one).contains(w)));
        let r = work(&h, "a", &one, &json!({"4": "no", "7": "yes"})).unwrap(); let two = r["made"].as_str().unwrap().to_string();
        assert_eq!((boxes(&two), r["filled"][0]["now"].as_str()), (vec![false, false, true, true], Some("Ada")), "{r}");
        assert!(work(&h, "a", "lease.pdf", &json!({"2": "1"})).unwrap_err().contains("the person's to write"));
        let _ = std::fs::remove_dir_all(&h);
    }
    #[test]
    fn what_is_theirs() {
        let is = |w: &str| theirs(&json!({"for": w, "kind": "text"}));
        for w in ["Signature of tenant", "Your SSN", "Credit card number", "PIN", "Passport no.", "Account number", "Password"] { assert!(is(w), "{w}"); }
        for w in ["Name", "Shipping address", "Opinion", "Design", "Phone number", "Date signed", "Number of pins", "Martin"] { assert!(!is(w), "{w}"); }
        assert!(theirs(&json!({"for": "x", "kind": "signature"})));
    }
    /// A page to print: a line behind its words, a box to tick, a table row, and a caption under the line to sign on.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_page_without_fields_is_written_on() {
        let h = std::env::temp_dir().join(format!("paper-form-{}", std::process::id())); std::fs::create_dir_all(&h).unwrap(); let h = h.canonicalize().unwrap();
        let page = "BT /F 11 Tf 50 700 Td (Name of child) Tj 0 -40 Td (Social Security Number) Tj 15 -40 Td (may swim) Tj 100 0 Td (may ride a horse) Tj -110 -43 Td (Allergies) Tj -5 -90 Td (Signature of parent) Tj 250 0 Td (Date) Tj -250 -38 Td (What happened?) Tj 0 -100 Td (On) Tj 0 340 Td (TRIP) Tj ET 0.8 w 130 698 m 400 698 l S 190 658 m 400 658 l S 50 619 10 10 re S 150 619 10 10 re S 50 570 500 22 re S 150 570 m 150 592 l S 50 500 m 250 500 l S 300 500 m 420 500 l S 50 422 m 300 422 l S 50 400 m 300 400 l S 50 378 m 300 378 l S 70 348 m 92 348 l S 96 348 m 118 348 l S 50 730 m 550 730 l S";
        let parts = ["<</Type/Catalog/Pages 2 0 R>>".to_string(), "<</Type/Pages/Kids[3 0 R]/Count 1>>".into(), "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>".into(), format!("<</Length {}>>stream\n{page}\nendstream", page.len()), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".into()];
        let (mut pdf, mut at) = (String::from("%PDF-1.4\n"), vec![]);
        for (n, o) in parts.iter().enumerate() { at.push(pdf.len()); pdf += &format!("{} 0 obj{o}endobj\n", n + 1); }
        let x = pdf.len(); pdf += "xref\n0 6\n0000000000 65535 f \n"; for a in at { pdf += &format!("{a:010} 00000 n \n"); }
        pdf += &format!("trailer<</Size 6/Root 1 0 R>>\nstartxref\n{x}\n%%EOF");
        let f = h.join("trip.pdf"); std::fs::write(&f, &pdf).unwrap();
        crate::given::hand(&h, "me", &[f.to_string_lossy().into_owned()]);
        let asks = work(&h, "me", "trip.pdf", &Value::Null).unwrap();
        let of: Vec<String> = asks["fields"].as_array().unwrap().iter().map(|f| format!("{} {}", f["kind"].as_str().unwrap(), f["for"].as_str().unwrap())).collect();
        assert_eq!(of, ["text Name of child", "text Social Security Number", "tick may swim", "tick may ride a horse", "text Allergies", "text Signature of parent", "text Date", "text What happened?", "text What happened? (goes on)", "text What happened? (goes on)", "text On", "text On (goes on)"]);
        let long = "She climbed on the old pony, it saw a goose and ran, and she fell off softly into the hay beside the barn";
        let one = work(&h, "me", "trip.pdf", &json!({"1": "Lena Fern", "2": "000-00-0000", "4": "yes", "5": "none ".repeat(80), "6": "Ada"})).unwrap();
        assert_eq!((one["made"].as_str().unwrap(), one["filled"].as_array().unwrap().len(), one["not taken"].as_array().unwrap().len()), ("trip filled.pdf", 2, 3), "{one}");
        assert!(one["not taken"].to_string().contains("no room") && one["how"].is_string(), "{one}");
        // Going on with the copy: the same numbers, and what stood there still does.
        let two = work(&h, "me", "trip filled.pdf", &json!({"5": "peanuts", "8": long, "11": "12"})).unwrap();
        assert_eq!(two["filled"].as_array().unwrap().len(), 5, "{two}");
        let read = crate::senses::words_in(&h.join("given/filled/trip filled 2.pdf")).unwrap();
        assert!(read.contains("Lena Fern") && read.contains("peanuts") && read.split_whitespace().collect::<Vec<_>>().join(" ").contains(long) && !read.contains("000-00") && !read.contains("Ada"), "{read}");
        assert_eq!(std::fs::read_to_string(&f).unwrap(), pdf, "the form itself stays as it is");
        let _ = std::fs::remove_dir_all(&h);
    }
}

use super::*;
use crate::{kept, premium::sha256_hex};
use std::io::{Read, Seek, SeekFrom};

fn key(path: &Path) -> String {
    sha256_hex(path.as_os_str().as_encoded_bytes())[..32].to_owned()
}

fn label(path: &Path) -> String {
    let mut head = vec![];
    if let Ok(file) = fs::File::open(path) {
        let _ = file.take(65536).read_to_end(&mut head);
    }
    let head = String::from_utf8_lossy(&head);
    let title = head
        .lines()
        .filter_map(|s| serde_json::from_str::<Value>(s).ok())
        .filter(|e| e["type"] == "user" && e["isMeta"] != true && e["isSidechain"] != true)
        .find_map(|e| {
            let content = &e["message"]["content"];
            content
                .as_str()
                .or_else(|| content[0]["text"].as_str())
                .filter(|t| !t.trim().starts_with('<'))
                .map(|t| t.trim().chars().take(52).collect::<String>())
        });
    title
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Interrupted Claude chat".into())
}

fn interrupted(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    if file.metadata().is_ok_and(|m| m.len() > 65536) && file.seek(SeekFrom::End(-65536)).is_err() {
        return false;
    }
    let mut tail = vec![];
    if file.read_to_end(&mut tail).is_err() {
        return false;
    }
    let tail = String::from_utf8_lossy(&tail);
    if !tail.contains("isApiErrorMessage") {
        return false;
    }
    tail.lines()
        .rev()
        .filter_map(|s| serde_json::from_str::<Value>(s).ok())
        .find(|e| e["type"] == "assistant" && e["isSidechain"] != true)
        .is_some_and(|e| e["isApiErrorMessage"] == true)
}

fn store() -> std::path::PathBuf {
    crate::needs::home().join("Library/Application Support/Wingman/Wingman.store")
}

pub(super) fn handle(home: &Path, msg: &Value) -> Result<Value, &'static str> {
    let dir = home.join("chats/helpers");
    if msg["t"] == "import-wingman" {
        return import_store(&dir, &store());
    }
    let mut files = kept::claude_logs(&kept::claude_projects());
    if msg["t"] == "interruptions" {
        files.sort_by_cached_key(|p| {
            std::cmp::Reverse(p.metadata().and_then(|m| m.modified()).ok())
        });
        let chats: Vec<_> = files
            .iter()
            .filter(|p| interrupted(p))
            .map(|p| json!({"key":key(p),"name":label(p),"session":p.file_stem().unwrap().to_string_lossy()}))
            .collect();
        return Ok(json!({"chats":chats,"wingman":store().is_file()}));
    }
    let file = files
        .iter()
        .find(|p| msg["key"] == key(p))
        .ok_or("Find the conversation again.")?;
    let talk = kept::read_claude(file).ok_or("The Claude log is no longer available.")?;
    let note = kept::handoff(&talk);
    let digest = sha256_hex(&serde_json::to_vec(&(&talk.title, &talk.turns)).unwrap());
    if msg["t"] == "preview-chat" {
        return Ok(
            json!({"key":key(file),"name":talk.title,"preview":note,"count":talk.turns.len(),"digest":digest}),
        );
    }
    if msg["digest"] != digest {
        return Err("The log changed. Preview it again.");
    }
    let scope = msg["scope"]
        .as_str()
        .filter(|s| matches!(*s, "all" | "recent"))
        .ok_or("Choose what to save.")?;
    let id =
        sha256_hex(format!("claude:{}:{scope}:{digest}", key(file)).as_bytes())[..32].to_owned();
    fs::create_dir_all(&dir).map_err(|_| "I couldn't create the chat folder.")?;
    let path = dir.join(format!("{id}.json"));
    let _lock =
        crate::file_lock::FileLock::take(&path.with_extension("lock"), std::time::Duration::ZERO)
            .map_err(|_| "This conversation is busy.")?;
    if path.exists() {
        return read(&path)
            .map(|c| summary(&id, &c))
            .ok_or("I couldn't reopen this conversation.");
    }
    let turns = if scope == "recent" {
        vec![BTreeMap::from([
            ("role".into(), "user".into()),
            ("content".into(), note.clone()),
        ])]
    } else {
        talk.turns
            .iter()
            .map(|t| {
                t.as_object()
                    .unwrap()
                    .iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_owned())))
                    .collect()
            })
            .collect()
    };
    let chat = Conversation {
        title: talk.title,
        session_id: id.clone(),
        provider: "Local copy".into(),
        turns,
        handoff: Some(note),
        relay_thread: None,
    };
    save(&path, &chat)?;
    Ok(summary(&id, &chat))
}

fn import_store(dir: &Path, source: &Path) -> Result<Value, &'static str> {
    let mut cmd = crate::layers::py_cmd(crate::layers::python());
    cmd.arg("-c").arg(include_str!("wingman.py")).arg(source);
    let bots: Vec<Value> = crate::procs::run_within(&mut cmd, std::time::Duration::from_secs(60))
        .filter(|o| o.status.success())
        .and_then(|o| serde_json::from_slice(&o.stdout).ok())
        .ok_or("I couldn't read Wingman's data. The original is unchanged.")?;
    fs::create_dir_all(dir).map_err(|_| "I couldn't create the chat folder.")?;
    let mut added = 0;
    for bot in &bots {
        let id = sha256_hex(format!("wingman:{}", bot["uuid"]).as_bytes())[..32].to_owned();
        let path = dir.join(format!("{id}.json"));
        if path.exists() {
            continue;
        }
        let mut chat: Conversation =
            serde_json::from_value(bot.clone()).map_err(|_| "Unsupported Wingman chat.")?;
        chat.session_id = id;
        save(&path, &chat)?;
        added += 1;
    }
    Ok(
        json!({"sentence":format!("Added {added} Wingman helpers. Existing chats were left alone.")}),
    )
}

pub(super) fn grok(
    history: &[BTreeMap<String, String>],
    words: &str,
) -> Result<String, &'static str> {
    if std::env::var("XAI_API_KEY").map_or(true, |v| v.trim().is_empty()) {
        return Err("Grok needs an authorized XAI_API_KEY. Nothing sent.");
    }
    let mut messages: Vec<_> = history
        .iter()
        .filter_map(|t| Some(json!({"role":t.get("role")?,"content":t.get("content")?})))
        .collect();
    messages.push(json!({"role":"user","content":words}));
    let mut cmd = crate::layers::py_cmd(crate::layers::python());
    cmd.arg("-c").arg(r#"
import http.client, json, os, sys
c = http.client.HTTPSConnection("api.x.ai",timeout=90)
body = json.dumps({"model":os.getenv("XAI_MODEL","grok-4"),"messages":json.load(sys.stdin)})
c.request("POST","/v1/chat/completions",body,{"Content-Type":"application/json","Authorization":"Bearer "+os.environ["XAI_API_KEY"]})
r = c.getresponse()
if r.status == 200: print(json.loads(r.read())["choices"][0]["message"]["content"])
"#);
    crate::procs::run_within_input(
        &mut cmd,
        &serde_json::to_vec(&messages).unwrap(),
        std::time::Duration::from_secs(95),
    )
    .filter(|o| o.status.success())
    .and_then(|o| String::from_utf8(o.stdout).ok())
    .filter(|s| !s.trim().is_empty())
    .ok_or("Grok didn't answer. No other provider was tried.")
}

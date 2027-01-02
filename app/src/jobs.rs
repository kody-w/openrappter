//! Errands: jobs you hand the creature ("make a one-page summary of x.pdf and put it on my desktop"). Each job is a
//! file in `<home>/jobs/<id>.json` that moves queued -> working -> done or failed. The work itself happens in agent
//! files through the Brainstem's /chat; this only queues, runs one at a time, shows a card when it lands and applies
//! the person's Open, Undo, Try again or steer line. Undo never deletes: what a job made is moved to `jobs/undone/<id>/`.
use crate::creature::{CreatureFailure, Mood};
use crate::driver::MindLink;
use crate::needs::{Need, NeedOption, NeedsQueue};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum JobState { Queued, Working, Done, Failed }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Job {
    pub id: String,
    pub words: String,
    pub state: JobState,
    pub made: f64,
    #[serde(default)] pub started: Option<f64>,
    #[serde(default)] pub finished: Option<f64>,
    /// One plain line for the card: what landed, or what it needs.
    #[serde(default)] pub line: String,
    /// Files the job made.
    #[serde(default)] pub outputs: Vec<String>,
    #[serde(default)] pub session: Option<String>,
    #[serde(default)] pub undone: bool,
    /// "errand" (the default) or "draft" (a new agent file, written by whichever mind is present).
    #[serde(default)] pub kind: Option<String>,
    /// For a draft: name, skill, staging folder.
    #[serde(default)] pub meta: Value,
    /// Agent calls a borrowed mind made during this job, and what each answered.
    #[serde(default)] pub turns: Vec<Value>,
}

/// The step a running job is on, said in plain words ("Using search mail"), from the last helper it called.
/// None when no job is running or it has not called anything yet.
pub fn step_line(jobs: &[Job]) -> Option<String> {
    let j = jobs.iter().filter(|j| j.state == JobState::Working).max_by(|a, b| a.made.total_cmp(&b.made))?;
    let name = j.turns.iter().rev().find_map(|t| t["called"].as_str())?;
    let mut w = String::new();
    for (i, c) in name.trim_end_matches("Agent").chars().enumerate() {
        if c == '_' || c == '-' { w.push(' '); } else if c.is_uppercase() && i > 0 { w.push(' '); w.extend(c.to_lowercase()); } else { w.extend(c.to_lowercase()); }
    }
    let w = w.split_whitespace().collect::<Vec<_>>().join(" ");
    if w.is_empty() { None } else { Some(format!("Using {w}")) }
}

pub fn now() -> f64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) }

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(p) = path.parent() { std::fs::create_dir_all(p)?; }
    // A temp name of its own per write, so two writers never share one half-written file.
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = path.with_extension(format!("{}-{n}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)
}

/// The jobs folder of one creature home (`~/.openrappter` or a test folder).
pub struct JobBox { pub dir: PathBuf }
impl JobBox {
    pub fn new(home: &Path) -> Self { Self { dir: home.join("jobs") } }
    fn path(&self, id: &str) -> PathBuf { self.dir.join(format!("{id}.json")) }
    pub fn save(&self, job: &Job) { if let Ok(b) = serde_json::to_vec_pretty(job) { let _ = write_atomic(&self.path(&job.id), &b); } }
    pub fn get(&self, id: &str) -> Option<Job> { std::fs::read(self.path(id)).ok().and_then(|b| serde_json::from_slice(&b).ok()) }
    /// Queue a job and hand back its id.
    pub fn add(&self, words: &str, session: Option<String>) -> Job {
        let t = now();
        let _ = std::fs::create_dir_all(&self.dir);
        // The id is reserved by creating its file with create_new: only one caller can make it, others try the next.
        let mut id = format!("{}", (t * 1000.0) as u64);
        while std::fs::OpenOptions::new().write(true).create_new(true).open(self.path(&id)).is_err() {
            if !self.dir.is_dir() { break; }
            id.push('a');
        }
        let job = Job { id, words: words.trim().into(), state: JobState::Queued, made: t, started: None, finished: None, line: String::new(), outputs: vec![], session, undone: false, kind: None, meta: Value::Null, turns: vec![] };
        self.save(&job);
        job
    }
    pub fn all(&self) -> Vec<Job> {
        let mut v: Vec<Job> = std::fs::read_dir(&self.dir).map(|r| r.filter_map(|e| e.ok()).map(|e| e.path())
            .filter(|p| p.extension().map(|x| x == "json").unwrap_or(false))
            .filter_map(|p| std::fs::read(p).ok().and_then(|b| serde_json::from_slice::<Job>(&b).ok())).collect()).unwrap_or_default();
        v.sort_by(|a, b| a.made.total_cmp(&b.made));
        v
    }
    /// The next errand for the Brainstem mind (a draft waits for a borrowed mind).
    /// Claimed: it comes back already working, and no other caller (thread or process) gets it.
    pub fn next_queued(&self) -> Option<Job> {
        self.all().into_iter().filter(|j| j.state == JobState::Queued && j.line != WAITING && j.kind.as_deref() != Some("draft")).find_map(|j| self.claim(&j.id))
    }
    /// Move one queued job to working. Only the caller holding `<id>.claim` (made with create_new) reads and moves it,
    /// so of two callers at once exactly one gets Some. A claim file left by a stopped creature is cleared after a minute.
    pub fn claim(&self, id: &str) -> Option<Job> {
        let lock = self.dir.join(format!("{id}.claim"));
        if std::fs::OpenOptions::new().write(true).create_new(true).open(&lock).is_err() {
            let old = std::fs::metadata(&lock).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|d| d.as_secs() > 60).unwrap_or(false);
            if !old { return None; }
            let _ = std::fs::remove_file(&lock);
            std::fs::OpenOptions::new().write(true).create_new(true).open(&lock).ok()?;
        }
        let got = self.get(id).filter(|j| j.state == JobState::Queued).map(|mut j| {
            j.state = JobState::Working; j.started = Some(now()); j.line.clear(); self.save(&j); j
        });
        let _ = std::fs::remove_file(&lock);
        got
    }
    /// The oldest job waiting for a borrowed mind, or one it is in the middle of.
    pub fn waiting(&self) -> Option<Job> { self.all().into_iter().find(|j| j.state == JobState::Queued || (j.state == JobState::Working && !j.turns.is_empty())) }
    /// A job left "working" when the creature stopped goes back in the queue.
    pub fn requeue_stuck(&self) { for mut j in self.all() { if j.state == JobState::Working { j.state = JobState::Queued; self.save(&j); } } }
}

/// The note to the mind that comes after the person's own words.
pub const ERRAND_NOTE: &str = "Do this as a job, start to finish, using your tools (the Files tool reads and writes files). \
Never replace or delete a file. When you save a file, put its full path on its own line as `Saved: <path>`. \
End with one short plain sentence saying what you did.";

fn plain_failure(e: &CreatureFailure) -> &'static str {
    match e {
        CreatureFailure::Hungry | CreatureFailure::NoCopilot => "I need you to sign me in before I can do this.",
        CreatureFailure::ToolsMissing => "I'm missing a tool for this. Choose Try again once it's installed.",
        _ => "I couldn't reach my mind. Choose Try again in a moment.",
    }
}

/// The one line `--say` prints when its Brainstem gives no answer: plain words, never the program's own error name.
pub fn say_failure(e: &CreatureFailure) -> &'static str {
    match e {
        CreatureFailure::Hungry => "Sign in to let me think with AI: run openrappter login. Meanwhile I will keep your notes and work on files on this computer.",
        CreatureFailure::NoCopilot => COPILOT_LINE,
        CreatureFailure::ToolsMissing => "Its Brainstem is missing a tool it needs. Open OpenRappter to set it up.",
        _ => "No Brainstem answered on this computer. Open OpenRappter to start its own, then ask again.",
    }
}
const COPILOT_LINE: &str = "This GitHub account has no Copilot. Enable Copilot for it, then run: openrappter login.";

/// Files the reply says it saved: `Saved: <path>` lines first, then any full path in the reply that exists now and
/// was changed after the job started.
pub fn outputs_in(reply: &str, since: f64) -> Vec<String> {
    let mut found: Vec<String> = vec![];
    let home = crate::needs::home();
    let fix = |s: &str| -> PathBuf {
        let s = s.trim().trim_matches(|c: char| c == '`' || c == '"' || c == '\'' || c == '*' || c == '(' || c == ')' || c == ',').trim_end_matches('.');
        if let Some(rest) = s.strip_prefix("~/") { home.join(rest) } else { PathBuf::from(s) }
    };
    let fresh = |p: &Path| p.is_file() && std::fs::metadata(p).and_then(|m| m.modified()).ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() + 2.0 >= since).unwrap_or(false);
    for line in reply.lines() {
        if let Some(i) = line.find("Saved:") {
            let p = fix(&line[i + 6..]);
            if p.is_file() { found.push(p.display().to_string()); }
        }
    }
    for word in reply.split(|c: char| c.is_whitespace() || c == '`') {
        let w = word.trim_matches(|c: char| c == '(' || c == ')' || c == '"' || c == '*' || c == ',');
        if w.starts_with('/') || w.starts_with("~/") {
            let p = fix(w);
            if fresh(&p) { found.push(p.display().to_string()); }
        }
    }
    let mut seen = std::collections::HashSet::new();
    found.retain(|f| seen.insert(f.clone()));
    found
}

/// The one plain line for the card, from the mind's reply.
pub fn result_line(reply: &str) -> String {
    let lines: Vec<&str> = reply.lines().map(str::trim).filter(|l| !l.is_empty() && !l.contains("Saved:") && !l.starts_with("```")).collect();
    let pick = lines.last().copied().unwrap_or("Done.");
    let clean: String = pick.trim_start_matches(|c: char| c == '#' || c == '*' || c == '-' || c == ' ').replace("**", "");
    if clean.chars().count() > 160 { format!("{}\u{2026}", clean.chars().take(157).collect::<String>()) } else { clean }
}

pub fn card_id(job: &Job) -> String { format!("job-{}", job.id) }

/// The card a finished job leaves: proud (Open, Undo, a steer line) or needs you (Try again, Let it go).
pub fn card(job: &Job) -> Need {
    let need = match job.state {
        JobState::Failed => Need::new(&card_id(job), &job.line, vec![
            NeedOption::new("Try again").rec().action(&format!("jobs:retry:{}", job.id)),
            NeedOption::new("Let it go").action(&format!("jobs:drop:{}", job.id)),
        ]),
        _ => {
            let mut opts = vec![];
            if let Some(first) = job.outputs.first() { opts.push(NeedOption::new("Open").action(&format!("open:{first}"))); }
            if !job.outputs.is_empty() { opts.push(NeedOption::new("Undo").action(&format!("jobs:undo:{}", job.id))); }
            opts.push(NeedOption::new("Thanks").action(&format!("jobs:thanks:{}", job.id)));
            Need::new(&card_id(job), &job.line, opts).steer(&format!("jobs:steer:{}", job.id))
        }
    };
    need.source("openrappter-jobs").created(job.finished.unwrap_or_else(now))
}

/// Run one queued job through the mind. The job file is updated as it moves; the card goes in the needs box.
pub fn run(boxed: &JobBox, needs: &Path, link: &dyn MindLink, mut job: Job) -> Job {
    job.state = JobState::Working; job.started = Some(now()); boxed.save(&job);
    let start = job.started.unwrap_or_else(now);
    let message = format!("{}\n\n{}", job.words, ERRAND_NOTE);
    let reply = link.find().and_then(|_| link.chat(&message, job.session.as_deref(), &[]));
    match reply {
        Ok(r) => {
            job.outputs = outputs_in(&r.text, start);
            job.line = result_line(&r.text);
            job.session = r.session_id.or(job.session);
            job.state = JobState::Done;
            crate::driver::save_turn(&needs.parent().unwrap_or(needs).join("chats"), job.session.as_deref(), &job.words, &r.text);
        }
        // No mind here right now: the job waits as a file for any mind (`--next-job`); it has not failed.
        Err(CreatureFailure::Unavailable) | Err(CreatureFailure::Hungry) | Err(CreatureFailure::NoCopilot) => {
            job.state = JobState::Queued; job.started = None; job.line = WAITING.into(); boxed.save(&job); return job;
        }
        Err(e) => { job.line = plain_failure(&e).into(); job.state = JobState::Failed; }
    }
    land(boxed, needs, job)
}

pub const WAITING: &str = "Waiting for a mind.";

/// A finished job: saved, and its card put in the needs box.
pub fn land(boxed: &JobBox, needs: &Path, job: Job) -> Job { land_by(boxed, needs, job, "openrappter") }

/// Who answered a job from outside: `OPENRAPPTER_WHO` (for example "Claude Code"), else "an AI".
pub fn outside_mind() -> String { std::env::var("OPENRAPPTER_WHO").ok().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "a helper".into()) }

/// Land a job and write it in the Record, saying which mind did it.
pub fn land_by(boxed: &JobBox, needs: &Path, mut job: Job, who: &str) -> Job {
    job.finished = Some(now());
    boxed.save(&job);
    NeedsQueue::new(Some(needs.to_path_buf())).add(&card(&job));
    let home = needs.parent().unwrap_or(needs);
    let what = if job.state == JobState::Done { format!("Did the job \"{}\": {}", job.words, job.line) } else { format!("Could not do the job \"{}\": {}", job.words, job.line) };
    let mut e = crate::record::Event::new(who, "job", &what).refs(&job.outputs);
    if job.state == JobState::Done && !job.outputs.is_empty() { e = e.undo(&format!("jobs:undo:{}", job.id)); }
    let _ = crate::record::log_in(home, &e);
    job
}

/// Busy while a job works; proud while a landed job's card is still waiting.
pub fn mood(home: &Path) -> Option<(Mood, String)> {
    let jobs = JobBox::new(home).all();
    if let Some(j) = jobs.iter().find(|j| j.state == JobState::Working) {
        let w: String = j.words.chars().take(48).collect();
        return Some((Mood::Busy, format!("Busy on its own: {w}")));
    }
    let needs = home.join("needs");
    let waiting = |id: &str| needs.join(format!("{id}.json")).exists() && !needs.join(format!("{id}.answer.json")).exists();
    if let Some(j) = jobs.iter().rev().find(|j| j.state == JobState::Done && waiting(&card_id(j))) { return Some((Mood::Proud, j.line.clone())); }
    None
}

/// What the person pressed on a job card. Returns the plain line to show, if any.
pub fn apply(home: &Path, action: &str, label: &str) -> Option<String> {
    let mut parts = action.splitn(3, ':');
    let (Some("jobs"), Some(verb), Some(id)) = (parts.next(), parts.next(), parts.next()) else { return None };
    let boxed = JobBox::new(home);
    let mut job = boxed.get(id)?;
    match verb {
        "undo" => {
            if job.undone { return Some("That was already undone.".into()); }
            let keep = home.join("jobs").join("undone").join(&job.id);
            let mut moved = 0;
            for f in &job.outputs {
                let p = Path::new(f);
                if !p.exists() { continue; }
                let _ = std::fs::create_dir_all(&keep);
                let to = keep.join(p.file_name().unwrap_or_default());
                if std::fs::rename(p, &to).is_ok() { moved += 1; }
            }
            job.undone = true; boxed.save(&job);
            let _ = crate::record::log_in(home, &crate::record::Event::new("you", "job", &format!("Undid the job \"{}\": {moved} file(s) put aside in {}", job.words, keep.display())).refs(&job.outputs));
            Some(format!("Undone. I put {moved} file{} aside, nothing deleted.", if moved == 1 { "" } else { "s" }))
        }
        "retry" => { job.state = JobState::Queued; job.line.clear(); boxed.save(&job); Some("Trying again.".into()) }
        "steer" => {
            let words = format!("Earlier you did this: {}\nWhat landed: {}\nNow: {}", job.words, job.line, label.trim());
            boxed.add(&words, job.session.clone());
            Some("On it.".into())
        }
        _ => None,
    }
}

// ---- Running an agent file directly, with nothing around it ----

/// The agent files the creature itself runs (tidying and files). They live in `agents/` in this repo and are
/// carried inside the app, written out to `<home>/jobs/agents/` before each run.
pub const AGENT_FILES: &[(&str, &str)] = &[
    ("tidy_agent.py", include_str!("../agents/tidy_agent.py")),
    crate::mind::THIS_COMPUTER,
    ("files_agent.py", include_str!("../agents/files_agent.py")),
    ("shelf_agent.py", include_str!("../agents/shelf_agent.py")),
];

/// The BasicAgent contract, put where agent files import it from, so a file that imports it still comes up alone.
const SHIM: &str = r#"import sys, types
class BasicAgent:
    def __init__(self, name=None, metadata=None):
        if name is not None: self.name = name
        elif not hasattr(self, 'name'): self.name = 'BasicAgent'
        if metadata is not None: self.metadata = metadata
        elif not hasattr(self, 'metadata'): self.metadata = {'name': self.name, 'description': '', 'parameters': {'type': 'object', 'properties': {}}}
    def perform(self, **kwargs): return 'Not implemented.'
    def system_context(self): return None
for _n in ('agents', 'agents.basic_agent', 'basic_agent'):
    _m = types.ModuleType(_n); _m.BasicAgent = BasicAgent; _m.__path__ = []; sys.modules.setdefault(_n, _m)
"#;

fn with_shim(script: &str) -> String { format!("{SHIM}{script}") }

const RUNNER: &str = "import sys, json, importlib.util, inspect\n\
spec = importlib.util.spec_from_file_location('agent_alone', sys.argv[1])\n\
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)\n\
cls = [c for c in vars(m).values() if inspect.isclass(c) and c.__module__ == 'agent_alone' and 'perform' in vars(c)]\n\
print(cls[0]().perform(**json.loads(sys.argv[2])))\n";

/// The same Python the layers use (one finder, probed once).
pub fn python() -> Option<String> { crate::layers::find_python().map(|p| p.to_string_lossy().into_owned()) }

/// Run one of the carried agent files alone (`python -I`, no Brainstem, no other files) and read its JSON answer.
pub fn run_agent(home: &Path, file: &str, args: &Value) -> Result<Value, String> {
    let source = AGENT_FILES.iter().find(|(n, _)| *n == file).map(|(_, s)| *s).ok_or("no such agent file")?;
    let dir = home.join("jobs").join("agents");
    let path = dir.join(file);
    if std::fs::read_to_string(&path).ok().as_deref() != Some(source) { write_atomic(&path, source.as_bytes()).map_err(|e| e.to_string())?; }
    run_agent_file(&path, args)
}

/// Run any agent file alone and read its answer (JSON when it is JSON, else the words as a string).
/// An agent file gets two minutes; past that it (and anything it started) is stopped.
pub fn run_agent_file(path: &Path, args: &Value) -> Result<Value, String> { run_agent_file_within(path, args, std::time::Duration::from_secs(120)) }

/// The same with a chosen limit; past it the error is "it took too long".
pub fn run_agent_file_within(path: &Path, args: &Value, limit: std::time::Duration) -> Result<Value, String> {
    let py = python().ok_or("Python 3 is not on this computer")?;
    run_agent_file_with(crate::layers::py_cmd(py), path, args, limit)
}
/// The same with a Python that was made ready for it (eye.rs holds it back).
pub fn run_agent_file_with(mut py: std::process::Command, path: &Path, args: &Value, limit: std::time::Duration) -> Result<Value, String> {
    let out = crate::procs::run_within(py.arg("-c").arg(with_shim(RUNNER)).arg(path).arg(args.to_string()), limit)
        .ok_or("it took too long")?;
    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("it stopped").to_string()); }
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    Ok(serde_json::from_str(text.trim()).unwrap_or_else(|_| Value::String(text.trim().to_string())))
}

// ---- The mind slot: any AI present can be the mind (the same turn shape as Owner Keeper's door) ----

const DEFS: &str = r#"import sys, json, importlib.util, inspect
out = []
for p in sys.argv[1:]:
    try:
        spec = importlib.util.spec_from_file_location('agent_alone', p)
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        c = [c for c in vars(m).values() if inspect.isclass(c) and c.__module__ == 'agent_alone' and 'perform' in vars(c)][0]()
        out.append({'name': c.metadata['name'], 'description': c.metadata.get('description', ''), 'parameters': c.metadata.get('parameters', {}), 'file': p})
    except Exception:
        pass
print(json.dumps(out))
"#;

/// The agent files on offer to a borrowed mind: the ones the creature carries, plus the Brainstem's own folder.
pub fn agents_on_offer(home: &Path) -> Vec<Value> {
    let dir = home.join("jobs").join("agents");
    let mut files: Vec<PathBuf> = vec![];
    for (n, src) in AGENT_FILES.iter() {
        let p = dir.join(n);
        if std::fs::read_to_string(&p).ok().as_deref() != Some(*src) { let _ = write_atomic(&p, src.as_bytes()); }
        files.push(p);
    }
    // Every usable agent.py and RAPP skill (run as its checked agent.py) in the skills folder and the Brainstem's agents.
    files.extend(crate::skills::list(home).into_iter().filter(|a| a.usable).filter_map(|a| a.agent_file));
    defs_of(&files)
}

/// Each agent file's name, description and parameters, read by loading it alone. Files that do not load are left out.
pub fn defs_of(files: &[PathBuf]) -> Vec<Value> {
    let Some(py) = python() else { return vec![] };
    let out = crate::procs::output_again(crate::layers::py_cmd(py).arg("-c").arg(with_shim(DEFS)).args(files));
    let mut seen = std::collections::HashSet::new();
    out.ok().and_then(|o| serde_json::from_slice::<Vec<Value>>(&o.stdout).ok()).unwrap_or_default()
        .into_iter().filter(|d| seen.insert(d["name"].as_str().unwrap_or("").to_string())).collect()
}

/// What `--next-job` prints: the oldest waiting job, the note, what was already called, and the agents on offer.
pub fn next_for_mind(home: &Path) -> Option<Value> {
    let boxed = JobBox::new(home);
    // A queued job is claimed (only one caller gets it); one already working with turns is picked up again.
    let job = boxed.all().into_iter().filter(|j| j.state == JobState::Queued || (j.state == JobState::Working && !j.turns.is_empty()))
        .find_map(|j| if j.state == JobState::Queued { boxed.claim(&j.id) } else { Some(j) })?;
    let draft = job.kind.as_deref() == Some("draft");
    Some(serde_json::json!({
        "id": job.id, "kind": job.kind.clone().unwrap_or_else(|| "errand".into()),
        "words": job.words,
        "note": if draft { "Answer with the agent file only, in one ```python block." } else { ERRAND_NOTE },
        "turns": job.turns,
        "agents": if draft { vec![] } else { agents_on_offer(home) },
        // Plain SKILL.md files: instructions for the mind to follow itself, never run as code.
        "skills": if draft { vec![] } else { crate::skills::instructions(home) },
        "how": "openrappter --job-answer <id> - with the answer on standard input (a quoted heredoc; never put job text inside quotes on the command line) finishes it; '{\"tool_calls\": [{\"function\": {\"name\": \"<Agent>\", \"arguments\": {}}}]}' runs an agent file and prints what it said; '{\"failed\": \"<one plain line>\"}' hands it back as needs-you.",
    }))
}

/// What `--job-answer` does: run agent calls (and print their answers), finish the job, or hand it back failed.
/// `finish_draft` turns a draft's words into a staged agent file and a card .
pub fn answer_from_mind(home: &Path, id: &str, said: &str, finish_draft: &dyn Fn(&Path, &Job, &str) -> Result<String, String>) -> Result<Value, String> {
    let boxed = JobBox::new(home);
    let mut job = boxed.get(id).ok_or("No job with that id.")?;
    if matches!(job.state, JobState::Done | JobState::Failed) { return Err("That job is already finished.".into()); }
    let parsed: Option<Value> = serde_json::from_str(said.trim()).ok().filter(Value::is_object);
    if let Some(calls) = parsed.as_ref().and_then(|v| v["tool_calls"].as_array()).cloned() {
        let offer = agents_on_offer(home);
        let mut answers = vec![];
        for c in calls {
            let name = c["function"]["name"].as_str().unwrap_or("").to_string();
            let mut args = c["function"]["arguments"].clone();
            if let Some(s) = args.as_str() { args = serde_json::from_str(s).unwrap_or(Value::Null); }
            if !args.is_object() { args = serde_json::json!({}); }
            let file = offer.iter().find(|d| d["name"] == name.as_str()).and_then(|d| d["file"].as_str()).map(PathBuf::from);
            let got = match file { Some(f) => run_agent_file(&f, &args).unwrap_or_else(|e| Value::String(format!("It stopped: {e}"))),
                None => Value::String(format!("No agent answers to {name}.")) };
            job.turns.push(serde_json::json!({"called": name, "arguments": args, "answered": got}));
            answers.push(serde_json::json!({"name": name, "answered": got}));
        }
        job.state = JobState::Working; boxed.save(&job);
        return Ok(serde_json::json!({"id": job.id, "answers": answers}));
    }
    let needs = home.join("needs");
    if let Some(line) = parsed.as_ref().and_then(|v| v["failed"].as_str()) {
        job.line = line.into(); job.state = JobState::Failed;
        let job = land_by(&boxed, &needs, job, &outside_mind());
        return Ok(serde_json::json!({"id": job.id, "state": "failed", "line": job.line}));
    }
    if job.kind.as_deref() == Some("draft") {
        return match finish_draft(home, &job, said) {
            Ok(line) => { job.state = JobState::Done; job.line = line.clone(); job.finished = Some(now()); boxed.save(&job); Ok(serde_json::json!({"id": job.id, "state": "done", "line": line})) }
            Err(problem) => { job.turns.push(serde_json::json!({"draft_did_not_pass": problem})); job.state = JobState::Queued; boxed.save(&job); Err(problem) }
        };
    }
    let since = job.started.unwrap_or(job.made);
    let mut outs = outputs_in(said, since);
    for t in &job.turns { if let Some(s) = t["answered"].as_str() { outs.extend(outputs_in(s, since)); } }
    let mut seen = std::collections::HashSet::new(); outs.retain(|o| seen.insert(o.clone()));
    job.outputs = outs; job.line = result_line(said); job.state = JobState::Done;
    crate::driver::save_turn(&home.join("chats"), job.session.as_deref(), &job.words, said);
    let job = land_by(&boxed, &needs, job, &outside_mind());
    Ok(serde_json::json!({"id": job.id, "state": "done", "line": job.line, "outputs": job.outputs}))
}

#[cfg(test)]
mod say_failure_words {
    use super::*;
    #[test]
    fn plain_and_never_the_error_name() {
        for e in [CreatureFailure::Unavailable, CreatureFailure::Hungry, CreatureFailure::NoCopilot, CreatureFailure::ToolsMissing, CreatureFailure::NothingToRead] {
            let w = say_failure(&e);
            assert!(!w.contains(&format!("{e:?}")), "{w}");
            assert!(w.ends_with('.'));
        }
        assert!(say_failure(&CreatureFailure::Hungry).contains("openrappter login"));
    }
}

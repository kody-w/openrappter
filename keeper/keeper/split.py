"""Layer 5: split and merge.

A Brainstem here is a folder: soul.md, agents/*.py, and chats/*.json (the Brainstem chat export shape:
{"turns": [{"role", "content", "timestamp"?}]}). Each user turn is one "chat" for clustering.
Clustering is deterministic: TF-IDF, then 2-means with farthest-point start, then a silhouette check.
No model is needed. Proposals are cards only; split() and merge() act only when asked, and each writes its Undo first.
"""
import json, math, os, re, shutil, time
from collections import Counter
from pathlib import Path

STOP = set("""the and for that this with you your are was were have has had not but can will would should could
what when where which who why how all any each from into onto over under then than them they their there here
about just like also more most some such only very out our ours its it's i'm don't can't please make made get got
let use used using want need one two yes okay thanks thank hello hey now new see look find show tell give take
does did doing done been being because while after before again still into upon via per off too may might must
shall these those other another same just them him her she his hers him itself myself yourself""".split())
WORD = re.compile(r"[a-z][a-z0-9]{2,}")

# ---------- reading ----------

def read_chats(src):
    """All user turns from a chats folder or one chat file: list of (text, timestamp-or-None)."""
    p = Path(src)
    files = sorted(p.glob("*.json")) if p.is_dir() else [p]
    out = []
    for f in files:
        try: d = json.loads(f.read_text())
        except Exception: continue
        turns = d.get("turns", []) if isinstance(d, dict) else d if isinstance(d, list) else []
        for t in turns:
            if isinstance(t, dict) and t.get("role") == "user" and isinstance(t.get("content"), str):
                out.append((t["content"], t.get("timestamp")))
    return out

def tokens(text):
    return [w for w in WORD.findall(text.lower()) if w not in STOP]

# ---------- TF-IDF and clustering (pure) ----------

def tfidf(docs, min_df=2):
    toks = [tokens(d) for d in docs]
    df = Counter(w for t in toks for w in set(t))
    n = len(docs)
    vocab = {w for w, c in df.items() if c >= min_df and c < n}
    vecs = []
    for t in toks:
        tf = Counter(w for w in t if w in vocab)
        v = {w: (1 + math.log(c)) * math.log((1 + n) / (1 + df[w])) for w, c in tf.items()}
        norm = math.sqrt(sum(x * x for x in v.values())) or 1.0
        vecs.append({w: x / norm for w, x in v.items()})
    return vecs

def dot(a, b):
    if len(a) > len(b): a, b = b, a
    return sum(x * b.get(w, 0.0) for w, x in a.items())

def dist(a, b):
    return max(0.0, 1.0 - dot(a, b))  # cosine distance on unit vectors

def centroid(vs):
    c = Counter()
    for v in vs: c.update(v)
    norm = math.sqrt(sum(x * x for x in c.values())) or 1.0
    return {w: x / norm for w, x in c.items()}

def kmeans2(vecs, iters=30, starts=8):
    """Two clusters, deterministic: several fixed starts (doc i, then the doc farthest from it); keep the tightest."""
    live = [i for i, v in enumerate(vecs) if v]
    if len(live) < 2: return [0] * len(vecs)
    best, best_score = None, -1.0
    for s0 in sample(live, starts):
        a = max(live, key=lambda i: (dist(vecs[s0], vecs[i]), -i))
        b = max(live, key=lambda i: (dist(vecs[a], vecs[i]), -i))
        cs, lab = [vecs[a], vecs[b]], None
        for _ in range(iters):
            new = [0 if dot(v, cs[0]) >= dot(v, cs[1]) else 1 for v in vecs]
            if new == lab: break
            lab = new
            for k in (0, 1):
                m = [vecs[i] for i in range(len(vecs)) if lab[i] == k]
                if m: cs[k] = centroid(m)
        score = sum(dot(v, cs[l]) for v, l in zip(vecs, lab))
        if score > best_score + 1e-9: best, best_score = lab, score
    return best

def silhouette(vecs, lab):
    n = len(vecs)
    if n < 3 or len(set(lab)) < 2: return 0.0
    s = 0.0
    for i in range(n):
        d = {0: [], 1: []}
        for j in range(n):
            if i != j: d[lab[j]].append(dist(vecs[i], vecs[j]))
        own, other = d[lab[i]], d[1 - lab[i]]
        if not own or not other: continue
        a, b = sum(own) / len(own), sum(other) / len(other)
        s += (b - a) / max(a, b) if max(a, b) > 0 else 0.0
    return s / n

def top_terms(vecs, lab, k, n=5):
    c = Counter()
    for v, l in zip(vecs, lab):
        if l == k: c.update(v)
    return [w for w, _ in sorted(c.items(), key=lambda x: (-x[1], x[0]))[:n]]

def sample(items, cap):
    """Every k-th item, so big chat piles stay fast and the answer stays the same run to run."""
    if len(items) <= cap: return list(items)
    step = len(items) / cap
    return [items[int(i * step)] for i in range(cap)]

def analyse(texts, min_sil=0.20, min_count=20, cap=1200):
    """Counts and words only, never chat content. split=True when two clear jobs show up."""
    texts = sample(texts, cap)
    vecs = tfidf(texts)
    lab = kmeans2(vecs)
    sil = silhouette(vecs, lab)
    counts = [lab.count(0), lab.count(1)]
    return {"chats": len(texts), "counts": counts, "silhouette": round(sil, 3),
            "words": [top_terms(vecs, lab, 0), top_terms(vecs, lab, 1)],
            "split": sil >= min_sil and min(counts) >= min_count, "labels": lab}

# ---------- cards ----------

def needs_dir(home=None):
    return Path(home or os.environ.get("HOME", ".")) / ".openrappter" / "needs"

def change_line(change):
    """The exact change in one plain line for the card's text; the full list rides on the card as `change`."""
    if not change: return ""
    first = change[0]
    more = f" and {len(change) - 1} more" if len(change) > 1 else ""
    return f" It will {first['op']} {first['path']}{more}."

def write_card(cid, title, ctx, opts, home=None, change=None):
    """Cards are files, written whole (temp then rename), so a pending card survives any restart."""
    d = needs_dir(home); d.mkdir(parents=True, exist_ok=True)
    card = {"id": cid, "title": title, "ctx": ctx + change_line(change), "opts": opts, "source": "keeper",
            "created": time.time(), "change": change or []}
    tmp = d / f".{cid}.json.tmp"
    tmp.write_text(json.dumps(card, indent=1))
    os.replace(tmp, d / f"{cid}.json")
    return card

def split_plan(stem, a, out_dir):
    stem, out_dir = Path(stem), Path(out_dir)
    plan = [{"op": "write", "path": str(out_dir / f".keeper-undo-split-{stem.name}.json"), "detail": "the Undo, first"}]
    for k in (0, 1):
        dst = out_dir / f"{stem.name}-{'-'.join(a['words'][k][:2])}"
        plan.append({"op": "create", "path": str(dst), "detail": f"a copy of {stem.name} with its {a['counts'][k]} chats about {', '.join(a['words'][k][:3])}"})
        plan.append({"op": "add to", "path": str(dst / "soul.md"),
                     "detail": f"## Specialist\nYou are the specialist for: {', '.join(a['words'][k])}."})
    return plan

def merge_plan(stem):
    stem = Path(stem)
    parent = Path(json.loads((stem / ".keeper-split.json").read_text())["parent"])
    plan = [{"op": "write", "path": str(parent / f".keeper-undo-merge-{stem.name}.json"), "detail": "the Undo, first"}]
    for sub in ("chats", "agents"):
        for f in sorted((stem / sub).glob("*")):
            if not (parent / sub / f.name).exists():
                plan.append({"op": "add", "path": str(parent / sub / f.name), "detail": f"copied from {stem.name}"})
    plan.append({"op": "set aside", "path": str(stem), "detail": f"renamed to .merged-{stem.name}, not deleted"})
    return plan

def split_card(stem, a, home=None, out_dir=None):
    name = Path(stem).name
    out = out_dir or str(Path(stem).parent)
    w0, w1 = ", ".join(a["words"][0][:3]), ", ".join(a["words"][1][:3])
    return write_card(f"keeper-split-{name}", f"{name} is doing two jobs. Split it in two?",
        f"{a['counts'][0]} chats about {w0}; {a['counts'][1]} about {w1}.",
        [{"label": "Split", "rec": True, "action": f"keeper split {stem} {out}"}, {"label": "Later", "action": "later"}], home,
        split_plan(stem, a, out))

def merge_card(stem, parent, days, home=None):
    name = Path(stem).name
    return write_card(f"keeper-merge-{name}", f"{name} has had no chats for {days} days. Fold it back in?",
        f"Its chats and agent files go back to {Path(parent).name}.",
        [{"label": "Merge", "rec": True, "action": f"keeper merge {stem}"}, {"label": "Later", "action": "later"}], home,
        merge_plan(stem))

# ---------- split and merge (act only when asked) ----------

def agent_names(stem):
    return sorted(p.name for p in (Path(stem) / "agents").glob("*.py")) if (Path(stem) / "agents").is_dir() else []

def agent_key(fname):
    return fname.removesuffix(".py").removesuffix("_agent").replace("_", " ").lower()

def used_agents(stem, chat_texts):
    """Agent files a job uses: the ones whose name shows up in that job's chats. Unused ones go to both sides."""
    blob = "\n".join(chat_texts).lower()
    return [f for f in agent_names(stem) if agent_key(f) in blob or f.removesuffix(".py").lower() in blob]

def split(stem, out_dir, min_sil=0.20, min_count=20):
    """Make two specialist copies beside the original. The original is not touched. Undo = delete the two copies."""
    stem, out_dir = Path(stem), Path(out_dir)
    chats = []  # (file, turn texts)
    for f in sorted((stem / "chats").glob("*.json")):
        chats.append((f, [t for t, _ in read_chats(f)]))
    files = [c for c in chats if c[1]]
    texts = [" ".join(t) for _, t in files]  # one chat file = one conversation, for placing whole files
    a = analyse(texts, min_sil, min_count, cap=10**9)
    if not a["split"]: return None
    made = []
    for k in (0, 1):
        dst = out_dir / f"{stem.name}-{'-'.join(a['words'][k][:2])}"
        made.append(str(dst))
    undo = out_dir / f".keeper-undo-split-{stem.name}.json"
    out_dir.mkdir(parents=True, exist_ok=True)
    undo.write_text(json.dumps({"remove": made}))
    every = set(agent_names(stem))
    by_job = [set(used_agents(stem, [texts[i] for i, l in enumerate(a["labels"]) if l == k])) for k in (0, 1)]
    shared = every - by_job[0] - by_job[1]
    for k, dst in enumerate(made):
        dst = Path(dst)
        shutil.copytree(stem, dst, ignore=shutil.ignore_patterns("chats", "agents", ".keeper-*"))
        (dst / "agents").mkdir(exist_ok=True)
        for f in sorted(by_job[k] | shared): shutil.copy2(stem / "agents" / f, dst / "agents" / f)
        (dst / "chats").mkdir(exist_ok=True)
        for i, (f, _) in enumerate(files):
            if a["labels"][i] == k: shutil.copy2(f, dst / "chats" / f.name)
        soul = (stem / "soul.md").read_text() if (stem / "soul.md").exists() else ""
        (dst / "soul.md").write_text(soul.rstrip() + f"\n\n## Specialist\nYou are the specialist for: {', '.join(a['words'][k])}.\n")
        (dst / ".keeper-split.json").write_text(json.dumps({"parent": str(stem), "job": a["words"][k]}))
    return {"made": made, "undo": str(undo), "analysis": {k: v for k, v in a.items() if k != "labels"}}

def last_chat_time(stem):
    newest = 0.0
    for f in (Path(stem) / "chats").glob("*.json"):
        newest = max(newest, f.stat().st_mtime)
        for _, ts in read_chats(f):
            if isinstance(ts, (int, float)): newest = max(newest, float(ts))
    return newest

def idle_days(stem, now=None):
    t = last_chat_time(stem)
    return math.inf if t == 0 else ((now or time.time()) - t) / 86400

def merge(stem):
    """Fold a specialist back into its parent: copy its chats and any agent file the parent lacks, then set the
    specialist aside (renamed, not deleted). Undo is written first and lists exactly what was added."""
    stem = Path(stem)
    parent = Path(json.loads((stem / ".keeper-split.json").read_text())["parent"])
    added = []
    for sub in ("chats", "agents"):
        for f in sorted((stem / sub).glob("*")):
            dst = parent / sub / f.name
            if not dst.exists(): added.append(str(dst))
    aside = stem.with_name(f".merged-{stem.name}")
    undo = parent / f".keeper-undo-merge-{stem.name}.json"
    undo.write_text(json.dumps({"remove": added, "restore": [str(aside), str(stem)]}))
    for sub in ("chats", "agents"):
        (parent / sub).mkdir(exist_ok=True)
        for f in sorted((stem / sub).glob("*")):
            dst = parent / sub / f.name
            if str(dst) in added: shutil.copy2(f, dst)
    stem.rename(aside)
    return {"parent": str(parent), "added": added, "undo": str(undo)}

def undo(undo_file):
    u = json.loads(Path(undo_file).read_text())
    for p in u.get("remove", []):
        p = Path(p)
        if p.is_dir(): shutil.rmtree(p)
        elif p.exists(): p.unlink()
    if u.get("restore"): Path(u["restore"][0]).rename(u["restore"][1])
    Path(undo_file).unlink()

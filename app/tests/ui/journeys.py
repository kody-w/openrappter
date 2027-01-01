"""Journeys through the one window (ui/chat.html), driven headless; nothing takes the person's focus. The app's side of
the bridge is a stand-in that answers the way thread_bridge.rs does.
Run:  HOME=$PWD/target/ui-home <python with playwright> tests/ui/journeys.py     UI_SHOTS=<folder> keeps pictures."""
import base64, json, os, pathlib, re, sys, time, urllib.parse

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ROOT / "ui" / "chat.html").as_uri()
SHOTS = os.environ.get("UI_SHOTS")
BROWSERS = ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]

HERD = [{"key": "a" * 32, "name": "Rappter", "about": "Yours. It remembers what you tell it.", "kind": "me"},
        {"key": "b" * 32, "name": "Bronto", "about": "Personal", "kind": "here", "dino": "bronto"},
        {"key": "c" * 32, "name": "Rex", "about": "Business", "kind": "here", "dino": "rex"},
        {"key": "e" * 32, "name": "Trike", "about": "Side venture", "kind": "here", "dino": "trike"},
        {"key": "p1", "name": "Studio Mac", "about": "Another of your computers. It asks for a yes before it does a job.", "kind": "computer"}]
CARDS = [{"file": f"{n}.py", "name": n, "about": a, "ready": r, "shelf": None} for n, a, r in [
    ("Context Memory", "Recalls what you told me before.", True), ("Lead", "Gives a job to your other computers and brings their answers back.", True),
    ("Manage Memory", "Keeps what you want me to remember.", True), ("Show Page", "Shows you one page: a chart, a table, a timer or a form.", True),
    ("Take Back", "Undoes the newest thing I learned.", True), ("Day Counter", "Counts the days until or since any date.", True),
    ("Weather", "Tells the weather where you are.", False), ("AVeryLongNameNobodyShortened AtAll", "x " * 200, False)]]
ITEM = {"id": "r1", "title": "Email to your landlord:", "preview": "Hi Sam, rent is on its way…", "draft": "Hi Sam, rent is on its way."}
PLAN = {"ok": True, "sentence": "Here's your week. **4 things** are due Tuesday.\n\n- call the landlord\n- pay rent",
        "card": {"title": "Week plan", "preview": "Mon  call landlord\nTue  4 due", "open": "/Users/me/Notes/plan.md"},
        "receipt": {"id": "ab12cd34ef56", "path": "/Users/me/.openrappter/receipts/ab12.json", "steps": [{"what": "Sorted your to-dos"}], "files": [{"name": "/Users/me/todo.md", "sha256": "9f2c1e0a77"}]},
        "next": {"ask": "Want me to do this again tomorrow?", "yes": "Yes, later", "no": "No", "words": "later plan my week"}}
NEED = {"id": "n1", "line": "May I send the email to Sam?", "why": "You asked me to answer him today.", "options": ["Send it", "Not now"]}
# Real windows hold names like these: typed in a hurry, cut off, or a path.
OLD = [{"key": "d" * 32, "name": "Qwertzu", "provider": "Grok"}]
STOPPED = [{"key": "k%d" % i, "name": n, "session": "0a1b2c3d-4e5f"} for i, n in enumerate(
    ["Say only the word OK", "please go and look for every single thing about : bi", "hlep me with the garden so we can plant it in spri", "/Users/me/src/x/y.md fix it"])]

HOST = """window.__sent = []; window.__f = %s;
window.webkit = {messageHandlers: {rappter: {postMessage: function (s) {
  var m = JSON.parse(s), f = __f, r = {ok: true}, wait = 5; __sent.push(m);
  if (f.lost) throw new Error('gone');
  if (m.t === 'hello') r = {name: 'Rappter', signed_in: f.signed_in, small: f.small, inbox: f.inbox};
  else if (m.t === 'first-herd') r = {ok: true, herd: f.first, fresh: f.fresh, ready: true};
  else if (m.t === 'hatch') { r = {key: 'f'.repeat(32), name: 'Fern', dino: 'bronto', newborn: true}; f.herd = f.herd.concat([{...r, about: 'Just hatched', kind: 'here', own: true}]); }
  else if (m.t === 'away') { r = m.here ? {ok: true} : {ok: true, line: f.away, open: true}; if (!m.here) f.away = null; }
  else if (m.t === 'past') r = {turns: f.past};
  else if (m.t === 'made-text') r = {ok: true, text: m.name === 'Plan.docx' ? 'Oven at six.\\n\\n\u2022 Flour\\n\u2022 Salt' : null}; else if (m.t === 'text-size') r = {ok: true, size: 1.15};
  else if (m.t === 'let-yes') r = {ok: true, sentence: 'I can read proj.', go: 'You may read proj now. Go on with what I asked.'}; else if (m.t === 'let-no') r = {ok: true, sentence: 'I leave it closed.'};
  else if (m.t === 'press-yes') r = window.PRESSED || {ok: true, sentence: 'Pressed.'}; else if (m.t === 'press-no') r = {ok: true, sentence: 'Nothing was pressed.'};
  else if (m.t === 'keep-made') r = {ok: true, in: 'Bakery', sentence: 'In Bakery.'}; else if (m.t === 'did-back' && m.read) r = {ok: true, text: 'Two claims **do not match**.'}; else if (m.t === 'did-back') r = m.key[0] === 'k' ? {ok: true, sentence: 'Forgotten.', back: {message: 'x'}, line: 'a'} : {ok: true, sentence: 'Put back 1 file.'}; else if (m.t === 'file-yes') r = window.ALWAYS ? {ok: true, n: 2, sentence: 'In place. I keep yours as it was.', always: true} : {ok: true, n: 2, sentence: 'Moved 2 files.'}; else if (m.t === 'file-always') r = {ok: true, sentence: 'From now on I change backlog.txt at once.'}; else if (m.t === 'file-pics') r = {ok: true, pictures: (window.PICS || [])[m.set] || []}; else if (m.t === 'file-back') r = {ok: true, n: 2, sentence: 'Put back 2 files.'}; else if (m.t === 'file-no') r = {ok: true};
  else if (m.t === 'hand-over') r = {ok: true, path: '/Users/me/.openrappter/given/ab/' + m.name};
  else if (m.t === 'page') r = f.pages[m.sha] ? {ok: true, at: f.pages[m.sha]} : {ok: false};
  else if (m.t === 'desk' || m.t === 'ask-raptr' || m.t === 'ask-helper') { r = (f.answers || []).shift() || f.plan; if (f.learned && m.t === 'ask-raptr') r = {...r, raptr: {...f.learned, key: m.key}}; wait = f.slow || 5; }
  else if (m.t === 'budge') r = {ok: !f.over};
  else if (m.t === 'jobs') r = {ok: true, jobs: f.jobs || [], planned: f.planned || []};
  else if (m.t === 'job-now') { f.jobs = [{key: 'play-9', job: f.planned[0].job, last: '', is: 'reading', at: '', cards: []}]; r = {ok: true}; }
  else if (m.t === 'tell-job') r = {ok: !f.over};
  else if (m.t === 'stop-job' && m.key.indexOf('clock-') === 0) f.planned = f.planned.filter(j => j.key !== m.key);
  else if (m.t === 'stop-job') f.jobs = f.jobs.map(j => j.key === m.key ? {...j, is: 'stopping'} : j);
  else if (m.t === 'inbox') r = {items: f.inbox};
  else if (m.t === 'inbox-act') f.inbox = f.inbox.filter(function (x) { return x.id !== m.item; });
  else if (m.t === 'herd') r = {ok: true, cards: f.cards, raptrs: f.herd.map(h => h.kind === 'computer' ? h : ({...h, cards: f.cards.filter(c => !c.only || c.only === h.name).map(c => ({...c, own: !!c.only}))}))};
  else if (m.t === 'give-card') { var c0 = f.cards.filter(c => c.file === m.card)[0], to = f.herd.filter(h => h.key === m.to)[0]; f.cards = f.cards.concat([{...c0, ready: true, only: to.name, loose: true}]); r = {ok: true, sentence: to.name + ' has ' + c0.name + ' now.'}; }
  else if (m.t === 'known') r = {ok: true, lines: f.known || []};
  else if (m.t === 'known-forget') r = {ok: true, back: {message: 'x'}};
  else if (m.t === 'forget-card') { var who = f.herd.filter(h => h.key === m.key)[0], gone = f.cards.filter(c => c.file === m.card && c.only === who.name)[0]; f.aside = gone; f.cards = f.cards.filter(c => c !== gone); r = {ok: true, back: '7', sentence: who.name + ' forgot ' + gone.name + '. It is kept aside, not deleted.'}; }
  else if (m.t === 'card-back') { f.cards = f.cards.concat([f.aside]); r = {ok: true}; }
  else if (m.t === 'herd-computers') r = {ok: true, computers: [{key: 'p1', here: false, words: 'asleep since last night'}]};
  else if (m.t === 'helpers') r = {helpers: f.old};
  else if (m.t === 'interruptions') r = {chats: f.stopped, wingman: true};
  else if (m.t === 'preview-chat') r = {key: m.key, digest: 'x', preview: 'p', count: 2, name: 'n'};
  else if (m.t === 'keep-chat' || m.t === 'open-helper') r = {key: 'd'.repeat(32), name: 'Qwertzu', provider: 'Grok', turns: [{role: 'user', content: 'hello'}, {role: 'assistant', content: 'Hi.'}]};
  else if (m.t === 'open-raptr') { var x = f.herd.filter(function (h) { return h.key === m.key; })[0]; r = {key: x.key, name: x.name, about: x.about, dino: x.dino, own: x.own, newborn: x.newborn, raptr: true, provider: x.kind === 'computer' ? 'another computer' : '', turns: x.newborn ? [{role: 'assistant', content: "Hi! I'm Fern. I just hatched.\\n\\nWhat am I here for?"}] : []}; }
  else if (m.t === 'ears') r = m.on ? f.ears : {ok: true, words: f.once ? f.once.shift() || '' : f.heard};
  else if (m.t === 'speak') { wait = m.words ? 400 : 5; if (m.words && f.cut !== undefined) r = {ok: true, heard: f.cut}; if (m.over && (f.over_it || []).length) r = {ok: true, heard: 'Here is', asked: f.over_it.shift()}; }
  if (f.slow && m.t === 'open-raptr') wait = f.slow;
  if (r) setTimeout(function () { r = JSON.parse(JSON.stringify(r)); r.id = m.id; rappter.reply(r); }, wait);
}}}};"""
J = []
def journey(fn): J.append(fn); return fn
def fx(**kw):
    f = {"signed_in": True, "inbox": [], "past": [], "plan": PLAN, "herd": HERD, "pages": {}, "first": [HERD[2], HERD[1], HERD[3]], "cards": CARDS, "old": [], "stopped": [], "ears": {"ok": True}, "heard": "When is my dentist?"}
    f.update(kw); return f
def page(ctx, **kw):
    pg = ctx.new_page(); pg.set_default_timeout(3000); pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    pg.add_init_script(HOST % json.dumps(fx(**kw))); pg.goto(PAGE)
    if not kw.get("lost"): until(pg, "__sent.some(m => m.t === 'past')")
    pg.wait_for_timeout(30); return pg
def until(pg, js):
    """The page lets no text be run as code, so the waiting is done here."""
    end = time.monotonic() + 8   # by the clock: a busy computer looks less often
    while time.monotonic() < end:
        if pg.evaluate(js): return
        pg.wait_for_timeout(20)
    raise AssertionError("never came true: " + js)
def sent(pg, t): return [m for m in pg.evaluate("__sent") if m["t"] == t]
def ask(pg, words, wait=".them .words"): pg.fill("#box", words); pg.press("#box", "Enter"); pg.wait_for_selector(wait)
def shot(pg, name):
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, name + ".png"))
def tell(pg, ev): pg.evaluate("e => rappter.event(e)", ev)
def controls(pg): return pg.evaluate("[...document.querySelectorAll('button,input,textarea,select,summary')].filter(e => e.checkVisibility({visibilityProperty: true}) && e.getBoundingClientRect().width).length")
TRADE = ["brainstem", "grok", "provider", "api", "key", "thread", "session", "agent", "inbox", "export", "control panel", "helper", "token", "model", "json", "sha", "config", "server"]
def plain(pg):
    text = pg.evaluate("document.body.innerText"); low = text.lower()
    for w in TRADE: assert not re.search(r"\b%s\b" % re.escape(w), low), (w, text)
    assert not re.search(r"\b[0-9a-f]{8,}\b|(~|/(Users|home|tmp|var))/\S+/", text), text

@journey
def the_first_sight_is_calm(ctx):
    pg = page(ctx); shot(pg, "1-first-sight"); text = pg.inner_text("body")
    assert "What should I work on?" in text and pg.inner_text("#name") == "Rappter" and pg.inner_text("#now") == "Awake"
    assert controls(pg) <= 8, controls(pg); assert len(text.split()) <= 40, text; plain(pg)

@journey
def the_empty_line_says_what_one_could_ask(ctx):
    pg = ctx.new_page(); pg.set_default_timeout(3000); pg.clock.install(); pg.add_init_script(HOST % json.dumps(fx())); pg.goto(PAGE); pg.clock.run_for(1000)
    line = lambda: pg.get_attribute("#box", "placeholder")
    assert line() == "Ask me anything"; pg.clock.run_for(5000); one = line(); pg.clock.run_for(5000); assert one != "Ask me anything" and line() != one; shot(pg, "1c-one-could-ask")
    pg.fill("#box", "hi"); two = line(); pg.clock.run_for(11000); assert line() == two, "not while somebody writes"
    pg.press("#box", "Enter"); pg.clock.run_for(12000); assert line() == "Ask me anything", "nor in a talk"

@journey
def lists_hang_and_words_lean(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "Look *here*, 2*3*4 stays:\n\n- **One** " + "long words " * 14 + "\n  - under it\n1. first\n2. second\n\nThe end."}); ask(pg, "show me"); until(pg, "document.body.innerText.includes('The end.')")
    assert pg.locator(".them em").all_inner_texts() == ["here"] and "2*3*4" in pg.inner_text(".them") and pg.locator(".them .item").count() == 4
    text = pg.evaluate("[...document.querySelectorAll('.them .words')].map(e => e.innerText).join('\\n')"); assert "•  One" in text and "•  under it" in text and "2.  second" in text, text
    xs = pg.evaluate("(() => { var r = document.createRange(); r.selectNodeContents(document.querySelector('.them .item')); return [...r.getClientRects()].map(b => Math.round(b.left)); })()")
    assert max(xs) - min(xs) >= 10, ("the second line stands under the words, not under the dot", xs); shot(pg, "2h-lists")

@journey
def the_unseen_view_presses_more_and_nothing_else(ctx):
    import page_more; page_more.check(ctx.new_page())

@journey
def the_first_herd_stands_in_the_opening_frame(ctx):
    pg = page(ctx); assert pg.locator("#herd .other").count() == 4 and "Side venture" in pg.inner_text("#herd")
    y = "s => document.querySelector('#herd .other ' + s).getBoundingClientRect().top"; assert pg.evaluate(y, "small") < pg.evaluate(y, "b") and "its own memory" in pg.inner_text("#why"), "what it is for, then its name"
    pg.click("#herd [data-raptr='%s']" % ("e" * 32)); until(pg, "document.getElementById('name').textContent === 'Trike'")
    assert pg.is_visible(".meet svg") and "stays with Trike" in pg.inner_text(".meet") and not pg.is_visible("#hello"); shot(pg, "1b-trike"); plain(pg)
    ask(pg, "I want to sell honey"); assert sent(pg, "ask-raptr")[0]["key"] == "e" * 32 and not pg.is_visible(".meet")
    pg.click("#who"); pg.click("#others .other >> nth=0"); until(pg, "document.getElementById('name').textContent === 'Rappter'"); assert pg.is_visible("#herd")
    pg = page(ctx, first=[]); assert pg.locator("#herd .other").count() == 1, "one can always hatch another"

@journey
def back_after_a_night_one_line_says_what_happened(ctx):
    line = "While you were away I finished \u201cCompare the three roof quotes\u201d."
    pg = page(ctx, away=line, inbox=[ITEM]); pg.evaluate("rappter.event({type: 'shown'})"); until(pg, "!!document.getElementById('away')")
    assert line in pg.inner_text("#away") and pg.is_visible("#hello h1") and pg.is_visible("#herd"); shot(pg, "1d-while-you-were-away"); plain(pg)
    pg.click("#away button"); assert pg.is_visible("#forYou"); pg.keyboard.press("Escape")
    pg.evaluate("rappter.event({type: 'shown'})"); assert pg.locator("#away").count() == 1, "it is said once"
    ask(pg, "plan my week"); assert pg.locator("#away").count() == 0 and sent(pg, "away")[-1]["here"], "and it is gone once somebody talks"
    pg = page(ctx); pg.evaluate("rappter.event({type: 'shown'})"); pg.wait_for_timeout(100); assert pg.locator("#away").count() == 0, "nothing happened, nothing is said"

@journey
def the_talk_before_is_one_scroll_up(ctx):
    pg = page(ctx, past=[{"me": True, "text": "hi"}, {"me": False, "text": "Hello."}] * 8)
    assert pg.locator("#hello h1").bounding_box()["y"] > 60, "the calm line is what is seen first"
    ask(pg, "plan my week"); assert not pg.is_visible("#hello") and pg.locator(".msg.me").count() == 9
    ys = [pg.locator(".msg").nth(i).bounding_box()["y"] for i in (0, 16)]; assert ys[0] < ys[1]

@journey
def an_answer_with_everything(ctx):
    pg = page(ctx); ask(pg, "plan my week from /Users/me/Notes/todo.md"); shot(pg, "2-answer")
    assert sent(pg, "desk")[0]["words"] == "plan my week from /Users/me/Notes/todo.md", "the whole path still goes to the app"
    assert pg.locator(".them strong").inner_text() == "4 things" and "•  call the landlord" in pg.inner_text(".them .words"); plain(pg)
    pg.click(".box >> text=Open"); assert sent(pg, "open")[0]["path"] == "/Users/me/Notes/plan.md"
    pg.click("summary"); assert "Read todo.md" in pg.inner_text("details"); plain(pg)
    pg.click("text=Yes, later"); until(pg, "__sent.filter(m => m.t === 'desk').length === 2"); assert sent(pg, "desk")[1]["words"] == "later plan my week"

@journey
def the_pages_it_read_stand_under_the_answer(ctx):
    pages = [{"title": "Copper gutters", "url": "https://www.gutters.example/copper?x=1", "read": True}, {"title": "<b>Bad</b>", "url": "https://two.example/a", "read": True}, {"title": "no", "url": "javascript:alert(1)", "read": True}]
    job = dict(ITEM, job="play-1", pages=pages[:1])
    pg = page(ctx, plan={"ok": True, "sentence": "About $30 a foot.", "pages": pages}, inbox=[job]); ask(pg, "what do they cost")
    assert pg.inner_text(".them .from").replace("\n", " ") == "Read: gutters.example two.example"; shot(pg, "2b-pages"); plain(pg)
    pg.click(".them .from >> text=gutters.example"); assert sent(pg, "open")[0]["url"] == pages[0]["url"]
    pg.click("#forYouBtn") if pg.locator("#forYouBtn").count() else tell(pg, {"type": "for-you"}); pg.wait_for_selector("li.box .from"); assert pg.inner_text("li.box .from").replace("\n", " ") == "Read: gutters.example"; shot(pg, "2c-job-pages")
    pg = page(ctx, plan={"ok": True, "sentence": "x", "pages": [dict(p, read=False, url="https://s%d.example" % i) for i, p in enumerate(pages[:1] * 8)]}); ask(pg, "x")
    assert pg.inner_text(".them .from").startswith("Found:") and pg.locator(".them .from .page").count() == 6 and "and 2 more" in pg.inner_text(".them .from")

@journey
def what_it_drew_stands_under_its_words_and_reaches_nothing(ctx):
    a, gone = "a" * 64, "0" * 64
    ctx = ctx.browser.new_context(bypass_csp=True, viewport={"width": 640, "height": 692}, color_scheme="dark")   # this browser does not know the app's own address for a page
    say = "function say(m){parent.postMessage(m,'*')}"
    html = "<!doctype html><body style='margin:0;background:#cde'><h2>Two bars</h2><button onclick=\"say({rappter:'keep',content:'{}'})\">Keep</button><script>%s;var out='';try{out=String(parent.document.title)}catch(e){out='shut'}document.body.dataset.out=out;say({rappter:'size',h:180});say({t:'open',url:'https://x.example'})</script></body>" % say
    pg = page(ctx, plan={"ok": True, "sentence": "Here are your two quotes.", "page": {"sha": a, "title": "Your two quotes"}}, pages={a: "data:text/html;charset=utf-8," + urllib.parse.quote(html)},
              past=[{"me": True, "text": "draw"}, {"me": False, "text": "Old one.", "page": {"sha": gone, "title": "x"}}], inbox=[dict(ITEM, page={"sha": a, "title": "t"})])
    until(pg, "__sent.some(m => m.t === 'page') && !document.querySelector('.drawn')")   # one that is not here any more leaves nothing behind
    ask(pg, "draw my quotes"); until(pg, "document.querySelector('.them iframe') && document.querySelector('.them iframe').style.height === '180px'")
    f = pg.frames[-1]; assert f.evaluate("document.body.dataset.out") == "shut", "it cannot look into the window"
    assert pg.get_attribute(".them iframe", "sandbox") == "allow-scripts" and not sent(pg, "open"); shot(pg, "2c-drawn"); plain(pg)
    f.click("button"); until(pg, "__sent.some(m => m.t === 'page-keep')"); assert sent(pg, "page-keep")[0]["sha"] == a
    pg.click("text=Open it bigger"); assert sent(pg, "page-window")[0]["sha"] == a
    pg.click("#forYouBtn"); pg.wait_for_selector("li.box iframe"); assert not pg.errors, pg.errors; ctx.close()

@journey
def words_never_become_markup(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "<img src=x onerror=alert(1)> **<b>x</b>**\n```\n<script>1</script>\n```\nend"}); ask(pg, "x")
    assert pg.locator(".them img, .them b, .them script").count() == 0 and pg.inner_text(".them pre") == "<script>1</script>"

@journey
def a_table_is_a_table(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "The two offers:\n\n| | North | South |\n|---|---|:--:|\n| Price | **$12,400** | $11,800 |\n| Deposit | <i>x</i> |\n\nNorth is safer.\na | b\n|not one|"}); ask(pg, "compare"); until(pg, "document.querySelector('.them').innerText.includes('North is safer')")
    assert pg.locator(".them th").all_inner_texts() == ["", "North", "South"] and pg.locator(".them td").all_inner_texts() == ["Price", "$12,400", "$11,800", "Deposit", "<i>x</i>", ""]
    assert pg.locator(".them td strong").count() == 1 and pg.locator(".them i").count() == 0 and "a | b\n|not one|" in pg.inner_text(".them") and "---" not in pg.inner_text(".them"); shot(pg, "2d-table"); plain(pg)

@journey
def amounts_stand_at_the_right(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "Your bills:\n\n| Bill | Due | Year | Phone | Amount | Change |\n|---|---|---|---|---|---|\n| Power | 2027-01-05 | 2026 | 617-555-0100 | $98.40 | -3% |\n| Rent | 2027-01-01 | 2027 | 617-555-0101 | $1,450.00 | - |\n| **Total** | | | | **$1,548.40** | 2% |"}); ask(pg, "bills"); until(pg, "document.querySelector('.them td')")
    assert pg.locator(".them th.num").all_inner_texts() == ["Amount", "Change"] and pg.locator(".them td.num").count() == 6
    right = pg.evaluate("[...document.querySelectorAll('.them tbody tr')].map(r => Math.round(r.children[4].getBoundingClientRect().right))"); assert len(set(right)) == 1; shot(pg, "2e-amounts"); plain(pg)

@journey
def what_is_typed_while_it_works_goes_into_the_answer(ctx):
    pg = page(ctx, slow=900); ask(pg, "one", ".dots"); assert pg.inner_text("#now") == "Thinking"; shot(pg, "3-thinking")
    ask(pg, "and two", ".dots"); pg.wait_for_timeout(60); assert len(sent(pg, "desk")) == 1 and sent(pg, "budge")[0]["words"] == "and two"
    order = pg.evaluate("[...document.querySelectorAll('#thread > .msg')].map(m => m.className.split(' ')[1])"); assert order == ["me", "me", "them"], order
    until(pg, "!document.querySelector('.dots')"); assert pg.inner_text("#now") == "Awake"

@journey
def it_knows_how_far_its_voice_came_when_it_was_cut_off(ctx):
    pg = page(ctx, cut="First you take the", heard="and then?")
    for n in (0, 1):
        pg.focus("#go"); pg.keyboard.down("Space"); pg.wait_for_timeout(380); pg.keyboard.up("Space"); until(pg, f"__sent.filter(m => m.t === 'speak' && m.words).length === {n + 1}"); pg.wait_for_timeout(500)
        pg.evaluate("delete __f.cut")
    ask(pg, "thanks", ".them >> nth=2"); assert [m.get("heard") for m in sent(pg, "desk")] == [None, "First you take the", None], sent(pg, "desk")

@journey
def a_finished_job_is_taken_further_from_what_it_made(ctx):
    done = dict(ITEM, id="t9", title="Compare the three quotes for the roof", job="play-1")
    pg = page(ctx, inbox=[done, ITEM]); pg.click("#forYouBtn"); pg.wait_for_selector("#items li >> nth=1"); assert pg.locator("#items .tell").count() == 1, "only work of a long job"
    shot(pg, "3h-further"); plain(pg); pg.fill("#items .tell", "Now write them a no"); pg.evaluate("__f.jobs = [{key: 'play-1', job: 'Compare the three quotes for the roof', last: 'Taking it up again', is: 'resting', at: '', cards: []}]")
    pg.press("#items .tell", "Enter"); until(pg, "document.querySelectorAll('#items li').length === 1 && document.querySelector('#plays li')"); assert sent(pg, "tell-job")[0]["words"] == "Now write them a no" and pg.inner_text("#forYouBtn") == "1 for you"

@journey
def a_job_on_a_clock_is_seen_done_now_and_stopped(ctx):
    pg = page(ctx, planned=[{"key": "clock-1", "job": "Look at the prices for the gutters", "when": "Every Monday at 08:00", "next": "Monday 28 December", "by": "Rex", "quiet": "Monday 21 December"}])
    tell(pg, {"type": "jobs", "n": 0, "planned": 1}); assert pg.inner_text("#jobsBtn") == "1 planned"; pg.click("#jobsBtn"); pg.wait_for_selector("#plays li"); t = pg.inner_text("#plays")
    assert "Every Monday at 08:00, Rex does it" in t and "Nothing new on Monday 21 December. Next: Monday 28 December" in t, t; shot(pg, "3i-planned"); plain(pg)
    pg.click("text=Do it now"); pg.wait_for_selector("#plays li >> nth=1"); assert sent(pg, "job-now")[0]["key"] == "clock-1"; tell(pg, {"type": "jobs", "n": 1, "planned": 1}); assert pg.inner_text("#jobsBtn") == "1 job"
    pg.click("[data-key=clock-1] >> text=Stop"); pg.click("text=Yes, stop it"); until(pg, "!document.querySelector('[data-key=clock-1]')"); assert sent(pg, "stop-job")[0]["key"] == "clock-1"

@journey
def a_watched_folder_says_that_it_watches_or_that_it_cannot(ctx):
    pg = page(ctx, planned=[{"key": "clock-%d" % n, "job": "Tell me about each new bill", "when": "When something new lands in " + f, "next": "", "shut": shut} for n, f, shut in ((1, "Bills", False), (2, "Letters", True))])
    tell(pg, {"type": "jobs", "n": 0, "planned": 2}); pg.click("#jobsBtn"); pg.wait_for_selector("#plays li >> nth=1")
    one, two = pg.inner_text("[data-key=clock-1]"), pg.inner_text("[data-key=clock-2]")
    assert "When something new lands in Bills" in one and "Watching" in one and "look into it" not in one, one
    assert "I can\u2019t look into it" in two and "Watching" not in two, two; shot(pg, "3j-watched"); plain(pg)

FILING = {"key": "filing-7", "by": None, "moves": [{"from": "scan0042.pdf", "to": "River Water 2027-01-03.pdf", "in": "Bills \u203a 2027", "stays": False}, {"from": "IMG_1.png", "to": "Heating 2027-01-02.png", "in": "Bills \u203a 2027", "stays": False}]}
@journey
def files_move_only_after_a_yes_and_come_back(ctx):
    for how in ("press", "say", "no"):
        pg = page(ctx, plan={"ok": True, "sentence": "I would put both into 2027.", "filing": FILING}); ask(pg, "file my bills"); pg.wait_for_selector(".filing"); t = pg.inner_text(".filing")
        assert "Move 2 files?" in t and "scan0042.pdf" in t and "River Water 2027-01-03.pdf" in t and "to Bills \u203a 2027" in t, t
        assert not sent(pg, "file-yes"), "nothing moves by itself"
        if how == "press": shot(pg, "2d-filing"); plain(pg); pg.click("text=Move them")
        else: pg.fill("#box", "Yes, move them!" if how == "say" else "no thanks"); pg.press("#box", "Enter")
        if how == "no":
            until(pg, "document.querySelector('.filing h3').textContent === 'Left as they are.'"); assert sent(pg, "file-no")[0]["key"] == "filing-7" and not sent(pg, "file-yes") and len(sent(pg, "desk")) == 1; continue
        pg.wait_for_selector("text=Put back"); assert "Moved 2 files." in pg.inner_text(".filing") and sent(pg, "file-yes")[0]["key"] == "filing-7" and len(sent(pg, "desk")) == 1
        pg.click("text=Put back"); until(pg, "document.querySelector('.filing h3').textContent === 'Put back 2 files.'"); assert len(sent(pg, "file-back")) == 1 and not pg.errors, pg.errors
    ask(pg, "yes"); assert len(sent(pg, "desk")) == 2, "a yes with no open question is words like any other"
    # A whole trip: a line for each day, and its photos under it.
    trip = [{"from": f"IMG_{n}.jpg", "to": f"IMG_{n}.jpg", "in": f"Trip \u203a 2026-07-{12 + n % 3}", "stays": False} for n in range(262)]
    pg = page(ctx, plan={"ok": True, "sentence": "All 262 photos, one folder for each day.", "filing": dict(FILING, moves=trip)}); ask(pg, "sort them by day"); pg.wait_for_selector(".filing")
    assert pg.locator(".moves li").count() == 3 and "Move 262 files?" in pg.inner_text(".filing") and "88 files to Trip \u203a 2026-07-12" in pg.inner_text(".filing") and "IMG_3.jpg" not in pg.inner_text(".moves"), pg.inner_text(".filing")
    pg.click(".moves summary >> nth=0"); assert "IMG_3.jpg" in pg.inner_text(".moves"); plain(pg); pg.click(".moves summary >> nth=0"); shot(pg, "2d-filing-many")

PRESS = {"key": "press-7", "name": "Pay", "app": "Shop", "title": "Checkout", "picked": ["Invoice 12"]}
@journey
def nothing_is_pressed_before_a_yes(ctx):
    for how in ("press", "say", "no", "changed"):
        pg = page(ctx, plan={"ok": True, "sentence": "I would press Pay.", "press": PRESS}); ask(pg, "pay it"); pg.wait_for_selector(".filing"); t = pg.inner_text(".filing")
        assert "Press \u201cPay\u201d?" in t and "Shop" in t and "Checkout" in t and "Invoice 12" in t and not sent(pg, "press-yes"), t
        if how == "press": shot(pg, "2e-press"); plain(pg)
        if how == "changed": pg.evaluate("p => { window.PRESSED = {ok: true, sentence: 'The window changed since I asked, so I pressed nothing.', press: p} }", dict(PRESS, key="press-8", title="Another"))
        if how in ("press", "changed"): pg.click("text=Press it")
        else: pg.fill("#box", "yes, press it" if how == "say" else "no"); pg.press("#box", "Enter")
        if how == "no": until(pg, "document.querySelector('.filing h3').textContent === 'Nothing was pressed.'"); assert sent(pg, "press-no")[0]["key"] == "press-7" and not sent(pg, "press-yes") and len(sent(pg, "desk")) == 1; continue
        if how == "changed":
            until(pg, "document.querySelector('.filing').textContent.includes('Another')"); assert "pressed nothing" in pg.inner_text(".filing") and len(sent(pg, "press-yes")) == 1; shot(pg, "2e-press-again"); pg.evaluate("window.PRESSED = null")
            pg.click("text=Press it"); until(pg, "document.querySelector('.filing h3').textContent === 'Pressed.'"); assert sent(pg, "press-yes")[1]["key"] == "press-8" and not pg.errors, pg.errors; continue
        until(pg, "document.querySelector('.filing h3').textContent === 'Pressed.'"); assert sent(pg, "press-yes")[0]["key"] == "press-7" and len(sent(pg, "press-yes")) == 1 and not pg.errors, pg.errors

@journey
def of_photos_that_look_alike_the_person_says_which_stay(ctx):
    import struct, zlib
    def png(w, h, rgb):
        part = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
        return "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress((b"\0" + bytes(rgb) * w) * h)) + part(b"IEND", b"")).decode()
    sets = [[("boat 1.jpg", False), ("boat 2.jpg", True), ("boat 3.jpg", True)], [("tree.jpg", False), ("tree small.jpg", True)]]
    f = {"key": "filing-8", "by": None, "alike": [[{"name": n, "goes": g} for n, g in s] for s in sets], "moves": [{"from": n, "to": n, "in": "Trip \u203a Alike", "stays": False} for s in sets for n, g in s if g]}
    def fresh():
        pg = page(ctx, plan={"ok": True, "sentence": "Two scenes are there more than once.", "filing": f}); pg.evaluate("p => { window.PICS = p }", [[png(360, 270, (60, 110, 150)), png(360, 270, (70, 120, 150)), None], [png(270, 360, (70, 120, 70)), png(270, 360, (80, 130, 70))]])
        ask(pg, "which photos look the same"); pg.wait_for_selector(".alike"); return pg
    pg = fresh(); until(pg, "document.querySelectorAll('.alike img').length === 4"); t = lambda: pg.inner_text(".filing h3"); two = pg.locator(".alike button")
    assert t() == "Move 3 photos into Alike?" and [two.nth(n).get_attribute("aria-pressed") for n in range(5)] == ["true", "false", "false", "true", "false"]
    shot(pg, "2d-filing-alike"); plain(pg)
    two.nth(1).click(); assert t() == "Move 2 photos into Alike?"; two.nth(0).click(); assert t() == "Move 3 photos into Alike?" and "goes" in two.nth(0).inner_text()
    pg.click("text=Move them"); pg.wait_for_selector("text=Put back"); assert sent(pg, "file-yes")[0]["goes"] == [0, 2, 4] and not pg.locator(".alike").count() and not pg.errors, pg.errors
    # All kept: nothing goes anywhere, whichever way it is said.
    pg = fresh(); two = pg.locator(".alike button"); [two.nth(n).click() for n in (1, 2, 4)]; assert t() == "They all stay?" and pg.locator(".filing .primary").is_disabled()
    pg.fill("#box", "yes"); pg.press("#box", "Enter"); until(pg, "document.querySelector('.filing h3').textContent === 'Left as they are.'"); assert sent(pg, "file-no") and not sent(pg, "file-yes")

@journey
def a_mended_file_takes_the_place_of_mine_when_i_say_so(ctx):
    f = {"key": "filing-7", "swap": True, "moves": [{"from": "calc.py", "to": "calc before.py", "in": "proj", "stays": True}, {"from": "calc.py", "to": "calc.py", "in": "proj", "stays": False}]}
    pg = page(ctx, plan={"ok": True, "sentence": "All 4 tests pass with it.", "filing": f}); ask(pg, "mend it"); pg.wait_for_selector(".filing"); t = pg.inner_text(".filing")
    assert "Put it in place of yours?" in t and "I keep yours" in t and t.count("calc.py") == 1 and "Move" not in t, t
    shot(pg, "2i-swap"); plain(pg); assert not sent(pg, "file-yes"); pg.click("text=Put in place"); assert sent(pg, "file-yes")[0]["key"] == "filing-7" and not pg.errors, pg.errors
    # What changes can be looked at first: line by line, by eye and by ear.
    d = dict(f, moves=[dict(m, **{"from": "list.txt"}) for m in f["moves"]], differs=[[["-", "Smith edit"], ["+", "Smith edit, done"], ["\u2026", ""], ["-", "Park invoice"]]])
    pg = page(ctx, plan={"ok": True, "sentence": "Ticked off.", "filing": d}); ask(pg, "update my list"); pg.click("text=Show what changes"); t = pg.inner_text(".differs")
    assert "Smith edit, done" in t and "Taken out: " in pg.text_content(".differs") and "New: " in pg.text_content(".differs"), t
    shot(pg, "2k-differs"); plain(pg); pg.click("text=Hide what changes"); assert not pg.query_selector(".differs") and not sent(pg, "file-yes") and not pg.errors, pg.errors
    # Two questions in one answer: both stand there, and a typed yes answers the first one that is still open.
    move = {"key": "filing-6", "moves": [{"from": "old.txt", "to": "old.txt", "in": "proj \u203a kept", "stays": False}]}
    pg = page(ctx, plan={"ok": True, "sentence": "Two things.", "filing": [move, f]}); ask(pg, "tidy and mend"); pg.wait_for_selector("text=Put in place")
    assert pg.locator(".filing").count() == 2; pg.click("text=Move it"); pg.wait_for_selector("text=Put back")
    pg.fill("#box", "yes"); pg.press("#box", "Enter"); until(pg, "document.querySelectorAll('.filing .primary').length === 0")
    assert [m["key"] for m in sent(pg, "file-yes")] == ["filing-6", "filing-7"] and not pg.errors, pg.errors

@journey
def the_files_behind_an_answer_open_with_one_press(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "In Bills, under 2027. It is due January 3.", "read": [{"name": "River Water 2027-01-03.pdf", "in": "Bills \u203a 2027", "path": "/Users/me/Bills/2027/River Water 2027-01-03.pdf"}]}); ask(pg, "where is my water bill")
    pg.wait_for_selector(".from"); assert pg.inner_text(".from").split() == "From: River Water 2027-01-03.pdf".split(); shot(pg, "2e-read"); plain(pg)
    pg.click("text=River Water 2027-01-03.pdf"); assert sent(pg, "open-read")[0]["path"].endswith("/2027/River Water 2027-01-03.pdf") and not sent(pg, "open") and not pg.errors, pg.errors
    pg = page(ctx, plan={"ok": True, "sentence": "$2,929.20 in 2025.", "read": [{"name": f"doc{n}.pdf", "in": "Papers", "path": f"/Users/me/Papers/doc{n}.pdf"} for n in range(12)]}); ask(pg, "what did heating cost?")
    pg.wait_for_selector(".from"); assert pg.locator(".from button").count() == 7; shot(pg, "2f-read-many"); pg.click("text=and 6 more"); assert pg.locator(".from button").count() == 12 and "more" not in pg.inner_text(".from")
    pg.click("text=doc11.pdf"); assert sent(pg, "open-read")[0]["path"].endswith("doc11.pdf") and not pg.errors, pg.errors; plain(pg)
    pg = page(ctx, plan={"ok": True, "sentence": "Filled in. Sign it yourself.", "read": [{"name": "lease filled.pdf", "in": "given", "path": "/Users/me/given/lease filled.pdf", "made": True}, {"name": "lease.pdf", "in": "Papers", "path": "/Users/me/Papers/lease.pdf", "made": False}]}); ask(pg, "fill in my lease form")
    pg.wait_for_selector(".from"); assert [t.split(":")[0] for t in pg.locator(".from").all_inner_texts()] == ["Made", "From"]; shot(pg, "2g-made"); pg.click("text=lease filled.pdf"); assert sent(pg, "open-read")[0]["path"].endswith("lease filled.pdf") and not pg.errors, pg.errors

@journey
def what_came_of_the_night_can_be_read_whole_before_the_yes(ctx):
    short = dict(ITEM, id="a", draft="One doesn't match:\n\n| Claim | Source |\n|---|---|\n| 40% | 25% |\n\nLast words.", preview="One doesn't match:")
    long_ = dict(ITEM, id="b", draft="\n".join(f"Line {n} of it." for n in range(120)), preview="Line 0 of it.\u2026")
    pg = page(ctx, inbox=[short, long_]); pg.click("#forYouBtn"); pg.wait_for_selector("#items .whole"); t = pg.inner_text("#items")
    assert "Last words." in t and pg.query_selector("#items table") and "Line 119" not in t, t; shot(pg, "2l-whole")
    pg.click("text=Show all of it"); assert "Line 119 of it." in pg.inner_text("#items") and not sent(pg, "inbox-act"); plain(pg); assert not pg.errors, pg.errors

@journey
def what_it_made_yesterday_is_there_today_and_goes_into_my_folder(ctx):
    made = {"name": "Plan.docx", "in": "filled", "path": "/Users/me/given/Plan.docx", "made": True, "goes": "Bakery"}
    pg = page(ctx, past=[{"me": True, "text": "Make a plan"}, {"me": False, "text": "Here it is.", "read": [made]}, {"me": True, "by": "Rappter", "text": "Is the plan done?"}, {"me": False, "text": "Yes."}])
    pg.wait_for_selector(".from.made"); t = pg.inner_text("#thread"); assert "Make a plan" in t and "Rappter asked" in t and t.count("asked") == 1, t
    pg.click("text=Plan.docx"); assert sent(pg, "open-read")[0]["path"].endswith("Plan.docx"); pg.wait_for_selector("text=Oven at six."); pg.click("text=Copy"); assert sent(pg, "copy")[0]["text"].startswith("Oven at six."); pg.click("text=Save in Bakery")
    m = sent(pg, "keep-made")[0]; assert (m["key"], m["names"]) == ("", ["Plan.docx"]); pg.wait_for_selector("text=In Bakery."); assert "Save in Bakery" not in pg.inner_text("#thread")
    shot(pg, "2j-kept"); plain(pg); assert not pg.errors, pg.errors

@journey
def each_of_several_is_saved_on_its_own(ctx):
    some = [{"name": n, "in": "filled", "path": "/Users/me/given/" + n, "made": True, "goes": "notes"} for n in ("Tag.pdf", "Card.pdf", "Card one page.pdf")]
    pg = page(ctx, plan={"ok": True, "sentence": "The last one fits on one page.", "read": some}); ask(pg, "large print, please"); pg.wait_for_selector(".from.each"); assert "Save all 3" in pg.inner_text("#thread")
    pg.click("[aria-label='Save Card one page.pdf in notes']"); pg.wait_for_selector("text=In Bakery."); assert [m["names"] for m in sent(pg, "keep-made")] == [["Card one page.pdf"]] and pg.locator("text=Save in notes").count() == 2; shot(pg, "2j-each"); plain(pg)
    # Larger words, by key and in the menu under its name.
    pg.keyboard.press("Meta+="); pg.keyboard.press("Meta+-"); pg.keyboard.press("Meta+0"); pg.click("#who"); pg.click("text=Larger"); assert [m["by"] for m in sent(pg, "text-size")] == [1, -1, 0, 1] and pg.is_visible("#others"); shot(pg, "7d-size"); assert not pg.errors, pg.errors

@journey
def a_mail_is_read_here_before_the_mail_program_opens(ctx):
    long = "Hi Professor,\n\n" + "\n".join(f"Line {n} of it." for n in range(20)) + "\n\nThanks,\nMia"
    made = {"name": "Mail Lab partner.eml", "in": "given", "path": "/Users/me/given/Mail Lab partner.eml", "made": True, "mail": {"to": [], "cc": [], "subject": "Lab partner", "text": long, "files": ["notes.pdf"]}}
    pg = page(ctx, plan={"ok": True, "sentence": "It asks for a lab partner.", "read": [made]}); ask(pg, "write to my prof")
    pg.wait_for_selector(".letter"); t = pg.inner_text(".letter")
    assert "To: you fill it in" in t and "Lab partner" in t and "Line 3 of it." in t and "Mia" not in t and "With notes.pdf" in t and "Not sent" in t and not pg.query_selector(".from.made"), t
    shot(pg, "2h-mail"); plain(pg); pg.click("text=Show all of it"); assert "Mia" in pg.inner_text(".letter") and not sent(pg, "open-read")
    pg.click("text=Open in my mail program"); assert sent(pg, "open-read")[0]["path"].endswith("Lab partner.eml") and not pg.errors, pg.errors

@journey
def words_that_come_a_moment_too_late_are_a_question_of_their_own(ctx):
    pg = page(ctx, slow=600, over=True); ask(pg, "one", ".dots"); ask(pg, "two", ".dots"); until(pg, "__sent.filter(m => m.t === 'desk').length === 2")
    assert pg.locator(".me").count() == 2, "said once, shown once"; until(pg, "!document.querySelector('.dots')"); assert pg.inner_text("#now") == "Awake"

@journey
def cutting_in_by_voice_is_answered_aloud_and_a_retry_takes_all_the_words(ctx):
    pg = page(ctx, slow=1200, answers=[{"ok": False, "fix": "again", "sentence": "I couldn't think just now, so nothing was done."}], heard="and on Friday"); ask(pg, "plan", ".dots")
    pg.focus("#go"); pg.keyboard.down("Space"); pg.wait_for_timeout(380); pg.keyboard.up("Space"); until(pg, "__sent.some(m => m.t === 'budge')")
    pg.click("text=Try again"); until(pg, "__sent.filter(m => m.t === 'desk').length === 2"); assert sent(pg, "desk")[1]["words"] == "plan\n\nand on Friday"
    until(pg, "__sent.some(m => m.t === 'speak' && m.words)")

@journey
def it_reads_types_stops_to_look_and_types_on_as_a_person_does(ctx):
    pg = page(ctx, slow=2600); ask(pg, "how is the garden?", ".wait")
    on = "document.querySelector('.wait').classList.contains('on')"
    pace = lambda w, at="": tell(pg, {"type": "pace", "id": sent(pg, "desk")[-1]["id"], "is": w, "at": at})
    assert not pg.evaluate(on) and not pg.query_selector(".seen"), "nobody types before they have read"
    pace("reading"); assert pg.inner_text(".seen") == "Read" and not pg.evaluate(on)
    pace("typing"); until(pg, on); pg.wait_for_timeout(260); shot(pg, "3b-typing"); high = pg.evaluate("document.querySelector('.wait').offsetHeight")
    pace("looking", "Garden Notes"); until(pg, "!" + on); pg.wait_for_timeout(260); assert pg.inner_text(".at") == "Looking at Garden Notes"; shot(pg, "3c-looking")
    assert pg.evaluate("document.querySelector('.wait').offsetHeight") == high, "nothing jumps"
    pace("typing"); until(pg, on); assert pg.inner_text(".at") == ""
    until(pg, "!document.querySelector('.wait')"); assert not pg.query_selector(".seen") and not pg.errors
    tell(pg, {"type": "pace", "id": "99", "is": "typing", "at": ""})   # one that is over changes nothing
    assert not pg.query_selector(".wait")

@journey
def without_a_signal_it_still_types_and_stops(ctx):
    pg = page(ctx, slow=2500); pg.evaluate("Math.random = () => 0"); ask(pg, "hm", ".wait")
    until(pg, "document.querySelector('.wait.on')")

LONG = "Yes, that works for Tuesday and I moved the call.\n\nThe garden needs water before the weekend, it has been dry since Monday.\n\nWhat you need:\n\n- a hose\n- two hours\n\n```\na = 1\n\nb = 2\n```\n\nShall I remind you on Friday morning before you leave?"
@journey
def a_long_answer_comes_one_message_after_the_other_and_never_holds_anyone_up(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": LONG, "next": {"ask": "Again tomorrow?", "yes": "Yes", "no": "No", "words": "x"}})
    n = "document.querySelectorAll('.them .words').length"
    ask(pg, "garden"); assert pg.evaluate(n) == 1 and pg.query_selector(".them .wait.on"); shot(pg, "3d-next-message")
    until(pg, n + " === 4 && !document.querySelector('.wait')"); assert pg.query_selector("text=Again tomorrow?")
    all_ = pg.evaluate("[...document.querySelectorAll('.them .words')].map(e => e.innerText)")
    assert "two hours" in all_[2] and "b = 2" in all_[2], all_
    shot(pg, "3e-long-answer")
    ask(pg, "again", ".msg:last-child .words"); until(pg, n + " === 5"); pg.keyboard.press("Escape")   # Escape: all of it now
    assert pg.evaluate(n) == 8 and not pg.query_selector(".wait") and not sent(pg, "hide")
    ask(pg, "third", ".msg:last-child .words"); until(pg, n + " === 9"); ask(pg, "and one more", ".wait")   # so does writing on
    assert pg.evaluate(n) >= 12

@journey
def long_jobs_are_seen_and_stopped_from_the_window(ctx):
    jobs = [{"key": "play-1", "job": "Compare the three quotes for the roof", "last": "I read two of the three quotes. The second one is missing the price for the gutters.", "is": "looking", "at": "Folder Digest", "cards": ["Folder Digest", "Show Page"]},
            {"key": "play-2", "job": "Watch the ticket page until Friday", "last": "", "is": "resting", "at": "", "cards": ["Show Page"], "by": "Rex"}]
    pg = page(ctx, jobs=jobs); assert pg.is_hidden("#jobsBtn"), "no job, no word about it"
    tell(pg, {"type": "jobs", "n": 2}); assert pg.inner_text("#jobsBtn") == "2 jobs" and pg.inner_text("#now") == "Awake"; shot(pg, "3f-jobs")
    pg.click("#jobsBtn"); pg.wait_for_selector("#plays li >> nth=1"); t = pg.inner_text("#plays"); assert "Looking at Folder Digest" in t and "With Folder Digest, Show Page" in t and "It has just begun." in t and "Rex with Show Page" in t, t
    assert pg.locator(".empty").count() == 0; plain(pg); shot(pg, "3g-jobs-open")
    pg.fill("#plays .tell >> nth=0", "Leave out the third one"); pg.wait_for_timeout(1700); assert pg.input_value("#plays .tell >> nth=0") == "Leave out the third one", "looking again takes no words away"
    pg.press("#plays .tell >> nth=0", "Enter"); until(pg, "document.querySelector('#plays .tell').value === ''"); assert sent(pg, "tell-job")[0] | {"id": 0} == {"id": 0, "t": "tell-job", "key": "play-1", "words": "Leave out the third one"}, sent(pg, "tell-job")
    pg.click("#plays button >> nth=0"); assert not sent(pg, "stop-job"), "one press asks"; assert pg.inner_text("#plays button >> nth=0") == "Yes, stop it"
    pg.evaluate("__f.jobs[1].last = 'The page is still empty.'"); until(pg, "/still empty/.test(document.getElementById('plays').innerText)"); assert pg.inner_text("#plays button >> nth=0") == "Yes, stop it", "looking again takes no button away"
    pg.click("#plays button >> nth=0"); assert sent(pg, "stop-job")[0]["key"] == "play-1"; until(pg, "document.querySelector('#plays .is').textContent === 'Stopping'")
    pg.evaluate("__f.jobs = []"); until(pg, "!document.querySelector('#plays li') && document.querySelector('.empty')")
    tell(pg, {"type": "jobs", "n": 0}); pg.keyboard.press("Escape"); assert pg.is_hidden("#forYou") and pg.is_hidden("#jobsBtn")
    n = len(sent(pg, "jobs")); pg.wait_for_timeout(1700); assert len(sent(pg, "jobs")) == n, "nobody looks, nothing is asked"

@journey
def what_goes_wrong_says_so_and_mends_with_one_press(ctx):
    pg = page(ctx, answers=[{"ok": False, "fix": "again", "sentence": "I couldn't think just now, so nothing was done."}]); ask(pg, "plan", ".wrong"); shot(pg, "4-wrong"); plain(pg)
    pg.click("text=Try again"); pg.wait_for_selector(".them strong"); assert len(sent(pg, "desk")) == 2 and pg.locator(".me").count() == 1

@journey
def not_signed_in_has_one_button(ctx):
    pg = page(ctx, signed_in=False); assert pg.inner_text("#now") == "Not signed in"; assert pg.locator("text=Sign in").last.is_visible()
    pg.click(".wrong button"); assert sent(pg, "signin")[0]["action"] == "creature:sign-in"
    c = {"line": "Type this code on the GitHub page.", "code": "ABCD-1234", "url": "https://github.com/login/device"}
    tell(pg, {"type": "sign-in", "card": c}); shot(pg, "5-sign-in"); pg.click("text=Copy it"); assert sent(pg, "copy")[0]["text"] == "ABCD-1234"
    pg.click("text=Open the page"); assert sent(pg, "open")[0]["url"] == c["url"]
    tell(pg, {"type": "sign-in", "card": {"line": "You're signed in.", "done": True}})
    assert pg.inner_text("#now") == "Awake" and not pg.is_visible(".wrong") and "You're signed in." in pg.inner_text("#thread")
    pg = page(ctx, signed_in=False); ask(pg, "plan my week")
    until(pg, "document.getElementById('now').innerText === 'Awake' && !document.querySelector('.wrong')")   # an answer came, so it can think

@journey
def the_small_ai_of_this_computer_says_so_and_offers_a_better_one(ctx):
    pg = page(ctx, signed_in=False, small=True, plan={"ok": True, "sentence": "With an AI account I can do more. Press **Sign in**."})
    assert pg.inner_text("#now") == "Awake" and pg.locator(".wrong").count() == 0 and "It is private" in pg.inner_text("#signline") and pg.is_visible("text=What should I work on?") and pg.locator("#herd .other").count() == 4; shot(pg, "5b-small"); plain(pg)
    pg.click("text=Sign in for a better one"); assert len(sent(pg, "signin")) == 1
    ask(pg, "What can you do?"); until(pg, "[...document.querySelectorAll('.them button')].some(b => b.innerText === 'Sign in')")
    shot(pg, "5c-small-offers"); pg.get_by_role("button", name="Sign in", exact=True).click(); assert len(sent(pg, "signin")) == 2 and sent(pg, "signin")[1]["action"] == "creature:sign-in"
    tell(pg, {"type": "auth", "signed_in": True}); assert pg.locator("#signline").count() == 0

@journey
def a_sign_in_that_github_refuses_is_said_once_with_its_button(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "The sea is wide.", "again": "GitHub no longer accepts my sign-in, so I need you to sign in again."})
    ask(pg, "Write a sentence about the sea."); until(pg, "!!document.getElementById('again')"); shot(pg, "5d-sign-in-again"); plain(pg)
    assert "The sea is wide." in pg.inner_text("#thread") and "sign in again" in pg.inner_text("#again")
    ask(pg, "And one more."); until(pg, "document.querySelectorAll('#thread .them').length >= 2 && document.getElementById('now').innerText === 'Awake'")
    assert pg.locator("text=GitHub no longer accepts").count() == 1
    pg.get_by_role("button", name="Sign in again").click(); assert sent(pg, "signin")[0]["action"] == "creature:sign-in"
    tell(pg, {"type": "auth", "signed_in": True}); assert pg.locator("#again").count() == 0

@journey
def hold_and_talk(ctx):
    pg = page(ctx); b = pg.locator("#go").bounding_box(); pg.mouse.move(b["x"] + 20, b["y"] + 20); pg.mouse.down()
    assert pg.inner_text("#now") == "Listening"; pg.wait_for_timeout(350); tell(pg, {"type": "hear", "words": "When is my"})
    assert pg.get_attribute("#box", "placeholder") == "When is my"; shot(pg, "6-listening"); pg.mouse.up()
    pg.wait_for_selector(".them .words"); assert pg.inner_text(".me .words") == "When is my dentist?" and sent(pg, "desk")[0]["words"] == "When is my dentist?"
    until(pg, "document.getElementById('now').textContent === 'Speaking'"); assert sent(pg, "speak")[0]["words"].startswith("Here's your week")
    pg.mouse.down(); assert pg.inner_text("#now") == "Listening", "whoever talks has the floor"; pg.wait_for_timeout(320); pg.mouse.up()

@journey
def a_tap_listens_until_the_next_press(ctx):
    pg = page(ctx); pg.click("#go"); assert pg.inner_text("#now") == "Listening" and len(sent(pg, "ears")) == 1
    pg.click("#go"); pg.wait_for_selector(".me"); assert [m["on"] for m in sent(pg, "ears")] == [True, False]
    until(pg, "document.getElementById('now').textContent === 'Speaking'"); pg.keyboard.press("Escape"); assert sent(pg, "speak")[-1]["words"] == ""

NOW = "document.getElementById('now').textContent === '%s'"
def says(pg, words):
    """The person says this while it listens, and is quiet after it."""
    pg.evaluate("w => { __f.once.push(w) }", words); tell(pg, {"type": "hear", "words": words})
def talk(ctx, words="What's my week like?", **kw):
    pg = page(ctx, once=[], **kw); pg.click("#go"); says(pg, words); until(pg, "__sent.some(m => m.t === 'desk')"); return pg

@journey
def a_tap_begins_a_talk_that_goes_back_and_forth(ctx):
    pg = talk(ctx); until(pg, NOW % "Speaking"); assert sent(pg, "speak")[0]["over"] is True, "it hears while it speaks"
    until(pg, NOW % "Listening"); shot(pg, "8b-back-and-forth"); says(pg, "And on Friday?"); until(pg, "__sent.filter(m => m.t === 'desk').length === 2")
    until(pg, NOW % "Speaking"); until(pg, NOW % "Listening"); says(pg, "That\u2019s all."); until(pg, NOW % "Awake"); pg.wait_for_timeout(200)
    assert len(sent(pg, "desk")) == 2 and pg.inner_text("#now") == "Awake", "that's all ends the talk"

@journey
def talking_over_it_is_the_next_question(ctx):
    pg = talk(ctx, over_it=["No, next week"]); until(pg, NOW % "Speaking"); tell(pg, {"type": "hear", "over": True, "words": "No, next"}); assert pg.inner_text("#now") == "Listening", "it sees that somebody talks"
    until(pg, "__sent.filter(m => m.t === 'desk').length === 2"); d = sent(pg, "desk")[1]; assert d["words"] == "No, next week" and d["heard"] == "Here is", d

@journey
def only_quiet_please_asks_nothing_and_it_listens_on(ctx):
    pg = talk(ctx, over_it=[""]); until(pg, NOW % "Speaking"); until(pg, NOW % "Listening"); assert len(sent(pg, "desk")) == 1

@journey
def in_a_talk_it_hears_you_while_it_works(ctx):
    pg = talk(ctx, slow=2600); assert pg.inner_text("#now") == "Thinking"; says(pg, "And the weekend too"); assert pg.inner_text("#now") == "Listening"
    until(pg, "__sent.some(m => m.t === 'budge')"); assert sent(pg, "budge")[0]["words"] == "And the weekend too"; until(pg, NOW % "Speaking"); assert len(sent(pg, "desk")) == 1

@journey
def a_press_or_escape_ends_a_talk(ctx):
    for end in ("#go", "Escape"):
        pg = talk(ctx); until(pg, NOW % "Speaking"); until(pg, NOW % "Listening")
        if end == "#go": pg.click(end)
        else: pg.keyboard.press(end)
        until(pg, NOW % "Awake"); pg.wait_for_timeout(500); assert pg.inner_text("#now") == "Awake" and len(sent(pg, "desk")) == 1; pg.close()

@journey
def the_keys_of_the_app_hold_the_same_button(ctx):
    pg = page(ctx); tell(pg, {"type": "hold", "down": True}); assert pg.inner_text("#now") == "Listening"
    tell(pg, {"type": "hold", "down": False}); pg.wait_for_selector(".me"); assert len(sent(pg, "desk")) == 1

@journey
def deaf_says_what_is_missing(ctx):
    pg = page(ctx, ears={"ok": False, "sentence": "To hear you, I need permission to use your microphone.", "open": {"label": "Open the setting", "pane": "Microphone"}})
    pg.click("#go"); pg.wait_for_selector(".wrong"); assert pg.inner_text("#now") == "Awake"; pg.click("text=Open the setting"); assert sent(pg, "settings")[0]["pane"] == "Microphone"

@journey
def who_am_i_talking_to(ctx):
    pg = page(ctx); pg.click("#who"); pg.wait_for_selector("#others >> text=Bronto"); pg.wait_for_selector("text=asleep since last night"); shot(pg, "7-who"); plain(pg)
    pg.click("#others >> text=Bronto"); until(pg, "document.getElementById('name').textContent === 'Bronto'"); assert pg.is_hidden("#others")
    ask(pg, "what's for dinner?"); assert sent(pg, "ask-raptr")[0]["key"] == "b" * 32; shot(pg, "8-bronto")
    pg.click("#who"); pg.click("#others >> text=Yours"); assert pg.inner_text("#name") == "Rappter" and "dinner" not in pg.inner_text("#thread")

@journey
def what_it_knows_can_be_changed_and_forgotten(ctx):
    pg = page(ctx, known=[{"line": "a", "words": "You live in Denver."}, {"line": "b", "words": "You drink tea and never coffee."}, {"line": "c", "words": "Your sister Mia has a birthday on May 4. " * 4}, {"line": "d", "words": "<b>x</b>"}])
    pg.click("#who"); pg.click("text=What I know about you"); pg.wait_for_selector("text=You live in Denver."); plain(pg); shot(pg, "7b-known"); assert "<b>x</b>" in pg.inner_text("#others")
    pg.click("text=You live in Denver."); pg.wait_for_selector(".known textarea"); shot(pg, "7c-change"); pg.fill(".known textarea", "You live in Boston."); pg.press(".known textarea", "Enter")
    pg.wait_for_selector("text=You live in Boston."); m = sent(pg, "known-fix")[0]; assert (m["key"], m["line"], m["words"]) == ("", "a", "You live in Boston.")
    pg.click("text=You drink tea"); pg.press(".known textarea", "Escape"); assert pg.is_visible("#others") and pg.locator(".known textarea").count() == 0 and len(sent(pg, "known-fix")) == 1
    pg.click("text=You drink tea"); pg.click("text=Forget it"); pg.wait_for_selector("text=Forgotten."); assert "tea" not in pg.inner_text("#others")
    pg.click(".known >> text=Put it back"); pg.wait_for_selector("text=You drink tea"); b = sent(pg, "known-back")[0]; assert b["line"] == "b" and b["back"] == {"message": "x"}
    pg.click("#others >> text=Back"); pg.click("#others >> text=Rex"); until(pg, "document.getElementById('name').textContent === 'Rex'")
    pg.click("#who"); pg.click("text=What Rex knows about you"); until(pg, "__sent.filter(m => m.t === 'known').length === 2"); assert sent(pg, "known")[1]["key"] == "c" * 32
    pg = page(ctx); pg.click("#who"); pg.click("text=What I know about you"); pg.wait_for_selector("text=Nothing yet"); pg.click("#others >> text=Back"); pg.wait_for_selector("#others >> text=Bronto")

@journey
def let_one_go_and_bring_it_back(ctx):
    pg = page(ctx); pg.click("#who"); pg.click("#others >> text=Rex"); until(pg, "document.getElementById('name').textContent === 'Rex'")
    pg.click("#who"); pg.click("text=Let Rex go"); pg.wait_for_selector("text=Rex is out"); pg.click("text=Bring Rex back"); until(pg, "document.getElementById('name').textContent === 'Rex'")
    assert sent(pg, "let-go")[0]["key"] == sent(pg, "come-back")[0]["key"] == "c" * 32

@journey
def it_hatches_and_asks_what_it_is_for(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "The garden, then. What grows there now?"}, learned={"name": "Fern", "about": "Garden"}); pg.click("#newOne")
    egg = "button.nest"; pg.wait_for_selector(egg + ".whole .egg"); assert pg.inner_text(".meet.born") == "Tap the egg" and pg.get_attribute("#box", "placeholder") == "" and pg.locator("main form, nav form").count() == 0; shot(pg, "8-egg")
    shape = "new Promise(function (d) { var a = [], e = document.querySelector('button.nest .egg'); (function f() { var m = new DOMMatrix(getComputedStyle(e).transform); a.push(Math.hypot(m.a, m.b)); a.length < 12 ? requestAnimationFrame(f) : d(Math.max.apply(0, a)); })(); })"
    for wait in (900, 1300): pg.wait_for_timeout(wait); pg.press("#box", "Enter"); assert pg.evaluate(shape) > 1.01, "it is squashed and swings, also when it has stood there rocking for a while"
    pg.keyboard.type("hello"); pg.press("#box", "Enter"); assert pg.is_visible(egg + ".whole.hit") and pg.is_visible("text=Tap the egg") and pg.input_value("#box") == "hello" and not sent(pg, "desk"), "it stirs, and still says what it wants"; pg.fill("#box", "")
    pg.click(egg); pg.wait_for_timeout(450); pg.click(egg); pg.wait_for_timeout(450); shot(pg, "8a-two-taps"); assert pg.is_visible(egg + ".tap2") and "One more" in pg.get_attribute(egg, "aria-label")
    pg.click("#who"); pg.click("#others .other >> nth=0"); pg.click("#who"); pg.click("text=New dino"); pg.wait_for_selector(egg + ".whole"); assert not sent(pg, "hatch"), "who leaves before the third tap finds a whole egg, and nobody was made"
    pg.evaluate("__f.slow = 500"); far = "(function () { var c = getComputedStyle(document.querySelector('.nest .crack')); return c.opacity === '0' ? 0 : parseFloat(c.strokeDashoffset); })()"; seen = []
    for _ in range(3): pg.click(egg); seen += pg.evaluate("new Promise(function (d) { var a = []; (function f() { a.push(" + far + "); a.length < 12 ? requestAnimationFrame(f) : d(a); })(); })")
    assert seen == sorted(seen, reverse=True) and seen[-1] < 46, "the crack only ever grows"
    pg.evaluate("document.querySelector('button.nest').click()"); assert pg.evaluate("document.activeElement.id") == "box"; pg.keyboard.type("half"); pg.press("#box", "Enter")
    until(pg, "document.querySelector('.nest.cracked, .nest.open')"); shot(pg, "8b-cracked"); assert len(sent(pg, "hatch")) == 1, "three taps make one, and a fourth makes no other"
    until(pg, "document.querySelector('.nest.open .egg')"); pg.wait_for_timeout(230); shot(pg, "8c-out")
    until(pg, "__sent.some(function (m) { return m.t === 'open-raptr'; })"); pg.keyboard.type(" more")   # in the moment before it stands there
    until(pg, "/What am I here for/.test(document.getElementById('thread').innerText)"); assert pg.inner_text("#name") == "Fern" and pg.is_visible(".meet .face"); shot(pg, "8d-asks"); plain(pg)
    assert pg.get_attribute("#box", "placeholder") == "Tell Fern what it is for" and pg.evaluate("document.activeElement.id") == "box"
    assert pg.input_value("#box") == "half more" and not sent(pg, "desk") and not sent(pg, "ask-raptr"), "words typed meanwhile wait for the newborn"
    pg.click("#who"); pg.click("text=New dino"); pg.wait_for_selector(egg + ".whole"); assert pg.input_value("#box") == "", "and not for the next egg"; pg.click("#who"); pg.click("#others .other:has-text('Fern')"); until(pg, "document.getElementById('name').textContent === 'Fern'")
    ask(pg, "You're for my garden", ".msg:last-child .words"); until(pg, "/What grows/.test(document.getElementById('thread').innerText)"); assert pg.get_attribute("#box", "placeholder") == "Ask me anything"
    pg = page(ctx); pg.click("#who"); pg.click("text=New dino"); [pg.click("button.nest") for _ in range(3)]; pg.click("#who"); pg.click("#others .other >> nth=0")   # gone on to somebody else: nothing pulls back
    pg.wait_for_timeout(3600); assert pg.inner_text("#name") == "Rappter" and not pg.errors

@journey
def the_first_herd_comes_out_of_its_eggs_when_somebody_looks(ctx):
    pg = page(ctx, fresh=True); until(pg, "document.querySelectorAll('#herd .egg').length === 4"); shot(pg, "1c-eggs")
    tell(pg, {"type": "shown"}); until(pg, "document.querySelectorAll('#herd .nest.open').length === 3"); assert len(sent(pg, "herd-seen")) == 1
    pg.wait_for_timeout(1000); shot(pg, "1d-hatched"); pg.click("#herd .other >> nth=0"); until(pg, "document.getElementById('name').textContent === 'Rex'")

@journey
def old_chats_by_their_words_never_by_a_code(ctx):
    pg = page(ctx, old=OLD, stopped=STOPPED); assert "Qwertzu" not in pg.inner_text("body") and "stopped" not in pg.inner_text("body").lower(), "nothing old is in the way"
    pg.click("#who"); pg.click("text=Old chats"); pg.wait_for_selector("text=Qwertzu"); shot(pg, "9-old-chats"); plain(pg)
    pg.click("text=Qwertzu"); pg.wait_for_selector("text=I go on from here"); plain(pg); ask(pg, "and now?", ".them strong"); assert sent(pg, "ask-helper")[0]["key"] == "d" * 32

@journey
def the_binder(ctx):
    pg = page(ctx); pg.click("#cardsBtn"); pg.wait_for_selector(".card"); assert pg.locator(".card").count() == 8; shot(pg, "10-cards"); plain(pg)
    for b in pg.evaluate("[...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect()).map(r => r.width / r.height)"): assert abs(b - 63 / 88) < .01, b
    pg.fill("#find", "days"); assert pg.locator(".card").count() == 1; pg.click(".card"); shot(pg, "11-one-card"); pg.click("text=Use it")
    assert pg.inner_text("#handName") == "Day Counter"; ask(pg, "until June 21"); assert sent(pg, "ask-raptr")[0]["card"] == "Day Counter.py" and pg.is_hidden("#hand")

@journey
def the_cards_of_a_brainstem_are_folded_until_they_are_wanted(ctx):
    old = [{"file": f"swarm{n}_agent.py", "name": f"Swarm {n}", "about": "A sub-agent.", "ready": True, "own": False, "loose": False, "ours": False} for n in range(30)]
    pg = page(ctx, cards=CARDS + old); pg.click("#cardsBtn"); pg.wait_for_selector(".card"); assert pg.locator("text=Swarm").count() == 0 and "From your other assistant" in pg.inner_text("#cardGrid"); shot(pg, "10b-cards-folded"); plain(pg)
    pg.fill("#find", "swarm 7"); assert pg.locator(".card").count() == 1, "looked for, it is found"; pg.fill("#find", "")
    pg.click("text=Show all 30"); assert pg.locator("text=Swarm").count() == 30 and not pg.errors, pg.errors

@journey
def a_card_is_given_to_a_raptr_and_taken_away_again(ctx):
    only = {"file": "invoice_agent.py", "name": "Invoice", "about": "Writes a bill.", "ready": True, "shelf": None, "only": "Rex", "loose": True}
    pg = page(ctx, cards=CARDS + [only]); pg.click("#cardsBtn"); pg.wait_for_selector(".card"); pg.click(".card >> nth=0"); assert pg.locator("text=Forget this").count() == 0, "what the app brings stays"; pg.keyboard.press("Escape")
    pg.click("#tabs button:has-text('Rex')"); pg.click(".card:has-text('Invoice')"); assert "Give it to" in pg.inner_text("#big"); shot(pg, "11-give"); plain(pg)
    pg.click("#big .give >> text=Bronto"); until(pg, "__sent.some(m => m.t === 'give-card')"); pg.wait_for_selector("text=Bronto has Invoice now."); g = sent(pg, "give-card")[0]; assert g["card"] == "invoice_agent.py" and g["key"] != g["to"]
    pg.click("#tabs button:has-text('Bronto')"); pg.wait_for_selector(".card:has-text('Invoice')"); pg.click(".card:has-text('Invoice')"); pg.click("text=Forget this"); pg.wait_for_selector("text=Bronto forgot Invoice."); shot(pg, "11-forgot"); plain(pg)
    pg.wait_for_timeout(60); assert pg.inner_text("#whose") == "What Bronto can do" and pg.locator(".card:has-text('Invoice')").count() == 0; pg.click("#big >> text=Put it back"); pg.wait_for_selector(".card:has-text('Invoice')")
    # By hand: dragged onto the raptr's name.
    pg.click("#tabs button:has-text('Rex')"); pg.wait_for_selector(".card:has-text('Invoice')"); pg.drag_and_drop(".card:has-text('Invoice')", "#tabs button:has-text('Trike')"); until(pg, "__sent.filter(m => m.t === 'give-card').length === 2")

@journey
def which_cards_each_raptr_has(ctx):
    only = {"file": "invoice_agent.py", "name": "Invoice", "about": "Writes a bill.", "ready": True, "shelf": None, "only": "Rex"}
    pg = page(ctx, cards=CARDS + [only]); pg.click("#cardsBtn"); pg.wait_for_selector(".card")
    assert pg.inner_text("#whose") == "What Rappter can do" and pg.locator("#tabs button").count() == 4 and pg.locator(".card:has-text('Invoice')").count() == 0
    pg.click("#tabs button:has-text('Rex')"); assert pg.inner_text("#whose") == "What Rex can do" and "Only Rex has these" in pg.inner_text("#cardGrid"); shot(pg, "10-whose"); plain(pg)
    pg.click(".card:has-text('Invoice')"); assert "invoice_agent.py. Loaded in Rex only." in pg.inner_text("#big"); shot(pg, "11-whose")
    new = page(ctx, herd=[]); new.click("#cardsBtn"); new.wait_for_selector(".card"); assert new.inner_text("#whose") == "What I can do" and new.is_hidden("#tabs")
    pg.click("text=Use it"); until(pg, "document.getElementById('name').innerText === 'Rex' && document.getElementById('handName').textContent === 'Invoice'")

@journey
def a_card_that_asks_waits_and_takes_nothing(ctx):
    pg = page(ctx); pg.focus("#box"); pg.keyboard.type("half a sen"); tell(pg, {"type": "need", "need": NEED}); pg.keyboard.type("tence")
    assert pg.input_value("#box") == "half a sentence" and pg.inner_text("#now") == "Needs you"
    pg.click("text=Send it"); early = len(sent(pg, "need")); shot(pg, "12-asks"); pg.wait_for_timeout(600)
    pg.click("text=Send it"); assert early == 0 and sent(pg, "need")[0]["need"] == "n1" and sent(pg, "need")[0]["label"] == "Send it"
    tell(pg, {"type": "need", "need": None}); assert pg.inner_text("#now") == "Awake" and pg.is_hidden(".asks")

@journey
def finished_work_waits_for_a_yes(ctx):
    pg = page(ctx, plan={"ok": True, "later": {"job": "j1"}, "sentence": ""}); assert pg.is_hidden("#forYouBtn"), "nothing waits, nothing shows"
    ask(pg, "later write to Sam", "text=I'm on it"); pg.evaluate("i => __f.inbox.push(i)", ITEM); tell(pg, {"type": "done", "item": dict(ITEM, job="j1")})
    assert pg.inner_text("#forYouBtn") == "1 for you" and "Done: Email to your landlord." in pg.inner_text("#thread") and sent(pg, "badge")[-1]["n"] == 1
    pg.click("text=Look"); pg.wait_for_selector("#items h3"); shot(pg, "13-for-you"); plain(pg)
    pg.click("text=Change it"); pg.fill("#items textarea", "Hi Sam, tomorrow."); pg.click("text=Save it"); until(pg, "document.getElementById('forYou').hidden")
    m = sent(pg, "inbox-act")[0]; assert (m["act"], m["text"], m["item"]) == ("edit", "Hi Sam, tomorrow.", "r1") and pg.is_hidden("#forYouBtn")

@journey
def a_picture_is_pasted_and_a_file_is_given_to_the_raptr_one_talks_to(ctx):
    pg = page(ctx)
    give = """([how, text]) => { const d = new DataTransfer(); if (text) d.setData('text/plain', text); d.items.add(new File(['hi'], 'Rent letter.png', {type: 'image/png'}));
      const e = how === 'paste' ? new ClipboardEvent('paste', {clipboardData: d, bubbles: true, cancelable: true}) : new DragEvent('drop', {dataTransfer: d, bubbles: true, cancelable: true}); (how === 'paste' ? document.getElementById('box') : window).dispatchEvent(e); }"""
    pg.evaluate(give, ["paste", "copied words"]); pg.wait_for_timeout(80); assert not sent(pg, "hand-over"), "words that bring a picture of themselves are words"
    pg.fill("#box", "What do I owe?"); pg.evaluate(give, ["paste", ""]); pg.wait_for_selector(".them .words")
    assert sent(pg, "hand-over")[0]["b64"] == "aGk=" and sent(pg, "desk")[0]["files"] == ["/Users/me/.openrappter/given/ab/Rent letter.png"] and sent(pg, "desk")[0]["words"] == "What do I owe?"
    assert pg.inner_text(".msg.me .chip") == "Rent letter.png"; shot(pg, "3j-given"); plain(pg)
    pg.click("#who"); pg.click("#others .other:has-text('Rex')"); until(pg, "document.getElementById('name').textContent === 'Rex'"); pg.evaluate(give, ["drop", ""])
    until(pg, "__sent.some(m => m.t === 'ask-raptr')"); assert sent(pg, "ask-raptr")[0]["files"] and sent(pg, "ask-raptr")[0]["words"] == "Look at Rent letter.png" and pg.inner_text("#name") == "Rex"

@journey
def files_can_be_dropped_anywhere(ctx):
    pg = page(ctx); pg.evaluate("""() => { const d = new DataTransfer(); d.setData('text/uri-list', 'file:///Users/me/My%20Notes/todo.md\\r\\n'); window.dispatchEvent(new DragEvent('drop', {dataTransfer: d, bubbles: true})); }""")
    pg.wait_for_selector(".them .words"); m = sent(pg, "desk")[0]; assert m["files"] == ["/Users/me/My Notes/todo.md"] and m["words"] == "Look at todo.md", m

@journey
def escape_goes_back_one_step_and_then_puts_the_window_away(ctx):
    pg = page(ctx); pg.click("#cardsBtn"); pg.wait_for_selector(".card"); pg.click(".card >> nth=0")
    pg.keyboard.press("Escape"); assert pg.is_hidden("#big") and pg.is_visible("#cards"); pg.keyboard.press("Escape"); assert pg.is_hidden("#cards") and not sent(pg, "hide")
    pg.click("#who"); pg.keyboard.press("Escape"); assert pg.is_hidden("#others") and not sent(pg, "hide"); pg.keyboard.press("Escape"); assert len(sent(pg, "hide")) == 1

@journey
def never_takes_the_keyboard_by_itself(ctx):
    pg = page(ctx); tell(pg, {"type": "done", "item": ITEM}); tell(pg, {"type": "need", "need": NEED}); assert pg.evaluate("document.activeElement === document.body")
    tell(pg, {"type": "shown"}); assert pg.evaluate("document.activeElement.id") == "box", "opened by the person: ready to type"

@journey
def every_control_has_a_name_and_the_colors_can_be_read(ctx):
    for scheme in ("light", "dark"):
        pg = ctx.new_page(); pg.emulate_media(color_scheme=scheme); pg.add_init_script(HOST % json.dumps(fx(inbox=[ITEM]))); pg.goto(PAGE); pg.wait_for_selector("#forYouBtn:not([hidden])")
        ask(pg, "plan my week"); tell(pg, {"type": "need", "need": NEED}); pg.click("#who"); pg.wait_for_selector("#others >> text=Rex"); shot(pg, "14-" + scheme)
        assert not pg.evaluate("[...document.querySelectorAll('button,textarea,input,[role=dialog]')].filter(e => !(e.getAttribute('aria-label') || e.textContent.trim() || (e.labels && e.labels.length) || e.getAttribute('aria-labelledby'))).map(e => e.outerHTML)")
        low = pg.evaluate("""() => { const c = document.createElement('canvas').getContext('2d'), rgb = s => { c.clearRect(0,0,1,1); c.fillStyle = s; c.fillRect(0,0,1,1); return [...c.getImageData(0,0,1,1).data]; };
          const lum = p => { const f = p.slice(0,3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126*f[0] + .7152*f[1] + .0722*f[2]; }; const bad = [];
          for (const e of document.querySelectorAll('body *')) { if (!e.checkVisibility() || ![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || e.closest('.sr,#toast,#drop,script,style')) continue;
            let b = e, bg; while (b) { bg = rgb(getComputedStyle(b).backgroundColor); if (bg[3] === 255) break; b = b.parentElement; }
            const x = lum(rgb(getComputedStyle(e).color)), y = lum(bg), r = (Math.max(x,y) + .05) / (Math.min(x,y) + .05); if (r < 4.5) bad.push([e.textContent.slice(0,30), r.toFixed(2)]); } return bad; }""")
        assert not low, (scheme, low)

@journey
def the_app_gone_says_so(ctx):
    pg = page(ctx, lost=True); pg.wait_for_selector("text=I lost touch"); shot(pg, "15-lost")

@journey
def small_and_wide_windows_hold_together(ctx):
    for w, h in ((380, 420), (640, 720), (1200, 800)):
        pg = page(ctx, inbox=[ITEM]); tell(pg, {"type": "jobs", "n": 12}); pg.set_viewport_size({"width": w, "height": h}); ask(pg, "x " * 300); pg.wait_for_timeout(30); shot(pg, f"16-{w}")
        assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth && document.getElementById('scroll').scrollWidth <= document.getElementById('scroll').clientWidth"), w
        pg.click("#cardsBtn"); pg.wait_for_selector(".card"); assert pg.evaluate("document.getElementById('cards').scrollWidth <= document.getElementById('cards').clientWidth"), w

def opened(p):
    """The first browser here that opens. One that is there but hangs (in the middle of an update) is passed over, and named."""
    for exe in [b for b in BROWSERS if b and os.path.exists(b)] + [None]:
        try: return p.chromium.launch(executable_path=exe, headless=True, timeout=20000)
        except Exception as e: print("did not open:", exe or "playwright's own", "-", str(e).split("\n")[0][:120], flush=True)
    sys.exit("0 journeys tried: no browser opened")

@journey
def a_list_of_theirs_can_be_changed_without_asking(ctx):
    f = {"key": "filing-9", "swap": True, "moves": [{"from": "backlog.txt", "to": "backlog before.txt", "in": "work", "stays": True}, {"from": "backlog changed.txt", "to": "backlog.txt", "in": "work", "stays": False}], "differs": [[["-", "Park invoice"]]]}
    pg = page(ctx, plan={"ok": True, "sentence": "Park is off.", "filing": f}); pg.evaluate("window.ALWAYS = 1"); ask(pg, "Park is done"); pg.click("text=Put in place"); pg.wait_for_selector("text=Don't ask again for this file")
    shot(pg, "2g-always"); plain(pg); assert not sent(pg, "file-always"); pg.click("text=Don't ask again for this file"); until(pg, "document.querySelector('.filing h3').textContent.includes('From now on')")
    assert sent(pg, "file-always")[0]["key"] == "filing-9" and pg.locator("text=Don't ask again").count() == 0 and pg.locator(".filing >> text=Put back").count() == 1
    pg = page(ctx, plan={"ok": True, "sentence": "Jones is off.", "filing": dict(f, done=True)}); ask(pg, "Jones is done"); pg.wait_for_selector("text=In place. I keep yours as it was.")
    assert pg.locator("text=Put in place").count() == 0; pg.click("text=Show what changes"); assert "Park invoice" in pg.inner_text(".differs"); pg.click(".filing >> text=Put back"); until(pg, "document.querySelector('.filing h3').textContent.includes('Put back')"); assert not sent(pg, "file-yes")
    ask(pg, "yes"); assert not sent(pg, "file-yes"), "there is no open question"
@journey
def a_card_that_asks_shows_all_it_is_about(ctx):
    pg = page(ctx); why = "The command: echo " + "a b " * 300 + "; rm -rf /Users/anna/Documents/taxes ~/Pictures"
    tell(pg, {"type": "need", "need": dict(NEED, line="Run a command in ~/Work?", why=why)}); assert pg.inner_text(".asks h3") == "Run a command in ~/Work?"
    assert pg.evaluate("document.querySelector('.whole-why').textContent") == why; shot(pg, "12b-whole")
    box = pg.evaluate("(function(){var w=document.querySelector('.whole-why'),b=[].slice.call(document.querySelectorAll('.asks button'));return [w.scrollHeight>w.clientHeight, b.every(function(x){return x.getBoundingClientRect().bottom<=innerHeight})]})()"); assert box == [True, True], box
@journey
def it_asks_to_read_what_it_found(ctx):
    l = {"key": "let-7", "what": [{"name": "proj", "in": "your home folder", "files": "2 files"}]}
    for how in ("button", "word", "no"):
        pg = page(ctx, plan={"ok": True, "sentence": "I need your proj folder to run its tests.", "let": l}); ask(pg, "is anything broken?"); pg.wait_for_selector("text=Let me read it"); t = pg.inner_text(".filing")
        assert "May I read this?" in t and "proj" in t and "in your home folder, 2 files" in t and not sent(pg, "let-yes"), t
        if how == "button": shot(pg, "2h-let"); plain(pg)
        pg.evaluate("window.PLAN = {ok: true, sentence: 'All good.'}") if how == "no" else None
        if how == "word": pg.fill("#box", "yes"); pg.press("#box", "Enter")
        else: pg.click(".filing >> text=" + ("Let me read it" if how == "button" else "No"))
        if how == "no": until(pg, "document.querySelector('.filing h3').textContent === 'I leave it closed.'"); assert sent(pg, "let-no")[0]["key"] == "let-7" and len(sent(pg, "desk")) == 1; continue
        until(pg, "document.querySelector('.filing h3').textContent === 'I can read proj.'"); assert sent(pg, "let-yes")[0]["key"] == "let-7"
        until(pg, "document.querySelectorAll('.filing').length === 2"); assert "Go on with what I asked" in sent(pg, "desk")[1]["words"] and "Go on with what I asked" not in pg.inner_text("#thread") and not pg.errors, pg.errors
@journey
def a_press_beside_for_you_counts(ctx):
    f = {"key": "filing-7", "swap": True, "moves": [{"from": "a.txt", "to": "a before.txt", "in": "proj", "stays": True}, {"from": "a.txt", "to": "a.txt", "in": "proj", "stays": False}]}
    pg = page(ctx, plan={"ok": True, "sentence": "Ticked off.", "filing": f}, inbox=[ITEM]); ask(pg, "update a.txt"); pg.wait_for_selector("text=Put in place"); pg.click("#forYouBtn"); assert pg.is_visible("#forYou")
    pg.click("text=Put in place"); assert pg.is_hidden("#forYou") and sent(pg, "file-yes")[0]["key"] == "filing-7", "one press does it"
    pg.click("#forYouBtn"); assert pg.is_visible("#forYou"); pg.mouse.click(40, 400); assert pg.is_hidden("#forYou") and not pg.errors, pg.errors
    # What is pressed in it leaves it open, also when that button goes away with the press.
    pg.click("#forYouBtn"); pg.wait_for_selector("#items li"); pg.click("text=Change it"); assert pg.is_visible("#items textarea")
@journey
def what_it_did_stands_there_with_a_way_back(ctx):
    did = [{"key": "filing-7", "what": "Changed backlog.txt", "when": "10:03 AM", "back": "Put back"}, {"key": "", "what": "Made: Letter.docx", "when": "9:40 AM", "back": "", "look": "/Users/me/.openrappter/given/filled/Letter.docx"},
           {"key": "", "what": "Done: Check update.md", "when": "9:10 AM", "back": "", "look": "play-3"},
           {"key": "known-a", "what": "Remembered: You sell boats.", "when": "Thursday 24 December", "back": "Forget"}]
    pg = page(ctx, plan={"ok": True, "sentence": "In the last seven days I did these 4 things:", "did": did}); pg.click("#who"); pg.click("text=What I did"); pg.wait_for_selector(".did")
    assert sent(pg, "desk")[0]["words"] == "What did you do this week?" and pg.locator(".did li").count() == 4 and pg.locator(".did li > button").count() == 2 and "10:03 AM" in pg.inner_text(".did"), pg.inner_text(".did")
    assert not sent(pg, "did-back"), "nothing goes back by itself"
    pg.click("text=Done: Check update.md"); pg.wait_for_selector(".came"); assert "do not match" in pg.inner_text(".came") and "**" not in pg.inner_text(".came") and sent(pg, "did-back")[0]["read"] is True
    shot(pg, "2f-did"); plain(pg); pg.click("text=Done: Check update.md"); assert pg.locator(".came").count() == 0
    pg.click("text=Made: Letter.docx"); assert sent(pg, "open-read")[0]["path"].endswith("filled/Letter.docx"); pg.evaluate("__sent.length = 0")
    pg.click(".did >> text=Put back"); until(pg, "document.querySelector('.did li').textContent.includes('Put back 1 file.')"); assert sent(pg, "did-back")[0]["key"] == "filing-7" and pg.locator(".did li > button").count() == 1
    pg.click(".did >> text=Forget"); until(pg, "document.querySelector('.did').textContent.includes('Forgotten.')"); pg.click(".did >> text=Remember it again")
    until(pg, "document.querySelector('.did').textContent.includes('I remember it again.')"); assert sent(pg, "known-back")[0]["line"] == "a" and pg.locator(".did li > button").count() == 0 and not pg.errors, pg.errors
@journey
def the_end_stays_in_view_and_notes_are_plain(ctx):
    past = [{"me": True, "text": "Make a plan"}, {"me": False, "text": "Done. " * 200}, {"me": False, "text": "Saved in Taxes: Plan.docx.", "note": True}]
    pg = page(ctx, past=past); assert pg.inner_text(".msg.them .note") == "Saved in Taxes: Plan.docx.", "a small line"
    ask(pg, "Plan my week"); pg.wait_for_timeout(300)
    end = "(s => s.scrollHeight - s.scrollTop - s.clientHeight)([...document.querySelectorAll('*')].find(e => e.contains(document.querySelector('.msg.me')) && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight))"
    grown = "(() => { const d = document.createElement('div'); d.style.height = '900px'; const m = document.querySelectorAll('.msg'); m[m.length - 1].appendChild(d); })()"
    pg.evaluate(grown); until(pg, end + " < 90")
    # Who has scrolled up to read is left there.
    pg.evaluate(end.replace("s.scrollHeight - s.scrollTop - s.clientHeight", "(s.scrollTop = 0, 0)")); pg.wait_for_timeout(80); pg.evaluate(grown); pg.wait_for_timeout(120)
    assert pg.evaluate(end) > 500 and not pg.errors, pg.errors
@journey
def where_it_keeps_things_stands_there(ctx):
    kept = [{"key": "talk", "what": "Our talk", "at": "~/.openrappter/transcripts"}, {"key": "made", "what": "What I made for you", "at": "~/.openrappter/given/filled"}]
    pg = page(ctx, plan={"ok": True, "sentence": "All of it lies on this computer.", "kept": kept}); ask(pg, "Where do you keep my data?"); pg.wait_for_selector(".did .place")
    assert "~/.openrappter/given/filled" in pg.inner_text(".did") and not sent(pg, "show-kept"), "the whole place, and nothing opens by itself"
    pg.click("[aria-label='Show me: What I made for you']"); assert sent(pg, "show-kept")[0]["key"] == "made" and "path" not in sent(pg, "show-kept")[0]; shot(pg, "2g-kept"); assert not pg.errors, pg.errors
def main():
    good, only = 0, sys.argv[1:]
    todo = [f for f in J if not only or f.__name__ in only]
    with sync_playwright() as p:
        b = opened(p)
        for fn in todo:
            ctx = b.new_context(viewport={"width": 640, "height": 692}, color_scheme="dark")
            pages = []; ctx.on("page", lambda pg: pages.append(pg))
            try:
                fn(ctx); errs = [e for pg in pages for e in getattr(pg, "errors", [])]
                assert not errs, errs; good += 1; print("PASS", fn.__name__)
            except Exception as e: print("FAIL", fn.__name__, "-", str(e)[:400].replace("\n", " "))
            ctx.close()
        b.close()
    print(f"{good}/{len(todo)} journeys pass"); return 0 if good == len(todo) else 1

if __name__ == "__main__": sys.exit(main())

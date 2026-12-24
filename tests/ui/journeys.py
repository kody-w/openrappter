"""Journeys through the one window (ui/chat.html), driven headless; nothing takes the person's focus. The app's side of
the bridge is a stand-in that answers the way thread_bridge.rs does.
Run:  HOME=$PWD/target/ui-home <python with playwright> tests/ui/journeys.py     UI_SHOTS=<folder> keeps pictures."""
import json, os, pathlib, re, sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ROOT / "ui" / "chat.html").as_uri()
SHOTS = os.environ.get("UI_SHOTS")
BROWSERS = ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]

HERD = [{"key": "a" * 32, "name": "Rappter", "about": "Yours. It remembers what you tell it.", "kind": "me"},
        {"key": "b" * 32, "name": "Bronto", "about": "Home and family", "kind": "here"},
        {"key": "c" * 32, "name": "Rex", "about": "The business", "kind": "here"},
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
  if (m.t === 'hello') r = {name: 'Rappter', signed_in: f.signed_in, inbox: f.inbox};
  else if (m.t === 'past') r = {turns: f.past};
  else if (m.t === 'desk' || m.t === 'ask-raptr' || m.t === 'ask-helper') { r = (f.answers || []).shift() || f.plan; wait = f.slow || 5; }
  else if (m.t === 'inbox') r = {items: f.inbox};
  else if (m.t === 'inbox-act') f.inbox = f.inbox.filter(function (x) { return x.id !== m.item; });
  else if (m.t === 'herd') r = {ok: true, cards: f.cards, raptrs: f.herd.map(h => h.kind === 'computer' ? h : ({...h, cards: f.cards.filter(c => !c.only || c.only === h.name).map(c => ({...c, own: !!c.only}))}))};
  else if (m.t === 'herd-computers') r = {ok: true, computers: [{key: 'p1', here: false, words: 'asleep since last night'}]};
  else if (m.t === 'helpers') r = {helpers: f.old};
  else if (m.t === 'interruptions') r = {chats: f.stopped, wingman: true};
  else if (m.t === 'preview-chat') r = {key: m.key, digest: 'x', preview: 'p', count: 2, name: 'n'};
  else if (m.t === 'keep-chat' || m.t === 'open-helper') r = {key: 'd'.repeat(32), name: 'Qwertzu', provider: 'Grok', turns: [{role: 'user', content: 'hello'}, {role: 'assistant', content: 'Hi.'}]};
  else if (m.t === 'open-raptr') { var x = f.herd.filter(function (h) { return h.key === m.key; })[0]; r = {key: x.key, name: x.name, raptr: true, provider: x.kind === 'computer' ? 'another computer' : '', turns: []}; }
  else if (m.t === 'ears') r = m.on ? f.ears : {ok: true, words: f.heard};
  else if (m.t === 'speak') wait = m.words ? 400 : 5;
  if (r) setTimeout(function () { r = JSON.parse(JSON.stringify(r)); r.id = m.id; rappter.reply(r); }, wait);
}}}};"""
J = []
def journey(fn): J.append(fn); return fn
def fx(**kw):
    f = {"signed_in": True, "inbox": [], "past": [], "plan": PLAN, "herd": HERD, "cards": CARDS, "old": [], "stopped": [], "ears": {"ok": True}, "heard": "When is my dentist?"}
    f.update(kw); return f
def page(ctx, **kw):
    pg = ctx.new_page(); pg.set_default_timeout(3000); pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    pg.add_init_script(HOST % json.dumps(fx(**kw))); pg.goto(PAGE)
    if not kw.get("lost"): until(pg, "__sent.some(m => m.t === 'past')")
    pg.wait_for_timeout(30); return pg
def until(pg, js):
    """The page lets no text be run as code, so the waiting is done here."""
    for _ in range(150):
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
    assert controls(pg) <= 4, controls(pg); assert len(text.split()) <= 25, text; plain(pg)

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
def words_never_become_markup(ctx):
    pg = page(ctx, plan={"ok": True, "sentence": "<img src=x onerror=alert(1)> **<b>x</b>**\n```\n<script>1</script>\n```\nend"}); ask(pg, "x")
    assert pg.locator("#thread img, #thread b, #thread script").count() == 0 and pg.inner_text(".them pre") == "<script>1</script>"

@journey
def the_next_words_can_be_typed_while_it_thinks(ctx):
    pg = page(ctx, slow=500); ask(pg, "one", ".dots"); assert pg.inner_text("#now") == "Thinking"; shot(pg, "3-thinking")
    ask(pg, "two", ".dots"); assert len(sent(pg, "desk")) == 2
    until(pg, "!document.querySelector('.dots')"); assert pg.inner_text("#now") == "Awake"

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
def let_one_go_and_bring_it_back(ctx):
    pg = page(ctx); pg.click("#who"); pg.click("#others >> text=Rex"); until(pg, "document.getElementById('name').textContent === 'Rex'")
    pg.click("#who"); pg.click("text=Let Rex go"); pg.wait_for_selector("text=Rex is out"); pg.click("text=Bring Rex back"); until(pg, "document.getElementById('name').textContent === 'Rex'")
    assert sent(pg, "let-go")[0]["key"] == sent(pg, "come-back")[0]["key"] == "c" * 32

@journey
def hatch_a_new_one(ctx):
    pg = page(ctx); pg.click("#who"); pg.click("text=New raptr"); pg.keyboard.type("Steg"); pg.press("#others input >> nth=1", "Enter"); pg.wait_for_timeout(30)
    assert sent(pg, "hatch")[0]["name"] == "Steg"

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
def which_cards_each_raptr_has(ctx):
    only = {"file": "invoice_agent.py", "name": "Invoice", "about": "Writes a bill.", "ready": True, "shelf": None, "only": "Rex"}
    pg = page(ctx, cards=CARDS + [only]); pg.click("#cardsBtn"); pg.wait_for_selector(".card")
    assert pg.inner_text("#whose") == "What Rappter can do" and pg.locator("#tabs button").count() == 3 and pg.locator(".card:has-text('Invoice')").count() == 0
    pg.click("#tabs button:has-text('Rex')"); assert pg.inner_text("#whose") == "What Rex can do" and "Only Rex has these" in pg.inner_text("#cardGrid"); shot(pg, "10-whose"); plain(pg)
    pg.click(".card:has-text('Invoice')"); assert "invoice_agent.py. Loaded in Rex only." in pg.inner_text("#big"); shot(pg, "11-whose")
    new = page(ctx, herd=[]); new.click("#cardsBtn"); new.wait_for_selector(".card"); assert new.inner_text("#whose") == "What I can do" and new.is_hidden("#tabs")
    pg.click("text=Use it"); until(pg, "document.getElementById('name').innerText === 'Rex' && document.getElementById('handName').textContent === 'Invoice'")

@journey
def a_card_that_asks_waits_and_takes_nothing(ctx):
    pg = page(ctx); pg.focus("#box"); pg.keyboard.type("half a sen"); tell(pg, {"type": "need", "need": NEED}); pg.keyboard.type("tence")
    assert pg.input_value("#box") == "half a sentence" and pg.inner_text("#now") == "Needs you"; shot(pg, "12-asks")
    pg.click("text=Send it"); assert sent(pg, "need")[0]["need"] == "n1" and sent(pg, "need")[0]["label"] == "Send it"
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
        pg = page(ctx, inbox=[ITEM]); pg.set_viewport_size({"width": w, "height": h}); ask(pg, "x " * 300); pg.wait_for_timeout(30); shot(pg, f"16-{w}")
        assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth && document.getElementById('scroll').scrollWidth <= document.getElementById('scroll').clientWidth"), w
        pg.click("#cardsBtn"); pg.wait_for_selector(".card"); assert pg.evaluate("document.getElementById('cards').scrollWidth <= document.getElementById('cards').clientWidth"), w

def main():
    good, only = 0, sys.argv[1:]
    todo = [f for f in J if not only or f.__name__ in only]
    with sync_playwright() as p:
        exe = next((b for b in BROWSERS if os.path.exists(b)), None)
        b = p.chromium.launch(executable_path=exe, headless=True)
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

"""Grok Bot-style journeys through the one-window chat UI (ui/chat.html), driven headlessly (Edge or Chromium via
Playwright; nothing takes focus). The app's side of the bridge is a stand-in that answers like the front desk does.
Run:  HOME=$PWD/.ui-home .venv-ui/bin/python tests/ui/journeys.py [repo-root]   (exit 0 = all pass)"""
import json, os, pathlib, sys, traceback

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parents[2]).resolve()
PAGE = ROOT / "ui" / "chat.html"
EDGE = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
SHOTS = os.environ.get("UI_SHOTS")
AXE = next(pathlib.Path(sys.prefix).glob("lib/python*/site-packages/axe_playwright_python/axe.min.js"), None)

PLAN = {"ok": True, "sentence": "Here's your week. 4 things are due Tue; I moved 2 to Thu.",
        "card": {"title": "Week plan", "preview": "Mon  call landlord, pay rent\nTue  4 due\nThu  2 moved", "open": "/u/plan.md"},
        "receipt": {"id": "ab12cd34ef56", "path": "/u/.openrappter/receipts/ab12cd34ef56.json",
                    "steps": [{"what": "Sorted your to-dos by when they're due"}, {"what": "Spread them over 5 days"}],
                    "files": [{"name": "todo.md", "sha256": "9f2c1e0a77", "items": 152}]},
        "next": {"ask": "Want me to draft the landlord email tonight?", "yes": "Yes, later", "no": "No",
                 "words": "later draft an email to my landlord"}}
LATER = {"ok": True, "later": {"job": "j1"}, "sentence": "Working on it, I'll put it in your inbox."}
ITEM = {"id": "r1", "title": "Email to your landlord", "preview": "Hi Sam, rent is on its way…", "draft": "Hi Sam, rent is on its way."}

HOST = """
window.__sent = []; window.__fx = %s;
window.webkit = { messageHandlers: { rappter: { postMessage: function (s) {
  var m = JSON.parse(s); __sent.push(m); var f = __fx, r;
  if (m.t === 'hello') r = { signed_in: f.signed_in, inbox: f.inbox || [] };
  else if (m.t === 'desk') r = /^later /.test(m.words) ? f.later : f.plan;
  else if (m.t === 'inbox') r = { items: f.inbox || [] };
  else if (m.t === 'inbox-act') { f.inbox = (f.inbox || []).filter(function (x) { return x.id !== m.item; }); localStorage.inbox = JSON.stringify(f.inbox); r = { ok: true }; }
  else return;
  setTimeout(function () { r.id = m.id; window.rappter.reply(r); }, 5);
} } } };
if (localStorage.inbox) __fx.inbox = JSON.parse(localStorage.inbox);
"""

def fx(**kw):
    d = {"signed_in": True, "inbox": [], "plan": PLAN, "later": LATER}; d.update(kw); return d

def open_page(ctx, f):
    pg = ctx.new_page(); pg.add_init_script(HOST % json.dumps(f)); pg.goto(PAGE.as_uri())
    pg.wait_for_selector("#thread .bot", timeout=3000); return pg

def ask(pg, words):
    pg.fill("#words", words); pg.press("#words", "Enter"); pg.wait_for_selector("text=Here's your week", timeout=3000)

def settle(pg):
    pg.wait_for_function("document.getAnimations().length === 0")

def badge(pg): return int(pg.inner_text("#count"))

def sent(pg, t): return [m for m in pg.evaluate("__sent") if m["t"] == t]

def shot(pg, name):
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, name + ".png"))

J = []
def journey(fn): J.append(fn); return fn

@journey
def first_run_is_one_line(ctx):
    pg = open_page(ctx, fx()); t = pg.inner_text("#thread")
    assert "What should I work on? Drop a file or folder." in t, t
    assert pg.locator("#thread > *").count() == 1
    assert pg.get_attribute("#words", "placeholder") == "Drop a file, or tell me what to do…"
    assert pg.inner_text("header h1") == "🦖 OpenRappter" and pg.inner_text("#inboxBtn") == "Inbox (0) ▸"
    shot(pg, "1-first-run")

@journey
def first_screen_has_no_packs_or_settings(ctx):
    body = open_page(ctx, fx()).inner_text("body").lower()
    for w in ("pack", "settings", "lane", "room", "--"): assert w not in body, w

@journey
def signed_out_first_run_still_works_offline(ctx):
    pg = open_page(ctx, fx(signed_in=False))
    assert pg.locator(".signin").count() == 1
    assert pg.inner_text(".signin") == "Sign in to let me think with AI. Sign in Meanwhile I'll keep your notes and work on files on this computer."
    assert pg.locator(".signin button").inner_text() == "Sign in"
    low = pg.inner_text("body").lower(); assert "can't think" not in low and "pack" not in low
    pg.click(".signin button"); assert sent(pg, "signin")[0]["action"] == "creature:sign-in"
    card = {"kind": "sign-in", "line": "Type ABCD-1234 at github.com/login/device", "code": "ABCD-1234", "url": "https://github.com/login/device"}
    pg.evaluate("c => rappter.event({type:'sign-in', card:c})", card)
    pg.click(".signcard >> text=Open page"); assert sent(pg, "open")[0]["url"] == card["url"]
    pg.evaluate("c => rappter.event({type:'sign-in', card:c})", {"kind": "sign-in", "line": "Signed in.", "done": True})
    assert pg.locator(".signcard").count() == 1 and pg.inner_text(".signcard .sentence") == "Signed in." and pg.locator(".signin").count() == 0
    ask(pg, "plan my week from todo.md"); assert pg.locator(".card").count() == 1

@journey
def plan_my_week_gives_sentence_card_receipt_next(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    assert sent(pg, "desk")[0]["words"] == "plan my week from todo.md"
    assert "You:" in pg.inner_text(".me")
    card = pg.locator(".card"); assert card.locator("h2").inner_text() == "Week plan"
    assert "call landlord" in card.locator("pre").inner_text() and card.locator("button", has_text="Open").count() == 1
    how = card.locator("details.how"); assert not how.evaluate("d => d.open")
    assert how.locator("summary").inner_text() == "How I know ▾ (read 152 items)"
    assert pg.locator(".next button").all_inner_texts() == ["Yes, later", "No"]
    q = pg.locator(".bot", has_text="Want me to draft the landlord email tonight?")
    assert q.locator(".next").count() == 1, "the buttons sit inside their question's message"
    qb, nb = q.locator(".sentence").bounding_box(), q.locator(".next").bounding_box()
    assert qb["y"] + qb["height"] <= nb["y"] + 1, "question first, buttons directly under it"
    assert pg.evaluate("document.querySelector('.next').closest('.msg').previousElementSibling.querySelector('.card') !== null")
    shot(pg, "2-answer-card")

@journey
def drop_todo_md_gets_a_plan(ctx):
    pg = open_page(ctx, fx())
    pg.evaluate("""() => { const dt = new DataTransfer(); dt.items.add(new File(['- pay rent'], 'todo.md'));
      document.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true})); }""")
    pg.wait_for_selector(".card"); assert sent(pg, "desk")[0]["files"] == ["todo.md"]

@journey
def receipt_opens_to_show_what_ran(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    pg.click("details.how summary"); pg.wait_for_function("document.querySelector('details.how summary').textContent.includes('▴')")
    t = pg.inner_text("details.how")
    assert "Spread them over 5 days" in t and "todo.md (fingerprint 9f2c1e0a)" in t and "▴" in t
    pg.click("details.how button"); assert sent(pg, "open")[0]["path"].endswith("ab12cd34ef56.json")

@journey
def open_button_opens_the_result(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    pg.click(".card > button"); assert sent(pg, "open")[0]["path"] == "/u/plan.md"

@journey
def yes_later_shows_working_on_it(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    pg.click("text=Yes, later"); pg.wait_for_selector("text=Working on it, I'll put it in your inbox.")
    pg.evaluate("i => rappter.event({type:'done', item:i})", ITEM); pg.mouse.click(10, 300)
    assert badge(pg) == 1
    assert sent(pg, "desk")[-1]["words"].startswith("later ") and pg.locator(".next").count() == 0
    shot(pg, "3-background-job")

@journey
def no_dismisses_the_suggestion(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    pg.click(".next >> text=No"); assert pg.locator(".next").count() == 0 and len(sent(pg, "desk")) == 1

@journey
def finished_job_lands_in_inbox_with_badge(ctx):
    pg = open_page(ctx, fx()); pg.evaluate("i => rappter.event({type:'done', item:i})", ITEM)
    assert pg.inner_text("#inboxBtn") == "Inbox (1) ▸" and sent(pg, "badge")[-1]["n"] == 1
    assert not pg.locator("#popup").is_hidden() and "Email to your landlord" in pg.inner_text("#popup")

@journey
def approve_a_draft_in_one_click(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM])); assert pg.inner_text("#inboxBtn") == "Inbox (1) ▸"
    pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r1]"); settle(pg)
    vw, vh = pg.viewport_size["width"], pg.viewport_size["height"]
    for sel in ("#inbox", "#inbox h2", "#items li[data-id=r1] .t", "#items li[data-id=r1] .p", "text=Approve", "text=Edit", "text=Discard"):
        bb = pg.locator(sel).first.bounding_box()
        assert bb and bb["x"] >= 0 and bb["y"] >= 0 and bb["x"] + bb["width"] <= vw + 0.5 and bb["y"] + bb["height"] <= vh + 0.5, (sel, bb)
    assert pg.locator("#inbox").bounding_box()["width"] <= 360.5
    shot(pg, "4-inbox")
    pg.click("#items >> text=Approve")
    assert sent(pg, "inbox-act")[0] == {"t": "inbox-act", "item": "r1", "act": "approve", "id": sent(pg, "inbox-act")[0]["id"]}
    pg.wait_for_selector("#toast.show"); assert pg.inner_text("#toast") == "✓ Approved"
    assert pg.inner_text("#inboxBtn") == "Inbox (0) ▸"

@journey
def edit_then_approve_sends_new_words(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM])); pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r1]")
    pg.click("#items >> text=Edit"); pg.fill("#items textarea", "Hi Sam, rent is late, sorry.")
    pg.click("#items >> text=Save & approve"); pg.wait_for_selector("#toast.show")
    m = sent(pg, "inbox-act")[0]; assert m["act"] == "edit" and m["text"] == "Hi Sam, rent is late, sorry."

@journey
def discard_removes_it(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM])); pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r1]")
    pg.click("#items >> text=Discard"); pg.wait_for_selector("#toast.show")
    assert sent(pg, "inbox-act")[0]["act"] == "discard" and "Nothing waiting" in pg.inner_text("#items")

@journey
def leave_and_come_back_to_the_inbox(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM, dict(ITEM, id="r2", title="Week plan")]))
    pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r1]"); pg.click("#items li[data-id=r1] >> text=Approve")
    pg.wait_for_selector("#toast.show"); pg.reload(); pg.wait_for_selector("#thread .bot")
    assert pg.inner_text("#inboxBtn") == "Inbox (1) ▸"
    pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r2]"); assert pg.locator("#items li").count() == 1

@journey
def popups_close_on_any_click_elsewhere(ctx):
    pg = open_page(ctx, fx()); pg.evaluate("i => rappter.event({type:'done', item:i})", ITEM)
    pg.mouse.click(10, 300); assert pg.locator("#popup").is_hidden()

@journey
def after_three_dismissed_popups_queue(ctx):
    pg = open_page(ctx, fx())
    for i in range(3):
        pg.evaluate("i => rappter.event({type:'done', item:i})", dict(ITEM, id="d%d" % i)); pg.mouse.click(10, 300)
    pg.evaluate("i => rappter.event({type:'done', item:i})", dict(ITEM, id="d9"))
    assert pg.locator("#popup").is_hidden() and pg.evaluate("rappter.state().queued") == 1
    assert pg.inner_text("#inboxBtn") == "Inbox (4) ▸"

@journey
def never_takes_focus(ctx):
    pg = open_page(ctx, fx()); assert pg.evaluate("document.activeElement === document.body")
    pg.evaluate("i => rappter.event({type:'done', item:i})", ITEM)
    assert pg.evaluate("document.activeElement === document.body")

@journey
def keyboard_and_screen_reader(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM]))
    assert pg.get_attribute("#thread", "role") == "log" and pg.get_attribute("#thread", "aria-live") == "polite"
    assert pg.locator("label[for=words]").count() == 1
    pg.focus("#inboxBtn"); pg.keyboard.press("Enter"); pg.wait_for_selector("#inbox.open")
    assert pg.get_attribute("#inboxBtn", "aria-expanded") == "true"
    pg.keyboard.press("Escape"); assert pg.get_attribute("#inbox", "aria-hidden") == "true"

@journey
def dark_mode_is_readable(ctx):
    pg = ctx.new_page(); pg.emulate_media(color_scheme="dark"); pg.add_init_script(HOST % json.dumps(fx())); pg.goto(PAGE.as_uri())
    pg.wait_for_selector("#thread .bot")
    assert pg.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(28, 28, 30)"

@journey
def pack_card_shape_fills_the_same_card(ctx):
    pc = {"ok": True, "card": {"sentence": "Here's your day: 68 things, 6 overdue.", "title": "Plan for Thu 17 Dec",
          "preview": ["1. buy car insurance", "2. call electric bill"], "open": "/u/plan.md",
          "receipt": {"summary": "read 161 items from todo.md", "details": ["every item comes from a line in todo.md"]},
          "next": {"label": "Remind me tomorrow at 9", "command": "pack try daily-ops ~/todo.md"}}}
    pg = open_page(ctx, fx(plan=pc)); pg.fill("#words", "plan my day"); pg.press("#words", "Enter")
    pg.wait_for_selector(".card h2"); assert "Here's your day" in pg.inner_text(".bot >> nth=1")
    assert pg.inner_text(".card pre") == "1. buy car insurance\n2. call electric bill"
    assert pg.inner_text("details.how summary") == "How I know ▾ (read 161 items from todo.md)"
    assert "daily-ops" not in pg.inner_text("body") and "Remind me tomorrow at 9?" in pg.inner_text("body")
    pg.click("text=Yes, later"); assert sent(pg, "desk")[-1]["command"] == "pack try daily-ops ~/todo.md"

@journey
def approve_the_draft_opens_the_inbox(ctx):
    d = {"ok": True, "sentence": "I drafted a reply to Sam.", "card": {"title": "Reply draft", "preview": "Hi Sam, rent is on its way."},
         "next": {"ask": "Approve the draft?", "yes": "Open inbox", "no": "Not now", "inbox": True}}
    pg = open_page(ctx, fx(plan=d, inbox=[ITEM])); pg.fill("#words", "draft a reply to message.txt"); pg.press("#words", "Enter")
    pg.click("text=Open inbox"); pg.wait_for_selector("#inbox.open #items li[data-id=r1]")

@journey
def badge_always_matches_the_inbox(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM, dict(ITEM, id="r2")])); pg.wait_for_function("document.getElementById('count').textContent === '2'")
    assert badge(pg) == 2 and sent(pg, "badge")[-1]["n"] == 2
    pg.evaluate("i => { __fx.inbox.push(i); rappter.event({type:'done', item:i}); }", dict(ITEM, id="r3")); assert badge(pg) == 3
    pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r3]"); assert badge(pg) == pg.locator("#items li[data-id]").count()
    pg.click("#items li[data-id=r1] >> text=Approve"); pg.wait_for_selector("#toast.show")
    assert badge(pg) == pg.locator("#items li[data-id]").count() == 2

@journey
def badge_counts_even_when_hello_has_no_inbox(ctx):
    pg = ctx.new_page(); pg.add_init_script(HOST.replace("inbox: f.inbox || []", "x: 1") % json.dumps(fx(inbox=[ITEM])))
    pg.goto(PAGE.as_uri()); pg.wait_for_function("document.getElementById('count').textContent === '1'")
    assert pg.inner_text("#inboxBtn") == "Inbox (1) ▸"

def axe(pg):
    assert AXE, "axe-core not installed (pip install axe-playwright-python)"
    pg.add_script_tag(path=str(AXE))
    r = pg.evaluate("axe.run(document, {resultTypes: ['violations']})")
    return [(v["id"], v["impact"], [n["target"] for n in v["nodes"]][:3]) for v in r["violations"]]

def answered(ctx, dark=False, inbox=None):
    pg = ctx.new_page()
    if dark: pg.emulate_media(color_scheme="dark")
    pg.add_init_script(HOST % json.dumps(fx(inbox=inbox or [ITEM]))); pg.goto(PAGE.as_uri()); pg.wait_for_selector("#thread .bot")
    ask(pg, "plan my week from todo.md"); pg.click("details.how summary"); return pg

@journey
def axe_finds_nothing_in_light_mode(ctx):
    pg = answered(ctx); v = axe(pg); assert not v, v
    pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r1]"); settle(pg); v = axe(pg); assert not v, v

@journey
def dark_mode_passes_axe_and_contrast(ctx):
    pg = answered(ctx, dark=True)
    assert pg.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(28, 28, 30)"
    assert pg.evaluate("getComputedStyle(document.querySelector('.me')).color") == "rgb(11, 11, 11)"
    v = axe(pg); assert not v, v
    pg.click("#inboxBtn"); pg.wait_for_selector("#items li[data-id=r1]"); settle(pg); v = axe(pg); assert not v, v
    pg.keyboard.press("Escape"); settle(pg); shot(pg, "5-dark-mode")

@journey
def every_control_has_a_name_and_role(ctx):
    pg = answered(ctx)
    unnamed = pg.evaluate("""[...document.querySelectorAll('button, textarea, summary, [role=dialog]')].filter(e => {
        const n = (e.getAttribute('aria-label') || e.textContent || (e.labels && e.labels[0] && e.labels[0].textContent) || '').trim();
        return !n; }).map(e => e.outerHTML.slice(0, 60))""")
    assert not unnamed, unnamed
    assert pg.get_attribute("#inbox", "aria-modal") == "true" and pg.get_attribute("#popup", "role") == "status"

@journey
def keyboard_only_journey(ctx):
    pg = open_page(ctx, fx(inbox=[ITEM]))
    pg.keyboard.press("Tab"); assert pg.evaluate("document.activeElement.id") == "inboxBtn"
    pg.keyboard.press("Tab"); assert pg.evaluate("document.activeElement.id") == "words", "closed inbox is not in the tab order"
    pg.keyboard.type("plan my week from todo.md"); pg.keyboard.press("Enter"); pg.wait_for_selector(".card")
    pg.focus("details.how summary"); pg.keyboard.press("Enter"); assert pg.evaluate("document.querySelector('details.how').open")
    pg.focus(".next button.primary"); pg.keyboard.press(" "); pg.wait_for_selector("text=Working on it, I'll put it in your inbox.")
    pg.focus("#inboxBtn"); pg.keyboard.press("Enter"); pg.wait_for_selector("#items li[data-id=r1]")
    assert pg.evaluate("document.activeElement.id") == "closeInbox"
    for _ in range(6):
        pg.keyboard.press("Tab"); assert pg.evaluate("document.getElementById('inbox').contains(document.activeElement)"), "focus stays in the inbox"
    pg.keyboard.press("Escape"); assert pg.evaluate("document.activeElement.id") == "inboxBtn", "focus goes back where it was"
    pg.keyboard.press("Enter"); pg.wait_for_selector("#items li[data-id=r1]"); pg.keyboard.press("Tab")
    assert pg.evaluate("document.activeElement.textContent") == "Approve"; pg.keyboard.press("Enter"); pg.wait_for_selector("#toast.show")
    assert sent(pg, "inbox-act")[0]["act"] == "approve"

@journey
def drop_a_folder_onto_the_thread(ctx):
    pg = open_page(ctx, fx())
    pg.evaluate("""() => { const ev = new Event('dragover', {bubbles: true, cancelable: true}); document.dispatchEvent(ev); }""")
    assert pg.is_visible("#dropzone")
    pg.evaluate("""() => { const ev = new Event('drop', {bubbles: true, cancelable: true});
      ev.dataTransfer = {items: [{webkitGetAsEntry: () => ({isDirectory: true, name: 'sources'})},
                                 {webkitGetAsEntry: () => ({isDirectory: false, name: 'draft.md'})}], files: []};
      document.dispatchEvent(ev); }""")
    pg.wait_for_selector(".card"); m = sent(pg, "desk")[0]
    assert m["files"] == ["sources/", "draft.md"] and m["words"] == "look at sources/ and draft.md", m
    assert not pg.is_visible("#dropzone")

@journey
def drop_uses_the_apps_real_paths_and_typed_words(ctx):
    pg = open_page(ctx, fx()); pg.fill("#words", "fact-check this against sources")
    pg.evaluate("""() => { const ev = new Event('drop', {bubbles: true, cancelable: true});
      ev.dataTransfer = {items: [], files: [{name: 'draft.md'}], paths: ['/Users/me/draft.md', '/Users/me/sources/']}; document.dispatchEvent(ev); }""")
    pg.wait_for_selector(".card"); m = sent(pg, "desk")[0]
    assert m["files"] == ["/Users/me/draft.md", "/Users/me/sources/"] and m["words"] == "fact-check this against sources"

@journey
def working_on_it_turns_into_done_with_a_gentle_popup(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    pg.click("text=Yes, later"); pg.wait_for_selector("text=Working on it, I'll put it in your inbox.")
    assert pg.evaluate("rappter.state().working") == 1
    pg.evaluate("i => { __fx.inbox.push(i); rappter.event({type:'done', item:i}); }", dict(ITEM, job="j1"))
    line = pg.locator(".done-line"); assert "Done: Email to your landlord. It’s in your inbox." in line.inner_text()
    assert pg.locator("text=Working on it").count() == 0 and badge(pg) == 1
    assert not pg.is_hidden("#popup") and sent(pg, "notify")[-1]["text"].startswith("Done: Email to your landlord")
    assert pg.evaluate("document.activeElement === document.body"), "never takes focus"
    shot(pg, "6-done-notice")
    pg.mouse.click(10, 300); line.locator("button").click(); pg.wait_for_selector("#inbox.open #items li[data-id=r1]")

@journey
def done_notices_respect_popup_fatigue(ctx):
    pg = open_page(ctx, fx())
    for i in range(3):
        pg.evaluate("i => rappter.event({type:'done', item:i})", dict(ITEM, id="d%d" % i)); pg.mouse.click(10, 300)
    n = len(sent(pg, "notify"))
    pg.fill("#words", "later plan my week"); pg.press("#words", "Enter"); pg.wait_for_selector("text=Working on it")
    pg.evaluate("i => rappter.event({type:'done', item:i})", dict(ITEM, id="d9"))
    assert pg.is_hidden("#popup") and len(sent(pg, "notify")) == n, "4th notice is queued, not shown or sent"
    assert pg.locator(".done-line").count() == 1 and badge(pg) == 4, "the thread and badge still say it is done"
    pg.click("#inboxBtn"); pg.wait_for_selector("#inbox.open"); assert pg.evaluate("rappter.state().queued") == 0

@journey
def what_was_just_answered_is_counted_not_announced(ctx):
    pg = open_page(ctx, fx()); ask(pg, "plan my week from todo.md")
    pg.evaluate("i => rappter.event({type:'done', item:i})", dict(ITEM, title="Here is your week (5 things):"))
    assert pg.is_hidden("#popup") and not sent(pg, "notify") and badge(pg) == 1


@journey
def no_long_paths_on_screen(ctx):
    long = "/Users/me/Projects/week/work/todo.md"
    a = dict(PLAN, sentence="Here is your week from " + long + ":", card=dict(PLAN["card"], preview="read " + long))
    pg = open_page(ctx, fx(plan=a, inbox=[dict(ITEM, title="Plan saved to /Users/me/OpenRappter/plan.md")]))
    pg.fill("#words", "plan my week from " + long); pg.press("#words", "Enter"); pg.wait_for_selector(".card")
    assert sent(pg, "desk")[0]["words"] == "plan my week from " + long, "the full path still goes to the app"
    assert pg.locator(".me .chip").inner_text() == "\U0001F4C4 todo.md"
    pg.evaluate("""() => { const ev = new Event('drop', {bubbles: true, cancelable: true});
      ev.dataTransfer = {items: [], files: [], paths: ['/Users/me/Notes/sources/']}; document.dispatchEvent(ev); }""")
    pg.wait_for_selector(".me >> nth=1"); assert "\U0001F4C1 sources/" in pg.locator(".me").nth(1).inner_text()
    pg.click("details.how summary >> nth=0"); pg.click("#inboxBtn"); pg.wait_for_selector("#items li"); settle(pg)
    import re
    shown = pg.evaluate("document.body.innerText")
    assert not re.search(r"(~|/(Users|home|private|var|tmp|Volumes))/\S+/", shown), re.findall(r"\S*/\S+/\S*", shown)

@journey
def hatch_card_from_a_real_run(ctx):
    """The card a real `pack hatch` writes fills the chat card: name, kind, NOT YET lines, plan to open, one next step."""
    import subprocess, tempfile
    root = tempfile.mkdtemp(prefix="hatch-", dir=os.environ.get("HOME"))
    subprocess.run([sys.executable, str(ROOT / "packs" / "pack.py"), "hatch", "uber for lawn mowing", "--root", root],
                   check=False, capture_output=True, timeout=120)
    card = json.load(open(os.path.join(root, "packs", "company.first-run.json")))["card"]
    pg = open_page(ctx, fx(plan={"ok": True, "card": card})); pg.fill("#words", "hatch uber for lawn mowing"); pg.press("#words", "Enter")
    pg.wait_for_selector(".card h2"); assert pg.inner_text(".card h2") == "LawnMatch"
    body = pg.inner_text("body")
    assert "I turned your idea into LawnMatch, a marketplace" in body and "Show HN" not in body
    pre = pg.inner_text(".card pre"); assert "NOT YET: LawnMatch" in pre and "VERIFIED: Shortlists" in pre
    assert pg.locator(".card button", has_text="Open").count() == 1 and "How I know" in pg.inner_text("details.how summary")
    pg.click(".card > button"); assert sent(pg, "open")[0]["path"].endswith("PLAN.md")
    shot(pg, "hatch-card")

def main():
    ok = 0
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=EDGE if os.path.exists(EDGE) else None, headless=True)
        for fn in J:
            ctx = b.new_context(viewport={"width": 720, "height": 640})
            try: fn(ctx); ok += 1; print("PASS", fn.__name__)
            except Exception as e: print("FAIL", fn.__name__, "-", (str(e).splitlines() or [type(e).__name__])[0][:140])
            ctx.close()
        b.close()
    print(f"{ok}/{len(J)} journeys pass"); return 0 if ok == len(J) else 1

if __name__ == "__main__":
    sys.exit(main())

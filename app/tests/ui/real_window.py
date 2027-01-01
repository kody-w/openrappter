"""The real window with the real app behind it, on no screen: ui/chat.html in a hidden browser, examples/behind_the_page.rs
behind it and a copy's own `/chat` behind that. For trials with a real AI, by hand or by a played person.

    python real_window.py serve PROGRAM BEHIND HOME PORT     opens it; PORT is its /chat, PORT + 1 takes the lines below
    python real_window.py PORT look                          what one sees: the words, then what one can press
    python real_window.py PORT type "What is on today?"      types it, sends it and waits for the answer
    python real_window.py PORT drop FILE "What is this?"     the same with a file dropped into the window
    python real_window.py PORT press "Move them" [2]         presses what bears that name (the 2nd of them)"""
import atexit, http.server, json, os, pathlib, queue, signal, subprocess, sys, threading, time, urllib.request

BROWSERS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]   # as in journeys.py
ROOT = pathlib.Path(__file__).resolve().parents[2]
HOST = """window.__out = []; window.webkit = {messageHandlers: {rappter: {postMessage: s => { __out.push(s); }}}};"""
LATER = " window.Date = class extends Date { constructor(...a) { a.length ? super(...a) : super(Date.now()); } static now() { return performance.timeOrigin + performance.now() + %d; } };"
# What a page hides from a screen reader (the drawn dino on a button) is no part of a button's name.
NAME = """e => { const t = [...e.querySelectorAll('[aria-hidden=true]')].reduce((t, h) => h.innerText ? t.replace(h.innerText, '') : t, e.innerText || '');
    return (t.trim() || e.getAttribute('aria-label') || e.title || e.placeholder || '').trim().replace(/\\s+/g, ' '); }"""
SEEN = """() => { const on = e => e.checkVisibility({visibilityProperty: true, opacityProperty: true}) && e.getBoundingClientRect().width > 0;
  const name = NAME;
  const all = [...document.querySelectorAll('button,summary,a[href],select,input:not([type=file]),textarea')].filter(e => on(e) && !e.disabled && !e.closest('[inert]'));
  return {words: document.body.innerText.replace(/\\n{3,}/g, '\\n\\n').trim(), press: all.filter(e => !/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)).map(name).filter(Boolean),
          fields: all.filter(e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)).map(name)}; }""".replace('NAME;', NAME + ';')


def done(p):
    """It gets a moment to put its things away, and is gone afterwards in any case: the next one needs its port."""
    p.terminate()
    try: p.wait(8)
    except subprocess.TimeoutExpired: p.kill(); p.wait()


def serve(program, behind, home, port):
    from playwright.sync_api import sync_playwright
    theirs = os.path.expanduser("~/.brainstem")
    env = {k: os.environ[k] for k in ("PATH", "TMPDIR", "LANG") if k in os.environ}
    env.update(HOME=home, OPENRAPPTER_NO_SIDE_EFFECTS="1", OPENRAPPTER_LAN_ALONE="1", OPENRAPPTER_OWN_PORT=str(port), OPENRAPPTER_DAYS_FAKE=os.path.join(home, ".days.json"), OPENRAPPTER_REMINDERS_FAKE=os.path.join(home, ".reminders.json"),
               OPENRAPPTER_BRAINSTEM_DIR=os.environ.get("OPENRAPPTER_BRAINSTEM_DIR", theirs + "/src/rapp_brainstem"), OPENRAPPTER_PYTHON=os.environ.get("OPENRAPPTER_PYTHON", theirs + "/venv/bin/python"))
    os.path.exists(env["OPENRAPPTER_DAYS_FAKE"]) or open(env["OPENRAPPTER_DAYS_FAKE"], "w").write("[]")
    # A trial may let the copy live some seconds later (LATER), with a library that moves its clock (LATER_LIB); the page's clock goes along.
    later = int(os.environ.get("LATER") or 0)
    if later: env.update(DYLD_INSERT_LIBRARIES=os.environ["LATER_LIB"], LATER_BY=str(later))
    mind = subprocess.Popen([program, "--mind-serve", "--port", str(port)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    atexit.register(mind.kill); signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    for _ in range(80):
        try: urllib.request.urlopen("http://127.0.0.1:%d/health" % port, timeout=5).read(); break
        except OSError: time.sleep(0.5)
    back = subprocess.Popen([behind], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8", bufsize=1)
    lines, asked, did = queue.Queue(), queue.Queue(), []
    threading.Thread(target=lambda: [lines.put(l) for l in back.stdout], daemon=True).start()

    class Door(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            m, answer = json.loads(self.rfile.read(int(self.headers["Content-Length"]))), queue.Queue()
            asked.put((m, answer)); r = json.dumps(answer.get()).encode()
            self.send_response(200); self.end_headers(); self.wfile.write(r)
        def log_message(self, *_): pass
    door = http.server.ThreadingHTTPServer(("127.0.0.1", port + 1), Door)
    threading.Thread(target=door.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=next((b for b in BROWSERS if os.path.exists(b)), None), headless=True); pg = browser.new_page(viewport={"width": 440, "height": 760}); pg.set_default_timeout(4000)
        pg.add_init_script(HOST + (LATER % (later * 1000) if later else "")); pg.goto((ROOT / "ui" / "chat.html").as_uri())

        def turn(ms=60):
            """One look at both sides: what the page says goes back, what comes back goes into the page."""
            for s in pg.evaluate("__out.splice(0)"): back.stdin.write(s + "\n")
            while not lines.empty():
                kind, rest = lines.get().rstrip("\n").split(" ", 1)
                if kind == "DID": did.append(rest); continue
                for call in ("reply", "event"):
                    cut = "rappter.%s(" % call
                    if cut in rest: pg.evaluate("([c, v]) => rappter[c](v)", [call, json.loads(rest.split(cut, 1)[1].rstrip().rstrip(";").removesuffix(")"))]); break
            pg.wait_for_timeout(ms)

        def settle(most):
            """Until the page has said the same for a while and nobody types or works."""
            end, same, last = time.time() + most, time.time(), None
            while time.time() < end:
                turn(120); now = pg.evaluate("document.body.innerText + !!document.querySelector('[aria-busy=true]')")
                if now != last: last, same = now, time.time()
                if time.time() - same > (2.5 if now.endswith("false") else 30): return

        def look():
            v = pg.evaluate(SEEN); out = v["words"][-6000:] + "\n\nYou can press: " + " | ".join(v["press"]) + "\nYou can type into: " + " | ".join(v["fields"])
            for s in did: out += "\n(Outside the window: %s)" % s[:300]
            did.clear(); return out

        def do(m):
            what = m["do"]
            if what == "look": settle(8)
            elif what in ("type", "drop"):
                if what == "drop":
                    at = pathlib.Path(home, m["file"]) if not os.path.isabs(m["file"]) else pathlib.Path(m["file"])
                    if not at.is_file(): return "There is no file called %s." % m["file"]
                    # As from the Finder: the words that stand in the box go along with it.
                    pg.fill("#box", m.get("words") or "")
                    pg.evaluate("""at => { const d = new DataTransfer(); d.setData('text/uri-list', at);
                        for (const t of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(t, {dataTransfer: d, bubbles: true, cancelable: true})); }""", at.resolve().as_uri())
                elif m.get("words"): pg.fill("#box", m["words"]); pg.press("#box", "Enter")
                settle(240)
            elif what == "press":
                hits = [b for b in pg.query_selector_all("button,summary,a[href]") if b.is_visible() and b.evaluate(NAME).lower() == m["name"].replace("\U0001F996", "").replace("\U0001F995", "").strip().lower()]
                if not hits: return "There is nothing here called \"%s\".\n\n%s" % (m["name"], look())
                hits[min(int(m.get("nth") or len(hits)), len(hits)) - 1].click(); settle(120)
            elif what == "picture": pg.screenshot(path=m["to"])
            return look()

        settle(15); print("open", flush=True)
        try:
            while mind.poll() is None and back.poll() is None:
                try: m, answer = asked.get_nowait()
                except queue.Empty: turn(150); continue
                if m["do"] == "close": answer.put({"text": "closed"}); time.sleep(0.2); break
                try: answer.put({"text": do(m)})
                except Exception as e: answer.put({"text": "That did not work: %s" % str(e).splitlines()[0]})
        finally:
            back.kill(); done(mind); browser.close()


def ask(port, **m):
    r = urllib.request.Request("http://127.0.0.1:%d/" % (port + 1), json.dumps(m).encode())
    try: return json.load(urllib.request.urlopen(r, timeout=420))["text"]
    except OSError as e: sys.exit("The window is not open (%s)." % e)


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) == 5 and a[0] == "serve": serve(a[1], a[2], a[3], int(a[4]))
    elif len(a) >= 2 and a[0].isdigit():
        port, what, rest = int(a[0]), a[1], a[2:]
        if what == "type": print(ask(port, do="type", words=" ".join(rest)))
        elif what == "drop": print(ask(port, do="drop", file=rest[0], words=" ".join(rest[1:])))
        elif what == "press": print(ask(port, do="press", name=rest[0], nth=rest[1] if len(rest) > 1 else None))
        elif what == "picture": print(ask(port, do="picture", to=os.path.abspath(rest[0])))
        elif what in ("look", "close"): print(ask(port, do=what))
        else: sys.exit(__doc__)
    else: sys.exit(__doc__)

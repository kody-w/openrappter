#!/usr/bin/env bash
# Proof for the chat window (ui/chat.html) in the real WKWebView: the page loads, a typed request reaches the front
# desk and its answer comes back into the thread. A loopback fixture answers the new helper only.
set -u
cd "$(dirname "$0")/.."
BIN=${BIN:-${CARGO_TARGET_DIR:-target}/release/openrappter}
[ -x "$BIN" ] || { echo "NO: no app binary at $BIN (build it, or set BIN)"; exit 1; }
OUT=$(mktemp -d "${OUT:-${TMPDIR:-/tmp}}/openrappter-chat-proof.XXXXXX") || exit 1
echo "Proof: $OUT"
mkdir -p "$OUT/home/.openrappter/onboarding"
H="$OUT/home"; printf 'opened\n' > "$H/.openrappter/opened"; echo 1 > "$H/.openrappter/onboarding/welcomed"
mkdir -p "$H/.openrappter/mind/kernel/agents" "$H/.openrappter/mind/agents"
printf 'x = {"name": "TideTimes", "description": "When the tide is in."}\n' > "$H/.openrappter/mind/agents/tide_times_agent.py"
# The page reports its own thread text through {t:"notify"}, which OPENRAPPTER_NO_UI prints instead of posting.
JS='(function(){function rep(x){window.__TAURI_INTERNALS__.invoke("chat_request",{raw:JSON.stringify({t:"notify",text:x.slice(0,190)})})}
function flat(id){return document.getElementById(id).innerText.replace(/\s+/g," ")}
function when(ok,go){var n=0,h=setInterval(function(){if(ok()||++n>24){clearInterval(h);go()}},200)}
try{var t=document.getElementById("box");function put(w){t.value=w;t.dispatchEvent(new Event("input"));t.form.requestSubmit()}
when(function(){return !document.getElementById("hello").hidden},function(){rep("FIRST "+flat("name")+" | "+flat("hello"));put("what is ready");
when(function(){return /answers the box/.test(flat("thread"))},function(){rep("THREAD "+flat("thread").slice(-170));document.getElementById("who").click();
when(function(){return /New raptr/.test(flat("others"))},function(){rep("WHO "+flat("others"));document.getElementById("cardsBtn").click();
when(function(){return document.querySelector(".card")},function(){rep("CARDS "+document.querySelectorAll(".card").length);document.getElementById("cardsBtn").click();put("draw it");
when(function(){var f=document.querySelector(".drawn iframe");return f&&f.style.height},function(){var f=document.querySelector(".drawn iframe");rep("DREW "+(f?f.style.height+" wide "+(f.clientWidth>300):"nothing")+" | "+flat("thread").slice(-60))})})})})})}catch(e){rep("ERR "+e)}})()'
# Seen only when asked for (SHOW=1): else the page runs in its window while that stays away.
if [ -n "${SHOW:-}" ]; then export OPENRAPPTER_CHAT=1; else export OPENRAPPTER_UNSEEN=1; fi
HOME="$H" OPENRAPPTER_NO_UI=1 OPENRAPPTER_CHAT_DO="$JS" \
  python3 - "$BIN" > "$OUT/app.log" 2>&1 <<'PY'
import http.server, json, os, subprocess, sys, threading
class Fixture(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if data.get("method") == "chat.messages":
            self.send_response(200)
            self.end_headers()
            return self.wfile.write(b'{"jsonrpc":"2.0","id":1,"result":[{"role":"user","content":"yesterday"},{"role":"assistant","content":"Kept from before"}]}')
        if self.path == "/chat" and data.get("message") == "what is ready" and data.get("session_id") == "openrappter-app":
            self.send_response(200)
            self.end_headers()
            return self.wfile.write(b'{"response":"The mind answers the box","session_id":"openrappter-app"}')
        if self.path == "/chat" and data.get("message") == "draw it":
            self.send_response(200)
            self.end_headers()
            page = "<!doctype html><title>B</title><body><div id=b></div><script>document.getElementById('b').style.height='111px';top.location='https://x.example/'</script></body>"
            return self.wfile.write(json.dumps({"response": "Two bars.\n|||UI|||" + page, "session_id": "openrappter-app"}).encode())
        if self.path != "/chat" or data.get("message") != "Synthetic question" or not data.get("session_id"):
            return self.send_error(400)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"response":"Synthetic answer","session_id":"atlas-fixture"}')
with http.server.HTTPServer(("127.0.0.1", 0), Fixture) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    os.environ["OPENRAPPTER_MIND"] = os.environ["OPENRAPPTER_BRAINSTEM_URL"] = f"http://127.0.0.1:{server.server_port}"
    with subprocess.Popen([sys.argv[1]]) as app:
        try:
            app.wait(timeout=28)
        except subprocess.TimeoutExpired:
            app.terminate()
            app.wait(timeout=5)
PY
fail=0; check() { local label=$1; shift; if "$@"; then echo "ok: $label"; else echo "NO: $label"; fail=1; fi; }
check "the first sight is one calm line" grep -q 'FIRST Rappter | .*What should I work on' "$OUT/app.log"
check "the box asks the mind when no helper fits" grep -q 'THREAD .*The mind answers the box' "$OUT/app.log"
check "the short list answers" grep -q 'WHO .*New raptr' "$OUT/app.log"
check "the binder answers" grep -Eq 'CARDS [1-9]' "$OUT/app.log"
check "a page it drew stands in the talk, ran, and led nowhere" grep -q "DREW 1[0-9][0-9]px wide true | .*Two bars" "$OUT/app.log"
check "nothing went wrong in the page" bash -c "! grep -q 'ERR ' '$OUT/app.log'"
grep 'FIRST \|THREAD \|WHO \|CARDS \|DREW \|ERR ' "$OUT/app.log" | sed 's/^/  /'
exit $fail

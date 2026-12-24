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
# The page reports its own thread text through {t:"notify"}, which OPENRAPPTER_NO_UI prints instead of posting.
JS='(function(){function rep(x){window.__TAURI_INTERNALS__.invoke("chat_request",{raw:JSON.stringify({t:"notify",text:x.slice(0,190)})})}
try{setTimeout(function(){rep("PAST "+[].map.call(document.querySelectorAll(".past"),function(n){return n.innerText}).join("|"))},3000);document.getElementById("who").click();var t=document.querySelector("textarea");t.value="what is ready";t.form.requestSubmit();
setTimeout(function(){document.getElementById("who").click()},3500);
setTimeout(function(){rep("CHOICES "+document.getElementById("providers").textContent);rep("THREAD "+document.getElementById("thread").innerText.replace(/\s+/g," ").slice(-170));
document.getElementById("helperName").value="Atlas";document.getElementById("createHelper").requestSubmit()},5000);
setTimeout(function(){rep("HELPER "+document.getElementById("thread").innerText);t.value="Synthetic question";t.form.requestSubmit()},6500);
setTimeout(function(){rep("ANSWER "+document.getElementById("thread").innerText.replace(/\s+/g," "))},8500)}catch(e){rep("ERR "+e)}})()'
HOME="$H" OPENRAPPTER_NO_UI=1 OPENRAPPTER_CHAT=1 OPENRAPPTER_CHAT_DO="$JS" \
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
            app.wait(timeout=16)
        except subprocess.TimeoutExpired:
            app.terminate()
            app.wait(timeout=5)
PY
fail=0; check() { local label=$1; shift; if "$@"; then echo "ok: $label"; else echo "NO: $label"; fail=1; fi; }
check "the chat window opened" grep -q 'the chat window opened' "$H/.openrappter/logs/openrappter.log"
check "the page ran in the window" grep -q 'THREAD ' "$OUT/app.log"
check "assistant discovery answered" grep -Eq 'CHOICES (Who should|No other)' "$OUT/app.log"
check "a named Brainstem conversation opened" grep -q 'HELPER Atlas' "$OUT/app.log"
check "the helper answered" grep -q 'ANSWER .*Synthetic answer' "$OUT/app.log"
check "the conversation persisted" python3 - "$H/.openrappter/chats/helpers" <<'PY'
import json, pathlib, sys
path, = pathlib.Path(sys.argv[1]).glob("*.json")
chat = json.loads(path.read_text())
assert chat["session_id"] == "atlas-fixture"
assert [t["content"] for t in chat["turns"]] == ["Synthetic question", "Synthetic answer"]
PY
check "what was said before is shown" grep -q 'PAST yesterday|Kept from before' "$OUT/app.log"
check "the box asks the mind when no helper fits" grep -q 'THREAD .*The mind answers the box' "$OUT/app.log"
if grep -q 'THREAD .*On it' "$OUT/app.log"; then fail=1; fi
grep 'THREAD \|ERR ' "$OUT/app.log" | sed 's/^/  /'
exit $fail

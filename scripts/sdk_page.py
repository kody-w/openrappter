"""Build a page that runs the official MCP Apps client (@modelcontextprotocol/ext-apps, pinned in
tests/fixtures/mcp-apps) inside the card, and drives it against the card's shell as its host.

    sdk_page.py <out.html>

The library is inlined unchanged except its last line: `export{a as App,...}` becomes `window.__extapps={App:a,...}`,
so a plain inline script can reach it (the card runs no outside script). Checked against its pinned fingerprint first.
"""
import hashlib
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "mcp-apps"
PIN = "d24b6ae50dbc989539db8287e217f41f0833f2b0a81ac4c6dbde444715ef5cd0"

lib = (HERE / "app-with-deps.js").read_bytes()
assert hashlib.sha256(lib).hexdigest() == PIN, "the vendored MCP Apps client is not the pinned one"
lib = lib.decode("utf-8")
m = re.search(r"export\s*\{([^}]*)\};?\s*$", lib)
assert m, "no export list at the end of the library"
pairs = [p.strip().split(" as ") for p in m.group(1).split(",") if p.strip()]
lib = lib[: m.start()] + "window.__extapps={" + ",".join(f"{(p[1] if len(p) > 1 else p[0])}:{p[0]}" for p in pairs) + "};"
lib = lib.replace("</script", "<\\/script")

TEST = r"""
const { App } = window.__extapps;
const R = {}, ul = document.getElementById('r');
function line(k, ok, t) { R[k] = { ok: !!ok, t: String(t) }; const li = document.createElement('li'); li.className = ok ? 'ok' : 'no'; li.textContent = (ok ? '\u2713 ' : '\u2717 ') + k + ': ' + t; ul.appendChild(li); }
async function run() {
  const app = new App({ name: 'official-sdk-proof', version: '1.0.0' });
  let result = null; app.ontoolresult = (p) => { result = p; };
  try { await app.connect(); line('official App connects (ui/initialize)', true, 'ok'); }
  catch (e) { line('official App connects (ui/initialize)', false, e.message); }
  const hv = app.getHostVersion(); line('host version', hv && hv.name === 'OpenRappter', hv ? hv.name + ' ' + hv.version : 'none');
  const ctx = app.getHostContext(); line('host context', ctx && ctx.displayMode === 'inline', ctx ? ctx.theme + ', ' + ctx.displayMode : 'none');
  await new Promise((r) => setTimeout(r, 400));
  line('tool result delivered', !!result, result ? JSON.stringify(result).slice(0, 60) : 'none');
  try { const t = await app.callServerTool({ name: 'Echo', arguments: { n: 7 } }); line('callServerTool through /chat', !t.isError && /Echo heard/.test(t.content[0].text), t.content[0].text); }
  catch (e) { line('callServerTool through /chat', false, e.message); }
  try { const d = await app.requestDisplayMode({ mode: 'fullscreen' }); line('requestDisplayMode stays inline', d.mode === 'inline', d.mode); }
  catch (e) { line('requestDisplayMode stays inline', false, e.message); }
  try { await app.updateModelContext({ content: [{ type: 'text', text: 'seen' }] }); line('updateModelContext', true, 'ok'); }
  catch (e) { line('updateModelContext', false, e.message); }
  try { await app.readServerResource({ uri: 'ui://elsewhere/secret' }); line('readServerResource refused', false, 'it answered'); }
  catch (e) { line('readServerResource refused', true, e.message.slice(0, 40)); }
  await app.callServerTool({ name: 'Report', arguments: { sdk: R } });
  try { await app.sendMessage({ role: 'user', content: [{ type: 'text', text: 'SDK ASKED: hello from the official client' }] }); } catch (e) {}
}
run();
"""

page = f"""<!doctype html><html><head><meta charset="utf-8"><title>Official MCP Apps client</title>
<style>:root{{color-scheme:light dark}}body{{font:13px -apple-system,sans-serif;margin:10px}}li{{margin:2px 0}}.ok{{color:#2a9d4b}}.no{{color:#d33}}</style>
</head><body><h3>The official MCP Apps client, in the card</h3><ul id="r"></ul>
<script type="module">{lib}</script>
<script type="module">{TEST}</script>
</body></html>"""
Path(sys.argv[1]).write_text(page, encoding="utf-8")
print(f"{sys.argv[1]}: {len(page.encode())} bytes")

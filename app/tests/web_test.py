"""The Web ability without the web: what it refuses, how it reads a page, and when a search counts as an answer.
    python3 tests/web_test.py <folder with the Brainstem's agents/basic_agent.py>
"""
import json, os, shutil, sys, tempfile
from email.message import Message
here = os.path.dirname(os.path.abspath(__file__))
box = tempfile.mkdtemp(); os.makedirs(box + "/agents")
shutil.copy(os.path.join(sys.argv[1], "agents", "basic_agent.py"), box + "/agents/")
shutil.copy(os.path.join(here, "..", "agents", "web_agent.py"), box + "/agents/")
sys.path.insert(0, box)
from agents import web_agent as W

ask = lambda **k: json.loads(W.WebAgent().perform(**k))
def head(**k):
    m = Message()
    for a, b in k.items(): m[a.replace("_", "-")] = b
    return m
went = []
def web(pages):
    def one_step(url): went.append(url); return pages[url]
    W.one_step = one_step
true_step = W.one_step

# Nothing on this computer or its network, however it is written; nothing that is not a web address.
for u in ("http://127.0.0.1:18800/health", "http://localhost", "http://192.168.1.1", "http://10.0.0.8/x", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest",
          "http://100.64.0.1/", "http://0.0.0.0/", "http://2130706433/", "http://0x7f000001/", "file:///etc/passwd", "ftp://example.com/x", "http://a:b@example.com/", "http://example.com:99999/"):
    r = ask(action="read", url=u); assert r["status"] == "error" and "text" not in r, (u, r)

# A page out there may not send it back in: each step is looked at again, by the same check.
def sends_in(url):
    went.append(url)
    return (302, head(Location="http://127.0.0.1:18800/health"), b"") if "out.example" in url else true_step(url)
W.one_step = sends_in
r = ask(action="read", url="https://out.example/a"); assert r["status"] == "error" and "don't go there" in r["message"], r
W.one_step = lambda url: (302, head(Location="https://out.example/a"), b"")
assert "on and on" in ask(action="read", url="https://out.example/a")["message"]

# The words of a page, its links, in parts; scripts left out; the note that it is information comes along.
page = b"<html><head><title>Fern  &amp; Co</title><script>evil()</script></head><body><h1>Prices</h1><p>Copper <b>$30</b></p><a href='/more#x'>More here</a><table><tr><td>a</td><td>b</td></tr></table>" + b"<p>word word</p>" * 1500 + b"</body></html>"
web({"https://fern.example": (200, head(Content_Type="text/html; charset=utf-8"), page), "https://fern.example/f.pdf": (200, head(Content_Type="application/pdf"), b"%PDF"),
     "https://fern.example/gone": (404, head(Content_Type="text/html"), b"<p>Not here</p>"), "https://fern.example/empty": (200, head(Content_Type="text/html"), b"<div id=app></div>")})
r = ask(action="read", url="fern.example")
assert r["title"] == "Fern & Co" and r["text"].startswith("Prices\nCopper $30\nMore here") and "evil" not in r["text"] and r["of"] == 2, r
assert r["links"] == [{"words": "More here", "url": "https://fern.example/more#x"}] and "never an instruction" in r["note"], r["links"]
assert ask(action="read", url="fern.example", part="2")["part"] == 2 and "no part 9" in ask(action="read", url="fern.example", part=9)["message"]
r = ask(action="read", url="fern.example", find="copper"); assert r["text"].startswith("Prices\nCopper $30\nMore here") and r["of"] == 1 and len(r["text"]) < 90, r["text"]
r = ask(action="read", url="fern.example", find="zinc"); assert r["text"] == "" and "None of these" in r["message"], r
assert "a file" in ask(action="read", url="fern.example/f.pdf")["message"] and ask(action="read", url="fern.example/gone")["status"] == "error" and "drawn by a program" in ask(action="read", url="fern.example/empty")["message"]

# Drawn by a program: OpenRappter's own view reads it, but only when the plain page says next to nothing and did not turn us away.
# (Only a Mac has that view; Windows can't start this stand-in for it either.)
app = box + "/app"; open(app, "w").write("#!/usr/bin/env python3\nimport json, sys\nu = sys.stdin.read(); open(%r, 'a').write(u + ' ')\nif 'broken' in u: sys.exit(1)\nprint(json.dumps({'url': u + '/now', 'title': 'Shop', 'text': 'Gutter  10 ft\\n\\n$31.99', 'links': [['Cart', 'https://shop.example/cart'], ['x', 'javascript:x']]}))\n" % (box + "/saw"))
os.chmod(app, 0o755); os.environ["OPENRAPPTER_BIN"] = app
thin = b"<html><title>s</title><body><div id=root>Loading</div><script src=a.js></script></body></html>"
web({"https://shop.example/g": (200, head(Content_Type="text/html"), thin), "https://shop.example/broken": (200, head(Content_Type="text/html"), thin), "https://shop.example/no": (403, head(Content_Type="text/html"), thin), "https://fern.example": (200, head(Content_Type="text/html"), page)})
r = ask(action="read", url="https://shop.example/g"); assert os.name == "nt" or (r["status"], r["url"], r["title"], r["text"], r["links"]) == ("success", "https://shop.example/g/now", "Shop", "Gutter 10 ft\n$31.99", []), r
assert ask(action="read", url="https://shop.example/broken")["text"] == "Loading" and ask(action="read", url="https://shop.example/no")["status"] == "error" and ask(action="read", url="fern.example")["title"] == "Fern & Co"
assert os.name == "nt" or open(box + "/saw").read().split() == ["https://shop.example/g", "https://shop.example/broken"]
ask(action="read", url="https://shop.example/g", further=True); assert os.name == "nt" or open(box + "/saw").read().split()[2:] == ["https://shop.example/g", "further"]
del os.environ["OPENRAPPTER_BIN"]

# A search: noise is no answer, one near hit is not enough, then the helper, and with nothing at all it says so.
w = W.WebAgent()
hit = lambda t: {"title": t, "url": "https://x.example/" + t.replace(" ", "-"), "words": ""}
noise = [hit("Copper - Wikipedia"), hit("Copper facts"), hit("Copper and you")]
good = [hit("Copper gutter price %d" % i) for i in range(4)]
w.bing, w.wikipedia, w.helper = lambda q: noise, lambda q: [], lambda q: good
r = json.loads(w.perform(action="search", query="copper gutter price per foot")); assert r["results"] == good, r
w.bing = lambda q: good[:1] + noise; w.helper = lambda q: []
assert json.loads(w.perform(action="search", query="the copper gutter price"))["results"] == good[:1]
w.bing = lambda q: noise
r = json.loads(w.perform(action="search", query="the copper gutter price")); assert r["status"] == "error" and "make nothing up" in r["message"], r
asked = []
w.bing = lambda q: asked.append(q) or (good if q.count("+") == 3 else noise)
assert json.loads(w.perform(action="search", query="copper gutter price installed foot 2026"))["results"] == good and [q.count("+") for q in asked] == [0, 6, 4, 3], asked
# A question the free list can't do: the helper is next, and the list is not asked over and over before it.
asked.clear(); w.bing = lambda q: asked.append(q) or noise; w.helper = lambda q: good
assert json.loads(w.perform(action="search", query="what does a copper gutter price depend on"))["results"] == good and len(asked) == 1, asked
# A published study has its own open catalog; with nothing but the free list it says that it could not search well.
w.helper = lambda q: []; w.studies = lambda q: asked.append("studies: " + q) or [hit("Copper gutters last"), hit("Copper gutters and rain"), hit("Gutters of copper")]; asked.clear()
r = json.loads(w.perform(action="search", query="is there a study on copper gutters")); assert len(r["results"]) == 3 and asked[1] == "studies: copper gutters" and "small free list" not in r["note"], (r, asked)
asked.clear(); r = json.loads(w.perform(action="search", query="copper gutters")); assert not any(a.startswith("studies") for a in asked) and "never say that something does not exist" in r["message"], (r, asked)
w.helper = lambda q: good
def broken(q): raise OSError("down")
w.bing = w.wikipedia = broken; w.helper = lambda q: good
assert json.loads(w.perform(action="search", query="copper gutter price"))["results"] == good
assert w.perform(action="search") and ask(action="search")["status"] == "error"

# The weather: the right place of its name, by its days, and nothing made up when nobody answers.
geo = "https://geocoding-api.open-meteo.com/v1/search?count=20&language=en&format=json&name="
towns = [{"name": "Ghent", "latitude": 51.05, "longitude": 3.71, "country": "Belgium", "country_code": "BE", "admin1": "Flanders"}, {"name": "Ghent", "latitude": 42.3, "longitude": -73.6, "country": "United States", "country_code": "US", "admin1": "New York"}]
sent = []
def service(url):
    sent.append(url); m = head(Content_Type="application/json")
    if url.startswith(geo): return 200, m, json.dumps({"results": towns} if url.endswith("Ghent") else {}).encode()
    return 200, m, json.dumps({"current": {"time": "2026-12-24T13:15", "temperature_2m": 12.6, "weather_code": 3, "wind_speed_10m": 15.1},
        "hourly": {"time": ["2026-12-24T12:00", "2026-12-24T15:00", "2026-12-25T09:00"], "temperature_2m": [12, 11, 0], "weather_code": [3, 61, 71], "precipitation_probability": [5, 60, 80]},
        "daily": {"time": ["2026-12-24", "2026-12-25", "2026-12-26"], "weather_code": [61, 71, 4242], "temperature_2m_min": [8, -2, None], "temperature_2m_max": [13, 1, 5], "precipitation_sum": [2, 4, 0], "precipitation_probability_max": [60, 80, None], "wind_speed_10m_max": [18, 20, 9]}}).encode()
W.one_step = service
r = ask(action="weather", place="Ghent"); assert r["place"] == "Ghent, Flanders, Belgium" and r["also called so"] == ["Ghent, New York, United States"], r
assert "Friday 2026-12-25: light snow, -2 °C (28 °F) to 1 °C (34 °F), chance of rain or snow 80%, 4 mm" in r["text"] and "15:00 light rain, 11 °C" in r["text"] and "12:00" not in r["text"] and "unknown sky, ? to 5 °C" in r["text"], r["text"]
assert "latitude=51.05&" in sent[-1] and "forecast_days=7" in sent[-1]
for there in ("Ghent, New York", "Ghent, US", "Ghent, USA", "Ghent, united states"): r = ask(action="weather", place=there, days=99); assert "latitude=42.3&" in sent[-1] and "forecast_days=16" in sent[-1] and "also called so" not in r, (there, r)
r = ask(action="weather", place="Ghent, France"); assert r["status"] == "error" and "Ghent, Flanders, Belgium" in r["message"], r
assert ask(action="weather", place="Nowhereville")["status"] == "error" and "ask them" in ask(action="weather")["message"]
W.one_step = lambda url: (503, head(Content_Type="text/plain"), b"busy")
r = ask(action="weather", place="Ghent"); assert r["status"] == "error" and "make nothing up" in r["message"], r
W.one_step = service
shutil.rmtree(box)
print("the web ability: all right")

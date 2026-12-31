// Asks a page that is read in the unseen view (native/Page.swift) for the rest of what it has to show: down to its end, and a
// press on "Show more", "Load more" or the "Next" of a list. Only that. Nothing in a form, nothing that sends, no link (those are
// handed over as links), and no other word is ever pressed. Answers "pressed" or "down", with "busy" when it says that it is still fetching, or "" when there is no more to ask for.
(function () {
  var MORE = /^(show|load|see|view|read) (\d+ |all )?more( (results|items|products|reviews|comments|posts|rows|entries|offers|prices))?$|^(more results|mehr anzeigen|mehr laden|weitere anzeigen|ver más|mostrar más|cargar más|voir plus|afficher plus|charger plus)$/i;
  var NEXT = /^(next( page)?|nächste( seite)?|siguiente|suivant)$/i, LIST = "nav, [role=navigation], [class*=pagin i], [class*=pager i], [aria-label*=paginat i]";
  function words(e) { return (e.innerText || e.getAttribute("aria-label") || "").replace(/[\s\u00a0]+/g, " ").replace(/^[\s+▼▾⌄↓]+|[\s.…›»→▼▾⌄↓+]+$/g, "").replace(/ ?\(\d+\)$/, "").trim(); }
  function mayPress(e) {
    if (e.closest("form, dialog, [role=dialog], [contenteditable]") || e.disabled || e.getAttribute("aria-disabled") === "true") return false;
    if (e.tagName === "A" && !/^#?$/.test(e.getAttribute("href") || "")) return false;
    if (e.tagName === "BUTTON" && e.getAttribute("type") === "submit") return false;
    var r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }
  var all = [].slice.call(document.querySelectorAll("button, a, [role=button]"), 0, 5000).filter(mayPress);
  var once = window.__rappterDid = window.__rappterDid || new WeakSet();
  var more = all.filter(function (e) { return MORE.test(words(e)); });
  // Several are parts of one page to open, each once. A single one is the end of a list, and is asked again.
  var press = more.length > 1 ? more.filter(function (e) { return !once.has(e); }).slice(0, 40) : more;
  if (!press.length) press = all.filter(function (e) { return NEXT.test(words(e)) && e.closest(LIST); }).slice(0, 1);
  var from = window.scrollY; window.scrollTo(0, document.documentElement.scrollHeight);
  press.forEach(function (e) { once.add(e); e.click(); });
  if (!press.length) window.dispatchEvent(new Event("scroll"));   // a page that waits for somebody to come down, when one is there already
  var did = press.length ? "pressed" : window.scrollY > from ? "down" : "";
  // Whether it says itself that it is still fetching.
  var busy = document.querySelector("[aria-busy=true]") || /(^|\n)\s*(loading|please wait|wird geladen|cargando|chargement)( more)?\s*(\.\.\.|…)?\s*(\n|$)/i.test(document.body.innerText);
  return did + (busy ? (did ? " busy" : "busy") : "");
})()

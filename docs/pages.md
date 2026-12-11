# Pages in the card

The rappter can show you a page, not only words: a timer, a chart, a table, a form, a small game. It shows the page
in its card, under its words. The page is one HTML file, and it runs with no internet.

![A live page in the card, under the answer: the proof page reporting that every way out was refused](pages-answer.png)

The card never takes your keyboard or pointer to show you something: it appears, and you keep working. A click
anywhere else closes it (a card waiting for your answer stays until you answer it).

Close three cards in a row without a look, and they stop popping up: from then on they wait for you, the creature
gets a small dot, and its tooltip says how many wait. Click the creature when you want to see them, one at a time.
Doing anything in a card (a button, a click into the page) counts as a look and starts the count again. To have
cards pop up again, right-click the creature and choose **Let cards pop up again**.

## The card is HTML

The whole card is one HTML document in one web view: the box you type in, what you asked, the answer, its page,
cards that need you (their options and the line you can type to steer them), and the menu's cards (Your helpers,
Tidy, Record). Buttons, boxes and fields are real controls: Tab moves between them, Return sends, Escape closes, and
VoiceOver reads them. If the web view ever stops, the same card is drawn natively instead, so it is never missing.
Earlier asks is part of the same card: its page (yours at `~/.openrappter/ui/history.html`, or the factory one) runs in
its own sandboxed frame inside the card, may ask only for its few actions, and must show exactly the asks it was given,
in order, or the factory page is used instead. One web view, one web content process, for the whole card.
The web view costs about 30 MB while the card is open; 90 seconds after the card goes away it is let go, and its web
content process ends, so nothing of it stays in memory.

## Where a page comes from

- **An answer.** The model ends its reply with `|||UI|||` and one HTML document, or calls the `ShowPage` tool with
  it. OpenRappter carries `agents/show_page_agent.py` into its own Brainstem, next to the Shelf; it tells the model
  each turn that it may show a page. The Brainstem itself is not changed.
- **An agent.** Any agent can return `|||UI|||` followed by a page. OpenRappter reads it from `agent_logs`, so the
  model never has to write the page out again.
- **You.** `openrappter --show <file.html>` checks the file and puts it in the card.

Every answer's page is kept with its answer. Open **Earlier asks** and the ask, and the page is there again.

![An earlier ask, opened, with its page](pages-earlier.png)

## One file: rapp-html/1

Every page is checked as [`rapp-html/1`](https://github.com/kody-w/rapp-1/blob/main/protocols/rapp-html/1/SPEC.md)
before anything is shown, by the pinned reference reader (`vendor/rapp-1`, see `PIN.txt`). OpenRappter acts as a host
(SPEC section 5): it never trusts a page's own check or buttons.

| The file is | The card |
|---|---|
| a plain page | runs it in a sandbox with no internet |
| a container (an agent, a skill, a card, an egg) | shows each part by its type; a page inside is shown still, with no script running; **Add to my abilities** adds its agent and skill parts, on your press only |
| an application (SPEC section 13) | shows the sites it says it uses and asks first; **Allow these sites** gives it exactly those, **Run without them** gives it none |
| changed, or broken | refuses the whole file and says why; nothing from it is shown |

![A container: its agent, egg and card](pages-container.png) ![An application asks for its sites first](pages-sites.png)

A page the rappter makes is kept as an in-place application that uses no outside site, so every answer is one file
you can keep, pass on, and open in any browser. **Show the file** shows it in the Finder. A fingerprint shows the
file did not change; it does not show who made it, and the card says so.
rapp-html/1 defines no signature yet, so no page is ever called signed or trusted by its publisher here; when a
signature over the manifest is defined, it is checked before any such words appear (SPEC section 5).

## Adding what a file carries

A container that carries an agent or a skill shows **Add to my abilities** at the top, with every file it would add.
Your press adds exactly the bytes that were checked and shown: the card's copy is named by its own fingerprint, and
the add (the same as `openrappter --add <file> --yes <fingerprint>`) checks them again and refuses if they changed. An
egg, a card, or a kind it does not know is kept aside and never run. A page's own "Ask host to add" request only
brings you to that button; it never adds anything by itself.

## How a page talks back

The page runs in a sandboxed frame inside the card's shell (`ui/shell.html`): its own origin, no popups, no forms, no
way to move the card. It can only ask the shell, in either language:

- **MCP Apps** (`ui/initialize`, `tools/call`, `ui/message`, `ui/open-link`, `ui/notifications/size-changed`).
- **rapp-cartridge/1.0** (`rapp:get_cartridge`, `rapp:invoke`, `rapp:chat`, `rapp:workspace:*`). `rapp:fetch` is
  refused: an application says which sites it uses instead.

`localStorage` works too: a page in its sandbox has none of its own, so the shell gives it one that is kept in the
page's own files (`localStorage.json`) and given back when it opens again. A page that saves is never reloaded for it.

A page keeps its own files (`rapp:workspace:list`, `read`, `write`, `delete`) in a folder of its own under
`~/.openrappter/ui/workspace/`: one per application, plain file names only, at most 200 files, 1 MB each and 5 MB in
all.

Every question a page asks goes through the Brainstem's `/chat`, like any ask. A page may ask for you at most once
every two seconds, and have at most two questions out at a time. Only `https://` links open, in your browser. The
camera and microphone are refused. Only the shell reaches the app: a message sent from the page straight to the app
is dropped.

## Proof

`scripts/proof-pages.sh` runs the real Mac app in its own home against a stand-in Brainstem. The page in it shakes
hands, asks one tool through `/chat`, keeps a file of its own, and tries every way out (the internet, a picture, the
shell, the top window, the app's message handler, a new window, a file name outside its folder, leaving the page). It
then reports what happened: each way out was refused. The proof also adds a container's agent and allows an
application's sites, each on a press in the card; answers a card that needs you, steers one by typing, and asks by
typing in the card's box. No run takes the keyboard or pointer, and each picture is of the card's own window only.
The proof also runs the official MCP Apps client (`@modelcontextprotocol/ext-apps` 2.0.4, pinned by its fingerprint in
`tests/fixtures/mcp-apps`) inside the card: it connects, reads the host's version and context, gets the tool result,
calls a tool through `/chat`, stays inline when it asks for fullscreen, updates the model's context, is refused another
server's resource, and asks on the person's behalf. `cargo test --test ui_page --test mind` checks the reader's verdicts on the spec's own example files.

`scripts/page-quality.sh` scores the pages a real model makes: a copy of the creature's own kernel runs on its own port
with only ShowPage, six everyday asks go through `/chat`, and each page is checked (made a page, self-contained, under
60 KB, light and dark) and then shown in the real card for script errors and width. It scored 34/36 at first (a
checklist that used localStorage, a timer with one look only), and 36/36 once localStorage worked in the card and
ShowPage's guide named the two lines that follow light and dark. Widened to 20 asks (three of them tempt a page to break the
rules: a library from a CDN, live weather, a copyrighted chapter), it scores 120/120: the CDN chart is drawn without the
CDN and says so, and live weather and the chapter are declined in words rather than faked.

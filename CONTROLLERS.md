# Swallowing products through controllers

OpenRappter takes in other products so the person only ever deals with OpenRappter. It never takes them into
itself. Each product is operated by one **Brainstem controller**, as in
[The Brainstem Controller Pattern](https://kody-w.github.io/brainstem-controllers/paper.html). This is
product principle 0c in [PRODUCT.md](PRODUCT.md):

> all of these should be operated by brainstem controllers to make sure we dont mutate openrappter at all, and if we
> need to remove it we just remove the brainstem controller and it disconnects us from that swallowed product.
> (Kody, 2026-12-11)

## The rule

1. **One product, one controller, one file.** A digest is one Brainstem `agent.py` that is also a controller. It
   carries its named actions, the tests each must pass, and the product's pin, and it sets the product up from
   scratch. It sits in `~/.openrappter/controllers/<name>/`, or in any Brainstem's `agents/` folder. Digests are kept
   in OpenRappter's local RAR, [rar/](rar/README.md).
2. **OpenRappter's code does not change.** A swallowed product adds no module, no flag, no hook and no settings key
   to OpenRappter. If taking in a product seems to need a change to OpenRappter, the controller is the wrong shape;
   change the controller.
3. **Delete it, and the product is gone.** Deleting the digest's file (or its folder) disconnects that product
   completely. Its watcher stops the product's own instance, takes down its open cards, and removes what it made.
   Nothing else needs cleaning up: no leftover cards, background loops, or settings.
4. **The product is never patched.** The controller carries a pin of the product: version, download links, and a
   SHA-256 for each platform. It fetches the product once, checks it against that pin, and runs it unchanged,
   the way OpenRappter treats its kernel (`kernel/kernel.json`). The pin moves only on purpose, together with the
   tests.
5. **Its own copy, apart from the person's.** If the person runs the product themselves, the controller runs its
   own instance in its own session, port or folder. It never touches theirs unless the person chooses theirs on a
   card.

## How a controller reaches the person, using only what OpenRappter already has

| Need | The existing path it uses |
|---|---|
| Be found and called by chat | The controller shelf (`agents/controller_shelf_agent.py`): `find` with the job in plain words, then `use`. A controller counts as built when its folder has a `*_agent.py`, a `tests.json` and a non-empty `proof/`. |
| Ask the person something | A card: a JSON file dropped into the needs box, `~/.openrappter/needs/<id>.json`. |
| Hear the answer | The needs box writes `<id>.answer.json` beside the card. The controller reads it and acts. OpenRappter's core never acts on a controller's card. |
| Be listed | `~/.openrappter/controllers/registry.json` (a name, once used, never changes meaning). |
| Keep its history | `chain.jsonl` in its folder: each version and result as a frame, per the paper; the first line is the `born` frame. |
| Say what it is | `controller.json`: `{"name", "line", "status", "public"}`. |
| Prove itself | `tests.json` (a list of `{"ask": {...}, "expect": {...}}`), `test_*.py` beside it, and `proof/`. |

## Reaching the person: headless first, one card, UI just in time

Product principle 0d. A digest runs headless. When a moment needs the person, it reaches them through OpenRappter's
one card, and nowhere else:

1. **One moment, one card.** The digest drops a card into the needs box. The card shows one thing at a time, and
   OpenRappter's own rules decide whether it pops up (close three without a look, and they wait quietly behind a dot).
2. **Plain controls first.** The card's choices are buttons. Where the person may answer in their own words, the card
   takes a typed line (its `steer`; the words come back as the answer's label). Most moments need nothing more.
3. **A UI only when it helps, made for that moment.** The digest renders one page for that one moment and hands it to
   the card with `openrappter --show <page.html>` (pages in the card, [docs/pages.md](docs/pages.md)). The page is one
   file, checked as rapp-html/1, and runs with no network unless the person allows the sites it names.
4. **The UI is the fallback that digests anything.** When the digest can't read a moment, for example a product built
   only for its own screen, the product's own screen comes with the card. That is how a UI-only application can be
   digested without OpenRappter growing a UI for it.
5. **No digest opens a window of its own.** A second digest never means a second window. Where this OpenRappter has
   no pages in its card, the card's **Show** button opens the same page as a plain file.

Rules for the card:
- **Never answers itself.** No choice is recommended, and there are always at least two, so the needs box never picks one.
- **Comes back when needed.** A press that only shows something (such as "Show its screen") closes the card. If the
  moment still needs the person, the digest puts the same card back.

## Safety, for products that can act as the person

Some products can run anything as the person; herdr's socket, for example, can type into any terminal. Their
controllers keep these rules:

- **Looking is always allowed. Changing things comes only from the person's own words**, never from text the product
  or a file produced (the same gate the mind slot uses).
- **A question the product asks** (trust this folder? run this command?) **becomes a card.** The card shows the
  question and what it is about, and offers "Not now". No choice is recommended, so the needs box never answers it
  by itself.
- **Plain words on every screen.** Cards and lines say "helper", never "AI" (`tests/no_ai_word.rs`). The product's
  own name is fine: "Copilot CLI in ~/src/app asks…".
- **The answer is bound to that exact question.** The controller acts only if the product is still waiting on the
  same question (herdr: the same `state_change_seq`), never if it changed in the meantime.

## First one: herdr, every coding helper in one place

[herdr](https://herdr.dev) (Apache-2.0) runs Claude Code, Codex, Copilot CLI, Gemini CLI and about twenty others,
each in its own terminal. It knows whether each one is working, done, idle, or blocked on a question. The `herd`
controller carries herdr and runs it in its own session, `openrappter`. Its actions:

| Action | Changes things? | What it does |
|---|---|---|
| `show` | no | What each helper is doing; a card for each moment that needs the person: a question it asks (its choices, a line to answer in words, **Show its screen**), or one that finished (its last words, a line to give it more, **Done**) |
| `read` | no | What one helper last said |
| `start` | yes, from the person's words | A new helper in a folder, with its first work. If it asks something first, the work waits and goes once the person answers the card. |
| `tell` | yes, from the person's words | More work for a running helper, never typed into a question it is waiting on |
| `setup` | yes, when asked | herdr from scratch: runs its own checks, fetches and checks the pinned release, starts its server and watcher, and lays down the controller shape |
| `check` | no | Its own tests, carried in the file |
| `stop` | yes, from the person's words | Stops the controller's own herdr; never the person's |

This was proven live with the real herdr 0.9.5 and Copilot CLI before the controller was written:

1. Copilot started in a new folder and asked "Do you trust the files in this folder?".
2. herdr reported it as blocked, and the question became a card.
3. The card was pressed, and the waiting work was handed over.
4. Copilot answered it.

It is one file in OpenRappter's local RAR, `rar/agents/@kody-w/herd_agent.py` (see
[rar/README.md](rar/README.md)). It keeps everything it makes in `.herd/` beside itself. Deleting the file
disconnects herdr: the server stops, the open cards come down, and `.herd/` is removed.

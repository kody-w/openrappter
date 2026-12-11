# Pages in the card

The rappter can show you a page, not only words: a timer, a chart, a table, a form, a small game. It shows the page
in its card, under its words. The page is one HTML file, and it runs with no internet.

![A live page in the card, under the answer: the proof page reporting that every way out was refused](pages-answer.png)

## Where a page comes from

- **An answer.** The model ends its reply with `|||UI|||` and one HTML document, or calls the `ShowPage` tool with
  it. OpenRappter carries `agents/show_page_agent.py` into its own Brainstem, next to the Shelf; it tells the model
  each turn that it may show a page. The Brainstem itself is not changed.
- **An agent.** Any agent can return `|||UI|||` followed by a page. OpenRappter reads it from `agent_logs`, so the
  model never has to write the page out again.
- **You.** `openrappter --show <file.html>` checks the file and puts it in the card.

Every answer's page is kept with its answer. Open **Earlier asks** and the ask, and the page is there again.

## One file: rapp-html/1

Every page is checked as [`rapp-html/1`](https://github.com/kody-w/rapp-1/blob/main/protocols/rapp-html/1/SPEC.md)
before anything is shown, by the pinned reference reader (`vendor/rapp-1`, see `PIN.txt`). OpenRappter acts as a host
(SPEC section 5): it never trusts a page's own check or buttons.

| The file is | The card |
|---|---|
| a plain page | runs it in a sandbox with no internet |
| a container (an agent, a skill, a card, an egg) | shows each part by its type; a page inside is shown still, with no script running; nothing runs or installs |
| an application (SPEC section 13) | shows the sites it says it uses and asks first; **Allow these sites** gives it exactly those, **Run without them** gives it none |
| changed, or broken | refuses the whole file and says why; nothing from it is shown |

![A container: its agent, egg and card](pages-container.png) ![An application asks for its sites first](pages-sites.png)

A page the rappter makes is kept as an in-place application that uses no outside site, so every answer is one file
you can keep, pass on, and open in any browser. **Show the file** shows it in the Finder. A fingerprint shows the
file did not change; it does not show who made it, and the card says so.

## How a page talks back

The page runs in a sandboxed frame inside the card's shell (`ui/shell.html`): its own origin, no popups, no forms, no
way to move the card. It can only ask the shell, in either language:

- **MCP Apps** (`ui/initialize`, `tools/call`, `ui/message`, `ui/open-link`, `ui/notifications/size-changed`).
- **rapp-cartridge/1.0** (`rapp:get_cartridge`, `rapp:invoke`, `rapp:chat`). `rapp:fetch` is refused: an application
  says which sites it uses instead.

Every question a page asks goes through the Brainstem's `/chat`, like any ask. A page may ask for you at most once
every two seconds, and have at most two questions out at a time. Only `https://` links open, in your browser. The
camera and microphone are refused. Only the shell reaches the app: a message sent from the page straight to the app
is dropped.

## Proof

`scripts/proof-pages.sh` runs the real Mac app in its own home against a stand-in Brainstem. The page in it shakes
hands, asks one tool through `/chat`, and tries every way out (the internet, a picture, the shell, the top window, the
app's message handler, a new window, leaving the page). It then reports what happened: each way out was refused.
`cargo test --test ui_page --test mind` checks the reader's verdicts on the spec's own example files.

# Your own apps

OpenRappter's [builder](https://github.com/kody-w/openrappter/blob/main/docs/builder.md) can improve apps of yours, and an app of yours can use OpenRappter. Neither needs the other.

## The builder improves an app

```
openrappter app add <folder>    # name an app: the top folder of its git repository
openrappter app turn <name>     # one turn now
openrappter app                 # each app, its last turn and what waits
openrappter app take <name>     # put what waits into your version
openrappter app back <name>     # undo the last take
openrappter app remove <name>
openrappter builder on --apps   # turns also start by themselves
```

It works on no app you did not name, and it needs git 2.38 or newer, macOS or Linux, and `claude` or `copilot`.

### What the app says about itself

`openrappter.json` in its top folder:

```json
{
  "name": "Tip Jar",
  "for": "Splits a bill and adds the tip",
  "check": ["node", "--test"],
  "install": ["sh", "install.sh"],
  "undo": ["sh", "uninstall.sh"],
  "leaveAlone": ["data"]
}
```

Only `name` has to be there. Commands are lists of arguments; there is no shell unless you name one. The check runs in a fresh
copy of what is committed, so an app with packages installs them in its check: `["sh", "-c", "npm ci && npm test"]`.
Without `openrappter.json`, or without a check, the first turn writes only that: tests of what works today. They have to
pass twice, fail when the app's files are empty, and run a test that is added later.

### One turn

1. The builder copies the app at its current commit into its own folder. The check has to pass twice before anything changes.
2. The writer gets the app, the faults the app wrote down, why the last tries were thrown away, and a method: the hand of the
   Ouroboros deck in RAR, shortened. It makes one change with a test.
3. The change is kept only if every file that was a test is as it was, so is what those
   stand on (snapshots, examples, set-up, the scripts the check runs), the new test fails on the old app and passes on the new
   one, everything passes twice, the private text check is clean, and a second assistant that may only read has no objection.
   No answer is an objection.
4. A kept change is a commit on the branch `ouroboros`. Your files, the branch you are on and your remotes are not touched.
   Anything else is thrown away; the last 20 are kept with the reason in `<home>/build/apps/<name>/`.

By itself it takes a turn when the model is another than last time, the app wrote down a new fault, or its commit
changed. After a kept change it goes on, until a turn finds nothing worth changing, two in a row are thrown away, or
five changes wait for you. After `back` it rests until one of the three, or until you take the changes after all.

A fault it wrote down is off the list once you take the change that mends it, or when the writer finds it was mended
before. Written down again, it is new.

Two things keep an app from changing:

- **A link in it that leads out of its folder.** Through it a turn on a copy would reach your own files, so none starts and
  `openrappter app list` names the link.
- **A check that runs a file of the app itself**, such as `["python3", "app.py", "--selftest"]`: what the check runs is never
  changed, so that file stays as it is. Put the tests in files of their own. Every file named in the command, or in the npm
  scripts, the Makefile and the shell scripts it reaches, counts as run, also when the builder does not know the program,
  variable or option before it. Free to change is what a known test runner, bundler, compiler, linter, copier or coverage
  tool is given, what `grep` and its like only look at, and what a script of yours is given. Set-up that a test runner's settings name is protected too.
  - What such a script imports is protected when its folder or name says it belongs to the check (`scripts/`, `helpers/`,
    `harness.mjs`, `runner.mjs`) or it uses a test library, and the app does not import it itself. Anything else it imports
    is taken for the app: give a harness such a name, or put it under `leaveAlone`.
  - Not seen: a file whose name a program puts together while it runs, a script that is copied and then run from the copy,
    and a file given to a test runner whose name does not say it is a test. The second assistant is what is left
    for those.

### Take and back

`take` needs a working copy with nothing uncommitted, and refuses when a file git ignores lies where the change puts one of
its own; `back` refuses the same way. It merges, runs the check, then `install`. If one fails, your version
is put back as it was; when `install` had begun, `undo` runs, or without an `undo` the `install` of the version before.
`back` does the same to the last take, as long as nothing was committed since. Only you run either.

### Know this first

- The check, the new tests and `install` run as you, with no sandbox. Tokens in the environment are not passed on, but what
  is on your disk is within reach.
- The writer may run the check itself. Where you keep an assistant's sign-in in the environment (`ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `COPILOT_GITHUB_TOKEN`), that assistant has to have it, so claude and
  copilot are told to keep it from what they run, and neither gets the other's. That is their word, not a wall: a program
  that runs as you can look at other programs of yours. An assistant of your own in `builder.writer` gets these names and
  may pass them on. Sign in with the assistant's own login instead if the app's code is not to be trusted with them.
- The app's code and the faults it wrote down go to your coding assistant, and through it to that company's model.
- A second assistant is not a person. Read the branch before you take it: `git diff HEAD...ouroboros`.

## An app uses OpenRappter

Copy one file beside your app: [`sdk/openrappter.py`](https://github.com/kody-w/openrappter/blob/main/sdk/openrappter.py) (Python 3.9 or newer) or
[`sdk/openrappter.mjs`](https://github.com/kody-w/openrappter/blob/main/sdk/openrappter.mjs) (Node 18 or newer; not a page in a browser). There is nothing to install.

```python
import sys
from openrappter import ask, card, fault

words = ask("Say this in one line: " + text) or text

pick = card("Send the invoice?", ["Yes", "No"], wait=60)
if pick and not pick["standIn"]:
    yes = pick["choice"] == 1
else:  # nobody, or only an assistant, answered: ask here; where the app cannot ask, it is a no
    yes = sys.stdin.isatty() and input("Send the invoice? [y/N] ").lower() == "y"
if yes:
    send()

if total != sum(shares):
    fault("The shares do not add up to the total", detail=f"{total} {shares}")
```

```js
import { ask, card, fault } from './openrappter.mjs';

const words = await ask('Say this in one line: ' + text) ?? text;
const pick = await card('Send the invoice?', ['Yes', 'No'], { wait: 60 });
const yes = pick && !pick.standIn ? pick.choice === 1 : await askHere('Send the invoice?'); // yours; no when it cannot ask
if (yes) send();
if (total !== sum(shares)) fault('The shares do not add up to the total', { detail: `${total} ${shares}` });
```

| | Gives | Waits | Takes |
| --- | --- | --- | --- |
| `ask(text)` | the words, or nothing | `wait`, 120 seconds; 2 for `/health` | `session`: the same one continues a talk |
| `card(question, choices)` | `choice` (from 1), `label`, `by`, `standIn`, or nothing | `wait`, 300 seconds | 1 to 9 choices, `detail`, `app` |
| `fault(what)` | true when it is written down | no | `what` of 200 characters, `detail` of 2000, `app` |

`<home>` below is OpenRappter's folder: `OPENRAPPTER_HOME`, or `~/.openrappter` when that is not set. Cards go to
`OPENRAPPTER_NEEDS_DIR`, or `<home>/needs`.

**ask**

- It asks the address in `OPENRAPPTER_MIND` when that is set, else the port in `<home>/mind/port`, else 127.0.0.1:7071, and
  only on this machine. The text goes only to a program whose `/health` looks like OpenRappter's or its brainstem's. That
  keeps it from a stranger on the same port by mistake, not from a program that imitates one.
- **The text may go on to an online model**: whichever the owner set in OpenRappter. Tell your users so.
- The words are a model's: any length, perhaps markdown, perhaps a refusal. The desktop app may add a note for people at the
  end ("GPT-4o wrote this one..."). It is part of the words and comes with no mark of its own, so the SDK leaves it in.

**card**

- It puts a [need](https://github.com/kody-w/openrappter/blob/main/docs/needs.md) in front of the owner, recommends nothing,
  and takes it back when the wait ends. If your program is killed, the card stays until its time is up.
- **It cannot tell whether anything is running that shows the card**, so then it waits the whole time. It gives nothing at
  once only when there is no `<home>`, or no 1 to 9 choices. Keep `wait` short, and then ask in the app itself; where
  you cannot, take it as a no.
- **`standIn` is true unless the answer is known to be the owner's**: for what only the owner may decide, treat that as no
  answer. OpenRappter marks a stand-in, but not the owner. So an answer without the mark counts as the owner's only when
  `by` is a way the owner answers: `app`, `gateway`, `cli`, `menubar`, `imessage` (also `<name>-imessage`), or `the person`.
  An assistant that types `openrappter needs answer` itself looks like the owner.
- Both files wait inside the call; in Python that holds up the thread it is called from.

**fault**

- It writes a file in `<home>/app-faults/<name>/`, also when OpenRappter is not running, and sends it nowhere. The builder
  gives it to its assistant as data, so leave out what is private. Write down what the app did wrong, not a user's mistake.
- The same first 200 characters are the same fault: it is counted, and the later `detail` stays. After 100 different ones
  per app it gives false.
- The name, for a card too, is `app`, else the `name` in the nearest `openrappter.json` above your program, else its
  folder's. For faults it is turned into a-z, 0-9 and dashes, 40 characters; a name with none of those gives false.

Without OpenRappter each gives nothing (`None`, `null` or false) and never raises an error, so the app goes on by itself.

There are two OpenRappters: this one with the gateway, and the desktop app from the branch `one`. The SDK stands on what both
have. `ask` and `card` work with either. **On `one` nothing reads faults yet**: they are written and lie there until a
builder like this one looks.

## What the old plugin SDK promised

It lay in `typescript/src/plugins/` from February to December 2026. Nothing but its own tests ever loaded it, and
`openrappter/plugins` could never be imported, because the package did not export it. A config with a `plugins` key still loads.

| Promised | Did it ever run? | What does it today |
| --- | --- | --- |
| Agents and tools (`registerAgent`, `registerTool`) | No, printed or kept in a list | A file in `~/.openrappter/agents/` |
| Commands (`registerCommand`) | No, printed | A skill: `SKILL.md` in `~/.openrappter/skills/` |
| Channels (`registerChannel`) | No, kept in a list | Those in `typescript/src/channels/`; a new one is a change there |
| Model providers, with sign-in (`registerProvider`) | No, printed or kept in a list | Those in `typescript/src/providers/`; `ask` uses whichever the owner set |
| Memory and storage (`registerMemoryBackend`, `registerStorageAdapter`) | No; the second existed only in the docs | The built-in memory; an app keeps its own data |
| Gateway methods and web routes (`registerGatewayMethod`, `registerHttpHandler`, `registerRoute`) | No, printed or kept in a list | Nothing; an app has a server of its own if it needs one |
| Hooks and events (`registerHook`, `emitEvent`, `registerMiddleware`) | Only inside its tests | Nothing for apps; `fault` for what went wrong |
| Settings and log (`getConfig`, `setConfig`, `getLogger`) | No, a copy in memory and the console | The app's own |
| Install, enable, disable (`PluginManager`, `~/.openrappter/plugins/`) | No command or start-up code called it | `openrappter app add` and `remove` |
| Asking the owner | Not promised | `card` |

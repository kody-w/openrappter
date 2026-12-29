# OpenRappter, for an AI that installs or uses it

OpenRappter is an assistant that lives on a person's own computers. It has agents that do things (files, git, memory, scheduled jobs, this computer's health), and it connects several computers into a *pack*. It thinks with the person's GitHub Copilot, with a model on their computer, or with one another computer of theirs lends. Its agents also work with no model at all, so you can use them whenever yours is the one that thinks.

Source: https://github.com/kody-w/openrappter (MIT)

## Is it here already?

```bash
openrappter --version
openrappter status
```

If that answers, do not install again. Go to [Use it](#use-it). To get the newest version: `openrappter update`. It tries the new one first and goes back by itself if that is worse.

## Install it

macOS, Linux, WSL:

```bash
curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --no-prompt --no-onboard
```

Windows (PowerShell):

```powershell
& ([scriptblock]::Create((irm https://kody-w.github.io/openrappter/install.ps1))) -NoPrompt -NoOnboard
```

It brings Node.js if that is missing, and makes the `openrappter` command. If the command is not found afterwards, open a new terminal.

Then hand over to the person. Say: **"Run `openrappter onboard`."** It finds something to think with, asks what it can do for them, and offers to stay on. It signs in to GitHub only if they choose that. You cannot do the sign-in for them, and you do not need it to use the tools below.

## Use it

JSON in, one line of JSON out, no model needed:

```bash
openrappter tools list --json                        # every tool, with what goes into it
openrappter tools show Memory                        # one of them
openrappter tools run ThisComputer                   # {"ok":true,"tool":"ThisComputer","result":{…}}
openrappter tools run Git '{"action":"status"}'
openrappter tools run Memory remember message="The red boat is Ana's"
openrappter tools run Memory recall query="red boat"
```

| Exit code | Meaning |
|---|---|
| 0 | Done; the answer is in `result` |
| 1 | It was tried and failed |
| 2 | Wrong call, nothing was run; `use` in the answer says what is right |
| 75 | It needs the owner's yes and there was none |

In Windows PowerShell 5.1 quotes inside JSON get lost on the way. Write `action=status` instead of JSON there, or send the JSON through stdin: `'{"action":"status"}' | openrappter tools run Git -`.

Some actions ask the owner first (`asks_owner_first` in the list). The command then waits for their answer, up to five minutes or what `--wait <seconds>` says. **Never answer such a question for them, and do not look for a way around it.** More: [docs/tools.md](https://github.com/kody-w/openrappter/blob/main/docs/tools.md).

To ask OpenRappter's own model instead: `openrappter "tidy my downloads"`.

## Several computers

```bash
openrappter pack --json                      # the computers there are, and which are online
openrappter tools run Health --on RAPPTER-2  # run a tool on another one
openrappter lan on                           # let computers at home find this one
```

To add a computer, run this on the new one. The person compares two fingerprints and says yes:

```bash
curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --join
```

## Jobs that run by themselves

```bash
openrappter tools run Cron '{"action":"add","name":"Morning look","schedule":"0 8 * * *","message":"Health look"}'
openrappter tools run Cron list
```

Jobs belong to the background service, so turn that on first: `openrappter gateway autostart on`, then `openrappter gateway start`. The first makes it come back after every restart.

`message` is what the job does. One that names an agent and its action, such as `Health look`, runs without a model. One in free words waits until a model answers.

## Give it a new ability

One file is one agent. Put it in `~/.openrappter/agents/`, with a name that ends in `_agent.py`. The next call finds it; nothing has to be built or restarted.

```python
import json
from openrappter.agents.basic_agent import BasicAgent

class CountWords(BasicAgent):
    def __init__(self):
        self.name = "CountWords"
        self.metadata = {
            "name": self.name,
            "description": "Counts the words in a text.",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string", "description": "The text"}},
                "required": ["text"],
            },
        }
        super().__init__(self.name, self.metadata)

    def perform(self, **kwargs):
        return json.dumps({"status": "success", "words": len(kwargs["text"].split())})
```

```bash
openrappter tools run CountWords text="one two three"
```

Do the work in code and leave the thinking to whoever calls it: then it also works when no model does. It needs Python 3 on the computer.

## Something is wrong

- `openrappter doctor` looks for what is missing and says what to do.
- `openrappter gateway restart` starts the background part again. The page in the browser is http://127.0.0.1:18790.
- No model, or out of credits: `openrappter local setup` puts one on this computer, and `openrappter local use RAPPTER-2` borrows one from the pack.
- **Do not delete `~/.openrappter`.** It holds the person's memory, their agents, their jobs and the identity the other computers know. `openrappter reset` deletes sign-in, settings, memory and saved chats for good. Run it only when the person asks for exactly that, and never with `--yes` on your own.

## More

[The opening](https://github.com/kody-w/openrappter/blob/main/docs/opening.md) · [Pack](https://github.com/kody-w/openrappter/blob/main/docs/pack.md) · [Connecting computers](https://github.com/kody-w/openrappter/blob/main/docs/lan.md) · [Questions to the owner](https://github.com/kody-w/openrappter/blob/main/docs/needs.md) · [A model of your own](https://github.com/kody-w/openrappter/blob/main/docs/local-model.md) · [Agents you have already](https://github.com/kody-w/openrappter/blob/main/docs/estate.md)

To change OpenRappter itself, clone the repository and read its [CLAUDE.md](https://github.com/kody-w/openrappter/blob/main/CLAUDE.md).

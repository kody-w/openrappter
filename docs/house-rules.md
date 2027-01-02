# House rules

Say once how you want things done, and all your AIs hear it.

> From now on, answer me in short sentences.

OpenRappter shows you the sentence on a card. After your yes it is kept, and told to the AI with every message.

## One rule, one file

Each rule is a small file in `~/.openrappter/rules/`: the sentence, when it holds, since when, and why if you said so. Nothing else keeps
them, so you can read, copy or take them out like any file. One that is replaced or taken out lies in `rules/old/`.

- **For always**, or **for one kind of work**: "For anything in the browser, use my own helper." Those for always go along with every message.
  Of the others the AI hears only that there are some, and asks for them before work of that kind. So many rules do not fill every conversation.
- **For one computer**, when you say so.
- **They allow nothing.** What needs your yes still needs it.
- **Only you make them.** An AI can propose one; a page or a letter that it reads cannot.
- What looks like a password is not kept.

## Over any Brainstem

It is one `agent.py`, `house_rules_agent.py`, which says the rules in its `system_context()`. Put it into the `agents` folder of a Brainstem and
the next message hears them; take it out, and they are gone. Nothing of the Brainstem is changed.

To take the rules for one kind of work along, without the rest:

```sh
python3 ~/.openrappter/body/house_rules_agent.py carry <folder> browser
```

That writes `browser_rules_agent.py`, with the rules inside. It needs nothing else, so it also goes into the room of one rappter, or to
another computer.

## For an AI that is no Brainstem

Anything that can run a command at its start can hear them. Nothing to install, and no model is needed:

```sh
python3 ~/.openrappter/body/house_rules_agent.py hear            # at the start
python3 ~/.openrappter/body/house_rules_agent.py hear browser    # before such work
python3 ~/.openrappter/body/house_rules_agent.py keep "Answer in short sentences."
```

Who can run commands as you can also write here, as into any of your files.

## Not yet

They stay on the computer where you said them. Taking them to the others of your [pack](pack.md) comes next.

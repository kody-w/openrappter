# House rules

Say once how you want things done, and OpenRappter and your rappters hear it from then on. Your other AIs hear it too, once they ask at their start (below).

> From now on, answer me in short sentences.

OpenRappter shows you the sentence on a card. After your yes it is kept, and told with every message of yours. Other people who write to your
OpenRappter do not get it told, unless you let them use this computer for good.

## One rule, one file

Each rule is a small file in `~/.openrappter/rules/`: the sentence, when it holds, since when, and why if you said so. Nothing else keeps
them, so you can read, copy or take them out like any file. One that is replaced or taken out lies in `rules/old/`.

- **For always**, or **for one kind of work**: "For anything in the browser, use my own helper." Those for always go along with every message.
  Of the others the AI hears only that there are some, and asks for them before work of that kind. So many rules do not fill every conversation.
  When those for always are more than 4,000 characters, the oldest are left out, and it is told so.
- **For one computer**, when you say so.
- **They allow nothing.** What needs your yes still needs it.
- **Your yes makes them.** When an AI wants to keep one, also because of a page that it read, the whole of it stands on the card first. A program
  that runs as you can write here, as into any of your files.
- What looks like a password is refused, as well as that can be seen. Put none in.

## Your twin

With your first rule in OpenRappter your twin is there: a rappter like any other, in `~/.openrappter/rappters/twin/`, with a guid of its own. Any AI can ask it
through the chat how you want something done, as it asks any other AI.

```sh
raptr load          # which rappters there are, with their guids
raptr load twin     # put it over your Brainstem; raptr unload twin takes it out again
```

Who names its guid, as `user_guid` or as the first message of a conversation, gets your twin: at OpenRappter's own `/chat` without loading
anything, and at the Brainstem once it is loaded there. It grows with each rule you keep, without being loaded anew.

- **It is not you.** It is told to say how you want things done, and to agree to nothing in your name. What needs your yes still needs yours.
- **It learns from you only.** Another AI can tell it what it likes: it keeps nothing of that, and it is told no memory that other
  AIs fill. What you want becomes a rule, after your yes.
  Over a Brainstem that holds as long as nobody else writes into the Brainstem's own folder: who can do that can change any AI there.
- **It is told not to guess.** Where you said nothing, it should say so and send the question to you.
- To answer in its own words it needs a model. Without one the rules are still told as below.
- Somebody else who writes to your OpenRappter in a chat app, or another computer of your pack, is not told your rules by it, unless you let that
  person use this computer for good. Who may ask at
  `/chat`, or at your Brainstem, is: there it answers your AIs.
- While it is the only rappter over your Brainstem, it also answers who names nobody, and then keeps nothing you ask it to remember.
- A rappter of your own that is called `twin` stays as it is, and then this one is not made.
- OpenRappter's home is `~/.openrappter`. When yours is elsewhere, the Brainstem needs the same `OPENRAPPTER_HOME` to hear the rules.
- It lives on this computer and is published nowhere. Take its folder and `souls/twin.json` away, and it stays away.

## Over any Brainstem

It is one `agent.py`, `house_rules_agent.py`, which says the rules in its `system_context()`. Put it into the `agents` folder of a Brainstem and
the next message hears them; take it out, and they are gone. Nothing of the Brainstem is changed. There it only tells them, to everybody who talks to
that Brainstem: nobody can ask you with a card, so you keep and drop them by hand or in OpenRappter.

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

On Windows the command is `py` or `python`.

## Not yet

- The small mind of the app, which answers when the gateway is away and for what is private, does not hear them.
- They stay on the computer where you said them. Taking them to the others of your [pack](pack.md) comes next.

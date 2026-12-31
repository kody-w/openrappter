# The stack, from OpenRappter down to one agent.py

```
  You, an app, another AI
        |  POST /chat                     the one door, the same at every level
  A raptr         one AI in one file, named by its guid; several can be there at once
        |
  OpenRappter     what loads them, so that nobody has to do it by hand, and keeps it all alive:
        |         conversations, approval cards, channels, voice, the pack
  Brainstem       the grail: the base. Never edited; what is put over it can always be taken off again
        |
  RAPP            the standard: what an agent file, a card, an identity and a message are
        |
  agent.py        one file, one ability. The same file runs in OpenRappter and in a Brainstem
```

**OpenRappter is built on the Brainstem.** It is what is loaded and unloaded over it, by the rule of
[grail-layers](https://github.com/kody-w/grail-layers): the Brainstem stays the base, everything else goes over it, and if that
breaks, the plain Brainstem is still there. The owner, 29 December 2026: "hotloaded and unloaded over a core brainstem".

```sh
raptr load              # which rappters there are, which are loaded, and their guids
raptr load maker        # over your Brainstem from the next message, beside those that are there, without a restart
raptr unload maker      # that one out again; without a name: the plain Brainstem
```

- **It only adds.** Each AI is one file of its own in the Brainstem's `agents/`, which the Brainstem reads anew for every message.
  `brainstem.py`, `soul.md` and every file that was there stay byte for byte, and nothing in the running Brainstem is changed either.
- **It is checked at once.** The Brainstem is asked what it took. If it did not take it, or an agent of its own stopped working, or it
  answers a call that is not for it, everything is put back.
- **It comes out whole**, also while the Brainstem is down.
- **Limits are not dropped.** A rappter with limits that only OpenRappter keeps (`--without`, `--ask-first`) is not loaded there, and one that
  gets such a limit while it is loaded comes out at once, also a copy that was put there by hand. A limit that was written into the
  settings by hand is seen within five minutes while the gateway runs.
- **What cannot come along is named**: skills, handoffs, built-in agents, an agent whose package is missing.

## The traits of a raptr

> Each of what is built over the brainstem should be able to be loaded over a grail brainstem by hand and it still works. And then the
> state for all of these different ais gets hotloaded over the grail by the guid in the brainstem.json chat transcript, so each call is
> designated for one hotloaded raptr rar over the brainstem.
>
> The owner, 29 December 2026

**1. It works by hand.** `zz_raptr_maker_agent.py` holds who the AI is, its guid and its agents, and needs nothing of OpenRappter. Copy it
into the `agents/` of any Brainstem and it is there from the next message; delete it and it is gone. It carries its code, never what it was told.

The same file works where no web call comes to it: in an app on a phone that runs `agent.py`s, or in a
[Brainstem in a browser tab](https://github.com/kody-w/brainstem-linux), which keeps each added agent in a box of its own. Such a host
names nobody in a call, so there each AI is **one tool** (`Maker_film_876b`), with its own agents and its memory inside: `do=enter` says who it is
and what it remembers. The room is the same folder, so it can be carried from one to the other. What differs there: its agents run inside the
host and not in a process of their own, what it saves has no step-by-step history, and a group's AIs do not hear each other. They use the
room's memory, but nothing walls them off: an agent that goes round the usual imports reaches the host's. Take the files and the folder
`rooms/` out, and the host's files are as they were; what Python had loaded is gone with the next start.

**It needs no model either.** A file is a program too, and its room is a computer of that AI. Any other AI, a script or a person calls one
agent and gets its answer, with the fingerprint of the file that gave it ([a static call](https://github.com/kody-w/many-minds)):

```bash
python3 agents/zz_raptr_maker_agent.py --call '{"agent": "Film", "parameters": {"text": "x"}}'
```

Without an agent it says who it is, what it remembers and what there is to call.

**2. Its guid calls it.** By the rule of the RAPP grail (`rapp_swarm/function_app.py`), a call names a guid as `user_guid`, as the first
message of its transcript, or as a message that is only the guid. That is the whole signal: the transcript is the Brainstem's own
`brainstem-chat-….json`, no state travels in it, and the guid says which AI and which memory are loaded for this one call.

| The call names | Who answers |
|---|---|
| the guid of a raptr that is there | that raptr, with its agents and its memory |
| nobody, in a conversation (`session_id`) whose transcript named one before | that one, also after a restart: the page sends only the newest messages |
| nobody | the only raptr there, or the plain Brainstem when there are several or none |
| another guid, or the grail's own word for nobody (`c0p110t0-…`) | the plain Brainstem |

**3. Its guid is a room.** See the next section. **4. Its code and its data are its memory**, and nobody else's.

A guid says who is meant. It is no password: whoever may talk to the Brainstem may name any guid.

**OpenRappter's own `/chat` follows the same rule** (`typescript/src/gateway/named.ts`), so it does not matter which engine is asked. Nothing
is loaded beforehand: which AIs there are is what lies in `~/.openrappter/rappters/` at that moment, and a call reads only the folder of the
one it names. Move an agent file into its `agents/`, and the next call has it; move it out, and it is gone. Both engines keep an AI's memory
in the same room, in the same shape and behind the same lock, so it knows what it was told in either. A few things differ there:

- A call that names nobody goes to OpenRappter itself, also when there is only one raptr.
- The AI's own limits, voice, senses and handoffs count, and whom it hands a question to works in a room of its own.
- Nobody has to name the guid for that: a rappter that the main chat, a job or `raptr estate ask` gives a question works in the same room.
- A group room (next section) still answers over the Brainstem only. Its guid gets that as an answer (503), and never another AI. Each of its
  members can be named.

## Every guid is a room

> Think of every guid as being a virtual room for that ai where it can have whatever it wants.
>
> The owner, 29 December 2026

The rule is older than this page: "A swarm is a directory. Changing swarm = changing which directory the brainstem is pointed at. That is
the entire concept" ([RAPP constitution, article XIV](https://github.com/kody-w/RAPP/blob/main/CONSTITUTION.md)).

- **A room is just static data** (the owner, 30 December 2026): a folder, `rooms/<guid>/` in the Brainstem's storage (`.brainstem_data/`).
  Nothing lives in it between calls, so it can be looked at, copied and kept like any folder, and however many there are, they cost only disk.
- **A call works in it and goes.** The AI's one file is only the door: the Brainstem reads it for each call, and a call that names the guid
  gets a process of its own in that folder. In there are the AI's agents and, for this call, the Brainstem's own agents too. Of two with one
  name, the AI's counts. So nobody has to work out whose work something is: whatever is saved or started there belongs to its guid.
- **It can keep what it wants there.** The folder it works in is `data/`; the Brainstem's storage helper, `BRAINSTEM_HOME` and
  `BRAINSTEM_MEMORY_PATH` point there. An agent that is given a `user_guid` gets the room's, not one that the model made up.
- **Work that goes on after the answer** is still that call's, and still in that room: threads, timers and thread pools are waited for, up to
  a quarter of an hour. A daemon thread, which does not say whether it still works, gets ten seconds. What has to run longer is started as a
  program of its own. What is still under way when the AI is taken out ends there, and a tool that never ends runs until the Brainstem stops. What an agent keeps only in memory is gone with the call; what counts is what it saved.
- Two calls in one room at once share the Brainstem's lock for each file, so its memory agents lose nothing.
- **When a room cannot open, the call says so.** The plain Brainstem does not answer in its place, because it would tell everybody what it heard. The one
  exception is a Brainstem that cannot even read the door, such as one that is out of open files: it skips a file it cannot read, and answers itself.

| What | Where |
|---|---|
| its data: what it was told and what it stored | `rooms/<guid>/data/`; what the grail's memory agents keep, by the grail's own path in there: `memory/<guid>/user_memory.json` |
| its code, looked at for every call | `~/.openrappter/rappters/<name>/agents/`; copied by hand to a computer without it: `rooms/<guid>/agents/` |
| its guid | `guid` in its home, made once |
| its history: a chain of RAPP/1 frames, one for each thing it learned or remembered | `story/` and `rappid.json` in its home |
| the bytes to every frame, so any entry can be brought back | `kept/` in its home |

- **Presence is ability; what was stored stays** ([Thought Contracts](https://kody-w.github.io/thought-contracts/paper.html)). In its
  own calls the AI is told the Brainstem's shared memory and its own, as in the RAPP grail, and it writes to its own. No other AI is shown
  its memory, and the plain Brainstem is not either.
- **The chain is its identity and its clock** ([Frame Chains](https://kody-w.github.io/frame-chains/paper.html)). Each frame names the one
  before by its hash, and a chain that does not hold is told and never mended. It holds up neither a load nor an unload.
- **Undoing is one more frame, never an edit** ([Living Holograms](https://kody-w.github.io/living-holograms/paper.html)).

```sh
raptr story maker                  # its whole history
raptr story maker --back-to 12     # its code and data as they were at entry 12; what came after stays in its history
```

Limits: a room keeps the AIs' things apart; it is no lock. An AI's code has the rights of whoever runs the Brainstem, and can write to a
place elsewhere if it names one; that is outside its room and its history. Each call to it costs the start of a Python
process and the loading of its agents: about 50 milliseconds with a few small ones. Work that is still going on while you go back in its history can save after
that, as one more entry. A file over 20 MB is named in the history but not kept, and
going back leaves it as it is. A long saved chat that is imported on a computer where it was never held has lost its first message by the
time it is sent: name the guid again. Forgetting is an entry too, so what was forgotten can still be brought back from `kept/`.
The frames are written by OpenRappter: where the file was copied by hand, each step waits in `pending/` and no chain is made there. A
newer file put in its place brings its newer agents. The same file on two computers is one guid with two rooms that do not know of each other.
One entry of the history has room for the names of about 9,000 files; with more, no further entry is written, and that is said. Folders for
caches (`__pycache__`, `node_modules`, names that begin with a dot) are not part of it.
The door knows how a Brainstem looks through its agents, from 0.6.0 to 0.6.16. If one ever does it in another way, a call that names the
guid gets no answer at all, the log says why, and `raptr load` puts everything back. That is also so for a call that names nobody, when the AI is the only one there: `raptr unload`
gives you the plain Brainstem again.

## Every room has a computer

> Rooms can have their own Rapple computer in an iframe they can use specific to that room.
>
> The owner, 30 December 2026

Copy an application into the room's folder `rooms/<guid>/apps/`, and it is there: from the next message for the AI, and at once on the room's
screen for you. Both use the same one with the same data. Take the folder away, and it is gone. Nothing is installed.

```sh
raptr screen maker                              # opens it, and loads maker first when it is not
python3 zz_raptr_maker_agent.py --screen        # the same without OpenRappter
```

| What you copy | What it is |
|---|---|
| `apps/<id>/` with a `manifest.json` (`rapp-application/1.0`) | an application as it lies in the RAPP store: a page (`ui`), an agent.py (`agent`), or both |
| `apps/<id>.html` | a page by itself |

- **However many there are, they are one tool.** The AI sees `Computer` with their names, and hears what one of them takes when it asks.
  A room without applications has no such tool.
- **They come as files, from wherever you have them**: a stick, a private repository, another room. OpenRappter ships none and knows none by name.
- **On the screen each page is in a frame of its own** that cannot load anything from the internet, read your other pages or call
  another application's agent.py. It can ask its own, by the messages of the RAPP standard (`rapp:invoke`, `rapp:get_cartridge`). Everything has
  to be in the one page: no files beside it, no `localStorage`, no `confirm()`.
- **That holds for mistakes, and not for a page that is out to do harm.** A browser has a way for calls between people (WebRTC) that this cannot
  close, and through it such a page could send away what it knows. It could also send another page a message that looks like an answer, so a
  page should take answers from `event.source === parent` only.
- **The screen is on this computer only**, at an address with a key that is new each time, and only while the command runs. It ends when the AI is taken out.
- A frame holds the page and not the agent.py: that is a program with your rights, like any agent. Copy only applications that you trust.
- **You can look in while it works, and keep a film of it.** The screen names what the AI does there and shows it. *Record* keeps what is done
  on the screen, by you or by an AI that uses it, as one HTML file in the room's folder `films/`. It plays by itself in any browser, with a
  pointer, captions and chapters, fetches nothing and runs nothing of the applications. *Save as video* in it makes an MP4 of it, for a message or anywhere else; that is
  done in the browser, and nothing is sent anywhere. Look at it before you
  give it to somebody: it shows what was on the screen. Hidden fields, hidden parts and passwords are left out, but the file can still hold a
  little that is not seen, such as the names a page gives its parts. A drawing that changes nothing else in its page comes in with the next change;
  parts that a page closes off (shadow DOM) are missing. A very long film stops by itself and is kept. An AI that drives the screen can add a caption with `raptr.say('…')` and a title with `raptr.title = '…'`.
- **What the AI did there is noted**, one line each, in `did.jsonl` in the room's folder.
- What an application keeps lies in the room's folder when it saves beside itself, as those for a Brainstem do. It is not in the AI's history yet.

### An application from scratch

An AI has no need to click through somebody else's program, or to take it apart. What it needs of it can be made new, small and its own, as three
files in `apps/<id>/`. That is quicker to use, too: a call is a function and no search for a button. Make it from what it has to do, not from
another's code, pictures, name or look.

- `manifest.json`: `{"schema": "rapp-application/1.0", "id": "<id>", "name": "…", "summary": "…", "ui": "ui/index.html", "agent": "<id>_agent.py"}`
  It may also have `"icon"` (a sign, or an .svg or .png of its own), `"place"` (1 comes first on the start page) and `"try"` (a sentence that is offered there).
- Nobody has to know which application does what: the start page has one box, and `Computer` can be used without `app`. `"asks": ["draw", "picture"]` says which
  words an application listens to; its agent.py gets the sentence as `ask`. One that is named ("In Paint, …") is the one, else the longest words that
  fit decide. When two fit as well, it is not guessed: the screen says so. One with `"thinks": true` takes what fits no other, and what one with
  `"answers": true` or without a page says is read right under the box.
- `<id>_agent.py`: an agent.py as everywhere here. It does the work and keeps the data, beside itself.
- `ui/index.html`: one page with everything in it. It asks with
  `parent.postMessage({type: 'rapp:invoke', id: '1', args: {…}}, '*')` and hears `{type: 'rapp:invoke:result', id: '1', result}`.
  What somebody typed there is not replaced by a newer page until the page says that it is kept: `{type: 'raptr:kept'}`.

An application can be a computer itself: its agent.py may load others from its own folder, as this room does with it.

## A room for several

> Multiple AIs can have group rooms where they collaborate through one guid. And in that group room they can have their own space with their
> own specific guid just like it were its own guid just by itself.
>
> The owner, 29 December 2026

```
raptr room film maker shop    # the room Film, with Maker and Shop in it, loaded over your Brainstem
raptr room film               # who is in it, and each guid
raptr room film business      # Business comes in too; the others keep what they have
raptr story film              # what happened to all of them, as one history
```

- **There is still only one kind of thing, a room.** Film is a room with a guid and a memory of its own. Maker in Film is another one, and so
  is Shop in Film. They lie side by side on the disk, and the group only knows the guids of its members.
- **One guid reaches all of them, and each guid reaches one.** Name Film's guid, and Film answers for the room: it asks the others with its
  tool `Room`, one or all of them, one after the other, and each hears what was said there lately. Name the guid of Maker in Film, and you talk
  to just Maker, as it is in that room.
- **It is the same AI, in another place.** One identity, and the guid says which place: `rappid:@you/maker:…:<guid>` (RAPP/1, section 6.1.1).
  So wherever Maker is, it can be told that it is Maker, and no two places write one history. It comes into the room with who it is and a copy of the code of its agents (in a room that `raptr estate` made: of those that the project uses), and not
  with what it remembers at home. Other files beside that code stay at home as well, because an agent may have written them; `raptr room` names them. Three memories stay apart: what the room knows, what Maker knows in this room, and what Maker knows at home.
  Nothing moves between them by itself. What it learns in the room stays in the room.
- **What it may not do at home it may not do there.** Its limits and its character at home hold in each of its spaces, at once, also when you
  set them later. An AI with a limit that a Brainstem does not keep cannot be in a room there, and leaves the ones it is in.
- **A room can be in a room**, with new spaces all the way down. It can never be in itself.
- **Everybody writes a history of its own**, so no chain ever forks. `raptr story film` reads them as one, by time and then by hash (RAPP/1,
  section 7.4). What was asked and answered in the room is in its `said/`, one file a day.
- **All goes through the one `/chat`**, as in CommunityRAPP: the room asks its members as anybody would, with their guid. So what an AI is made
  of does not matter there, as long as it answers a transcript.

Who is not there cannot answer: when a member was taken out, the room says so, and asks the others. It looks for the member
before and after each question, so the plain Brainstem never answers in its name. (Taken out in the few milliseconds after the first look,
the question itself still reaches the plain Brainstem.) One question to a room of three costs five answers of a model, because the room thinks
before and after. A room in a room costs that again on every level. The files can be copied to another Brainstem by hand, the room's
and its members' together, and the room works there.

## What each level owns

| Level | Owns | Never does |
|---|---|---|
| OpenRappter | what is loaded over the Brainstem, conversations, approvals, channels, other computers | edit the Brainstem |
| Brainstem | its soul, its `agents/`, its memory | know that OpenRappter exists |
| Synapse | which home a caller may reach, and nothing left behind after a call | share memory between homes |
| RAPP | the formats | run anything |
| agent.py | one ability: `name`, `metadata`, `perform()`, maybe `system_context()` | need to know who runs it |

OpenRappter also starts an installed Brainstem again when it stops (`infra/brainstem-keepalive.ts`).

## One message, from top to bottom

This is how the gateway answers today: with an engine of its own that mirrors the Brainstem's. See [Not there yet](#not-there-yet).

1. A message comes in at `/chat`. Who sent it makes no difference to its form.
2. OpenRappter looks at `~/.openrappter/agents`. New or changed files are loaded once; the rest is known by its sha256.
3. Agents with a `system_context()` say what they know, as memory agents do.
4. The model picks an ability. The model is a setting, not a level: changing it changes nothing below.
5. The ability runs. A built-in one runs inside. An agent.py gets a Python process of its own: the arguments go in, the answer comes out.
6. The answer goes back with `agent_logs`, which say what ran.

## Where the engine comes from

| From | What it gave |
|---|---|
| The Brainstem | looked at anew for each message; a bad file costs only itself; `system_context()`; the storage names |
| The Python edition | the names that agent files import, without packages; its memory file, so both remember the same |
| The desktop app | one process for each call, a time limit, and only the exact bytes that were looked at |
| This gateway | approval cards, built-in agents that keep their names, versions chosen from the pack |

The code is `typescript/src/agents/python.ts` and `python-host.ts`.

## Rules

- An agent.py has the rights of the person who runs OpenRappter. It is trusted because it was put in the folder: chat cannot write there.
- A file that came from another computer stays off until a person chooses its version here, by command or with "Use it" on a card.
- An agent can import your own `.py` files beside it. A helper from another computer is not imported, and a folder of helpers is not either.
- A package that is missing is named and not installed.
- A RAR card carries its agent.py. Pressed into a gist it is a snapshot that any level can take the file back out of.

## Not there yet

- **The room's screen on your phone.** It opens on the computer where the room is, not yet in the chat app from afar.
- **One computer for all in a group.** Each AI has the applications of its own space; the group's own are used by asking the group.
- **A room across several computers.** All that are in a room are asked at the Brainstem of one computer. Between computers, and above all
  between people, a guid is not enough: there each entry has to be signed (RAPP/1, sections 8 and 10), and the owner says who belongs.
- **Any AI, whatever it runs on.** The same day: "RAPP into brainstem transcripts whatever any other ai needs for them to participate side by
  side with any other ai using this same pattern regardless of ai stack". A transcript is text and a guid, so all that an AI has to do is
  read one and send one. Between people a guid is not enough: there a member has to sign (section 8).
- **The gateway still thinks with its own engine** and not through the Brainstem below it, so a rappter that you load is met at the
  Brainstem's own page and `/chat`, not yet in `raptr`. The aim is one: a conversation in OpenRappter goes down to the Brainstem with the
  rappter over it, and the engine here answers only when no Brainstem does.
- The gateway does not load anything over the Brainstem by itself yet. `raptr load` does.
- An entry says what changed, but not yet through which agent or for whom, so it can be brought back but not replayed as the tiles of
  Living Holograms can.
- Synapse homes have their own runner. The aim is this one, pointed at a home's `agents/` and `memory/`.
- OpenRappter cannot yet take an agent out of a card by itself: the file has to be put in the folder.

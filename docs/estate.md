# The agents you already have

Agents and skills pile up: in repos, in Downloads, in the folders of other AIs. One command finds them, on this computer and on the [paired ones](lan.md), and makes a set of rappters and rooms from them.

    raptr estate                 search, show, and ask before each step
    raptr estate --all           the same, naming every file
    raptr estate ~/work          search only there
    raptr estate build --yes     make the rappters without a question
    raptr estate ask maker "What can you do?"
    raptr load maker             load it over your Brainstem; raptr unload takes it out
    raptr room film maker shop   a room that several share, each with a memory of its own
    raptr estate traits maker --voice on
    raptr estate tidy            move loose copies aside
    raptr estate map             one page that says where each one is
    raptr estate undo            take the last step back
    raptr estate keep on         from now on what is new is sorted in by itself
    raptr estate share on        let your paired computers see and copy what is here
    raptr estate log             what was made and moved

**The search changes nothing.** It reads `*_agent.py` files that hold an agent, and `SKILL.md` files. It leaves out what builds, tests, backups and installed apps made, linked worktrees, and every file that speaks of a password or holds a key of a known shape (it names those with `--all`).

**All your computers count.** `raptr estate` also asks the computers this one is paired with. Each asks you once, and again only when the two are paired anew after a yes, on a card that reaches your phone: *Let Desk copy the agents and skills on Studio?* After a yes it shows names, what each one does, the last two folders of its project and a SHA-256, never a full path. Only what is missing is fetched. It works when just one of the two can reach the other, and with a computer that is away its last list counts. What stays there: files that speak of a password or hold a key of a known shape (one that only its name gives away is pointed out, and its file is not held back), files in repositories of others (yours are those of your name on github.com, and of owners you allowed for [Absorb](absorb.md)), and files in a repository whose owner cannot be told. A repository without a remote counts as yours. No computer is the master: each comes to its own set, so losing one takes nothing from the others.

- Where this computer has its own version, that one is taken, and a newer one elsewhere is named.
- What came from another computer is text that nothing runs until you make rappters from it. The question says how many come from where; `--all` names each.
- When the newest version is on a computer that is away, the best one that another computer can give is taken until then. At most 200 MB from other computers lies here at once.
- A search that ran out of time counts only what is here, and says so.
- Only computers paired with this one directly are asked, not those behind them. Of a skill only its `SKILL.md` comes along.

**It keeps itself in order, when you say so.** `raptr estate keep on` is one yes for all that follows: the gateway looks again every six hours, trades with the other computers every five minutes, and sorts in what is new. A search that did not come to its end changes nothing, and what failed is tried again after an hour. What lies only in Downloads is left out of this, as nobody looks at the plan before: `raptr estate` shows it, and with your yes there it counts from then on. What you took out of a rappter, and rappters and rooms you removed, stay out. That can then run as part of a rappter, also when it comes from another computer that shows its own, so turn it on only among computers you trust. `raptr estate log` says what it did, `raptr estate undo` takes back the last step and turns it off; the last 20 builds can be taken back, one after the other, and older ones stay.

**What you use comes along.** A rappter carries 24 agents, more would only confuse its model. The others lie beside it in `rappters/<name>/more`. It knows their names, looks among them when a question needs one, and uses it within the same limits and cards as the rest. What did its work that way comes along by itself from then on: the twelve used last, for 60 days. No file is moved for it, and nothing is deleted. For this OpenRappter notes in `~/.openrappter/estate/used.json` which agent was last used on what day, never what you asked; delete the file and it begins anew. The names of those beside it, and what they say of themselves when it looks, go to the model that thinks for it, as they do for those it carries. A plain Brainstem does not look into `more`, and what it runs is not noted.

**One question finds what any of them knows.** What you told Claude Code last month, the main chat does not know, unless it may look there:

    What did we decide about the paint for the boat?      in the chat, in your words
    raptr --task "WhatTheyKnow look"                      whose talks and memories lie here, and what each is connected to
    raptr --task "WhatTheyKnow find boat paint"           the same without an AI
    raptr tools run WhatTheyKnow skill=letters            the whole of one skill, whichever AI has it
    raptr --task "WhatTheyKnow stop"                      do not look there any more

The first time you get a card, for what is found goes to the model that answers you, and to another AI on this computer that asks through [`raptr tools`](tools.md). It is told only to the person at this computer who asks: not in a chat such as Telegram or iMessage, where others can write too, not in a job. It reads the old talks, memories and instruction files of Claude Code, Codex, the Copilot command line, Gemini's command line and the Brainstem, the instruction files of the projects those talks were about, and the skills of all but the Brainstem; for the skills it asks again when your yes did not speak of them. It reads them where they lie: no copy, no index, nothing changed. Each find says who said it, when, in which project and in which file. A line that speaks of a password is left out as a whole, with the next one where it only announces it, and so is what has the shape of a key; no list of those is complete. An AI that you begin to use later waits for a yes of its own (`stop`, and then ask again). It does not see talks that lie only at a company, such as those of ChatGPT or claude.ai in a browser, nor those inside editors, nor what Codex has packed away (`.zst`); OpenRappter's own memory and talks have their own ways. The agent is one file, `~/.openrappter/body/what_they_know_agent.py`, and works by hand in any Brainstem after `python3 what_they_know_agent.py yes`, which only a person at a terminal can say.

**And on your other computers.** Each paired computer is asked the same, and looks for itself: nothing is copied. The first time a card there asks "May Desk look up what your AIs on Studio know?", and no stand-in answers it. It reaches your phone as every card does; a computer of yours that carries the cards there is trusted with all of them, this one too. The words of your question go there only after that yes; a paired computer whose program somebody changed could say that you gave it, and read them, though never your talks. The answer stands under what was found here, marked as words from there. A computer that is off, or waits for your yes, is named. The yes is for the computers that are paired then and the AIs that the card names; one that comes later is not meant. `WhatTheyKnow stop` on a computer ends it there for all others. To be asked again after a stop or a no: `WhatTheyKnow stop` there, then `WhatTheyKnow find` something there and say yes. Skills are not looked for there, and it needs this version on both.

**Projects become rooms.** When three or more files of one project went to several rappters, they get [a room](stack.md#a-room-for-several) named after the project, such as `film-room` with Maker, Business and Organizer, at most twelve, the largest projects first. **Each has the agents there that the project uses.** The same Maker has all its agents at home, only the film's in `film-room` and only the shop's in `shop-room`; when the two projects hold different versions of one agent, each room has its own. So nobody has an agent loaded that the room does not need. A room's agents are plain files in `rappters/film-room.maker/agents`: what you add or take out there counts at the next question in that room and nowhere else. `raptr load film-room` brings it over your Brainstem. A room that is there stays as it is; new agents reach the rappters at home and not the room. When you take back the build that made a room you have used or changed, the whole room is put aside in `estate/rooms`, with what was said in it, and the next build brings it back as it was.

**The rappters are copies.** The newest version of each name that is not in Downloads goes to `~/.openrappter/rappters/<name>`, sorted by what it is for: Builder, Maker, Business, Researcher, Organizer, Keeper and Helper. The sorting goes by the category, the name and the description of a file, so some will land in a neighbour's folder; move a file and it counts from the next question. What you moved or deleted there stays so when you build again; a whole rappter you removed is made again only when you build yourself. When five or more agents of one project fit none of these, that project becomes a rappter of its own, named after its folder. Build again and a newer version takes the place of the older copy, unless you changed that copy; where you already have a rappter called Maker, the new one is Maker 2. A file in Downloads is taken only when you have none of that name elsewhere, and a newer one there is named. An agent that another computer of your pack sent waits until you choose it. At most 24 agents of a rappter are at hand: those that did something in the last 60 days, and then the newest. The others are in its `more` folder, and one that you use moves over at the next build, when there is room. What you changed stays where it is.

**You need not know which one to ask.** Ask in the chat, in the terminal or on the phone. When a question is work for one of your rappters, the main chat gives it to that one, with its own tools and limits, and answers with what comes back. A rappter made a moment ago counts at once. The model chooses by what each is for and by the names of what it has. Among very many it sees only their names, and asks for the rest. When you stop the chat, the rappter stops too. A scheduled job that needs one waits while no AI answers. Without a model, name it: `raptr estate ask maker "…"`. Another computer of your pack does not reach them this way. Claude Code and others find it as the tool `Rappter` in [`raptr tools`](tools.md); called with nothing, it says who there is.

**When the chat chose, a rappter's own code asks first.** A web page or a mail that the chat has just read could try to lead it to a rappter that sends something. So when you named nobody, each Python tool of that rappter shows a card: *Allow* (this once), *Not now* or *Always*. Always holds for that tool of that rappter as long as its file is the same; other files that it uses are not looked at. When your message begins with the rappter (`ask maker to …`, `@maker …`, `Maker, …`), it works as you set it with `--ask-first`, and so do those it hands over to. Only what you typed counts for that: not a file that goes along, not what is piped in, and not a job, which waits for the card. With the setting that never asks you, no such card comes.

**A rappter thinks before it acts.** It reads your question with the model and calls the agents it needs. None runs because it was found. It uses the sign-in and the model of your main chat. It does start the Python of its own agents to read what they are, so make rappters from files you trust. The gateway knows new rappters after its next start; `estate ask` knows them at once.

**Each one has its own character,** for one rappter or for `all`:

    raptr estate traits maker --voice on --speaker Daniel
    raptr estate traits maker --senses emoji,eli5
    raptr estate traits all --style "short, and in Spanish"
    raptr estate traits                 how each one is set
    raptr estate traits maker --reset   back to how it came; its limits and its card stay

Voice mode is off unless you turn it on, as in the Brainstem. With it a rappter also gives a short answer to be heard, and `estate ask` says it aloud on a Mac. What you set for one goes before what you set for all, and that before what the rappter came with (`traits` in its file). It counts from the next question, also in a running gateway, and stays when you build again; it is kept in `~/.openrappter/traits.json`. Other programs read and set it with `rappter.traits`, and get `voice_mode` and `voice_response` with an answer, the names the Brainstem uses. A brainstem of [the table](organs.md) has the same switch: `raptr table voice business on`.

**Senses say the same answer in another way**, after the answer and beside it: `emoji`, `eli5` (as for a five-year-old), `haiku`, `headline`, `tldr`, and your own:

    raptr estate senses                                      which there are
    raptr estate senses new pirate "your answer as a pirate would shout it, in one line"
    raptr estate senses add ~/Downloads/spark_sense.py       from a file, such as one from RAR

A sense is one small `*_sense.py` file (`rapp-sense/1.0`, as in [RAR](https://github.com/kody-w/RAR/tree/main/stacks/senses)): a mark such as `|||EMOJI|||` and the words that ask for it. It is read as data and never run, and one you made can go to RAR as it is. Your own are in `~/.openrappter/senses` and go before one of the same name that came along. Other programs find each in the answer under its own name, such as `emoji_response`, and `senses` lists which came. Every sense makes an answer longer, so choose a few. For a brainstem of the table: `raptr table senses business emoji,tldr`; the Brainstem's own files stay as they are.

**Limits.** What a rappter may not do, for one or for `all`:

    raptr estate traits business --without Shell             it does not get this tool at all
    raptr estate traits business --ask-first Mail Price      you get a card before each use
    raptr estate traits business --never "give a discount"   it is told so

The first two are kept by OpenRappter, whatever the model wants. A yes on a card counts once, for exactly what the card shows. The third is words, and a model mostly keeps to words: what must hold belongs in the first two. `--without all` leaves it no tools. Naming one more adds it, and only `none` takes a kind back. Limits only add up: one set for all, one from a card and one set for this rappter hold together. If the settings cannot be read or name something OpenRappter does not know, a rappter still answers, without any tools. A limit is about the tool, not about what the tool's own program does once it runs.

**Handoffs.** Rappters give each other what is not their work:

    raptr estate traits maker --handoff "business: anything about prices or money"

The other one answers with its own tools and within its own limits, not those of the one that asked. It gets the question and not the conversation, and never hands it back in a circle.

**When no AI answers.** Basic work goes on: no cloud, no local model, no model lent by the pack, and a rappter still does what you name.

    raptr estate ask business "Price red boat"
    raptr estate ask maker "business: Price red boat"
    raptr estate traits watch --without-ai "Rounds"

It runs that tool, within the same limits and with the same cards, and shows what came back as it is. Asked anything else it says that it cannot think right now and names what it can still do; it never makes an answer up. With `--without-ai` a rappter has one thing it does then for every question, so what is asked on a schedule goes on too. The main chat still does a few harmless things (`remember that …`, `what do you remember about …`, `how is this computer`, `Cron list`, `Weather Paris`) and keeps every other question for later.

The pack goes on as well. Whoever leads it needs no AI to see the members, answer cards, find and move files, queue visits, or send a job that names a tool, to one member or to all:

    raptr --task "Git status" --on RAPPTER-3
    raptr --task "ThisComputer" --formation flock

A member that would have to think says that it cannot, and in a `pack`, `swarm` or `hive` the job goes to one that can. Each member still asks its own owner on a card first. Cards, visits, scheduled jobs and the pack's own status never needed an AI.

**Character cards.** Who a rappter is, as one file to keep, swap or share:

    raptr estate traits maker --persona "You are Bess, a pirate who keeps the books."
    raptr estate card save maker --name "Red Bess"
    raptr estate card wear business red_bess
    raptr estate card off business
    raptr estate card show ~/Downloads/red_bess_agent.py

A card holds the name, the persona, voice, senses (with your own ones inside), style, limits and handoffs; no tools, memory or files. It is an ordinary `agent.py` as RAR has them, and a RAR card page (`.card.html`) that carries one can be worn too. Nothing in it runs in OpenRappter, and the senses it brings are only for the one who wears it. The same file in the agents folder of any Brainstem tells that Brainstem who it is; there its limits are words only. What you set yourself goes before what the card says, except limits, which hold together. A card is words somebody chose, so look at all of it with `card show` before a rappter wears it.

**A map of the mess.** `raptr estate map` writes `~/.openrappter/estate/MAP.md`: every agent and skill once, by rappter, with the file that counts, the very same copies and the other versions. `map.json` beside it is for programs. It names private places, so it stays on your computer. Copies inside projects and other AIs are not moved: those programs would miss them.

**No AI is needed for any of this,** and the main chat, a [scheduled job](device.md) or whoever leads the pack can ask for it: `Estate look`, `Estate map`, `Estate build`, `Estate tidy`, `Estate undo`. The last three put up a card first. They count what your other computers gave before and ask them for nothing. Another computer of the pack hears how many there are, never names or places. The card itself does name them, so if you let another computer show your cards, it shows them there too.

`raptr estate undo` takes back the last step and stops the sorting, or it would do the same again.

**Tidying is small on purpose.** Only an agent file lying straight in Downloads, on the Desktop or in the home folder is moved, not one in a folder there, only when a rappter has the very same file, and never from a repo or a backup. It goes to `~/.openrappter/estate/aside`; nothing is deleted. `undo` puts it back and leaves alone what you changed since.

## An agent that lacks a package

Once a day the gateway looks which agents cannot start because a Python package is missing. If all that such an agent lacks is
well known, one card asks for all of them together, and after your yes OpenRappter gets them with pip. The list of what it may
offer is fixed (`typescript/src/estate/mend.ts`): a name that is only guessed can be a stranger's trap.

They lie in `~/.openrappter/python`, in a folder for each version of Python, and are looked for last, so nothing of your own
Python changes. Only ready-made packages are taken, since one that is built here would run a program while it is put in.

| | |
|---|---|
| Look now | say "get what my agents need", or `raptr estate mend` |
| Take back what came last | `raptr estate mend --undo` |

A no holds for the packages on that card, and one that could not be had is not tried again by itself: `raptr estate mend` asks
again. What came before keeps its version when something new comes, unless the two do not go together. After a new version of
Python you are asked anew. What was got, or why not, is in the note of the week. An agent run over a plain Brainstem (`raptr load`) does not see
this folder.

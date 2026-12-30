# The agents you already have

Agents and skills pile up: in repos, in Downloads, in the folders of other AIs. One command finds them and makes a set of rappters from them.

    raptr estate                 search, show, and ask before each step
    raptr estate --all           the same, naming every file
    raptr estate --in ~/work     search only there
    raptr estate build --yes     make the rappters without a question
    raptr estate ask maker "What can you do?"
    raptr load maker             load it over your Brainstem; raptr unload takes it out
    raptr room film maker shop   a room that several share, each with a memory of its own
    raptr estate traits maker --voice on
    raptr estate tidy            move loose copies aside
    raptr estate map             one page that says where each one is
    raptr estate undo            take the last step back
    raptr estate log             what was made and moved

**The search changes nothing.** It reads `*_agent.py` files that hold an agent, and `SKILL.md` files. It leaves out what builds, tests, backups and installed apps made, linked worktrees, and every file that may hold a password or a key (it names those with `--all`).

**The rappters are copies.** The newest version of each name that is not in Downloads goes to `~/.openrappter/rappters/<name>`, sorted by what it is for: Builder, Maker, Business, Researcher, Organizer, Keeper and Helper. The sorting goes by the category, the name and the description of a file, so some will land in a neighbour's folder; move a file and it counts from the next question. When five or more agents of one project fit none of these, that project becomes a rappter of its own, named after its folder. Build again and a newer version takes the place of the older copy, unless you changed that copy; where you already have a rappter called Maker, the new one is Maker 2. A file in Downloads is taken only when you have none of that name elsewhere, and a newer one there is named. An agent that another computer of your pack sent waits until you choose it. At most 24 agents of a rappter are at hand, the newest; the others are in its `more` folder.

**You need not know which one to ask.** Ask in the chat, in the terminal or on the phone. When a question is work for one of your rappters, the main chat gives it to that one, with its own tools and limits, and answers with what comes back. A rappter made a moment ago counts at once. The model chooses by what each is for and by the names of what it has. Among very many it sees only their names, and asks for the rest. When you stop the chat, the rappter stops too. A scheduled job that needs one waits while no AI answers. Without a model, name it: `raptr estate ask maker "…"`. Another computer of your pack does not reach them this way. Claude Code and others find it as the tool `Rappter` in [`raptr tools`](tools.md); called with nothing, it says who there is.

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

**No AI is needed for any of this,** and the main chat, a [scheduled job](device.md) or whoever leads the pack can ask for it: `Estate look`, `Estate map`, `Estate build`, `Estate tidy`, `Estate undo`. The last three put up a card first. Another computer of the pack hears how many there are, never names or places. The card itself does name them, so if you let another computer show your cards, it shows them there too.

**Tidying is small on purpose.** Only an agent file lying straight in Downloads, on the Desktop or in the home folder is moved, not one in a folder there, only when a rappter has the very same file, and never from a repo or a backup. It goes to `~/.openrappter/estate/aside`; nothing is deleted. `undo` puts it back and leaves alone what you changed since.

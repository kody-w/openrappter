# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

New changes are written in [changes/](changes/README.md), one file each, and moved here at a release.

## [Unreleased]

## [5.0.0] - 2027-01-01

**OpenRappter is one product now.** The dinosaur app, the gateway behind it and `raptr` in the terminal share one number, one memory and one set of agents.

- **It finds your agents and organizes them.** Say "find all my agents and organize them". It looks through your computer for every `agent.py` and `SKILL.md`, tells copies and versions apart, and makes rappters from them that it uses by itself from then on. Your files stay where they are, and it can be taken back.
- **The app and the terminal are one mind.** What you tell one, the other knows.
- **It asks first.** What an agent of yours does for the first time, and what cannot be undone, waits on a card for your yes.
- **It goes on without an AI.** Reminders, scheduled jobs and looking after the computer keep working when no AI answers, and questions wait until one does. A model on your own computer can stand in.
- **`raptr` works on your projects in the terminal:** it reads, changes and tests code, and asks before it runs what matters.
- **It updates itself and goes back by itself** when a new build is not well.

**Get it:** on a Mac and on Windows from the [website](https://kody-w.github.io/openrappter/).
**You have OpenRappter 4 on a Mac?** It offers this version by itself, and keeps the old one. Its program for the terminal is replaced; to go back to that one, fetch [4.27.0](https://github.com/kody-w/openrappter/releases/tag/v4.27.0) again.
**On Windows** the file is not signed yet, so Windows asks once before it opens it.

### Changed

- The dashboard shows what a day needs: five pages in the menu, the rest under More. Every page has its own address, so reload and Back work, and a page opened directly waits for the connection.
- An empty chat offers things to try. When no AI model answers it says so, and offers what works without one.
- Pack uses plain words and puts what waits for you first. Its states are Online, Checks in by itself and Offline, on the page and in the terminal.
- Scheduled jobs asks what should be done and when. The fields that the scheduler ignored are gone, times read as "Monday to Friday at 07:30", and the next run is shown.
- **Letting somebody into a chat no longer lets them into your computer.** Whoever you let talk to it on Telegram could also have it read files and run programs here. Now you get a card the first time a person there wants that: Allow once, or Always when it is you. "Never ask me" is for your own chat and does not answer it. Talking, the web, the weather, reminders and what it remembers need none, and neither does the chat that you named for the results of jobs.
- `openrappter local` prints the whole command for a model that it found running, not one to fill in.
- While the AI service is closed, "hello" and "how do I start?" show what works without one.
- The screen of a room's computer begins with a start page: each application with its picture (`"icon"` in its manifest) and what it is for, what the AI did lately, and the films. The bar stays one row on a narrow window.
- Asked something at the command line (`raptr "…"`) with no AI to think with, OpenRappter says so when a model already runs on this computer (Ollama, LM Studio, llama.cpp, Splash), with the one command that uses it: `raptr local use`.
- `raptr local use` needs no address any more for a model on this computer. `--model` picks one by its name.
- The README begins with what OpenRappter is for, how to get it and what to try first. How it is made moved to docs/developers.md.
- `openrappter keeper` says how to get the Keeper when it is not there.
- `openrappter pack` shows your computers and what waits for you. Everything else is behind `openrappter pack --all`.
- `--exec Agent '{"action":"…"}'` passes on what you wrote, and an agent that is not there is an error for a script too.
- With `--grow` the builder takes a step of growth after every third fault, also while more faults are open. Before, one open fault was enough to hold up every step.
- The Agents page says what each agent does, what it can be asked and told, and which actions ask you first. A click puts it into the chat box for you to finish and send. The tabs for tools, skills, channels and capabilities are gone: they were empty or the same for every agent.
- `skills.md`, which other AIs read to set OpenRappter up, is written anew: the one-line install, the tools, jobs, new abilities and what to do when something is wrong. It said that a model is required, described three terminals, and recommended deleting `~/.openrappter`, which holds a person's memory and the identity of their computer.
- When an update cannot remove what an earlier one left, it gives the system's reason. Only Windows, where a build can still hold the folder, waits for it.
- Memory says what it remembers, and not only how many things it found.
- "Forget Sam" with several memories about Sam lists them and forgets none until it is clear which one. It took all of them before, and also those that only held the letters.
- With Claude Code as the one who thinks, raptr is about twice as fast as before: the next question finds one that stands ready, it does more in one step, writes less in between, and the second looks of auto mode at a whole step begin together.
- Auto mode's second look is told what the fixed check found before it, and what an ordinary check of one's own change is. So it is quicker, and asks less about harmless things.
- Hacker News stories are posted on Rappterbook only after you approve them on a card that names each one. Before, an AI could post them with your GitHub sign-in without asking. Reading the stories needs no card.
- A rappter works in its own room whoever asks it: the main chat, a job, `raptr estate ask`, or a call that names its guid. So it has one memory and can remember things by itself, also in the Brainstem. **What its agents wrote before, asked through the main chat, they no longer find:** it lies in `~/.openrappter/brainstem/`, where all of them wrote, and nobody can tell whose it was. To give a rappter something of it, move the file into its room, `.brainstem_data/rooms/<guid>/data/` in the Brainstem's folder. `raptr load` shows the guid.
- Somebody else who writes in a chat app has a room of their own with each rappter, and hears nothing of what it remembers of you.
- When an agent or a rappter needs your yes, `raptr` asks right where you type, in a conversation and for a single question. Scripts and other AIs still get a card.
- Who has only a model of their own no longer reads with each question that the cloud does not answer.
- A question that sounds like one of your agents or skills goes to the rappter that has it, also with a small model of your own.
- `raptr estate` says once which agents cannot start and why, instead of with every answer.
- In the app, abilities of your own Brainstem that act for good ask first: running a command, giving Copilot or Claude a job, sending a text. What only shows something goes at once, and what is too long to show whole is not done.
- A card in the app's chat shows everything it is about, with full names and places. Long ones scroll; before, they were cut short.
- The AI you chose answers to the end. When it is busy the app waits a moment before it asks another one, and says so under the answer.
- Auto mode no longer asks because a file is called after JSON-RPC, or because your own project has a chat page. A small program that talks to the gateway or a Brainstem on this computer does ask now, also when it names the port by itself.
- The breaker of a built change weighs what it finds by the same rule as the reader: what is as bad without the change is named in the pull request and no longer throws a finished build or repair away. `openrappter builder prove` counts only what the breaker would stop a change for.
- Before it merges its own fix the builder asks whether `main` is well, as everybody else has to. While `main` is broken, or it cannot tell, it merges nothing.
- **The builder repairs a fix before a step of growth.** A step is known by its id too, so one that an older build has written down still does not count against the limit of open pull requests.
- The plugin system that nothing ever loaded is gone, and the site no longer describes it. A config with a `plugins` key still loads.
- The terminal shows a file of the folder you are in by its short name.
- In the terminal, a command that only looks may now take two minutes instead of 30 seconds, and Esc stops it.
- `raptr remind`, `raptr reminders` and `raptr memory` now say what to type for that, instead of being taken for a question.
- `raptr needs` says "Nothing waits for your answer." when no card is open.
- **The machine that goes first looks for a new build every hour, not every six.** Nobody can tell it of one, so the whole pack waited for its next look. Machines that ask with a card, or take only proven builds, look as often as before.
- A test now shows that `openrappter gateway` asks for the token it was started with, and listens to this computer alone unless told otherwise. Nothing noticed before when either was lost.
- `/chat` answers as the Brainstem does: the same refusals in the same order, the same words for a tool that is missing, fails or is called with something that is no JSON object, and unknown parts of a question are passed over. `voice_mode` is true only when the answer brought words to be spoken.
- The history that comes with a question is all that was said before, also when none comes. Who wants a conversation to go on from what OpenRappter keeps sends the question as `message` too, as the SDK does now.
- A model that makes the same call with the same result three times in a row is stopped and asked for an answer.
- An unknown address answers a program with 404. A browser still gets the page.
- **Growth feeds on what went wrong in real use.** The rules for how OpenRappter grows now say that a step has to answer something that really hurt, and must leave a guard against that kind of fault or take away what broke. When nothing hurt, nothing is added.
- The growth guide names the owner's principle that the human is the bottleneck, and counts a step only a person can do by hand as a fault to mend.
- A part for hooks (`typescript/src/hooks`), which no command and no gateway ever started, is gone. A `hooks` section in your settings is still accepted, and does nothing, as before.
- When the installer leaves an existing OpenRappter checkout alone, it now says how to update it: `openrappter update`. The step in `install.sh` that should restart a gateway is gone: it waited for a file that nothing writes.
- **A rappter finds what lies beside it.** It carries 24 agents, and the others could not be reached at all. Now it looks among them when a question needs one, and uses it within the same limits and cards.
- **What you use comes along.** An agent that did its work that way is carried from the next question on, for 60 days. No file is moved, and nothing is deleted.
- For this, `~/.openrappter/estate/used.json` holds the day each agent was last used. Not what you asked, and only on this computer.
- A scheduled job that keeps going wrong says so the first and the second time, then every seventh, and again when it works.
- `raptr join` and `raptr pair` turn the LAN on by themselves when somebody types them at a terminal, and say how to turn it off again. Where no person sees it, it stays as you left it.
- `raptr pair` says when OpenRappter does not run, and how to start it.
- When you allow a card of a rappter's limits, what it names is done at once in the chat that asked, without "go on".
- `keeper`, `deck` and `carry` offer to get the Keeper when it is not on this computer, and then do what you asked for. Before, they only showed a command to copy.
- An agent or skill with a Slack, Google, Amazon, Telegram, Stripe or similar key in it is left out of the rappters made here too. Before, some of these were taken in when nothing around them spoke of a key.
- The card that asks whether another computer may look up what your AIs know names all computers that a yes to all is for. The others together get no more time than lets your AI still have the answer.
- Lists such as "Skills list" or the Hacker News stories are shown as one line for each thing, no longer as program text.
- `openrappter login` signs in with GitHub only. With Slack, Discord, Google or Microsoft it needed an app of your own registered there, and then it threw the sign-in away and said it was saved; while it waited, it listened on every network. Notion and Linear were offered and never worked. For Slack, Discord and Telegram the command now says which keys they need.
- Removed the functions of the separate browser that nothing called: typing, waiting for an element, running a page's script, reading one attribute, and a page picked by its number. What the Browser agent does is as it was.
- Removed code of the TypeScript version that would have searched GitHub for skills and downloaded them. Nothing called it. Listing and reading skills, and those you put into `~/.openrappter/skills`, work as before; the Python version still installs from ClawHub.
- Removed the code for phone apps that do not exist (`nodes/`) and for opening the gateway through Tailscale (`network/`). No program ever loaded either. How machines of a pack find and reach each other is as it was.
- **No change waits for a Mac any more.** The tests on a Mac run once a night on what is on `main`, not at every push and merge; GitHub gives five Macs at a time, and a change could wait an hour for one. When the night fails, nothing but the mend goes in, and the tests are asked for again by themselves. A change to the Mac app or the installer is still tried on a Mac before it goes in.
- When several questions wait for you, the one in the chat window on the Mac says how many come after it.
- Without an AI, "tidy my computer" and "clean my Mac" look at the whole computer: disk, load, memory, failing jobs and the internet, and then what can go from the disk.
- `raptr channel`, `raptr autostart`, `raptr token`, `raptr traits` and `raptr senses` now say which command does that here.
- **A laptop no longer holds up everybody's updates for a day.** A machine that stands first in line but is in use or asleep is waited for three hours, then the next one tries the build.
- **An objection to a change holds it until it is answered**, also when the change goes in together with others ([the merge rule](docs/hive-protocol.md#the-merge-rule-for-any-builder-human-or-ai)).
- With no AI to think with, `raptr -p` and the chat window say what to do first in plain words, as `raptr "…"` does, instead of an error about a GitHub token.
- `raptr local` answers after 5 seconds at most when another program on this computer takes its call and says nothing.
- From 5.0.0 on the app's window asks OpenRappter's gateway without anybody switching it on. `"gateway": false` in its `settings.json` keeps it apart.
- `raptr "…"` now gives the sentence to the AI with all its tools, as the conversation does. Before, one word in it could call the wrong agent: "how do I store potatoes?" was stored as a memory, and "what does the cat eat?" went to the shell. `raptr -c` goes on from there, and at a terminal you see each step.
- Without an AI nothing is guessed any more: only what is plainly said is done, and it tells how to get an AI.
- **One terminal.** The older set of terminal parts (its commands, bars, colours and a screen for games) is removed. No program loaded it: `raptr` has a terminal of its own.
- A chat with more than 12 tools carries only those that it uses: the few for every day, and those that it used or opened. The others are in a list in its instructions, and it gets one out when it needs it, which costs it no step of the work. This holds for the main chat and for a rappter with that many tools of its own. With the 38 tools that come along, a request holds 3,700 characters of tools and no longer 26,800.
- What you tell OpenRappter stays yours: everybody else in your chat apps has a memory of their own and neither hears, changes nor forgets yours. In a chat of your own, say "this is me" once and answer the card on your computer; until then it does not know there what you told it elsewhere. The chat in `CRON_TELEGRAM_CHAT_ID` is known already. In a group, each person has a conversation of their own with it too.
- Past chats are listed by what you said first, newest on top, and one is deleted only on a second click. Before, the page showed internal ids. The list in the chat itself names them the same way.
- GitHub accounts: removing one asks once more, and when it was the active one the next account answers at once.
- Connections and Debug say in plain words what they show.
- **Security:** a method of the gateway needs a sign-in unless it says otherwise. Nothing was open before; now a forgotten mark cannot open anything.
- What an agent found and gave as JSON is shown in words at a terminal. A program still gets the JSON.
- A long folder listing says how many more there are, and starts at the beginning of the alphabet.
- **Deleting an ability it learned can be undone, so it no longer asks.** The file is put away in the agents folder, and `restore` brings back the last one of that name, just as it was, with the trial it passed and the version before it. That loads code again, so it asks with a card. The record of what the ability was used for goes at once, as before.
- The command is now `raptr`: `raptr` for a conversation, `raptr "how is this computer doing?"` for one thing. `airaptr` does the same, and `openrappter` goes on working. A computer that is set up already gets the new names with its next update.
- The reader of a built change says which of its points must stop it and which are as bad without it. The second kind has to say what main does, is named in the pull request, and keeps the builder from merging that change by itself. While only the reader still objects, a build has five rounds and not three.
- With Claude Code as the one who thinks, what will answer starts with the first letter you type, so the first step comes sooner. It is told nothing of what you write until you press Enter.
- The raptr beside your line looks like a real raptor now, with teeth, claws and a long tail. It blinks, runs while it works, and says how it feels beside its head.
- "Remind me tomorrow at 6:30" asks whether morning or evening is meant. It was taken for the evening.
- The rooms that `raptr estate` makes give each rappter the agents that the project uses, in the project's own version, and no longer all it has at home. So the same AI has other tools in another room, and nothing loaded that is not needed there. A project whose agents are older versions gets its room as well.
- Every command says in its `--help` what the commands under it do. `absorb`, `hatch`, `lease`, `bench`, `needs` and others listed bare names.
- `openrappter status` says of Telegram that its key is set. It said "Connected", which it had not checked.
- The builder's tests that end a program say what still runs when they fail, and no longer take one that has ended for one that runs.
- **A machine that waits for a proven build says who holds it up.** When the one that goes first has taken nothing for three hours, the waiting line names it, says since when, and gives its reason if it told one, such as that it asks its owner first. Before, the line was the same after ten minutes and after a day.
- When you name a rappter, a paired computer, a card or a finding that is not there, OpenRappter says which there are, or how to see them.
- A script that asks for another computer before this one is connected is told what is missing and the command for it.
- The Settings page says in words how the main things are set, also where nothing was set, and how to change each. The file as it stands is under it.
- A rappter sees what each of its skills is for, not only what it is called. Those that helped lately come first, and where it has more than fit it finds the rest with a few words.
- The Skills page says which skills are ready on this computer and what each of the others still needs. Before, it called every one of them ready.
- The Health page says what is wrong, what still works and where to look. It really checks the disk now, and says that the AI model answers only after it did.
- A new dino's egg waits for you: three taps hatch it, each cracks it a little more, as in AI Raptr. Leave before the third, and it is a whole egg again.
- **Security:** a Telegram bot answers only the people its owner let in. Before, anybody who found the bot could give work to the assistant, and so to the computer it runs on; the page's field for allowed chats did nothing. **If you use Telegram:** open the Channels page once after the update and use the link there. Until then the bot answers nobody, except the person that `CRON_TELEGRAM_CHAT_ID` names. Questions that strangers left while no model answered are dropped.
- A pack member's change to a scheduled job asks you first, whichever change it is, and the card says which agent does the job.
- The Channels page sets up Telegram in three steps, says what went wrong, and says plainly that Discord and Slack are for sending only. Its forms for Telegram and Discord could not work: each sent the token under the name the other one uses.
- `raptr` in the terminal lays out tables, quotes, links and italics, and no longer writes the name of the language above a block of code.
- The line below names the model that really answers, also when one of your own machines does it in place of the cloud. That is said once and not under every answer.
- `raptr` in the terminal shows what a command you allowed prints while it runs, and `/undo` keeps the rights and marks of a file.
- In the terminal, a long paste stands in the line as `[Pasted text #1, 30 lines]` and goes along in full.
- The AI sees more of what a command printed, with its end, and is told when something was left out.
- `raptr` in the terminal has a new look: what it did in a few words, changes to files in green and red with their line numbers, how long it has worked, a raptor beside the line you type in, and the window named after your conversation.
- In the terminal answers are said aloud on a Mac only after `/voice on`. The text meant for hearing no longer stands under each answer.
- One tag line everywhere: "The AI that eats other AIs. Specialization is for insects." There is one raptr for everything. A skill is a file that is loaded and let go again.
- **The builder's log says why nobody tried to break a change.** When that session ended with an error, answered in no usable form or left no test, only "it ran nothing or gave no usable answer" was kept. The builder's log on that machine now names which it was, with the session's last words.
- **A new first minute.** `openrappter onboard` finds something to think with by itself (your GitHub sign-in, a model on this computer, or one your pack lends), asks what it can do for you, and does it. Then it offers to gather the agents you already have, and to stay on in the background. The four setup steps, the list of files and the summary are gone. iMessage, the menu bar app and the daily tip are off until you pick them in `openrappter onboard --more`.
- The installer goes straight into it and no longer asks for a GitHub sign-in first, so a computer without an account gets as far as one with it. An update does not go through it again.
- **The pack answers routine cards by itself, on every machine that is paired.** Until now each of them waited for you. On a machine paired with another one, things a known member offers are taken in, better versions are used, and a machine another member is paired with may join, without a card waiting for you. Everything else still asks you. One report a day says what it answered; `openrappter needs stand-in undo <card>` takes one back, and `openrappter needs stand-in off` turns it off.
- The one beside your line is called raptr. Several of them are rappter.
- Reminders, timers and alarms understand times said in words, as a microphone often writes them down: "at nine thirty", "at ten to nine", "in fifteen minutes", "in a couple of hours". No AI is needed for it.
- The 30 daily tips are new. Each names a command that works today, also with no AI. Almost half of the old ones failed or named something that is gone. A click on a tip no longer opens the app; that worked only with `terminal-notifier` installed.
- A question that comes while you write in the small window waits until you send your words, clear them, or stop writing for 20 seconds, and a minute at most. Reminders, and what the app needs itself, such as signing in, still come at once. The icon says meanwhile that something waits.
- Twelve files under `typescript/src/cli` that no command was ever connected to are gone. What `openrappter sessions`, `cron`, `config` and the
  others do when typed stays as it was. The healthcheck skill no longer names `openrappter config validate`, which was never there.
- Nineteen files of gateway functions that no program ever loaded are gone, with the three test files that tested only them. They were second versions of what the gateway does itself, and some named functions it never had. What the gateway answers is unchanged.
- Removed eight old helper files that no program loaded: a second check for updates that always looked at npm, a lock file for the gateway, a second set of diagnostics beside `openrappter doctor`, and helpers for retries, a heartbeat, events, AI usage and system facts. Nothing you can use changes.
- **A rappter carries what you use.** When it has more agents than it can carry, those that did something in the last 60 days come first, and then the newest. Before it was always the newest. The others stay beside it, where it finds them, and nothing is deleted.
- The weather is told in sentences: how it is now, then one line for each day. The coming days came as raw data, also in a scheduled message.
- The web tool is at hand from the first step, so reading a page takes one step less.
- `--evolve` is gone. It printed that ticks were completed and did nothing.
- A command with a word or an option missing shows what to write and what the command does. It said only "missing required argument 'where'".
- The documentation in `docs/` says that it is about the terminal, and leads to the app for who wants that. The Mac button no longer brings an old companion app.
- The card before a command says in plain words why it asks: that it is more than one command, that one goes into the next, or that it can write into a file.
- The Windows installer brings Node.js itself when there is no winget and no Chocolatey. It gave up and named a website.
- `openrappter "Cron"` lists the scheduled jobs instead of asking for an action.


### Added

- `/call` in `raptr`: talk with it aloud, hands-free, on a Mac with macOS 26 or newer. It listens, works, says the answer and listens again until you say goodbye or press Esc. What you say becomes words on the Mac itself. Commands that need your answer are still answered on the keyboard.
- Every room has a computer. Copy an application (a folder from the RAPP store, or one HTML page) into the room's `apps` folder, and its AI can use it from the next message, and you on the room's screen: `raptr screen maker`, or without OpenRappter `python3 zz_raptr_maker_agent.py --screen`. Both see the same data, other rooms see none of it, and taking the folder away takes it out.
- `--call -` reads what to call from the input, for more than fits in a command.
- The nightly day of trouble runs on Windows too: a throwaway copy is killed in the middle of an answer, loses its model and has its update cut off, and has to come back by itself.
- **Every night OpenRappter is broken on purpose.** A throwaway copy is asked things, told something to remember and taught an ability. Then its gateway is killed in the middle of an answer, its model goes away, its disk fills up, and an update is cut off at three moments. Each time it has to come back by itself and still know both. On its first evening it found three faults nothing else had seen: two moments at which a cut-off update leaves a machine stuck, and, where no service runs the gateway, a start on a full disk after which no update goes in. Those are next to be mended.
- Questions about the time, the date and the free space on this computer are answered by the computer itself, also with no AI.
- The screen of a room's computer has one box: say what should be done, and the application that it is for does it. An application's manifest names the words it listens to (`"asks"`).
- `openrappter estate map` writes one page that says where every agent and skill on this computer is, which file counts, and where its copies and other versions are.
- Five or more agents of one project that fit no other rappter become a rappter of their own.
- An `Estate` agent does the search, the map and the rest without an AI, also from a scheduled job or another computer of the pack. What changes something asks you on a card first.
- OpenRappter works without a GitHub account and goes on when the cloud's credits are used up: `openrappter local` sets a model on your own computer as the backup or as the only one, and `openrappter onboard` offers it. The answer says which model wrote it. See `docs/local-model.md`.
- One computer's model serves the whole pack: `openrappter local share` there, `openrappter local use <its name>` elsewhere. Tools still run on the computer that asked.
- `openrappter local agent` puts in an agent.py that sets up Qwen4 35B on a Mac by itself. It also works in a Brainstem.
- Rooms for several rappters: `raptr room film maker shop`. The room has a guid, and whoever names it reaches all of them through the Brainstem's `/chat`; each also has a space with a guid of its own, where you talk to just that one. The room's memory, a rappter's memory in the room and its memory at home stay apart. A room can be in a room. `raptr story film` shows the history of all as one.
- **Each copy has an identity and a story of its own**, by the owner's RAPP/1 standard. It is born once, when its gateway runs and is signed in to GitHub, and from then on writes down what happens to it: a new build, something learned, written anew or let go of. `openrappter story` shows it, `--json` prints the frames. Names and fingerprints only, never what the person said, and nothing of it leaves the home folder.
- `openrappter tools` lets another AI or a script use every agent as a plain tool, with no model: a list with what goes into each, JSON in, one line of JSON out, and exit codes that can be trusted. Also on another computer of the pack with `--on`.
- `openrappter --help` is sorted by what you want to do, the everyday things first. The options are behind `--help --all`.
- Somebody who starts `openrappter` for the first time gets the opening, not an empty prompt.
- An agent.py runs in OpenRappter as it does in a Brainstem. Put it in `~/.openrappter/agents` and the next message can use it, without a restart and without a Brainstem. Each call is a run of its own that is stopped after two minutes. Built-in agents keep their names, and a file that came from another computer stays off until its version is chosen. See `docs/stack.md`.
- Newer agent files come in while OpenRappter runs. When the repository has a newer version of an agent file that came with it, or a new one, `Renew` fetches it, tries it, and the next message uses it: nothing restarts. One card asks (`Take`, `Not now`, `Always`); after `Always`, or with `update.agents` set to `auto`, newer versions come in by themselves, once their tests are green; a new agent, or one with a shorter list of what it asks you first, still waits for your yes. What you changed or took out stays as it is, and `raptr "Renew back"` returns to the versions from before. See `docs/update.md`.
- Alarms can come again, as reminders do: "wake me up every weekday at 7", "set a daily alarm for 7am". Each is still one message and no alarm clock, and the answer says so.
- "Am I online?" and "is the internet down?" are answered without an AI. When it does not answer, it says whether this computer is in a network at all.
- An `agent.py` can name sentences that mean exactly one thing (`"says"` in its metadata). They work without an AI, and `raptr "what can you do?"` names them.
- Without an AI, a question shows what the memory holds when one memory has all that it asks about, in the chat and with `openrappter "…"`. In the chat the question also still waits for the AI.
- `openrappter "…"` gives the AI what the memory holds about a question.
- Sessions that build OpenRappter put their questions to the owner's twin first, where one is installed. What it leaves open, and what is reserved, still goes to the owner.
- "Find all my agents and skills and organize them" is done by OpenRappter itself, without an AI having to work out how: it says what it found and puts up one card, and with your Allow it makes the rappters. Your files stay where they are.
- **`openrappter needs auto on --always`.** Auto-approve could last 24 hours at most, so somebody had to come back every day. With `--always` it stays on until you turn it off. What it covers, and what it never answers, does not change.
- Auto mode in the terminal (`/auto`, or Shift+Tab for this session): ordinary steps of what you asked for run without asking you. A second look decides, after fixed rules that leave deleting, publishing, sign-ins and settings to you. Off until you switch it on.
- **Auto-approve works on Windows.** `openrappter needs auto on` was refused there, because nothing checked that the switch file is private. Its owner and access list are looked at now: it counts only while nobody but you, the system and that computer's administrators can reach it. Off until you turn it on, and it covers the same cards as elsewhere.
- **The builder can show whether it got better.** `openrappter builder prove` gives it the changes it once let through, as they were, and says whether it now finds what somebody else did. The answer is neither in its task nor beside its copy, and the tests it leaves are run once more.
- **The builder learns from what it missed.** When an outside read finds a fault in its pull request, it repairs that, and then writes down as a fault of its own which step let it through.
- **The builder tries to break what it built.** When the second reader has no objection left, another session runs the change in the states its own tests leave out, and what breaks goes back to the writer. `openrappter builder repair <number> --read <file>` lets it repair its own pull request from the words of whoever read and tried it.
- **The builder can grow OpenRappter, not only mend it.** `openrappter builder on --grow`: when no fault is open it takes a step that
  somebody chose and put on `main` as `growth/<name>.md`, and offers it as a pull request that somebody else merges. Off until you turn it on.
- **An objection on the builder's own pull request can start its repair.** Name the GitHub accounts it listens to (`builder.readers`); nobody is named at first. Until now it left such a pull request alone for good, and somebody had to carry the words back by hand.
- `openrappter builder` says how many of its latest pull requests in a row were merged as it first offered them, and why the last other one was not. It changes nothing about what the builder may merge.
- `openrappter builder on --merge --proven`: the builder may also merge a fix that held on a live member, in the places such a run tries. Off until the owner turns it on.
- **The builder runs a fix for real before it offers it.** After its checks, the reader and the breaker, a throwaway member updates itself to the change, goes back and updates again. What fails there goes back to the writer; what still fails is a draft. What the builder may merge by itself is unchanged.
- **The builder can improve your other apps.** `raptr app add <folder>` names one, and `raptr app turn <name>` has a newer model make one change with a test. It stays only when the new test fails on the old version, every old test still passes and a second assistant has no objection, and then waits on a branch `ouroboros` until you run `raptr app take`. `raptr app back` undoes that. With `raptr builder on --apps` turns also start by themselves, after OpenRappter's own faults. See [docs/apps.md](docs/apps.md).
- **An app of yours can use OpenRappter** with one file, `sdk/openrappter.py` or `sdk/openrappter.mjs`: `ask` it something, put a `card` to the owner, or write down a `fault` for the builder. Where there is no OpenRappter the app goes on without it.
- `raptr carry export` and `raptr carry restore` bring your rappters to another computer too: soul, agents, skills and what they remember. A different rappter that has the same name there stays as it is.
- **Install OpenRappter from inside Claude Code.** Type `/plugin marketplace add kody-w/openrappter`, then `/plugin install openrappter@openrappter`, and say "set up OpenRappter". After one yes it goes into your own folders, without an administrator, and Claude has its tools at once: look up what you told your other AIs, share one memory with them, and use the agents you have. Where OpenRappter is there already, the plugin uses that one.
- **A click can say which app it is for.** Give ComputerUse's click, double click or right click an `app`, and if another window, menu, alert or banner covers that spot nothing is clicked; it says what is in the way. Every click now reports whose window it landed on, instead of only that it was made.
- "How many days until the concert?" and "when is the concert?" are answered without an AI when the memory holds the day: "remember that the concert is on January 20". Where it remembers more about it, such as "the concert is moved", it shows all of that and counts nothing.
- Every rappter can have its own character: voice mode on or off, the voice it speaks with, and how it answers. `openrappter estate traits maker --voice on` sets it for one, `all` for every one. Voice mode stays off unless you turn it on. It counts from the next question and survives building the rappters again.
- Senses for each rappter: the same answer once more in emoji, as for a five-year-old, as a headline, or in a way of your own. `openrappter estate traits maker --senses emoji,eli5` picks them, `openrappter estate senses new` makes one from a sentence. They are the sense files RAR has, read as data and never run.
- `openrappter table voice <name> on` and `openrappter table senses <name> emoji,tldr` do the same for one brainstem at the table. The Brainstem's own files stay as they are.
- Limits for each rappter: tools it does not get (`--without`), tools it asks you about on a card before each use (`--ask-first`), and what it is told never to do (`--never`). They only add up, and when they cannot be read the rappter has no tools until they can.
- Handoffs: `openrappter estate traits maker --handoff "business: anything about money"` lets one rappter give a question to the one whose work it is, and answer with what comes back.
- Character cards: `openrappter estate card save`, `wear` and `off` swap a whole character in and out. A card is one `agent.py` that also works in any Brainstem.
- Basic work goes on while no AI answers at all: a rappter does what you name (`Price red boat`, `business: …`) within its limits, or its one usual thing (`--without-ai`), and says plainly when something needs thinking. The main chat still remembers, recalls and reads this computer, and keeps every other question for later.
- The pack can be led without any model: a member does a job that names a tool (`openrappter --task "Git status" --on <its name>`), and one that would have to think says it cannot, so that the job goes to the next member instead of coming back as an answer.
- `raptr estate <folder>` looks for agents and skills in that folder only.
- `raptr estate` finds the agents and skills on all your paired computers, not only on this one. Each computer asks you once on a card; then only what is missing is fetched and sorted into your rappters.
- Projects whose agents went to several rappters get a room of their own.
- `raptr estate keep on`: what is new, here or on a computer that shares, is sorted in by itself. `raptr estate share on|off` says whether your other computers may see what is here.
- `openrappter estate` searches the whole computer for agent.py and SKILL.md files, shows them, and makes a set of rappters from them by what they are for. The newest version of each is taken, the files stay where they are, and whatever may hold a password or a key is left out. Loose copies can be moved aside. `openrappter estate undo` takes either step back, and setting OpenRappter up ends with the offer to do this. A rappter with its own agents now thinks with the model and calls only what it needs.
- Ask the app for anything that stands in your own files: "How long is the notice period in my rent contract?" It looks through your Documents, Desktop, Downloads and cloud folders and says what stands there, and in which file. It asks you once before it looks. Files and folders it recognises by their name as passwords, keys or logins stay closed, and it says how many. Links that lead out of those folders are not followed.
- The gateway answers a program the way a Brainstem does in three more things: signing in (`/login`, `/login/poll`), answering a question only once when it is sent twice (`idempotency_key`), and calling one off (`/chat/stop`). It is the first step towards one OpenRappter: the app's window needs them.
- `openrappter gateway status` says whether OpenRappter runs, where, and whether it starts with the computer. It started a gateway in that window and stayed there.
- **After you approve what it wants to learn, it does that at once** and says so in the same conversation, on the web page or Telegram. Nobody has to come back and say "go on". It does what the card names and no more: the new ability is used when somebody asks. A version that fails its trial is written anew, with a card of its own. A no does nothing, and an answer counts once.
- A call to OpenRappter's own `/chat` can name an AI by its guid, as a Brainstem's can: as `user_guid`, as the first message, or as a message that is only the guid. That one AI answers, with only the agents in its folder and with its own memory, which it shares with the Brainstem. Moving a file into that folder or out of it counts from the next call.
- **The gateway hears its own complaints.** It says plenty about what goes wrong, and in the background nobody read that: one copy repeated a channel error 395 times. The same complaint three times over an hour or longer is now a finding, and so is a test that only passes when it runs alone. So the builder has work that nobody had to write down.
- Helpers: several of them look into different questions at the same time and bring their answers back. They read and search, and can change nothing. It is one agent file, `organs/helpers/helpers_agent.py`: put it into `~/.openrappter/agents/` and take it out again as you like.
- `raptr -p --look "…"`: one task that may read and search, and cannot change anything.
- "How long has this computer been on?" and "how much memory do I have?" are answered at once, also with no AI.
- "How long until 5 pm?", "how long is left on my timer?" and "what's on my shopping list?" are answered without an AI, also when nothing is on the list.
- The note of the week says how many questions you had to answer, about what, and how many it was in the time before. It is the number that OpenRappter is judged by: the fewer the better.
- Every session that builds here reads the owner's principle first: the human is the bottleneck. Decide and report, ask once for a whole kind, and treat each wait for the owner as a fault to design away. What is reserved for the owner stays so until they hand it over by name.
- **OpenRappter is at hand in your other AIs.** At the first setup it asks once whether it may be there in Claude Code, Codex, GitHub Copilot, Gemini, Cursor and Claude Desktop, as far as you have them. Then each of them finds what you told the others, knows what all should know, and can use the agents you have. An AI needs one yes of yours before it reaches your computer that way. By hand: `raptr connect`, and `raptr disconnect` takes it out of their settings again.
- Scheduled jobs go on when the AI account has nothing left. A job that names its steps (`Health look`, one on each line) is done by the agents and asks no AI. One that took the same steps twice running is repeated without an AI. Any other waits and is done once an AI answers; it is no longer marked as failed.
- A scheduled job you asked for in the window shows what it found on the screen, and one you asked for in the chat says it there. Before, only Telegram heard of it.
- A job that came due while this computer slept or was off is done once it is back, once.
- The dashboard's Scheduled jobs page offers three ready-made jobs that need no AI: "Is this computer well?", "What can go from the disk?" and "The week on this computer". It says which of the others need one.
- Just ask: the main chat gives a question to the rappter whose work it is. You no longer have to know or name which one.
- Every rappter can look after its own computer, also with no AI: `Health` (disk, load, memory, failing jobs), `Jobs` (start what failed again), `CleanUp` (old download caches) and `ColdStore` (a folder to your own private GitHub repository, every file compared, then the Trash, and back). Each is one `agent.py` that also runs in any Brainstem. What removes or restarts something asks you on a card first.
- These files can be swapped while OpenRappter runs: they lie in `~/.openrappter/body/`, and an update leaves what you changed or removed alone. An `agent.py` that says `"replaces"` can take the place of a built-in agent, which comes back when the file goes.
- When one of your agents or skills has what looks like a real password or key in it, `raptr estate` and the chat name the file and the line, never the thing itself. Files that only speak of a password are counted, as before.
- One question finds what any of your AIs knows on your other computers too. A paired computer asks you on a card before it tells another one anything; one that you pair later asks anew. It looks for itself, and copies nothing. `WhatTheyKnow stop` there ends it.
- **An AI you add later is connected by the same yes.** When you said at the first setup that OpenRappter may be at hand in your other AIs, it now also goes into one you install afterwards, and tells you in the note of the week. What you took it out of stays without it, and `raptr disconnect` ends it for all.
- **What it learns is tried before it is kept.** From the wish alone, one request and a text its right answer must have are written, and a second session works the answer out again; when they differ there is no trial. Whoever writes the code sees neither. After the card is approved the new agent answers that request behind a wall: a process that can read and write in one empty folder and nowhere else. When it is wrong it is taken away, and the next version hears what it said. After two failures the card shows both answers and the person decides. What reaches the network, other programs, packages or the environment is not tried, and the card says so. Code that reaches nothing outside for a task that needs it gets no card at all: it could only say that it did it.
- **It looks whether what it learned still works.** The trial an ability passed is kept in a private list, for exactly the code that was learned. When the ability is used and was last found right more than three days ago, it is asked its trial again behind the same wall. When it is wrong by then, the answer says so, and a new version is proposed with a card. The old one stays until the new one is approved and has passed, and is kept beside it.
- **"That is wrong" mends an ability.** `LearnNew` can write one it learned anew, from what the person says is wrong with it.
- **It notices what it cannot do, and learns it.** When an answer says that an ability is missing, that is remembered in the home folder. When it is asked for again, the answer offers to learn it, and a card comes before anything new runs. The card says what the new code reaches: files, the network, other programs.
- **Your life is the test.** OpenRappter remembers the last ten different calls that worked for each agent it grew, on this device only and without what looks like a key. `absorb collapse` tries every version on them, and one that breaks by its own fault scores lower. One that says it could not do it loses nothing, and an agent that needs files or the network is not tried, so pretending wins nothing. It does not tell whether an answer was right.
- **A change can be run on a live member before it is offered.** A trial sets up a throwaway member with a home, a port and stand-ins of
  its own, lets main update itself to the change with the real updater, updates once more with the change, and goes back.
- **The Mac app is tried on a real Mac every night.** GitHub installs OpenRappter on a Mac that has nothing on it, builds the menu bar app, starts it and checks that its gateway answers. Before, the app was built only when it changed, and never started.
- `scripts/main_is_well.py` says whether `main` is well before anything more is merged: it goes by the last real answer of every check, so a cancelled one does not hide a failure, and names the changes that may have broken it. While `main` is broken, only the mend or the undo goes in.
- An agent that cannot start because a well-known Python package is missing gets it, after one yes on a card for all of them. They go into a folder of OpenRappter; your own Python stays as it is. Take it back: `raptr estate mend --undo`.
- Three more everyday questions are answered without an AI: "what reminders do I have?" in the ways people ask it, "how is the battery?", and "what time is it in Tokyo?" for the cities that time zones are named after.
- A reminder can be moved: "change my pill reminder to 9", "move the bank reminder to Friday". With only an hour it stays on its day, with only a day it keeps its hour, and one that comes again keeps its days. "To 9" for one in the evening means 9 in the evening.
- "Snooze", "snooze for 20 minutes" and "remind me again in an hour", in the chat where a reminder just came. Neither needs an AI.
- "What are my notes?" and "delete my note about the milk" work without an AI. When more than one note fits, it asks which one is meant and takes none away.
- **You hear of a broken agent before you need it.** The note of the week names agents that cannot start, and why: a package that is missing, or a file that is no Python. Each is told once, five in a week at most. "What needs me?" shows them as long as they are there. The files are only read for it, and nothing in them is run.
- A Network agent that needs no AI: whether the internet answers, whether this computer, your router or what lies behind it fails, and which drops there were. After your yes it turns a Mac's Wi-Fi off and on when that can help.
- The ready-made job "Is the internet there?" looks every minute and speaks up only after a drop. Any scheduled agent can be quiet in this way, with `"quiet": true` in its answer.
- When no AI can answer, it says how to see what works anyway.
- "Flip a coin", "roll two dice", "pick a number between 1 and 10", "what's the date next Friday?" and "how many days until my birthday on March 3?" are answered without an AI.
- "Note: buy stamps" and "don't forget that Kim is away" are kept without an AI. "Don't forget to call Kim at 5pm" sets a reminder, and an unclear time is asked about. Without a time, the command line keeps it and says that it will not come up by itself; a chat keeps it for the AI.
- "What's my next reminder?" and "what did I ask you to remember?" are answered without an AI.
- `raptr update` works for a copy that npm installed, which is what the app's window and the installer's npm way bring. The new release is fetched beside the running one, tried, moved into place and watched; if anything is worse, the old one comes back by itself. `raptr update --rollback` does it by hand.
- Such a computer asks once for each new release, on the phone too: Update, Not now, or Always. With Always, new releases are taken without asking.
- The gateway that the app's window brought follows the app to its version, except to one you said "Not now" to.
- "Take milk off my shopping list" works at the command line without an AI. It takes off only what stands there in just these words, and else says what does.
- "Is my computer ok?", "why is my Mac slow?", "clean up my computer" and "free up space" are answered without an AI, by the looks that are there already. They change nothing.
- On a computer with other AIs on it, the first card offers to find all your agents and skills and organize them.
- An OpenRappter answers `/chat` and `/health` as a Brainstem does: which abilities ran (`agent_logs`), which model answered, and what it can do. Whoever asks need not know which of the two it is.
- Every chat through the gateway is kept in `~/.openrappter/transcripts` as the file a Brainstem exports. `openrappter rerun <file> --with <url> <url>` asks the same questions again of any OpenRappter or Brainstem and shows the answers beside the original's.
- It knows the date, the time, the free space and the battery of its computer, and the weather, without a command that needs an approval.
- With the gateway as its one mind, the desktop app copies what it knows about you into the gateway's memory, once and without taking anything away on its side. What is private is not copied, and a question about it is answered on that computer. "What I remember" shows both; what you change or forget there changes or goes in both. A line you change into something private moves to that computer. Notes made before this version carry no mark of the talk they came from, so they are judged by their words only.
- One short note a week: what was sorted, what was mended, what was learned and what needs you. A week without news has none. "What happened this week?" tells it at any time, "no weekly note" stops it, and no AI is needed for either.
- [How the two programs called OpenRappter become one](docs/one-product.md): the app is the window, `main` is all behind it, and the next release is 5.0.0 for both.
- **One question finds what any of your AIs knows.** Ask in the chat what was said or decided, and it finds it in the old talks, memories and instruction files of Claude Code, Codex, Copilot, Gemini and the Brainstem on this computer, with who said it, when and where. It asks you once before it looks. Nothing is copied or changed, and lines that may hold a password are left out.
- **You decide which machine tries new builds.** The first was always the one with the lowest id, a random number, and so sometimes one that should never try anything. A machine with `update.onlyProven` takes only what another one has run safely, and nobody waits for it to go first.
- `raptr load maker` loads one of your rappters over your Brainstem, while it runs, beside those that are there. Each is one file that also works when you copy it into any Brainstem by hand. The Brainstem's own files are never changed; if it does not take the rappter, everything is put back. `raptr unload maker` takes it out, and `raptr unload` leaves the plain Brainstem.
- Every AI has a guid. Send it as the first message of a conversation, or as `user_guid`, and that AI answers in that conversation, with its own agents and its own memory. It is the rule of the RAPP grail, and works with the Brainstem's own page and its saved chats.
- Every guid is a room, and a room is just static data: a folder. A call that names the guid works in that folder, in a process of its own, with the AI's agents and the Brainstem's. So whatever they save, also in the background, is that AI's. No other AI is shown its memory.
- `raptr story maker` shows the whole history of that AI, as a chain in which nothing can be changed unnoticed. `--back-to 12` brings back its code and data as they were at that entry.
- **`openrappter pack` says why a machine stays on its build.** Each paired machine tells when it last looked for a new one, what it waits for in its own words, and whether it asks its owner first. Nobody has to go to that machine and look. Machines that are not paired hear none of it, and nothing about updating changes.
- **`openrappter pack` says which build each machine runs, and which one takes a new one first.** The machines had told each other so all along; nobody else could see it. It also says when no machine tries a new build by itself, and when that cannot be told because one does not answer. `--json` has it under `builds`.
- Without an AI, `openrappter "what can you do?"` tells what works then, and `openrappter "weather in Paris, France"` and `openrappter "list my downloads"` are simply done.
- The dashboard has a page "Waiting for you" with the open questions and their buttons. Every other page says at the top when there is one. Before, they could be answered on the phone, in the app and in the terminal, but the dashboard did not show them.
- When no AI can answer just now, the app keeps your question and answers it by itself as soon as one can. You don't have to ask again. It keeps up to five for a day, and it can only answer them: a kept question gets none of its abilities, so nothing is moved, sent or changed later. Private questions, and those about a file or a window, are not kept.
- The file of an AI also works where no web call reaches it, such as an app on a phone or a Brainstem in a browser tab: there it is one tool, over the same room.
- The file of an AI can be called by itself, without a model: `python3 zz_raptr_<name>_agent.py --call '{"agent": "Film", "parameters": {}}'`.
- `raptr window` opens the desktop window. The first time it fetches the one that belongs to this version, checks it, sets aside what stood in its place, and joins it to the gateway. On Linux it opens the page in the browser. There is a window to fetch from 5.0.0 on.
- A release builds the desktop window for Mac and Windows and carries it with its checksums, once the window has the same number as the package. `raptr window` is tried for real on Windows for each change to the app, and on a Mac every night.
- The Rardex: every AI is a rar, and `raptr rars` shows which there are and which of them you have met. `raptr claude`, `raptr pi`, `raptr hermes` start one. `raptr rars battle claude pi "…"` gives two the same task, and `raptr rars together claude pi "…"` lets one make the other's answer better. A new AI goes in with one line: `raptr rars meet`.
- Reminders can come again: "remind me every day at 8 to take the pill", "every Monday and Thursday at 9 am", "every Monday to Friday at 5pm". No AI is needed. The answer says when the first one comes and how to stop them. If the computer was off or the chat not connected, one reminder comes for all that were missed. Other ways, such as "every other week", are refused in plain words and nothing is set.
- "Remind me tomorrow at 9 to call the bank" works: once, at that time, in the chat where you asked, and with no AI. "What are my reminders?" lists them. On a Mac or Linux computer, one set in the web chat or in a terminal is shown on the screen too.
- `openrappter status` says whether OpenRappter runs, where, and how to start it.
- **One card to start from.** `cards/build.py` makes a RAR card that holds the grail frame and the code it was written beside. Handed to an AI, or loaded into a Brainstem or OpenRappter, it says where to pick up, and it can lay out the whole code with no network. `docs/lineages` keeps the frames, and CI checks them.
- `Skills`: OpenRappter can now read the skills that come with it and your own in `~/.openrappter/skills`, in the chat and with `openrappter tools run Skills`. A skill that another pack member sent is marked as such and takes the place of none of yours. Before, the Skills page listed them and nothing could use them.
- The Logs page shows what the gateway says, with a search, "Only problems" and Copy. Before, it was always empty.
- A reminder that comes again can be left out once or paused: "skip my pill reminder today", "pause my pill reminder until Monday", "resume my pill reminder". The list of reminders shows until when it is paused.
- `raptr status --json` tells a script or another AI whether OpenRappter runs, is signed in and has a local model.
- `raptr` says when a command of the AI left something running, such as a server: how many in the line below, and when you leave, which command it was and how to stop it. On Windows it does not say this yet.
- Sums and days without an AI: "what is 12 * 7", "15% of 80", "what day is January 3", "how many days until Christmas".
- In the terminal, `/init` lets the AI look at a project and write its `AGENTS.md`, or mend the one that is there.
- `/context` says how long the conversation has become, and what of it is files, answers and questions.
- Ctrl+O shows all that came of what the AI did for your last question.
- `raptr` in the terminal asks you before a command such as `npm test`, instead of not running it: yes, yes for exactly this one until you leave, or no.
- `raptr` in the terminal: drag a picture into the window, or name it with `@`, and the AI sees it.
- `raptr` in the terminal: Shift+Tab lets the AI plan without changing anything, its steps are listed while it works, and Up and Ctrl+R find what you sent in earlier sessions.
- `raptr` in the terminal: `/undo` takes back what the AI changed in files for your last question. What you changed since stays.
- `raptr` in a terminal now works like the other AIs that live there: a box to type in, each step shown while it happens, Esc to stop, messages that wait their turn, `@file`, `!command`, `/commands` with Tab, and conversations to go on with (`raptr -c`, `/resume`). It reads the notes of the project you are in (`AGENTS.md` or `CLAUDE.md`).
- `raptr -p "…"` does one task with all its tools and prints only the answer. It takes what is piped in, and `--json` gives the steps too. `-m` chooses the model.
- The Shell agent can change one exact text in a file, search files, and read a long file page by page.
- The code of the desktop app is in this repository now, in `app/`, with its tests. See [one OpenRappter](docs/one-product.md).
- Whoever is signed in to the desktop app is signed in for `raptr` too: its sign-in is borrowed, never copied, when there is no other.
- **OpenRappter keeps its own lore.** From 23 December 2026 on, every change to it is written into one log of RAPP frames: when, what, how much, and in the words the change was announced with. It is taken from git and checked against it, and grows every night by itself. Read it with `python3 scripts/lineage.py lore read`. See [Growth](docs/growth.md#the-lore).
- [The product](docs/product.md): what OpenRappter is for on one page, the eight things that must hold, and where each one stands today.
- **The window keeps its hands.** Since one assistant answers in the window, in the terminal and on the phone, a question in the window reached one that cannot look into the calendar, prepare a mail, make a Word file or press a button. Now the window says with each question what it can do. When the question needs one of these, the gateway gives it back unanswered, and the window does it as before, with its own cards and its own rules for what is private. The next question tells the gateway what was said meanwhile, without the words when they could be private. When no AI could answer in the window, the gateway is asked once more and does what it can.
- `POST /chat` takes `hands`, a list of `{ name, description }`, from any program that asks. The answer is then either as always, or `{ "handed_back": "<name>" }` with nothing done and nothing kept. What was then answered there it can tell with the next question as `meanwhile`, a list of `{ id, user, assistant }`: each is taken in once and shown in no file. The name and description of an ability learned here go along only when nothing in it is private.
- **A skill for one of your AIs helps in the others.** What you have in the skills folder of Claude Code, Codex, Copilot or Gemini is now found by OpenRappter, and by the AIs it is at hand in, and read where it lies. It asks you once first, also when you already let it look into their talks. Lines that may hold a password are left out, and nobody is told in a chat such as Telegram.
- `raptr` in the terminal can think with your own Claude Code: `/model opus`, `fable`, `sonnet` or `haiku`. It counts on your own plan, OpenRappter never sees that sign-in, and Claude uses the tools of raptr, which ask you as ever.
- The raptr beside your line shows when something is done or went wrong. `/buddy` pets it, and after `/buddy clicks` a click does.
- "Set a timer for 5 minutes", "set an alarm for 7 am" and "wake me at 7 tomorrow" work without an AI, and so does "cancel the timer" or "forget my reminder about the bank". A reminder on a Mac now comes with a short sound.
- A live trial also tries what a change must still refuse: a caller without the token, an update while the gateway is reserved or a card needs it, and keeping a build that dies soon after it came up.
- A live trial asks the gateway in the background for the token too, which is the one members run. Only the one started by hand was asked.
- `scripts/main_is_well.py --undo` opens the undo as a pull request when `main` is broken and one merge alone can have done it. It merges nothing, guesses nothing when several may have done it, and offers the same undo once.
- "10 miles to km", "what is 72 °F in celsius" and "how many feet are in 3 meters" are answered without an AI, for lengths, weights and temperatures.
- **"Always, once proven" on the update card.** One tap, also on the phone, and from then on that machine takes every build another one has run safely, and never goes first. Before, somebody had to edit `config.json` on each machine. It is offered only while another machine is there to go first.
- "Add milk to my shopping list" works without an AI, and "what's on my shopping list?" tells it.
- Look in while an AI works on its room's computer: the screen names what it does and shows it. *Record* keeps what is done on the screen as one HTML film in the room's folder, with a pointer, captions and chapters. It plays in any browser and fetches nothing. *Save as video* in the film makes an MP4 of it, which also plays in a message.
- "What's on today?" and "what reminders do I have tomorrow?" tell the reminders that still come on that day. Without an AI, "what do I have to do today?" shows the to-do list too.
- "What needs me?" names the questions that wait for your answer and the background jobs that fail, and "which version are you?" says whether a newer one is out. Both work without an AI.
- The desktop app uses the gateway as its one mind (`"gateway": false` in its `settings.json` turns that off): a question in the window goes to the same assistant as one in the terminal, and signing in and calling off go there too. What is private stays with the AI on that computer, and is kept where the gateway does not look.
- The gate for private things finds two more: a password that an ability is handed (`{"password": …}`), and an account number written in groups of four.
- With the switch turned off again, the window shows what was said here; what the gateway answered meanwhile stays in the gateway's own talks.
- The app's window (switched off until 5.0.0) installs OpenRappter's gateway by itself on a computer that has none, with the installer it carries. Until that is done, and beside an older gateway, it answers with its own mind. The installer adds one line to the shell's start file, so that `raptr` is found in a terminal, and on Linux may point npm's global folder into the home folder. A `raptr` from before 5.0.0 is not started, told or changed.
- On Windows the window that `raptr window` put there follows when OpenRappter updates itself. An open one waits until nobody has touched the computer for five minutes, a closed one stays closed, and if the new one does not start, the old one comes back. On a Mac the app renews itself, as before.
- Every night a clean Windows machine installs OpenRappter from nothing and uses it, as a Mac does already.
- `openrappter agents`, `jobs`, `stop`, `logs` and other words people try say which command does that here, instead of asking the AI.
- `openrappter tools Git` shows what goes into that one agent.
- **It can use your own signed-in Chrome, and upload to YouTube.** The browser it had was a separate one, signed in to nothing. Now `Browser` with `signed_in` uses yours, through the RAPP Copilot in Chrome extension, which you load once. `YouTube` uploads a video to your channel. Every click there and every upload has its own card, which no setting and no earlier yes answers for you, and a retry never posts the same video twice.
- **An instance looks at the machine it lives on.** `openrappter device` finds the jobs that run there by themselves and says which of them fail or hang. A resting gateway looks once an hour and says how many need a hand. Names stay on the machine. On its first Mac it found 72 jobs, 6 of them in trouble. The first step of taking in what a device already has ([docs/device.md](docs/device.md)).
- **How software that builds itself is grown.** `docs/growth.md`: the pattern OpenRappter is built by, for any project that AI builds: what starts a change, what attacks it, how it spreads and goes back, and what stays with the person.
- **The builder repairs its own pull request when its checks fail on GitHub.** It asks for the check again first; when it fails twice on one commit, the writer gets what failed, on top of today's main, and the same checks and second reader follow. Two repairs at most, and none once a person has a hand in it. See `docs/builder.md`.
- **Paired members share their work lists.** `openrappter findings --pack` shows what went wrong on every member, and a member whose builder is on tells the others what it fixed. With `builder on --pack` it also works on their faults; a person merges those. A member takes its own names and folders out of the text first. See [docs/findings.md](docs/findings.md).
- **Outdated CI runs are tidied away every hour.** 86 runs for closed pull requests and old commits had held the macOS runners, so nothing newer could finish. See `docs/homeostasis.md`.
- **Auto-approve mode.** `openrappter needs auto on [--for 2h] [--tasks]` is a time-boxed switch per machine. It answers fold, collapse, restart, tidy and update cards (tasks from paired machines only with `--tasks`) and leaves single steps such as a shell command, large items, paid, publish, delete, remote creation, memory, invitations, unknown joins and everything else to the owner. See docs/stand-in.md.

### Fixed

- In the app, a renewed GitHub sign-in is saved also when another sign-in is saved at the same moment, or when another program on Windows has the file open just then. Before, it could be lost, and you had to sign in again.
- The app no longer says for a moment that you are not signed in to GitHub when one of your sign-ins ran out and another one is good. Two looks at the start could put the one that ran out back in its place, and on Windows the good one was not written down while another program read the file.
- **A separate browser opened while the last one was closing can be closed again.** It used to stay until the gateway ended. A site that answers with a protocol nobody asked for is reported at once instead of never.
- **A paired machine that is busy no longer counts as a fault of this one.** When it asked for a pause, that was logged as a warning, which could become work for the builder. It is still in the log.
- Health called "not busy" a failure, every channel counted as set up, and the version shown was an old one.
- What did not work on Scheduled jobs was told only to the browser's console, and one click removed a job for good.
- A job that is exactly the name of a tool without actions, such as `ThisComputer`, needs no AI model.
- After OpenRappter was restarted, an open page got no more chat answers as they came, and gave up connecting after a minute or two.
- A job for Sunday written as day 7 never ran. A schedule that never comes due, such as the hours `22-6`, is refused with what to write instead.
- When the main chat gives something to one of your rappters by itself, that rappter's own Python tools ask on a card, with *Always* as a choice. So a web page or a mail that the chat has read cannot make a rappter send or change something without you. A message that begins with the rappter's name (`ask maker to …`) works as before.
- A web page could send the `Web` tool on to an address of your own computer or network, and get what stands there. Each address is judged now before it is opened.
- One web page could keep the `Web` tool, and with it everything else, busy for a very long time. Its words are taken out in one go now, and a page that never answers is given up.
- `openrappter tools --json list` lists the tools.
- On Windows an update that was cut short no longer makes the next one fail with "EBUSY". The build it had started goes on for a while and holds its folder; the next update waits for it, three minutes at most.
- **A frozen gateway starts again by itself.** A gateway that crashed was started again, but one that was alive and answered nobody stayed that way until somebody came to the machine. Now it ends itself after ten minutes without coming round, is started again like after a crash, and writes down which programs it was waiting for.
- One damaged line in the notes of a room's computer no longer hides everything else its AI did, and two calls that start in different folders no longer write those notes, or what an AI remembers, at the same moment.
- When OpenRappter needs more than a few seconds to find or start its mind, the app now says that the first time can take a while. The words were there, but nothing ever showed them.
- On the Mac, what you were typing in the small window was lost when the line above it changed, for example when OpenRappter had found its mind. The words and the cursor stay now.
- `openrappter "How do I make my website load faster"` ran the Web agent, and "Write a message to my landlord" the Message agent, because an agent's name was found inside the words. A name now calls its agent only when the message begins with it: `git status`, `use Web`, `ask HackerNews`. The words that call Shell and Memory have to be whole words as well: "tools" and "education" ran Shell, because they hold `ls` and `cat`.
- The nightly tests on a Mac and the nightly day of trouble run also when GitHub leaves out their turn: the pass that tidies the checks starts them once a day has gone by without one.
- When the owner changes the pack's yes to a joining machine into a no through Python, that machine is unpaired too: within seconds by a running gateway, else when the next one starts. Before, it stayed paired.
- After a long paste was deleted from the line again, a file named with `@` in the same line did not go along with the question.
- What the AI did with a single address was shown as "1 addres".
- On the Mac, another card could take the place of the one you were looking at within three seconds of a press, with its "Allow" where your button had been. A card that still waits for you now stays, as on Windows, also after "Pin", "Record" and "Details".
- After "Sign in" comes the sign-in, its code, or why it failed, also when another card waits, and at the full height of its words. "Cancel sign-in" can be pressed from the first moment.
- Background jobs of an AI over the Brainstem that hand on one job after the other are all waited for after the answer, also when they only compute.
- When GitHub had no machine for two jobs of one run, only the first was asked for again; the second stayed cancelled for good. Now both are.
- **A paired machine that sleeps no longer becomes work for the builder.** When another machine did not answer for over an hour, each member noted that as a fault of its own, and its builder could spend a build on it. It is still in the log, but no longer as a warning.
- When GitHub's `gh` command hangs, a question no longer waits for it for ever: after 8 seconds OpenRappter goes on without that sign-in.
- **Doctor tells a stuck machine from a sleeping one.** A paired machine that takes the connection and then says nothing was reported as asleep, off the network or behind a firewall. Doctor now says it is most likely stuck, and what to restart. One that is only too slow to answer is named as slow.
- **A task that never ends no longer stops a machine from looking after itself, nor the others from updating.** One question that hung kept a machine from its checks and updates for hours, and the others waited for it without knowing why. After an hour the machine goes on with its light checks and tells the others since when a task has been running. The task itself is not cut off.
- `--exec Git status` ran the `status` of OpenRappter itself.
- Git status cut the first letter off the name of the first changed file.
- A message about something that failed no longer begins with the name twice.
- The Git agent called a commit done that git had refused, and a folder without a repository clean. It says now what git said.
- A value that is no value, such as `dry_run=yes` or `count=many`, is no longer taken for "no" or for nothing when a tool is named in the chat.
- A question whether a program may use OpenRappter no longer holds back an update or a restart. It outlives both.
- Absorb no longer copies an agent, skill or note with a key of a known shape in it, such as one for Slack or Google. It is used in place: it goes on working on its own computer, and an older version of OpenRappter that still offers it is refused, while the rest of what it offers is taken in. The line about the file that your other computers see no longer holds the key either. Before, Absorb looked only for some kinds of keys and for words such as "password".
- "Delete all reminders" and "cancel all my timers" take away all that were set in that chat. With more than one set, it asked which one.
- `openrappter tools run Cron` works from a terminal and for other AIs: it asks the background service of this computer. It only said that jobs run elsewhere. The answer to a new job says when it is next due.
- A job that another member of the pack adds, turns on or runs here asks you first, as a message or a pull request does. It would go on as a job of this computer and ask nobody.
- A chat picked under Past chats opens. It opened an empty one.
- `openrappter reset` says beforehand, in its help too, that it deletes memory and saved chats.
- While a card waits for an answer it says that only Allow on the card counts; it used to ask for an "OK" in the chat, which did nothing. Asked again in other words afterwards, it makes what was approved instead of showing a new card.
- A new agent gets the name the person gave it: "called QuoteOfTheDay" made one named CalledQuoteoftheday.
- When the AI service takes no more questions for a while, OpenRappter says so with the time and answers the question then; it used to wait without a word, for hours if the service said so. It does not ask the service again before that time.
- With a Claude model chosen, OpenRappter does what it says: it used to answer "I'll read the file" and stop there, because it read only the first part of the answer.
- **A mistyped option no longer runs the command.** `openrappter update --status` updated the machine: the option was taken for one of `openrappter` itself and dropped. An option a command does not have is now refused, and so is a stray word behind `update`.
- An update that dies halfway no longer leaves the gateway down: a small helper starts it again.
- An update that dies before the new files are in place is finished by the next `openrappter update`. It used to say "Already on the newest build" for ever.
- A copy says the build its files were made from, also when its checkout is already ahead of them.
- A program that asks the app something and reads until the connection ends no longer waits on when another part of OpenRappter started in that same moment.
- The account that you pick stays after a restart. Another account no longer answers with what was saved for the one before, and removing an account removes the saved copy of its sign-in. A token of your own in `.env` is left alone.
- One odd saved chat, or one broken record of what another computer sent, no longer empties the whole list of chats or skills.
- A skill from another computer of the pack is marked as such in the list, and cannot hide one that came with OpenRappter.
- A double click no longer deletes a chat or an account.
- Notices of updates that were undone go away by themselves once a later update works.
- A question in the app that one of your own agents can answer now goes to that agent. The app often answered by itself, even when it had just sorted your agents.
- A rappter follows a skill of yours that clearly fits the request, also with a small AI that does not think of opening it.
- What a card allowed later is done in the room it was asked in, and for the one who asked. Two people in a chat app who call themselves the same get a card each. A card for a rappter's limit says when somebody else asks, and who.
- After Allow on a card that came from a question in the app's window, what the card names is done by itself, and a note says so. Before, it had to be asked for a second time.
- Rappters that were just made are there at once, without a restart, and a small AI that calls one by its name reaches it.
- Auto mode does not look through your files when raptr was started in your home folder.
- Auto mode stops less while an AI tries out what it made: it knows how the AI left each file, and that `(cd folder && ...)` moves nobody outside the brackets. A file you touch or save after that is yours again, and it asks.
- Nor does it ask before a command writes over a file that the last commit has byte for byte: nothing of it can be lost.
- Auto mode runs a command that only looks at files in the folder without a second look, and an answer by Claude Code no longer waits for Claude Code to close: together some seconds on every task.
- **The builder finishes its own drafts.** When its rounds ran out while its second reader still objected, the pull request lay there until
  somebody came. It now takes it up again at a later pass, with the objections as what is to be put right, twice at most.
- **The builder no longer competes with the machine it works on.** Its coding assistants, checks and trials now run at a lower priority on macOS and Linux, so the gateway and the owner's own programs go first when a trial keeps every core busy. The throwaway member on which a change is run for real keeps its normal priority.
- **The builder keeps its own reader's objection beside an outside read.** When somebody hands it a reading of its draft, writer and reader now get both. "Objected without saying why" no longer costs a try, since it gives the writer nothing to do.
- **A repair that settles a conflict and answers a reader at once can succeed.** It was not allowed to add a test to a file main has as well, so the first one asked for that ran out of its rounds. It may now. Main's own lines there stay as they are, but for three at most that an outside read can ask to change, and the reader is shown each line that is new or has moved.
- Switching the builder off, or its merging, also stops a merge it was just about to make.
- **The builder can settle a conflict with `main` in this package's own code.** Installing compiles the package, and with git's marks in a
  file that never went through: every such repair ended before the writer had begun, and used up one of its two tries.
- **The builder says when `gh` has lost its GitHub sign-in.** That went only to its log, so a builder that could no longer look at its pull requests looked like one that was well. `openrappter builder` and `openrappter doctor` say it now, from the second try in a row on. A rate limit or a network that is down is not called a lost sign-in.
- **`openrappter builder` says what the builder waits for**, for example that this machine is short of memory or in use. That it could not start is said from the second time on, and only while there is something to do. `npm` and assistants beside Node are found too.
- **The builder settles a conflict with main.** GitHub runs no checks on a pull request that conflicts, so nothing failed, nothing was repaired, and two of those stopped the builder for good. It now gets the files with git's marks, and the same checks, reader and breaker follow. Twice at most, and not once somebody wrote on it.
- **The builder can make a change smaller.** Told by an outside read that a change is too large, it could not take out tests of its own: a rule meant for the tests on main stopped it. The reader is asked now whether less would do.
- **The builder's reader is shown every new line in a test of main's**, also one like a line that is there already, such as `return;`. A line that skips a test is named; a test that runs on some systems only may be added.
- On a Mac without Apple's developer tools, judging a Python agent opens no window that offers them.
- **The builder can start by itself.** As part of the gateway it looked for `gh` and the coding assistants only in the folders of the system, found none, and gave up every half hour without a word, while `openrappter builder` said it was on. It looks where people have them now, and says so when it cannot start.
- **The builder may settle a conflict by leaving a file as main has it.** Where its pull request deleted a file that main went on changing, the right answer was refused as "no file changed".
- **The builder no longer throws a finished repair away because GitHub has not answered yet.** Right after main has moved, GitHub says "unknown" when it is asked whether a pull request fits. The builder took that for "the conflict is gone": a repair that had settled it was dropped as "changed hands", or not started. It now asks again for a short while, and a repair that settles a conflict is kept when there is still no answer.
- After an update that was cut short, files that somebody has built by hand since are taken for what they are. They were called the build of before, and going back later brought them instead of it.
- On Windows, an agent saves its memory also when another program has the file open for a moment.
- `raptr estate card save` makes no card of a character that holds an Amazon, Google, Slack or other well-known key. It knew fewer kinds than Absorb does. Both now also see a key that stands on a line of its own inside a program's text.
- When `raptr -p` is stopped while Claude Code thinks, Claude stops too, and nothing of the conversation stays in a temporary folder.
- What you tell about yourself is stored as being about you ("The user's name is Ana"), so a new conversation knows whose name it is.
- LearnNew no longer asks which service to use for something the new agent can hold itself.
- Asking for "everything you remember about me" gives what was stored last, also when none of those words is in it, and a full stop or comma no longer hides a word from the search.
- An agent with many right answers, such as one that tells jokes, is no longer turned down because a trial expected one certain word.
- A new agent that answers more exactly than its trial expected (6.21371 for 6.21) passes it.
- On a Mac where the app is installed but closed, `raptr status` and `raptr doctor` now say so in one line, with how to
  open it and where to see whether it starts at login, which they do not check. Before, nothing did while the gateway went on
  answering. They never open the app.
- The collapse test that repeats an identical collapse does it five times instead of a hundred. Each one judges every version afresh in the sandbox, so beside the other tests on a busy machine it ran past its time limit, and the extra repeats took no path the second one does not.
- A command that fails also tells the AI what it had printed before.
- When the AI has used up its steps for one question, it says so, and goes on when you say "go on".
- **Switching to an app brings its window up.** `activate_app` could pick a second copy of the app running without a window, and left the real one behind others. It now raises the copy that has a window.
- **YouTube uploads no longer stop at "We're still checking your content".** YouTube asks once more when its own checks are not done; the upload you already said yes to now goes on. When YouTube shows an error, the message includes its words.
- The dashboard's Connections page says which one is this page, the menu bar app or a terminal. They were all "A page or program that gives no name".
- On an iPhone or iPad the dashboard should no longer be enlarged when you tap a text field: its letters are large enough there.
- Health and Jobs say when jobs stand in cron, which they do not look at, and that `raptr device` does. Before, a cron job that fails was passed over in silence.
- **Doctor names a repair that repairs.** With `better-sqlite3` not there at all it named a rebuild, which says that it worked and does nothing.
- **`openrappter doctor` tells how much disk space is left on Windows too.** It asked with `df`, which Windows does not have, and said "Could not check disk space". On every system it now looks at the disk the home folder is on; before, it was the one for temporary files.
- **`openrappter doctor` no longer warns on a machine where all is well.** "No API keys configured" is gone where a GitHub sign-in is saved, which is all OpenRappter needs, and "Database not yet created" is gone for good: nothing ever makes that file by itself. Without a sign-in it says how to get one.
- **Doctor no longer calls a machine on OpenRappter 4 an older one.** It names the version. When no paired machine can prove a build to this one, doctor also says that it will take none by itself, where it used to promise an update that could not come.
- Cleaning up the memory (`Dream`) no longer deletes a fact because it is worded like another one. "The spare key of the house is with Sam" and the same about the car counted as one, and the older was gone. Now only the same words, from the same person and about the same, are removed; what is alike is named.
- What it removes is kept in `memory-removed.json` beside the memory file. Before, it was gone for good. Forgetting a fact, and `reset`, reach that file too.
- "Dream big" no longer starts it, and the daily tip no longer says that it runs every night: nothing does that by itself.
- An egg that was written to goes on rocking, and what is typed in the moment it opens belongs to the one that hatched.
- A word that a command does not know is answered with the command that was typed and the nearest one there is: `openrappter estate make` spoke of `estate look`.
- `openrappter rerun` with a file that is not there, or is no saved chat, says so in plain words.
- `openrappter local use` says that nothing answers at the address, or that there is no computer of that name, and where to look.
- After a look in one folder, the command that OpenRappter gives for making the rappters names that folder. Before, it would have made them from the whole computer.
- `raptr estate look --in` says when there is no such folder.
- `openrappter estate` takes your own agent before one of the same name in Downloads, also when the download is newer, and says so. It leaves out agents that another computer sent and nobody chose here.
- `raptr estate` also finds agents whose file is called `agent.py` or `WeatherAgent.py`, and the copies that browsers and file managers make, such as `weather_agent (1).py`. In a rappter each gets a name that a Brainstem loads.
- When GitHub had no Mac for the nightly install on a fresh Mac, or for the start of the Mac app, that check waited for the next day. It is now asked for again, as the tests are.
- A rappter that was never loaded over the Brainstem had no guid, so no call to `/chat` could name it. Each has one now as soon as OpenRappter has started, and `raptr load` shows it for all of them.
- **A test that fails on `main` too excuses a change only when it fails there in the same way.** `main` can be out of time on a busy machine, in a test that the change really breaks: that no longer lets the change through. A test whose failing is the fault to mend is never excused.
- **The builder no longer blames a change for a test that fails on `main` too.** A TypeScript test that fails, and fails again alone, is
  now run on a `main` without the change. When it fails there as well, the writer is not sent after it, and the pull request says so.
- `raptr doctor` sends colours only to a terminal, so a script or another AI can read what it says.
- On a computer without Node.js, the installer stopped at a home folder that was there already ("Node.js is required to inspect an existing home safely"). The app makes that folder at its first start, so its gateway could not be installed on a new computer. The installer now fetches Node.js first, checks it, and keeps it outside the home until it has looked at it. On Windows it also comes before the look, and without a question from Windows when nobody is asked.
- The first run no longer takes a model of Ollama's cloud for one that runs on this computer. Such a model is used only when you name it: `raptr local use --model <name>`.
- **Taking in a repository with many branches no longer silences the gateway for seconds.** A fold started Git twice for each
  branch, and undoing one once for each, while the gateway answered nobody; other members saw it vanish during a check-in.
  Both now ask Git once for all branches, with the same checks as before.
- "Forget everything" and "delete my memories" say that nothing was forgotten yet, what is remembered and how to take one away. The answer was "No memories found".
- "Forget everything please" no longer deletes a memory only because the word "please" is in it.
- "Keep an eye on my disk space" in the app gets an answer to that, and no longer a single look at how full the disk is.
- A command line answer from the gateway no longer says that there is no AI when one answered.
- `raptr gateway --port 5 stop` no longer stops the usual gateway: a port, an address or a token before `start`, `stop`, `restart`, `status` or `autostart` was taken and forgotten. Now nothing is done, and it says why.
- `gateway start --port` is refused. It ignored the port and said the gateway was ready. The same goes for `--token` and `--bind` after `start`, `stop`, `restart` and `autostart`: only `openrappter gateway` itself has them.
- `openrappter gateway --bind 127.0.0.1` with a token listened on every address. Now it means this computer only, as `loopback` does, and `0.0.0.0` means `all`. Any other word is refused; with a token it opened the gateway to the whole network.
- A port that is no number is named before anything starts.
- An unknown word after `openrappter gateway` is named, with the ones there are, and starts nothing.
- `openrappter lan` alone says how it is set.
- The gateway's tests clean up on Windows also when something still writes into their folder. One of them had turned `main` red.
- **On Windows OpenRappter finds the sign-in of GitHub's `gh` too,** when it has none of its own. It asked for it with a command that no Windows shell can run, so it always looked as if `gh` were not signed in. On a Mac and on Linux nothing changes.
- **What the assistant says or is asked can no longer be read as a command.** Spoken answers on Telegram and iMessage, and the Git ability in both languages, handed text to a shell. They hand it to the program itself now, and no value is taken for an option. The fix for Git had been made in 1.13.1 and never came over.
- The Git ability lost commits whose subject has a quote in it, and split file names at a space.
- A folder you unpacked can bring git settings that name programs, also in a repository inside it. Looking at it with "git status" or "git diff" started them without asking. Now OpenRappter knows which settings are harmless, and for any other you get a card that names it first. Git LFS and git-crypt go on without one.
- What was learned is named with the words its code was written for, as on the card. A typographic minus counts as one.
- A new habit is told in plain words, such as "I tell you when new files land in Downloads", and one you already have is not announced again.
- `openrappter help` and `openrappter help lease` show the help. They were sent to the AI as something to say.
- Esc in the terminal also stops an agent file that is still working, and all it started.
- "How is this computer?" is answered in words also without an AI: first whether there is room on the disk, then battery, memory, how long it has been on. It was a list of raw values such as "free gb: 22.1".
- "Weather for tomorrow" and "weather for Friday" are no longer taken for a place, and "weather for tomorrow in Paris" is understood.
- The installer works on a computer where only the desktop app (4.x) was used. It took the app's folder for an unknown one and stopped. The app's things stay where they are, also while it runs.
- A new install no longer counts as changed because of the log that the installer itself wrote.
- The jobs the `Cron` agent made in a chat were never run: it kept a list of its own. It now makes and changes the ones the scheduler runs, and they show on the Cron page.
- The self-builder counted an AI account with nothing left as a failed try and gave a fault up after three. It now uses the other assistant, or waits.
- An answer on an approval card for an `agent.py` is used once.
- "Jobs look" no longer says that no job fails when the computer could not be asked, as on a Linux server without a session. It also says how to start a failed one again.
- Health names what a computer does not tell it (on Windows: load, memory and background jobs) instead of only saying that nothing needs a hand.
- A job such as "Health look" that waits for an AI because that agent is not there any more says which agent is missing.
- **Python agents can be judged on a Mac that has only Apple's Python.** The one at `/usr/bin/python3` is a stand-in that stopped in the sandbox, so `absorb collapse` could not judge any Python agent there.
- Keeper is built and tested on every change to it. Its own checks lay in a folder GitHub does not look in, so none had ever run here.
- Keeper: `undo` after `carry restore` now does what it says. It used to answer "Everything is back the way it was" and
  change nothing. The soul, memory and agents that were there come back, and a RAR that came with the bundle is moved aside.
- Keeper: undoing a restore, a deck or a summoned card keeps a copy of any file that changed since, instead of writing over it.
- Keeper: `undo` no longer claims to have undone a restart, a bundle or a Brainstem update. It says what to do instead.
- The code for signing in with GitHub is shown also when the answer goes into a file or another program.
- A run of the live trial's own tests that was killed left their throwaway gateways running for good. Each now ends by itself after three minutes.
- When a pull request of the builder is closed because its change went to `main` as part of another one, its finding is closed
  as fixed there. The close was taken for a no, and the finding stayed open.
- When the builder looks whether the change of a closed pull request is on `main`: a failure of git, such as a full disk, is no longer taken for a no but looked at again, a line that the fix took out and `main` still has in other words is no longer overlooked, and a look that was killed leaves no folder behind.
- When your rappter has used up its steps and told you nothing yet, it now answers with what it has instead of only saying that it stopped.
- A question that is answered later, because the AI broke off, keeps what the AI had done for it already. The AI is told so when it is asked again, and not to send or change anything a second time.
- An answer that is sent later goes out five times at most when the sending breaks off in the middle. It was tried every few minutes without end, and one that had arrived in spite of the error came again and again. While there is no way to that chat at all, it still waits as long as it takes.
- A question that was put aside and fails five times gets an answer that says so.
- Telegram sends a message a second time as plain text only where the formatting was refused, not after any error.
- **Deleting a learned agent takes out that one.** It went by the name, so another agent of the same name could go instead, or one that came later was taken out again and again.
- **The card says what new code does, not what its comments say.** A word in a text or a comment counted as a module, and such a "package" was installed.
- **What it learns works.** LearnNew had no model, so a learned agent only repeated its input, and nobody could use it before a restart. It now writes with the model that answers, throws away code that is no program or does not load, and the new agent can be used at once in every conversation. Packages go beside the agent, not into the folder the program was started in.
- In the conversation in the terminal, Ctrl+C leaves also when what you stopped does not end. Before, every further Ctrl+C was ignored.
- Where OpenRappter does not run, every hint names `openrappter gateway start`. Some still named `--daemon`, which holds the window.
- `openrappter tools --json run Memory list` runs, and `openrappter tools runn Memory list` asks whether `run` was meant.
- A hint that names the web page names the port that is set.
- A letter you ask for in the window is a whole letter also when a small AI on your computer writes it, without remarks on how many words it has.
- A file the AI keeps in "OpenRappter Files" no longer lands in a second folder of that name inside it.
- A letter you ask for is as long as it needs to be, ends with your name, and nothing is said about how many words it has. For that the name of your account on this computer goes to the AI that answers you, never with a guest's question.
- After your agents were organized, "get what my agents need" gets the packages that some of them miss. It asks first. Before, only a terminal command did.
- A file you ask for without saying where lies in "OpenRappter Files" in your home folder. Before, it could land in a hidden folder or nowhere. Commands begin in the same folder.
- What is written out before a tool is used, such as a letter that is then saved, stands in the answer.
- The clean-up after a killed builder follows no link, knows a member that was started with an older Node, and keeps its note until nothing of that member runs any more.
- A builder that was killed in the middle of a live trial left the throwaway gateway running. The next trial ends it.
- A gateway that stops no longer ends the Mac's iMessage service when its own home has none set up.
- `openrappter login github` signs in with GitHub, as `openrappter login` does. It opened a page that works only with an app of your own registered there.
- `openrappter channels` leads to the Channels page.
- A long text pasted into `raptr` is there at once. With 20,000 letters it stood still for several seconds.
- The lore checks out with any version of git. A newer one writes the time of a change in UTC as "Z" and not "+00:00", so a true frame counted as altered.
- **The Mac app can start its gateway again.** `openrappter` refused the words the app starts it with (`--daemon --port 18790`), so the app worked only where a gateway was running already. An app that is already installed works again once OpenRappter itself is updated.
- `scripts/main_is_well.py` could not tell for 60 merges whether main is well when a run on main was cancelled before its matrix had names.
- On Windows, an agent no longer loses what it wanted to keep when another one writes the same memory at that moment.
- A message with tens of thousands of spaces or marks in a row no longer keeps OpenRappter busy for seconds when no AI answers.
- An empty answer of the AI, or a sign-in that was broken off, is told as such, and ends with exit code 1.
- A scheduled job no longer counts as done when one of several things you allowed broke off.
- The line "Using the global brainstem's Copilot sign-in" no longer stands in the output that a script reads.
- `openrappter status` and `openrappter doctor` say when the AI service takes no more questions, and until when. They said that all was well.
- `openrappter doctor` sees the sign-in it uses from your Brainstem, and no longer warns that nothing was remembered yet.
- After a limit, an account you switch to is asked at once. It was told that it had no questions left, which was true of the other one.
- **A paired machine that hangs no longer fills the log of a Windows machine.** Windows can report "no buffer space" for the connection. That now counts as no answer, like the other ways a machine can be out of reach: it is said once in ten minutes, not at every check-in, and the other ways to reach that machine are tried.
- The hidden command `raptr channel` is gone. It never worked, and would have put your changes aside and moved OpenRappter to another branch. `raptr update` gets new versions, tries them first, and goes back by itself.
- **A copy that cannot update itself is no longer first in line for a new build.** One without a git checkout told the pack that it follows builds, so `openrappter pack` could name it first and the others waited up to a day for it. It now says that it is updated by hand.
- With only the address of a local model server and no name, OpenRappter takes the first model there that can hold a conversation, and never one of Ollama's cloud. When there is no other, it says how to choose one of those on purpose.
- `raptr local setup --model` refuses a model of Ollama's cloud, which cannot be downloaded, and says how to use it.
- Names such as "democracy-7b", or a file in a folder called "clips", no longer count as models that cannot talk.
- A new install of the app no longer lists a model of Ollama's cloud as a helper on this computer.
- A press in the first half second after another card came is not taken as an answer to it, in the small window and in the chat window. The card before it can be over, or the window can come up, just as you press something else in that place. The page of questions on the dashboard already did this.
- In the chat window on the Mac, a card you are looking at stays while it waits, and the steps of a sign-in follow in its place, as in the small window. Its other buttons work again after a press that did not end it, such as "Cancel sign-in" after "Open GitHub".
- When the builder was killed at the very moment it started a program, that program could run on with nobody to end it. A program now begins only once its watchdog knows about it.
- **An answer read aloud in the terminal, and the format a spoken text is asked for in, cannot be read as a command either.** A contact's name on iMessage cannot end the text it stands in.
- **Two machines no longer wait for each other with an update.** One that takes only proven builds saw no other machine but the one that waited for it in turn, and both stood still for most of a day. Nobody waits for such a machine now.
- **A reminder no longer holds up updates.** The card that says somebody is at a machine where hands are needed kept every update there waiting for up to four hours. Its answer is heard after a restart too.
- "Remind me to take the pill every day at 8" set one single reminder. It is now seen as one that comes again.
- The npm package brings the control panel along. Built on GitHub, it would have come without the page that the gateway shows.
- Without an AI, what you ask in the app's own window is understood as well as in a chat: timers, notes, and what you told it to remember.
- Asked in a chat, OpenRappter tells whether a newer build is out, as `openrappter update --check` does. It compared version numbers of releases before, and so said "You are on the latest version" to copies hundreds of builds behind.
- One program cannot use up the AI for everybody. One that asked in a loop closed it for hours. A program now gets 120 answers an hour for each conversation through `/chat`, and 60 through the `agent` method, and all programs together 240; after that it gets an error with the time it may go on. People in the chat window and in channels are not counted.
- While the AI is closed, 10 questions of a chat are kept, and it says so when it did not keep one. When the AI opens again, each chat gets one answer in turn. A line in the list that was cut off no longer stops all the others.
- What ran for one question is no longer mixed with what ran for another that was asked at the same time.
- Plugin for Claude Code: when several windows asked for the install at the same moment, a second installer could start beside the first.
- An account that signs in from the terminal or by iMessage stands under its GitHub name on the Accounts page, and a new sign-in replaces its line. It had a number for a name, and one more line for each sign-in. Lines with a number from before stay until you remove them.
- A sign-in renewed by iMessage is still the one in use after the next start.
- The app's gate also knows a note about you as yours ("The person has …"), the code of an alarm or a door, phone numbers written in groups with their country, and an IBAN in small letters.
- What your computers did in the week, and in which file a key lies, is no longer told in a chat such as Telegram when the answer comes later because no AI was there. At once it was not told before either.
- An agent or skill that `raptr estate` gets from another of your computers is held to the same rule as one found here: a file with a key of a known shape in it, such as one for Slack or Google, is not taken. Before, only the computer that sends it looked for those.
- An answer from memory no longer has technical details under it.
- "Git is great" and "Web pages are slow" no longer start the agent of that name.
- **Two first requests to the separate browser at once share one.** Each used to start its own, and the first stayed until the gateway ended.
- On Windows, the guard that keeps an assistant's file tool away from approval cards and settings goes by where a file is, however its path is written. What does not say where it lies counts as protected.
- The first meeting (`openrappter onboard`) answers what needs no AI while the AI service is closed, says until when it is, and shows what works without one. The first question was lost, also "How is this computer doing?".
- **A slow git on this machine is no longer blamed on another one.** When a program that OpenRappter ran during a check-in took too long, the log and `openrappter absorb scan` said that the other machine did not answer. They now name the program that failed here.
- The page about [the stack](docs/stack.md) said that OpenRappter stands beside the Brainstem and has nothing to do with it. It is built on it.
- "Sign in" on the card "I can't think yet" did nothing when another card arrived behind it at that moment.
- A sign-in card that was drawn before its code arrived stayed without it when another card arrived. Now it is drawn again with its code, in the same place.
- On a network that takes a question and never answers, the sign-in to GitHub Copilot waits 10 seconds instead of minutes, and then your own model answers.
- An answer that breaks off on its way is asked for once more, and then of your own model. It was an error at once.
- Without a network your sign-in to GitHub Copilot stays as it is. Another token of this computer, such as the one of `gh`, could be saved over it, and the service started signed out.
- A sign-in made on a bad line is kept, and the code you typed is not lost.
- A build that one machine cannot take for a reason of its own, such as dependencies that do not install, no longer makes the
  whole pack wait. That machine tries again by itself after two hours, or at once with `openrappter update`.
- `raptr pack tend --json`, `raptr pack dig --json`, `raptr pack waiting --json` and `raptr pack harvest --json` work as the guide says. They ended in "unknown option".
- The dashboard's Pack page no longer says "Nothing. All goes on without you" above a list of things that wait. It says in plain words how each computer is, and shows what it noticed.
- With only one computer there is no "Check LAN pairing" any more. With several, the one that cannot be reached is named.
- **`openrappter pack` no longer says the others follow when none does.** With every machine updated by hand it said "Update one by hand; the others follow.", and the rest stayed on their old build. It now says to update each by hand.
- Control panel: the list under Connections no longer blinks to "Loading" each time something connects, and says so when it cannot be read. Before, that looked as if nothing was connected.
- Control panel: the Debug page can be read on a phone.
- `openrappter "remind me tomorrow at 9 to call the bank"` says that nothing was set. It searched its memory and ended as if all was well.
- `openrappter "what is the weather"` asks which place, with an example. It said that the task had failed.
- A step of growth that an outside read found wanting is kept with its whole text and file, and `openrappter builder prove` asks the breaker about that step, with its "Done when" and "Leave alone", as the build did, and no longer as a fault.
- Python: `openrappter "a sentence"` works. Before, only `--task "a sentence"` did.
- Python: without an AI, a stray word no longer starts an agent, a question is answered from the memory when the answer is there, and otherwise it says that no AI answers. What failed ends with exit code 1.
- Restarting the gateway finds the one that runs also on a computer with very many programs, and starts no second one beside it.
- **The stable channel follows this program.** The app has its releases (4.x) in the same repository, and `raptr update` on the `stable` channel took the newest of those for its own next version. It now takes only releases that are part of `main`. A copy already on `stable` gets there by updating once on the `main` channel.
- **A release no longer takes "Latest" from the app.** Its download links lead there. The release page says what is new in plain words instead of listing every commit, and a tag that differs from the version in the packages makes neither a release page nor an npm package.
- On Windows, where a reminder shows no notice on the screen, the answer says where it can be seen.
- When an update is cut off half way, the program that puts the old files back now waits for a file that Windows still holds, for up to half a minute. Before, it could end there, and no gateway was started. When another update begins meanwhile, it leaves everything to that one.
- **An update that takes the gateway down no longer leaves it down.** The build before was put back on disk, but the gateway was not started again where no service does that (Windows, or a copy without autostart), so the machine was out of reach until somebody was there.
- A shell command with a second line, or one that starts a file named like a safe program (`./ls`), no longer runs without a question.
- `openrappter bench list` says so when nobody is working on something. It printed nothing.
- `raptr onboard` no longer writes over settings it cannot read, for example with a comment or a missing bracket in `config.json`. It leaves the file as it is and says which file to mend.
- `raptr status` still answers when the settings cannot be read or a value does not fit, and says so; other commands name the file and the reason.
- Settings are saved whole or not at all: a computer that stops meanwhile no longer leaves half a file.
- `openrappter login` no longer replaces a token of your own in `.env`.
- After `openrappter login`, or a sign-in from your phone, the running gateway answers with it at once. It needed a restart, and said until then that nobody was signed in.
- The Accounts page shows a sign-in made in the terminal, and no longer loses it with the next change there.
- You are asked to sign in again only when GitHub refused your sign-in. A model that is gone, or GitHub being out, no longer says "token expired".
- A letter you ask for is no longer signed with your rappter's own name when it does not know yours.
- Asked how your Mac is doing, it no longer says that memory is nearly used up when there is plenty: it now counts what macOS gives back when a program needs it.
- On Windows the list of skills no longer holds up everything else for about a second each time it is asked for.
- A Telegram bot that was disconnected while it connected or listened stays disconnected.
- `~/.openrappter/.env` can also be saved where it cannot be replaced, such as a single file given to a container.
- The npm package holds the skills. They were missing in it.
- What you type while `raptr` is still looking for something to think with is kept: it stands in the first question.
- The egg in the app shows no line before it cracks.
- Apps that `raptr` opens on a Mac without developer tools find those tools by themselves once they are installed.
- `raptr join` with an address or an ID that cannot be right turns nothing on any more. Before, it turned the LAN on first and then said no.
- `raptr -p "what can you do?"` without an AI now names commands you can type, and not what to type in the conversation.
- One Ctrl+C no longer leaves the conversation when the hint "Ctrl+C again to leave" is gone.
- The terminal says how many questions went to the helpers, instead of an empty pair of brackets.
- An agent file that stops a child it forked keeps its answer.
- After a paste whose end got lost, "Ctrl+C again to leave" no longer stays on the screen.
- **A gateway run from source no longer holds up the pack.** It never updates itself, but told the pack that it follows builds, so the others could name it first in line and wait for it. It now tells them that it is updated by hand.
- **A gateway stall no longer blames a check-in that has already ended.** Once the first check-in had started, every
  later stall was put down to "check-in", whatever was running. Now a stall is named after what ran for most of the
  time the gateway did not answer: "check-in" when one was in progress, "between check-ins" otherwise.
- Linux: after an update the gateway could stay down when it was started in the moment the old one was still ending. It is started again now.
- A gateway that started while the disk was full can be stopped again, and updates go in. It writes down its run as soon as there is room; until then a stop asks the gateway itself which run it is.
- `raptr estate log` says when nothing was made or moved yet. It printed nothing at all.
- The daily tip about what went wrong names a command that works. It named a file that is no longer written.
- **The gateway goes on answering while the builder looks for a step of growth.** With `--grow` on and nothing broken, a
  resting pass read each file in `growth/` with a git of its own and let nothing else run meanwhile. On a busy machine that
  can add up to seconds in which the other members get no answer.
- Two settings saved at the same moment could lose one of them, and now and then the GitHub sign-in in `~/.openrappter/.env`. They are saved one after the other now, whole or not at all, and notes in that file stay.
- After a change of the Telegram token the new bot could stay deaf until a restart.
- `raptr` in the terminal no longer says before the first answer that agents which came with OpenRappter are not used. They were.
- A very long paste no longer ends `raptr`.
- **The separate browser works.** The Browser agent never started on an installed copy, because its driver was not part of the install. It now comes along and uses the Chrome that is already there. A failed click, form or page is reported as failed instead of done, a screenshot is saved where it says, `extract` and `pages` exist, and pages are only read: styles, drawings and frames used to be deleted from them. Extracting a film or sound says whether it plays, where it is and whether its sound is on. Addresses of this computer and its network are not opened.
- The chat window does what needs no AI while none answers: the time, the weather in a place, your notes, a tool by its name. Every sentence ended in an error there. "Hello" shows what to type.
- `openrappter local` suggests only a model that can talk, and puts a computer's name in quotes where it has a space.
- Where the AI breaks off after it used a tool, the chat window does nothing a second time, and says which tool it was. The gateway no longer repeats it itself either. A sentence it never got to is not left behind as something still to do.
- On a new Mac `raptr` no longer makes Apple's window for the developer tools appear when it starts.
- `raptr doctor` no longer calls ffmpeg found when it is not there, and finds the npm that came with its own Node.
- Once its mind is back, the app's "I can't find my mind" changes to "I'm ready now.", or says that a sign-in is still needed. It stayed until you pressed something, because the app did not look again while a card was open. A card that asks you to sign in also says so once you have signed in elsewhere.
- Setting up on a Mac started the background program twice, and the two fought over the same port.
- The test of a room over the Brainstem passes on a Mac too, where the temporary folder has a second name.
- When something ends `raptr` from outside, the terminal gets its mouse and its way of pasting back.
- An agent.py that is edited while `raptr` is open is taken as it is now.
- On a Mac, a daily tip with an apostrophe in it was never shown, the first one included.
- A scheduled job whose fault comes and goes all day tells you once in twelve hours, also when the numbers in its words change.
- On Windows, too, the pack says which repository is too big to send. Instead it could say `EBUSY`, because Git still held a temporary file.
- **A repository that is too big to send no longer breaks every check-in between two machines.** When more than 5 MB was new in it, git was started again at each check-in and the log said only that git had failed. It is now tried once, named in the log, and the rest of the check-in goes on.
- `openrappter tools run` and `tools show` take `--json`, which an AI adds out of habit. The answer was JSON all along.
- Every mistake at `openrappter tools` is told in JSON too, with exit code 2 (`tools list` and `tools show` gave 1), and a mistyped tool gets a suggestion.
- A new ability that answers wrongly no longer passes its trial because the random name of the trial folder, named in its answer, happens to hold the expected text.
- Builder: when another program takes the port of a trial's gateway first, the trial starts it again on other ports. Before, it waited three minutes and then knew nothing about the change.
- A live trial tries sign-in on the gateway as the service runs it and over its socket too, sees an update that restarts the gateway before it refuses, does not blame a change for a slow machine, and wants proof that the build that dies did run.
- On a Mac, the trial of a change OpenRappter wrote to itself can no longer reach the internet. Its rules said so, but left a way out open.
- The tutorial on the website shows commands that exist. It used an option that was never there and an agent you had to build; now it is six short steps, and an agent is one file that works as soon as it is saved.
- `openrappter "Greeter Alice"` hands Alice to an agent that needs one thing. It ended in a Python error.
- The documentation on the website describes the program as it is. It named a settings file, a port, variables and a "production lockdown" that never existed. A test now checks its commands, links and settings.
- The home page no longer says that nothing leaves your computer. What you ask goes to the model you choose; with a local one it stays with you.
- `openrappter login` signs you in with GitHub. It asked for the name of a service. A GitHub token of your own in `.env` stays when you sign in from a chat.
- `openrappter reset` deletes the accounts you signed in with, and `config.json5`. You stayed signed in after it.
- `openrappter needs` lists what waits for you.
- The help no longer offers `openrappter channel`, which has not worked for a long time. `openrappter update` gets new versions.
- **Two tests no longer fail by chance on Windows.** One had ten seconds for a step that takes more than eight there. The other gave up too soon on deleting its own folder.
- On Windows, words you had begun to write are still there after a question took the place of the box.
- A damaged `absorb/taken-back.json` no longer stops every look at a paired machine, nor makes an undo that worked look failed. OpenRappter names the file, and until it is mended you are asked about everything.
- A fold that only failed to install no longer counts as something you took back.
- What you took back also waits for you when a version of it wins `absorb collapse`. Before, the pack or auto-approve could switch it on again.
- A stand-in you named is no longer asked about something you took back. That waits for you, as with the pack.
- `raptr lease list` says when nothing is reserved. It printed nothing at all.
- An answer for a card that is not there, or closing a finding that is not there, says how to see those there are.
- One reservation that cannot be read no longer hides the others in `raptr lease list`.
- A command that is given a word it does not know says so and does nothing. It ignored the word and ran: `openrappter bar status` opened the menu bar app, and `openrappter gateway status` started a gateway. A script that passed a stray word now gets exit code 1.
- `openrappter bar` says that the gateway started only when it answers.
- **A good build is no longer put back because another program holds the pack port.** Where the Mac app held it, the gateway ran without its LAN listener, and every update was judged by that, and good builds were put back one after the other. A listener that was already missing before the update is not held against the new build. One that was there must still come back.
- A scheduled job no longer ends as an error when something you allowed only had to ask you for one thing more. When it did fail after asking, that is told.
- "Wake me up at 7", said after 7 in the morning, was set for 7 in the evening. It is for the next morning; a time within four hours by day is still a nap.
- A question answered from memory without an AI tells everything that fits it, up to fifty things or 6,000 letters, and says when there is more. It stopped at five without a word.
- "What do you remember?" lists what OpenRappter remembers, also without an AI.
- "Weather tomorrow in Atlanta" is understood. Only "weather in Atlanta tomorrow" was.
- `openrappter --web` opens the page when OpenRappter already runs. It tried to start a second one and ended with an error. When another program has the port, it says so.
- `openrappter visit` lists the open steps, and `openrappter peers` says how to connect computers when that is off.
- **What you have in the home folder is not taken for unsaved work on OpenRappter.** Where the home folder is itself the checkout, as `install.sh` makes it, a few files there could be offered to your own paired machines, among them questions that wait for an answer. Now only what lies in a folder of the source counts, so nothing new there can slip through. New files at the top of such a checkout are no longer offered either.
- When another computer of the pack asks this one to open a pull request or to send a message, the owner is asked on a card of its own, with all of the text, also where tasks from the pack start by themselves.
- The app window shows one card at a time, oldest first, so a question with an hour to answer stood behind notices of last week. Now a question that runs out comes first, and news with only a "Got it" comes last.
- A failed update takes the place of the notice about the one before. Where no update ever worked, those notices piled up.
- A press, or "not now", always is for the card that was on the screen. On Windows, and with Escape on a Mac, it could reach another one that had just moved in front.
- In a room's box, an application that a sentence rules out ("draw a tree, but do not use Paint") is not the one that opens, and "do not forget to …" is heard as something to do.
- The list of what works without an AI shows only sentences of your agent files that really work, and a sentence that names another agent in two words ("you tube") is left to that one.
- "What can you do?" in a chat is answered without an AI too, with what works there. Before, it was only kept for later.
- The time, the date, the free space and "weather in Paris" are answered in a chat without an AI, as at the command line. Before, they were only kept for later.
- The last lines of the installers say `raptr update` for an update. They said to run the installer again, which it refuses while OpenRappter runs.
- On Windows a gateway that crashed or was ended from outside is started again, as on a Mac and Linux, and no longer stays away until the next sign-in. `openrappter gateway stop` still stops it for good.
- On Windows a resting gateway now knows whether somebody is at the computer. Its chores wait until nobody is, and the card with the things that need your hands comes when you sit down, as on a Mac.
- A question on the command line that got no answer, or an agent that did not do what it was told, now ends with exit code 1, so a script or another AI notices.
- **Members that update at the same moment no longer blame each other's build.** A member tells the paired ones before it restarts for an update, and for a limited time its silence counts as not known instead of lost. A build that does cut a member off is still put back.
- **An update no longer waits five minutes for a gateway that was left behind.** An old gateway process that was alive but not listening was taken for the new one coming up, so the machine was out of reach for five minutes at each update. Only a process that was not there before the stop counts now.
- **An upgraded Node no longer costs the database.** After the machine moved to another version of Node, no update repaired `better-sqlite3` and none said so. It is repaired like a missing module, and left alone only when the gateway may still run with the other version; then the update says that.
- **The control panel's settings page shows your settings.** It was always empty, and saving wrote a file nothing reads, or failed. It now shows what this copy runs with: switches, amounts and a short list of fields known to be harmless; of everything else only that it is set. It does not change them: they say who may approve. Buttons that called functions the gateway never had are gone (the file editor, the skill switches and the live stream page, whose pictures never reached it). A test asks for everything the page calls, and the page's own 27 broken tests run in CI.
- **The check of the database module does no harm.** With two versions of Node on a machine, an update could rebuild a healthy `better-sqlite3` for the wrong one and leave the gateway without its database; and a machine that could not build the module took no further updates. An update is now done with the Node the gateway runs with, also when another one gave the command. The updater tells a missing module from one made for another Node, builds it where npm runs no install scripts and it was built by hand before, and refuses a build only when the module worked before and does not in the new one. Written by the builder, from an outside read of its first change.
- **The control panel is there after an install or update.** Nothing built the web page, so its address answered "Not found". It is part of the normal build now and is swapped and put back together with the gateway. A machine that cannot build it still gets its gateway.
- **Scheduled jobs from the web page and the menu bar app run.** Creating or removing one answered with success and changed a list nothing ran from. They go to the scheduler now, are saved, and show how each run went. A schedule it cannot keep is refused in words.
- **Stop stops an answer.** The button called a function the gateway did not have. No more words arrive, no further tool is called, and the answer is remembered nowhere, also not for later. What a tool had begun runs to its end.
- **No address can end the gateway.** With the control panel installed, a request for `/%`, which any web page can cause, ended it. It is answered with 400, and the panel shows itself in no other site's frame.
- **Results of scheduled jobs go to Telegram only when you say where** (`CRON_TELEGRAM_CHAT_ID`). Before, they went to one fixed chat.
- **The builder can push where OpenRappter is signed in to Copilot.** A `GITHUB_TOKEN` in OpenRappter's settings went before the owner's own `gh` sign-in, so every build was refused with "not signed in". It uses the sign-in `gh` keeps now, and says what GitHub answered.
- **A busy main no longer keeps the pack on old builds.** Each member took only the newest build, so every merge during the 30 minutes in which the first one tried it started the wait again. A build a member has run for that time is now what the others take, also when a newer one is out. An answered update card installs the build it named, and `openrappter update --to <commit>` takes one by hand.
- **Builder: a repaired pull request is not merged under its old words.** When GitHub had not taken the new title and text yet, taking in `main` could make the builder forget them. And a title that was cut at a space no longer looks like somebody else's.
- **`openrappter need help` asks, instead of offering a command.** Two everyday words were taken for a mistyped command ("please help" for `lease help`).
- **The menu bar app gets real answers from the gateway.** Both use port 18790. The gateway answered every question over HTTP with "Received:" and the question itself, and the app showed that as the AI's words and sent it back with the next question. `POST /chat` now asks the assistant, the way a Brainstem is asked. A conversation with an id is kept with the others, so the web page shows it too.
- **A note beside a card no longer closes it.** An assistant or an older program that wrote only a label made the card disappear everywhere, and the owner's own answer was refused, also from the phone. Nothing was approved by it, so the same question came again and again. The card stays open now, and the note is kept.
- **Two folds from one member no longer trip over each other.** The gateway's own check-in and a fold someone started could take in the same material at once; one then failed with "No approved fold" or "Holding hash mismatch" and could undo what the other had just taken in. One now waits for the other, also between processes.
- **`openrappter` hears every word, and says when a command does not exist.** `openrappter fix my notes` passed on only "fix". A mistyped command, or one that only the Python version has, went to the AI, which made up an answer. Now all words count, `openrappter statu` asks whether you meant `status`, and `openrappter --task "..."` says anything as it is.
- **Macs do their resting work.** The gateway rests only with 4 GB of memory to spare, and counted only pages macOS calls free. macOS keeps those near zero and gives up cached files when asked, so a Mac with 6 GB to spare showed 1.5 and never did a single pass: no pulse, no look for updates, no tidying, and a builder that was switched on would not have started. It now counts cached files as available, as Activity Monitor does.
- **The Mac app no longer installs the gateway at the lowest priority.** It was marked as a background process, so on a busy Mac it froze for seconds to minutes and other members took it for gone. A gateway installed before keeps the old setting until the app installs it again.
- **A gateway that finds its port taken ends instead of staying behind.** It looked alive to the system that keeps it running, so nothing took over when the other one stopped. An update also gives a supervised gateway five minutes to come back before starting one itself.
- **A question about an update goes away when it no longer matters.** "Update to build X?" stayed open after the machine had that build or a newer one. It is now closed, without an answer in your name.
- **The reply to a remote task is kept when the waiting command ends.** A task delivered directly left no record on the sender, so stopping the command lost the answer. It is now noted before it is sent, the member hands its answer back at a later check-in, and `openrappter lan outbox read <id>` shows it. See `docs/lan.md`.
- **A member is found on whichever network port it uses.** Discovery announced itself, and looked, on a single port, on a Mac always the first one. A Mac mini on Wi-Fi whose Ethernet port held some address could not be found to join, though paired machines reached it. It now uses every network the machine is on.
- **A gateway crash leaves its reason behind.** An error nobody caught, or one discarded promise that rejected, ended the gateway and no finding said so. It is now written down as a `crash` finding with a shortened stack, and the gateway still exits with a non-zero code so its supervisor starts it again. See `docs/findings.md`.
- **git is no way round an approval.** An assistant's shell could still have git write into the OpenRappter home, or start a program named by a repository it had made itself, without asking. git commands that write there now ask first, the file tool writes nothing below a `.git` folder, and git runs with settings that win over the repository's. Folders with a space in their name no longer make every git command ask.
- **A restarted member can be found on the network again.** A gateway that started while the copy it replaced was still answering heard its own name, took it for a stranger's and never announced itself, so new machines could not find it to join until another restart. It now always announces itself, and does so afresh every ten minutes in case the network went away. Another program holding the discovery port no longer ends the gateway.
- **A number you text answers the latest question, also when two went out together.** Two questions announced in the same moment could share one file time, and the number then answered the older one. It also made a test fail now and then on Linux.
- **Time asleep is no longer reported as a gateway stall.** The clock runs on while a Mac sleeps, so doctor reported a laptop that had slept for fifteen minutes as stalled for fifteen minutes. Windows is the same. The sleep the system recorded is now taken off; a gateway that was starved or stopped while the machine was awake is still reported.
- **One overloaded member no longer holds up the pack's updates.** A build was put back because another member, busy with something else, did not answer for a moment; every member then refused that build. The updater now asks for up to three minutes, and when the member stays silent on the previous build too, it does not count against the build.
- **Asking when the keyboard was last used no longer silences the gateway.** Every minute it asks the system how long the machine has been idle and, on a Mac, how much memory is free. It answered nobody until the reply came, which could take over five seconds on a busy machine. It now goes on answering meanwhile.
- **A gateway never scans its inventory on its own thread.** When the first scan after a start failed, the next request ran one there and the member went silent for minutes. It now says it is not ready and tries again soon, and one slow `git` answer no longer loses the whole scan.
- **A busy machine can take a build again.** The updater put a good build back for one freeze of five seconds, on a machine whose old build had frozen dozens of times that day. Where the running build itself froze within the last day, only a freeze of a minute counts against the new one; freezes of a build that was put back do not loosen anything.
- **Going back to an older build keeps the resting work going.** A resting step saved by a newer build was an unknown name to the older one, and every pass failed on it. Unknown steps are now left out.
- **A frozen gateway is stopped, not skipped.** `gateway stop`, `gateway restart` and `openrappter update` asked the gateway once whether it was there and gave it one second. On a busy machine it did not answer in time, was taken for stopped, and the old build went on running, so a good update was put back. A port that is held but silent now counts as a running gateway, and it has three minutes to act on the request.
- **An update waits for a supervised gateway instead of starting a second one.** On a member whose gateway is kept alive by a system service, the old copy went on answering for a minute while it shut down; the updater read that as the new build failing, and after twelve seconds started a copy of its own beside the service. It now waits up to three minutes while a gateway process is alive or the port is held, and gives the old copy two and a half minutes to stop answering. The build was put back safely both times.
- **An update no longer mistakes a busy or slow-starting gateway for a stopped or broken one.** Found on the first real update of a large home: one quick probe after the build said the gateway was not running, so the new build was put in place without a restart or a check; and that gateway takes two minutes to start, where the watch allowed fifteen seconds. The updater now asks several times and looks at the port itself, gives starting up to five minutes, and begins the watch when the new build first answers.
- **A member that shows other members' questions can be restarted and updated.** A copy of another member's never-expiring question is kept in files, so it no longer holds `gateway stop`, `gateway restart` or `openrappter update`. Found on the first real update of the lead member, which was refused by a question relayed from another machine. A relayed join still holds.
- **Owner and repositories questions no longer hold a gateway restart.** `gateway stop` and `gateway restart` refuse while a gateway-issued card is open, so that a join waiting on the owner is not cut. The two Absorb questions that never expire ("Absorb material from <owner>?" and "Add these repositories to Absorb?") were caught by the same guard, which left a member unable to restart until the owner answered. They are resumed from files alone, so they are now let through; every other gateway card still holds. Found on a Windows member that had three owner questions open when a fix build arrived.
- **An assistant's own tools can no longer approve what it asked for.** Its file tool could write the answer to an approval card, the settings or sign-ins. In the OpenRappter home it now writes only to `workspace/`, and never a file the settings name or the code that is running. A git command that can start another program, and a single `&`, ran without asking; both now need approval.
- **On Windows, a judge or healer that runs too long is ended, and a script can receive the daily digest.** The time limit signalled a process group, which Windows does not have, so the program ran on.
- **A machine short of memory still looks after itself.** Below 4 GB free the whole resting pass was skipped, on a laptop in daily use for hours on end: no pulse, no update question, and outdated questions stayed open. Only the heavy steps are left out now.
- **On Windows the gateway no longer opens a console for every small program it starts.** It runs without a window, so Windows made one each time, about two seconds a call. An inventory scan took 45 to 60 seconds, around the clock; it now takes about four.
- **On Windows two programs saving a memory at once no longer lose one.** The Python memory agent locked its file on macOS and Linux only. On every system it also no longer takes a damaged file for an empty one, which erased the rest at the next save.
- **The assistant no longer forgets everything because of one bad moment.** A memory file that could not be read, for example because another program was halfway through writing it, counted as empty, and the next thing remembered was saved over all the rest. Several memories saved at once also replaced each other. Saves are now whole, take turns, and stop with an error when the file cannot be read.
- **`openrappter findings show <id>` opens what a paired member noticed.** `findings --pack` listed it, and `show` then said "No such finding". Closing one that belongs to another member now says where to close it.
- **A machine that is short of memory still updates by itself.** With `update.mode: auto` it waited for 4 GB free, as every resting step does. A laptop in daily use seldom has that, so it never took a build. Updates have a limit of their own now, `update.minFreeGB`, 1 GB by default.

### Added

- **The builder: OpenRappter fixes itself.** `openrappter builder on` takes one finding at a time while the machine is idle, has a coding assistant fix it in a checkout of its own, runs the checks, has a second assistant read the change, and opens a pull request. `--merge` also merges the ones the merge rule allows, in a short list of places; everything else waits for a person. Off until the owner turns it on ([docs](docs/builder.md)).
- **Findings: a work list that fills itself.** A failed doctor check, a build that would not compile or was put back, and a gateway stall of five seconds or more are each written to `<home>/findings/`, counted when they repeat and closed when they stop (`openrappter findings`). The list stays on the machine. With it comes a written merge rule for any builder ([docs/hive-protocol.md](docs/hive-protocol.md)).
- `openrappter update` now updates: it builds the new commit beside the running copy, checks leases and cards, swaps,
  restarts, checks the pack still connects in both directions, and puts the previous build back by itself if anything
  is worse. `--check`, `--rollback`, `--force`. See docs/update.md.
- A pack keeps itself on one build: members take a new build one at a time (`update.mode`: ask, auto, off).
- Inventory scans run in the background; a gateway that stalls says so; a member that connects but does not answer
  shows as slow to answer.
- **Dual-use binary classification** (RAI hardening, closes audit must-fix #3's mechanism) — `exec-safety.ts` now tags network-fetch/install/arbitrary-exec/permission binaries (`curl`, `wget`, `pip`, `npm`, `npx`, `yarn`, `pnpm`, `node`, `python`, `tsx`, `chmod`, `chown`) via `DUAL_USE_BINS`; every `SafetyCheckResult` carries `dualUse` + `requiresApproval` so an approval layer can gate them (still `safe` under the default policy — backward-compatible). New opt-in `ExecSafety({ strictDefaults: true })` starts from the safe set minus dual-use binaries, so they return `safe: false, requiresApproval: true` unless explicitly re-added. Injection detection still precedes classification (a `curl … | sh` is blocked, not merely gated). `isDualUse()` helper; 6 new tests (suite 3109 → 3115).

### Added

- **Brainstem device-code auth** (kernel parity) — `POST /login` starts the GitHub device flow (same `COPILOT_CLIENT_ID` GitHub App as the RAPP kernel, producing `ghu_` tokens), `POST /login/poll` captures and persists the token in the kernel's `.copilot_token` JSON format (legacy plain-text reads supported), `GET /login/status` reports state. Token resolution: env → saved file → gh CLI (`gho_` OAuth tokens skipped — they 404 on the Copilot exchange, same lesson the kernel encodes). Copilot session now caches with `expires_at` + 60s buffer and re-exchanges when stale. 5 new auth-parity tests (Python suite 655 → 660).

### Added

- **OpenRappter Brainstem** (`python/openrappter/brainstem.py`, `python -m openrappter.brainstem`) — the local-device-first rappter: a stdlib-only (zero-dependency) HTTP server wire-compatible with the RAPP brainstem kernel so all training transfers. Same routes (`/chat`, `/health`, `/agents`, `/agents/import`, `/agents/export/<f>`, DELETE `/agents/<f>`, `/version`, `/models`), same JSON envelopes, same single-file agent contract with kernel-parity import shims (`agents.basic_agent` / `basic_agent` → OpenRappter's BasicAgent — the exact mirror of how the RAPP kernel shims `openrappter.agents.basic_agent`). Packaged OpenRappter agents form the default pool; user drop-ins in `~/.openrappter/brainstem/agents/` hot-load per request and override by name. `/chat` runs the Copilot tool loop (same token-exchange handshake as the kernel; `GITHUB_TOKEN` or `gh auth token`). Default port 7072 (`PORT=7071` for full drop-in). 8 wire-parity tests including a RAPP-authored agent dropping in unchanged and a full tool-loop round; verified live end-to-end with real Copilot on claude-sonnet-5. Also fixes a 30s `socket.getfqdn()` reverse-DNS hang per server bind on macOS.

### Added

- **Weighted sentiment words** (Roadmap 2.5 graduated scoring) — `SENTIMENT_WORD_WEIGHTS` intensity tiers (mild 0.5 / strong 1.0; flat word lists now derive from the map, preserving membership for the negation counter and input-difficulty scorer); generated `analyzeSentiment()` scores by weight, so "amazing" moves the needle twice as far as "good" and three milds barely offset one strong. Behavioral test executes the actual generated method (brace-extracted from catalog output), not a recomputation.

### Added

- **Simpson's Diversity Index** (Roadmap 2.5 graduated scoring) — generated `wordStats()` now reports `simpson_diversity` (1 − Σn(n−1)/N(N−1)) and `checkWordStats`'s `has_diversity` check uses it (threshold D >= 0.7, inclusive) instead of the raw unique/total ratio — repetition is weighted by frequency, so one dominant word is penalized even when many words are unique. E2E evolution test asserts the real generated capability emits valid entropy and Simpson values.

### Added

- **Character-level cipher verification** (Roadmap 2.5 graduated scoring) — `checkCaesarCipher` gains a `char_shift_valid` check that verifies every character is shifted by exactly ROT13 (case preserved, punctuation passed through); a transform that merely roundtrips (e.g. string reversal) now fails. Cipher denominator 3 → 4 checks; 3 new tests.

### Added

- **Soul-to-soul communication** (Roadmap 1.2) — agents invoked through a soul now receive a `_soul` handle in kwargs (`{ id, chain, summon(rappterIds, message, mode) }`) that summons sibling souls through the manager. An ancestry chain rides every nested invocation: summon cycles (a → b → a) are blocked, depth is capped at `MAX_SOUL_SUMMON_DEPTH` (3), and souls loaded without a manager degrade gracefully. 4 new tests.

### Added

- **`rappter.create` RPC** (Roadmap 1.2) — create and load a soul from a natural-language description: name inferred via LearnNewAgent's keyword convention (explicit name wins), kebab-case id with collision suffixing, and an auto-derived `systemPrompt` so identity injection carries the persona to agents; `persist: true` saves the config. `RappterManager.createSoul()` + 6 new tests; rappter RPC surface now 13 methods.

### Added

- **RAPP brainstem drop-in compliance harness** (`python/tests/test_brainstem_compliance.py`) — proves every `*_agent.py` in `python/openrappter/agents/` runs when dropped into a rapp-installer brainstem (kody-w/rapp-installer, per rapp-spine). Replicates the kernel's `_load_agent_from_file` contract in a clean subprocess per agent: kernel `BasicAgent` (vendored verbatim as a fixture), import shims exactly as the brainstem registers them, zero-arg instantiation, registration by `instance.name`, and `to_tool()` for the /chat loop. Unshimmed `openrappter.*` imports fail exactly as they would in a real brainstem (validated with a negative control). Result: **12/12 agent files compliant**; 13 new tests.

- **Input difficulty scoring** (Roadmap 2.5, completes the quick-wins block) — `scoreInputDifficulty(input)` rates per capability whether the input gives it a fair chance (word/unique-word minimums, alphabetic content, pattern categories present, sentiment-bearing words), with reasons listing exactly what's missing; `EvolutionReport` now carries `input_difficulty` so a weak capability score can be attributed to unfair input instead of a broken capability. 8 new tests.

- **Per-capability trajectory tracking with confidence gating** (Roadmap 2.5) — `EvolutionLineage` now includes `capability_trajectories`: an independent regression slope per capability, where a direction (improving/declining) is only reported when `|slope| > 2 × standard error` with 3+ data points — noisy histories read as stable instead of falsely trending. New `computeCapabilityTrajectories()` export; shared `linearRegression()` helper now backs the overall trajectory too.

### Fixed

- **Shared-agent context clobbering in parallel summons** — souls built from the default pool share agent instances, and `BasicAgent.execute()` stores per-invocation context on the instance; parallel `all`/`race` summons let one soul's context (including `soul_identity`) overwrite another's mid-invocation. Executions are now serialized per agent instance inside `RappterSoul.invoke` (distinct agents still run fully parallel).

- **Soul identity injection** (Roadmap 1.2) — a soul's identity (id, name, description, emoji, systemPrompt, model) now flows into every agent invocation via data sloshing as `upstream_slush.soul_identity`; previously `systemPrompt` and `model` were stored on the config but never used
  - New `SoulIdentity` type; `RappterSoul.identity` getter; `RappterSoulStatus` now includes `systemPrompt`
  - In chain mode each soul injects its own identity; optional fields are omitted when unset
  - 4 new tests in `rappter-manager.test.ts` (suite now 3081 tests)

- **OuroborosAgent scoring quick wins** (Roadmap 2.5) — two capability-assessment upgrades
  - Lexical entropy: generated `wordStats()` now reports Shannon entropy over the word frequency distribution; `checkWordStats` gains a `lexical_entropy` check (threshold H >= 2.0), making trivially repetitive input fail
  - Negation handling: generated `analyzeSentiment()` flips polarity for sentiment words preceded by a negator within a 2-token window ("not good" scores negative) and reports flipped words in `negated`; `checkSentiment(s, inputText)` gains a `negation_handled` check that independently recomputes expected flips from the input
  - Shared sentiment vocabulary (`SENTIMENT_POSITIVE_WORDS`, `SENTIMENT_NEGATIVE_WORDS`, `SENTIMENT_NEGATORS`) exported as single source of truth for generated agents and the judge
  - Denominators: word stats 5 → 6 checks, sentiment 4 → 5 checks; ouroboros suite 81 → 86 tests

### Fixed

- All 8 outstanding ESLint warnings (unused imports/variables in `twin-methods.ts`, `pii.ts`, `index.ts`, and 2 test files) — lint is now warning-free

- **Soul config persistence hardening** (Roadmap 1.2) — persistence is now backed by a dedicated `SoulStore` (`gateway/soul-store.ts`) with filename-safe ID validation (blocks path traversal via `saveSoulConfig`), config shape validation on load, corrupt-file tolerance, and an injectable souls directory for tests
  - `RappterManager` persistence methods (`saveSoul`, `saveSoulConfig`, `deleteSavedSoul`, `listSavedSouls`, `loadSavedSouls`) now delegate to `SoulStore`; new `restoreSouls()` reports restored/skipped/failed IDs; `loadSoul` gains a `persist` option
  - 4 new RPC methods: `rappter.save`, `rappter.persisted`, `rappter.restore`, `rappter.forget` (save/restore/forget require auth)
  - Gateway startup restores all persisted souls after loading the default soul
  - `soul-store.test.ts` — 27 new tests (store, manager integration, RPC end-to-end)

## [1.9.1] - 2026-02-22

### Added

- **Showcase #20: Agent Stock Exchange** — multi-round marketplace simulation where 3 analyst agents bid on 20 deterministic tasks across 4 categories (data/web/security/infra). Exercises AgentGraph, BroadcastManager, AgentRouter, and BasicAgent + data_slush simultaneously. Emergent specialization, reputation effects, and wealth distribution.
- **5 remaining UI-called RPC methods** registered in method files for MockServer/test parity
  - `chat.messages` — retrieve session messages with optional limit
  - `channels.send` — send a message via channel registry
  - `agents.files.read`, `agents.files.write` — read/write agent files via registry
  - `config.apply` — apply raw config with configManager or in-memory fallback
- 16 new tests across `dashboard-rpc.test.ts` and `gateway-rpc-methods.test.ts`
- Total test count: 2769 tests across 106 files

## [1.9.0] - 2026-02-22

### Added

- **Dashboard RPC parity**: All 12 UI pages now fully functional — 19 missing RPC methods registered
  - `chat.list`, `chat.delete` — session management for chat and sessions pages
  - `cron.list`, `cron.add`, `cron.enable`, `cron.run`, `cron.remove` — full CRUD for cron page
  - `skills.list`, `skills.toggle` — skill listing and enable/disable for skills page
  - `agents.list` — agent summary listing for agents page
  - `channels.list`, `channels.connect`, `channels.disconnect`, `channels.probe`, `channels.configure` — channel ops for channels page
  - `connections.list` — device listing for devices page
  - `status`, `health` — system info for debug and presence pages
- 3 new method files: `channels-methods.ts`, `connections-methods.ts`, `system-methods.ts`
- `dashboard-rpc.test.ts` — 30 new handler tests for all dashboard RPC methods
- Updated `gateway-rpc-methods.test.ts` — 25 → 55 tests covering 18 method groups
- Total test count: 2753 tests across 106 files

## [1.8.2] - 2026-02-22

### Fixed

- Stale version references in `CLAUDE.md` (1.6.0 → 1.8.0) and `skills.md` (1.4.0 → 1.8.0)
- Empty `__init__.py` files in 7 Python sub-packages now have proper exports with `__all__`

### Added

- Export tests for all 7 Python sub-packages (`test_module_exports.py`)
- CHANGELOG entries for v1.5.0–v1.8.1

## [1.8.1] - 2026-02-22

### Added

- **Parallel AgentGraph** execution in Python (`python/openrappter/agents/graph.py`)
- 9 Python showcase ports: Darwin's Colosseum, Infinite Regression, Ship of Theseus, Panopticon, Lazarus Loop, Agent Factory, Swarm Vote, Time Loop, Ghost Protocol
- 11 new Python modules: channels, config, gateway, mcp, memory, security, storage sub-packages
- 81 new Python tests across showcase and parity test suites
- Version bump to 1.8.1 in `package.json` and `pyproject.toml`

## [1.8.0] - 2026-02-17

### Added

- **Python parity**: `AgentChain`, `AgentGraph`, and `AgentTracer` ported to Python
- Chat methods for gateway WebSocket protocol
- 151 new tests across TypeScript and Python
- Swift agent fixes for actor isolation

## [1.7.0] - 2026-02-14

### Added

- **Phoenix Protocol**: Self-healing agent orchestration (32 tests)
- **19 Showcase Prompts**: Advanced agent orchestration patterns with runnable examples
  - The Architect, Ouroboros Accelerator, Swarm Debugger, Mirror Test, Watchmaker's Tournament
  - Living Dashboard, Infinite Regression, Code Archaeologist, Agent Compiler, Doppelganger
  - The Inception Stack, Data Sloshing Deep Dive, Memory Recall, Channel Switchboard
  - Config Hotswap, Persistence Vault, Healing Loop, Authorization Fortress, Stream Weaver
- Showcase dashboard UI page (`<openrappter-showcase>` Lit web component)
- Showcase RPC methods: `showcase.list`, `showcase.run`, `showcase.runall`
- 176 showcase tests (all deterministic, no LLM calls)

## [1.6.0] - 2026-02-12

### Added

- **AgentGraph**: DAG executor with parallel execution, topological sort, cycle detection, multi-upstream `data_slush` merging
- **AgentTracer**: Span-based observability for agent execution (start/end/duration/inputs/outputs)
- **MCP Server**: Expose agents as Model Context Protocol tools via JSON-RPC 2.0 over stdio
- **Dashboard REST API**: HTTP endpoints for web dashboard (`/api/agents`, `/api/traces`, `/api/status`)
- Python parity tests for broadcast, router, subagent patterns

## [1.5.0] - 2026-02-11

### Added

- **AgentChain**: Sequential pipeline with automatic `data_slush` forwarding, transforms, timeouts
- **LearnNewAgent TypeScript port**: Runtime agent generation with hot-loading, factory pattern
- LLM-powered agent description inference for LearnNewAgent
- 10 LearnNewAgent runtime generation prompts
- 10 agent chain prompts

## [1.4.0] - 2026-02-11

### Added

- **Single File Agent Pattern**: The defining architecture of openrappter
  - One file = one agent. Metadata contract, documentation, and deterministic code all in a single `.py` or `.ts` file
  - Native code constructors: Python dicts and TypeScript objects — no YAML, no config files, no magic parsing
  - `slush_out()` (Python) / `slushOut()` (TypeScript) — convenience helper for building `data_slush` dicts
  - `SubAgentManager` auto-chains `data_slush` between sequential sub-agent calls via `context.lastSlush`
  - `BroadcastManager` fallback mode passes `data_slush` from failed agents to the next in the chain
- **Single File Agent Manifesto**: RappterHub page explaining the standard
- All built-in agents use the native constructor pattern
- `LearnNewAgent` generates agents with native code constructors

## [1.3.0] - 2026-02-11

### Added

- **Data Slush**: Agent-to-agent signal pipeline
  - Agents can return a `data_slush` dict in their JSON output with curated signals from live results
  - `last_data_slush` (Python) / `lastDataSlush` (TypeScript) property on `BasicAgent` for accessing the most recent output
  - `upstream_slush` kwarg on `execute()` — automatically merged into `self.context['upstream_slush']` for downstream agents
  - Enables LLM-free agent chaining in sub-agent pipelines, cron jobs, and broadcast patterns
- `WeatherPoetAgent` — example agent demonstrating data_slush with live weather API integration and haiku generation
- `upstream_slush` field added to `AgentContext` type (TypeScript)

## [1.2.0] - 2026-02-05

### Added

- **Monorepo structure**: Separate `python/` and `typescript/` directories
- **TypeScript agent system**: Full port of Python agent pattern to TypeScript
  - `BasicAgent.ts` with data sloshing
  - `AgentRegistry.ts` for dynamic agent discovery
  - `ShellAgent.ts` and `MemoryAgent.ts` core agents
- Unified agent contract between Python and TypeScript
- `pyproject.toml` for Python packaging

### Changed

- Reorganized repository structure for dual-runtime maintenance
- Python package moved to `python/openrappter/`
- TypeScript source moved to `typescript/src/`
- Updated all documentation for monorepo structure
- Lowered Node.js requirement to 18+ (from 22+)

## [1.1.0] - 2026-02-05

### Added

- Dynamic agent discovery system (agents/ directory)
- BasicAgent base class following CommunityRAPP pattern
- Data sloshing for context enrichment
- Agent switching at runtime (`/agent <name>`, `/agents`)
- `--list-agents` and `--agent` CLI options

### Changed

- Renamed RAPPagent.py to openrappter.py
- Lowercase "rapp" throughout for readability
- Restructured to agents/ directory pattern

## [1.0.0] - 2025-02-05

### Added

- Initial release of openrappter
- GitHub Copilot SDK integration (no API keys needed!)
- Interactive chat mode
- Single task execution (`--task`)
- Persistent memory system
- Built-in skills: bash, read, write, list
- Custom skill support (YAML and Python)
- Onboarding wizard
- Python standalone version (openrappter.py)
- Full documentation and GitHub Pages site

### Technical

- Node.js 18+ required
- TypeScript with strict mode
- ESM modules
- Vitest for testing

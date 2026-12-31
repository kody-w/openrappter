# One product

> There should be one openrappter. We must have one product going forward.
>
> The owner, December 30, 2026

Today two programs carry the name. Both are called OpenRappter, both answer to the command `openrappter`, and both write into
`~/.openrappter`. Somebody who installs both gets two assistants that do not know each other. This page says how they become
one. It replaces the part of [which OpenRappter is which](../changes/which-openrappter.md) that sends people to one or the other.

## What there is

| | On `main` (3.9.1) | The app, on branch `one` (4.x) |
|---|---|---|
| **Is** | the terminal, the gateway, and a small menu bar app | a window with a voice, in one program |
| **Strong at** | many computers, updating itself with a way back, growing and mending itself, rooms, finding a person's agents and skills | talking to it, reading the screen, typing for you, answering in a second or two, being pleasant to use |
| **State** | changes every day, tested on three systems | untouched since December 25 (4.71.0). The last one published is 4.27.0; four newer drafts wait to be signed on a Mac |
| **Doubled** | chat, memory, cards, schedule, pack, growing, updating, sign-in | the same eight |

**They nearly fit already.** Tried on December 30 on Linux: the published app 4.27.0, unchanged, was pointed at a gateway built
from `main` and got its answers from there, because both ask the way a Brainstem is asked (`/chat`). A stand-in took the place
of the AI model. What did not fit: what one was told to remember, the other did not know. What else the window needs is in step 3.

## What it becomes

One name, one download, one version number, one memory, one place for the code (`main`).

- **The body is `main`.** It thinks, remembers, asks, schedules, updates and grows. It is the only one that does.
- **The face is the app's window.** It listens, speaks, shows and types. It holds nothing of its own and asks the body for all of it.
- **The terminal is the other face,** with `raptr`. `openrappter` goes on working and means the same.
- **The next release is 5.0.0,** for all of it. Neither a 3.10 nor another 4.x is published: each would make it two again. The
  number has to be above 4.x, because both the app and the download links look for the newest release.

Why this way round: the body can already renew itself on every machine and undo that, and the app has nobody who works
on it. A window can be changed for another. Memory, consent and updating cannot be in two places.

## What goes

| Goes | Because | Only after |
|---|---|---|
| The app's own mind, memory, schedule, pack and growing | the body has them | what a person said and saved there is taken over, with an undo |
| The menu bar app in `macos/` | the app's window does the same and more | the window can start the gateway and does whatever else only this one does, tried on a Mac |
| The app's own updater | one of the two must decide which build runs | the body renews the app too, and puts it back when it is worse |
| Branch `one` as a place to work | one place for the code | everything needed is on `main`. The branch itself stays: nothing is deleted |

What stays apart stays for a reason. Keeping many Brainstems apart on one computer (Synapse) is something only the app can do, so it is
carried over and not thrown away ([one mechanism](one-mechanism.md)). The parts of the app that call themselves paid are not
carried over without the owner's word.

## The way there

Each step works by itself, leaves both programs usable, and can be taken back. The next one starts when the proof of the last one holds.
Copies that follow `main` get a step as soon as it is merged. So steps 3 to 5 stay behind a switch that is off, until step 7. What is taken away in step 6 cannot be behind a switch:
it is prepared and tried before, and merged only after the trial release has gone well.

| | Step | Proven when |
|---|---|---|
| 1 | **One ground.** What waits for `main` goes in. No new release of either program. | `scripts/main_is_well.py` says that main is well |
| 2 | **One place.** The app's code comes to `main` in a folder `app/`, with its tests and its release script. Its history stays on `one`. | it builds and its tests pass on Linux and Windows for each change, and on a Mac every night |
| 3 | **One mind.** The app finds the gateway by itself and asks it. [What the gateway has to learn for that](#what-the-window-needs-from-the-gateway) comes first. | a question in the window and the same one in the terminal reach the same assistant; every line of that list has a test |
| 4 | **One memory, one card.** What the app holds is **copied** to the gateway. Its own files stay untouched. A card is shown in the window and answered there or on the phone. | "the spare key is with Sam", said in the window, is known in the terminal and on a second computer; an old home of each kind comes through without a loss |
| 5 | **One install, one update.** One download brings the window, the gateway and Node.js. | [each kind of old copy](#how-an-old-copy-becomes-500) becomes the new one, and goes back when the new one is broken on purpose |
| 6 | **No doubles.** The table above is carried out, one row for each change. | the same tests pass with that part gone, step 5's again too; it is merged between the trial and the release |
| 7 | **5.0.0.** A trial release first, one day on one Mac and one Windows computer. Then the release, one page to download it, and one README. | nothing had to be mended by hand that day |

### What the window needs from the gateway

Read in the code of both, not yet run.

- **Signing in.** The window offers it when `/health` says `unauthenticated`, which the gateway never says. It then asks `/login` and `/login/poll`; the gateway knows both only by other names.
- **Stopping an answer.** The window asks `/chat/stop`. The gateway can stop only what its own chat page started.
- **The voice.** The window looks for the spoken words inside the answer. The gateway hands them over beside it, and they are lost.
- **Four things the gateway drops without a word:** the key that keeps a question from being answered twice, whether the person sits here, the picture of the window in front, and which rappter is meant.
- **A gateway with a password** refuses the window, which sends none.
- **Private stays home.** The app promises that a password or a bank number goes to no account. From this step on the gateway has to keep that promise, before the window asks it anything. It may not get weaker on the way.
- **The app's hands:** files, calendar, mail, forms and buttons, with the permissions a Mac asks for. The window tells them with each question (`hands`), and the
  gateway gives the question back when it needs one. So they stay where the permissions and the private gate are, until the gateway runs them itself.
- **Without an AI** the window still tells the time, takes notes and answers what it knows. That stays so, from the gateway.

### What is copied in step 4

Notes and chats, and also the facts, the other rappters with their memory and card, learned abilities, watched folders, sign-ins, settings, and whether it
starts with the computer. Both programs already use the same names in `~/.openrappter` (`needs`, `config.json`, `lan`, `skills`, `agents`, `synapse`,
`logs`). Whether they mean the same is compared first. Afterwards only the gateway writes there, and an answer to a card goes through it.

### How an old copy becomes 5.0.0

| Copy | Today | So 5.0.0 |
|---|---|---|
| 4.x app on a Mac | sees the newest release once a day and offers it. The new one has two minutes to say that it is well, otherwise the old one comes back | has to say so itself, within two minutes, also at a first cold start. It brings the files under the names the old app asks for, signed |
| 4.x program for the terminal on a Mac | is overwritten, without a copy to go back to | cannot keep the old one, which is gone by the time it starts. The way back is to fetch 4.27.0 again from its release; the note of the release says how |
| 4.x on Windows and Linux | only prints that there is something newer | the page for the download says how; nobody is told by the program |
| 3.x from the installer | builds beside, checks, goes back by itself | comes this way |
| 3.x from npm | is told to run the installer again | the same, once. From then on `raptr update` takes releases, and goes back by itself |

**Going back brings the data back too,** because step 4 only copies: the old app finds its own files as it left them. What was said since stays with the
gateway. The copied originals are not cleared before the owner says so.

**The order of publishing:** a draft, then the signed files, then a look from an old copy, and only then the newest release. The trial is never marked as the newest,
or every 4.x Mac would be offered it.

**One command, one app.** `openrappter` belongs to `raptr`'s installer; the app stops claiming it. The window keeps the identity it has on a Mac, because the
microphone and the screen were allowed to that one.

## What only the owner can do

- **Publish.** Every release is theirs to start.
- **Sign the Mac app,** once for the trial and once for the release: one command, `scripts/release-mac.sh`, on the Mac that has
  the certificate. Without it macOS warns people off.
- **The licence.** `main` is under MIT and the app under Apache 2.0. Both parts keep theirs, each in its folder, until the owner chooses one.

## Where it can go wrong

- **An old app updates into something that does not start.** Step 5 tries exactly that, for each kind of copy, before anybody gets it.
- **Two programs write one file.** During steps 3 to 5 both are installed on some computers. From step 4 on only the gateway writes there.
- **It takes long and the app rots.** Step 2 comes first for that reason: from then on every change on `main` is also tried with the app.
- **It gets heavier.** The two together are the starting point. Step 6 has to make the whole smaller than both, and is measured.

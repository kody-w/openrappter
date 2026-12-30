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
of the AI model. What did not fit: what one was told to remember, the other did not know.

## What it becomes

One name, one download, one version number, one memory, one place for the code (`main`).

- **The body is `main`.** It thinks, remembers, asks, schedules, updates and grows. It is the only one that does.
- **The face is the app's window.** It listens, speaks, shows and types. It holds nothing of its own and asks the body for all of it.
- **The terminal is the other face,** with `raptr`. `openrappter` goes on working and means the same.
- **The next release is 5.0.0,** for all of it. Neither a 3.10 nor another 4.x is published: each would make it two again. The
  number has to be above 4.x, because both the app and the download links look for the newest release.

Why this way round: the body can already renew itself on every machine and undo that, and the app cannot be built or signed
without a Mac. A window can be changed for another. Memory, consent and updating cannot be in two places.

## What goes

| Goes | Because | Only after |
|---|---|---|
| The app's own mind, memory, schedule, pack and growing | the body has them | what a person said and saved there is taken over, with an undo |
| The menu bar app in `macos/` | the app's window does the same and more | the window can also answer cards and start the gateway, tried on a Mac |
| The app's own updater | one of the two must decide which build runs | the body renews the app too, and puts it back when it is worse |
| Branch `one` as a place to work | one place for the code | everything needed is on `main`. The branch itself stays: nothing is deleted |

What stays apart stays for a reason. Keeping many Brainstems apart on one computer (Synapse) is something only the app can do, so it is
carried over and not thrown away ([one mechanism](one-mechanism.md)). The parts of the app that call themselves paid are not
carried over without the owner's word.

## The way there

Each step works by itself, leaves both programs usable, and can be taken back. The next one starts when the proof of the last one holds.

| | Step | Proven when |
|---|---|---|
| 1 | **One ground.** What waits for `main` goes in. No new release of either program. | `scripts/main_is_well.py` says that main is well |
| 2 | **One place.** The app's code comes to `main` in a folder `app/`, with its tests. Its history stays on `one`. | it builds and its tests pass on Linux and Windows for each change, and on a Mac every night |
| 3 | **One mind.** The app finds the gateway by itself and asks only it. The gateway learns the little the window needs beyond `/chat`: signing in, stopping an answer, and speaking while it writes. | a question in the window and the same one in the terminal reach the same assistant; with the gateway stopped, the window says so and starts it |
| 4 | **One memory, one card.** Notes, chats and settings of the app are taken over once, with an undo. A card is shown in the window and answered there or on the phone. | "the spare key is with Sam", said in the window, is known in the terminal and on a second computer; an old home of each kind comes through without a loss |
| 5 | **No doubles.** The table above is carried out, one row for each change. | the same tests pass with that part gone |
| 6 | **One install, one update.** One download brings the window, the gateway and Node.js. A copy of 3.x or 4.x becomes 5.0.0 the way it always updates. | on an empty Mac, Windows and Linux, and from a 3.9.1 and a 4.27.0 that were in use |
| 7 | **5.0.0.** A trial release first, one day on one Mac and one Windows computer. Then the release, one page to download it, and one README. | nothing had to be mended by hand that day |

## What only the owner can do

- **Publish.** Every release is theirs to start.
- **Sign the Mac app,** once for the trial and once for the release: one command, `scripts/release-mac.sh`, on the Mac that has
  the certificate. Without it macOS warns people off.
- **The licence.** `main` is under MIT and the app under Apache 2.0. Both parts keep theirs, each in its folder, until the owner chooses one.

## Where it can go wrong

- **An old app updates into something that does not start.** Both programs keep the build from before and go back to it. Step 6
  tries exactly that before anybody gets it.
- **Two programs write one file.** During steps 3 to 5 both are installed on some computers. From step 4 on only the gateway writes; the app reads.
- **It takes long and the app rots.** Step 2 comes first for that reason: from then on every change on `main` is also tried with the app.
- **It gets heavier.** The two together are the starting point. Step 5 has to make the whole smaller than both, and is measured.

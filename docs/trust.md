# Why you can trust it

> You could leave at any time. That is why you can stay.

Most AI products ask you to believe them. OpenRappter is built so that you do not have to: it is files beside a plain
[Brainstem](stack.md), on your own computer, and every promise on this page is something you can check yourself in a minute.
A promise that cannot be checked does not belong here.

**The short form, for anywhere the product is described:** *It is yours without us.*

## The promises

*Seen* is what was tried by hand or by a test, as of 30 December 2026. *Open* is what is still in the way, and it is the list of what to
build next. Work on the way to `main` is marked with its pull request. A row without anything open has been tried on somebody else's
computer.

| What you can rely on | Check it yourself | Seen | Open |
|---|---|---|---|
| **1. You can take it away.** Take its files out and you have what you had before. | Copy an AI's file into `agents/`, talk to it, delete it, and compare the folder. | A plain Brainstem 0.6.16 had the same files, tools, instructions and answers as before. | The folder `rooms/` stays, because it holds what your AIs remember. Nothing tells you so when you take an AI out. |
| **2. You can do without us.** Each AI is one file, each room is one folder, and both work without OpenRappter. | Copy the file to a computer that never had OpenRappter. | Works in a plain Brainstem. In the loader of a phone app and in a Brainstem in a browser tab: #1002. | Not tried on a real phone. In the browser tab it is slow. |
| **3. Nothing of yours is changed.** What it finds is copied. Your own files stay where and as they are. | `raptr estate`, then look at the originals. `raptr estate undo` takes back what it made. | Tests compare the originals before and after. | An undo can leave an empty folder behind. |
| **4. What is said in a room stays in that room.** | Tell one AI a word, ask the others for it. | Separate in the Brainstem, where each AI runs in a process of its own. | On a phone nothing walls an agent off that wants to go round it. |
| **5. Nothing from another computer runs without your yes.** | Pair two computers and look at the card. | Code comes after a yes, and what may hold a password stays where it is. | One yes for everything that belongs together is not there yet. |
| **6. It works without a model.** Work that needs no judgment is one call to one program, with the same answer every time. | `python3 agents/zz_raptr_…_agent.py --call` | One file, no sign-in, no network: #1002. | The chat itself still needs a model for this. |
| **7. It carries only what this conversation needs.** Fewer tools means fewer mistakes, and less of yours in each request. | Look at which tools a request has. | An AI has other agents in another room: #1002. | The main chat sends all its tools each time, until the change for that is on `main`. |
| **8. It tells you what ran, not only what it says.** | Ask for something and look at what was done. | Each call by hand answers with the fingerprint of the file that gave the answer: #1002. | The chat does not check yet that "saved" was followed by saving. |
| **9. You can watch it work.** A room is a computer of its own, with programs that you and its AI use on the same screen. | Open the room and press the same buttons. | The programs and the bridge between a page and its agent exist in [RAPP](https://github.com/kody-w/RAPP). Pages in a frame and their agents were seen to share the same data. | OpenRappter does not open a room's screen yet. |
| **10. You can try it before you trust it.** | Open a [Brainstem in a browser tab](https://github.com/kody-w/brainstem-linux). Close the tab and nothing is left on your computer but that tab's own storage. | Runs in a frame inside another page, without installing. | It does not have an OpenRappter to try in it. |

## What breaks trust

- Saying that something is done when it is not. This is worse than failing.
- Asking for a yes that nobody can judge, or for the same one twice.
- A step that cannot be taken back and does not say so.
- Being hard to leave.
- A promise in a picture or a headline that this page does not have. Words for the product come from this table, and only from *Seen*.

## How it is used

A change that touches one of these rows says which, and moves its *Open* and not only its text. When something breaks a promise, that comes
before anything new. The order of the work itself is on [the product's page](product.md).

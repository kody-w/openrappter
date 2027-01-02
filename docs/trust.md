# Why you can trust it

> You could leave at any time. That is why you can stay.

Most AI products ask you to believe them. OpenRappter is built so that you do not have to: your AIs are files on your own computer, and
each promise on this page says how you can look for yourself. Where you cannot yet, it says that.

What this page does not promise: that your questions stay on your computer. When you use a cloud model, what you ask it goes to that
service, together with the conversation and what OpenRappter remembers, also what has nothing to do with the question. Your questions stay away from every cloud model only if you set [a model of your own](local-model.md) as the only one (`--only`); when
that model runs on another computer of yours, the question goes there.

**The short form, for anywhere the product is described:** *It is yours without us.*

## The promises

*Seen* is what was tried by hand or by a test, as of 30 December 2026. *Open* is what is still in the way or not yet true, and it is the
list of what to build next. Work on the way to `main` is marked with its pull request. "Loaded" means: put over a
[Brainstem](stack.md), the plain program that all of this stands on, with `raptr load` or by copying a file.

| What you can rely on | Look for yourself | Seen | Open |
|---|---|---|---|
| **1. You can take it away.** Take the files of a loaded AI out, and the Brainstem is as it was. | `raptr load` one, talk to it, `raptr unload` it. By hand: copy its file into the folder `agents`, and delete it. | A plain Brainstem 0.6.16 had the same files, tools, instructions and answers as before. | What your AIs remember stays, in the folder `rooms`. The file and the documentation say so, `raptr unload` too, but nothing does when you delete the file by hand. |
| **2. You can do without us.** A loaded AI is one file and its room is one folder. Both work in a Brainstem without OpenRappter. | Copy the file to a computer with a Brainstem that never had OpenRappter. | Works in a plain Brainstem, in the part of a phone app that runs such files, and in a Brainstem in a browser tab. | It needs a Brainstem. Its written skills, what it hands to other AIs and OpenRappter's own tools do not come along; `raptr load` names what stays behind. Not tried on a real phone. |
| **3. What it finds is copied, and nothing is moved without your yes.** | `raptr estate` shows first and asks before it makes anything. `raptr estate undo` takes back the last step. | Tests compare the originals before and after. | If you say yes to tidying up, loose copies are moved aside (not deleted). Undo goes back one step and can leave an empty folder. |
| **4. What a loaded AI is told in its room stays in that room.** | Tell one a word, and ask the others for it. | Kept apart in the Brainstem, where each works in a process of its own. | In a room for several, the others hear what is said there; that is what it is for. Inside OpenRappter's own chat your AIs still share one memory. And a room is no lock: a program that wants to can read elsewhere on your computer. |
| **5. Nothing from another computer runs before you said yes.** | Pair two computers and look at the card. | Code comes after a yes. Files that speak of a password, or hold a key of a known shape, stay where they are. A key that only its name gives away is pointed out by `raptr estate`, and its file is not held back. | Some yeses last: `raptr estate keep on` also takes in later agents from the computers you allowed, and "Allow for this session" holds until the restart. One yes for all that belongs together is not there yet. |
| **6. Much of it works without a model.** Work that needs no judgment is one call to one program. | Say `remember that …` or name a tool, without a sign-in. | A loaded AI's tools ran with no sign-in and no network. | The chat does this only for some things. |
| **7. It carries only what this conversation needs.** Less of yours in each request, and fewer wrong turns. | There is no way to see this in the app yet. | The same AI has other tools in another room. The main chat's tools went from 26,800 characters in each request to about 3,700. | What an AI does have in a room it carries there each time. |
| **8. It tells you what ran, not only what it says.** | In the terminal, `raptr` shows each tool as it runs. | A call by hand names the program it called. | The chat does not check yet that "saved" was followed by saving. A call by hand does not yet prove which version of the program answered. |
| **9. You can watch it work.** A room is a computer of its own, with programs that you and its AI use on the same screen. | `raptr screen <name>`: #1007. | A sheet that the AI made was on the room's screen, and not on another room's. | It opens on that computer only, not on your phone. You cannot yet watch what was done while you were away. |
| **10. You can try the ground it stands on.** | Open a [Brainstem in a browser tab](https://github.com/kody-w/brainstem-linux). Nothing is installed. | It ran in a frame inside another page. Our files ran in it too. | It is slow, and OpenRappter itself is not in it. |

## What breaks trust

- Saying that something is done when it is not. This is worse than failing.
- Asking for a yes that nobody can judge, or for the same one twice.
- A step that cannot be taken back and does not say so.
- Being hard to leave.
- A promise in a picture or a headline that this page does not have. Words for the product come from this table, and only from *Seen*.

## How it is used

A change that touches one of these rows says which, and moves its *Open* and not only its text. When something breaks a promise, that comes
before anything new. The order of the work itself is on [the product's page](product.md).

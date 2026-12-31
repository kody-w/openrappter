# Workrooms

**On trial.** Branches and pull requests go on as before. This stands beside them until two AIs have worked this way for a day.

A rappter's room is a folder of files that is laid over the unchanged Brainstem and comes off again ([the stack](stack.md#every-guid-is-a-room)).
Work on OpenRappter can go the same way: a piece of work is a folder that is laid over the unchanged `main`, and comes off again.

Why: several AIs build here at once. On December 31, 2026, of the last 200 merged pull requests 91 had a file that another merge changed while
they were open, and 109 branches that were never merged held commits that `main` does not have.

## How it goes

```sh
python3 scripts/workroom.py open calmer-card --who "claude: cards" --asked "the owner's words, or the finding" --serves "2. One yes"
python3 scripts/workroom.py load ../calmer-card calmer-card     # main as it is now, with the room over it
# work and test in ../calmer-card
python3 scripts/workroom.py save ../calmer-card                 # what you changed goes into rooms/calmer-card
python3 scripts/workroom.py clash                               # does it still go together with the other rooms?
python3 scripts/workroom.py load ../both calmer-card other-room # try two together
python3 scripts/workroom.py unload ../calmer-card               # main again, byte for byte
```

What came off a folder stays in git on that computer as `refs/workrooms/...`, also when the room itself is gone.

`rooms/<name>/room.json` says who works there, what was asked, which line of [the product](product.md) it brings closer, and which version of
each file it began from. `source` names the repository and the commit, and `mode` which files are programs. `files/` holds only the files that the room changes or adds, whole, where they would lie.

- **Bringing a save to `main`:** a pull request with nothing in it but your room. Its checks look for private text and leave the tests out,
  so it is quick. On `main` it is a merge like any other: all tests run, and a copy that
  follows `main` takes it as its next build, though nothing that runs has changed.
- **`main` goes on, and so do you:** load again. git merges three ways, and the next save begins from there.
- **Two that don't go together** are named with the file, while both are still being worked on.

## The rules

- One room, one worker. A save over a room that somebody else changed meanwhile is refused.
- A folder with two rooms in it is for trying them together. Nothing can be saved from there; work in a folder with your own room alone.
- Don't commit or merge in the folder. `load` brings the newest `main`.
- A room says what was asked. Without that it is not opened.
- **This repository is public, and so is a room.** Private things don't go into one, not even for a minute.
- Loading runs nothing. But testing a room runs its code: read a stranger's room before you do.
- A finished room goes into `main` as any change does, by [the merge rule](hive-protocol.md#the-merge-rule-for-any-builder-human-or-ai): with all tests and
  somebody who read it. That pull request takes the folder away as well; git keeps it.
- A room that rests is not deleted. Its owner says whether it goes on, is handed over, or is closed.

A new ability needs none of this. It is one agent.py, loaded and unloaded as it is.

## It speaks RAPP/1

A room is made so that it can travel to another hive as it is: `rappid.json` is its identity ([RAPP/1](https://github.com/kody-w/rapp-1/blob/main/SPEC.md)
sections 6 and 9), `source` has the four words of `rapp-cicd/1`, and names that an egg refuses are refused here too. `who` is only a claim; in a
hive the signature proves it. Sending a room to another hive is not built.

## What it can't do

- Two rooms can fit line by line and still not work together. Only the tests with both loaded say so.
- It holds plain files. Links are refused, and a name that changes only in upper and lower case is not seen on a Mac or on Windows.
- What git ignores is not saved. `save` names it.
- Nothing puts a finished room into `main` by itself yet. The plan is one plain program that takes one at a time, over the newest `main`,
  with all tests. That comes after the trial, and only with the owner's yes.

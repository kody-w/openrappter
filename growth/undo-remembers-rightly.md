# What the owner took back is remembered rightly, also when the note is damaged

## Why
The pack answers routine cards by itself, but never for something the owner took back before (`absorb/taken-back.json`, #676).
That memory has three gaps. A damaged file stops every look at a member with an error that does not name it, and makes an undo that
worked look failed. A fold that only failed to install counts as taken back, so the pack stops answering for it although nobody said no.
And `absorb collapse` does not look at the list. The less the owner has to sort out by hand, the more the pack can do alone.

## Done when
- With a `taken-back.json` that cannot be read, a look at a member still raises its cards, all of them are left to the owner, and one
  warning names the file. The file is not written over. A test shows it.
- With the same damaged file, `undo` takes the fold back, ends without an error, and names the file. A test shows it.
- A fold that failed to install is not in the list afterwards, also not after a later undo of something else. A test shows it.
- After an undo of an agent, a member's version of it that wins a collapse is left to the owner and not answered by the pack or by
  auto-approve. A test shows both.
- Each new test fails without its part of the change.

## Leave alone
- What the pack and auto-approve may answer. Nothing may be answered by itself after this that was not before, except folds that
  only failed to install.
- An undo by the owner stays remembered for good, by kind and name.
- The checkpoints and what Tidy removes.

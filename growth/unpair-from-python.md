# The owner's no to a join counts the same when it is given through Python

## Why
When the pack let a machine in and the owner then changes that answer to a no, `answer()` in TypeScript unpairs the machine at once
(`refused()` in `typescript/src/lan/gate.ts`). `answer()` in `python/openrappter/needs.py` replaces the answer but does not unpair. The
machine is then no longer trusted, but still paired. A no has to mean the same wherever it is given, or the owner has to check after it.

## Done when
- After the pack's yes to a join, a no given through the Python library ends the pairing without anybody doing more: at once when the
  gateway runs, else when it next starts. A test shows both.
- That machine is not let in again by the pack or by auto-approve. A test shows it.
- A no that replaces no yes, and an answer to any other kind of card, unpairs nobody. A test shows both.
- Pairing that machine again by hand afterwards works and lasts, also over a restart: the old no does not undo it. A test shows it.

## Leave alone
- Who may answer a card, and the form of cards and answers on disk.
- Python writes no peers and no pairing by itself; TypeScript stays the one place that does.
- The way it works in TypeScript today.

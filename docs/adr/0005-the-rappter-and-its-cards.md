# ADR 0005: The rappter hatches through the keeper, as RAR cards

- Status: accepted (2026-12-14)
- Decision: a person's RAR is their AI. For someone with no RAR yet, OpenRappter asks the keeper to make one (`init`),
  keeps the rappter's soul in OpenRappter (`~/.openrappter/rappter/soul.md`, carried into the RAR with the kept data
  and sent as the opening system message of each ask; the Brainstem is the engine, not the experience, so the
  personality never goes into it), files the starter deck
  (`rappter/deck/*.py.card.Hatchling`, made with the RAR repo's own card code) with `adopt`, puts it to use with
  `deck-use Hatchling`, and keeps it in the RAR with `carry export`. Someone who already has a RAR keeps it untouched.
  The card table (`openrappter cards`) reads and changes cards only through the keeper.
- Naming: questions for the person are "decision cards"; agents in their card shell are "RAR cards".

# In a quiet hour it breaks a throwaway copy of itself, and what does not recover becomes a finding

## Why
The loop learns only from faults that real use brings, so it learns late, and on the owner's machines. What gets stronger from
being hit has to be hit: often, a little, and where nothing can be lost. The throwaway member of the live trial
(`typescript/src/builder/trial.ts`) is such a place, and today only a change to the code is tried there.

## Done when
- On a machine whose builder is on with `--grow`, when it is idle and no fault and no build waits, at most once a day, a throwaway member on
  the installed build is set up as the live trial does it, and one thing is done to it. A test shows it, and one for each
  condition that nothing is started while it does not hold.
- There are at least four hits, taken in turn: the gateway is ended with SIGKILL, `config.json` is cut off in the middle, a file it has to
  write cannot be written, and the network is gone while an update looks. For each it is written down beforehand what a sound member does then.
  A test shows each hit on a member that recovers and on one that does not.
- A member that does not do what was written down is hit the same way once more. Only when it fails twice is there a finding, with the
  hit, what was expected and what was seen. A test shows both.
- When the member could not be set up, there is no finding: that says something about the machine and not about the hit. A test shows it.
- The hit that failed stays in the turn, so a fault that comes back is seen again. The finding closes when the same hit is survived. Tests show both.
- `openrappter builder` says when it last hit itself, how, and what came of it. `docs/builder.md` and `docs/findings.md` say what it does.

## Leave alone
- Only the throwaway member is ever hit: never the owner's gateway, home, files, ports or network, nor a paired member. "The network is gone"
  means for the member's own processes. A test holds this for every hit: what lies outside its folder is the same before and after.
- The stand-ins and the sandbox of the live trial, and what it refuses to run.
- No assistant is asked for a hit: which there are, and what is expected, stands in the code.
- What the builder may merge, its limits and `perDay`. A finding from a hit is built like any other.
- No new switch: it is part of `--grow`, and off where that is off.

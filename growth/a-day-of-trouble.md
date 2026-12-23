# Every night a throwaway member lives through a day of trouble and must come back by itself

## Why
The owner, 23 December 2026: "the most ambitiously anti fragile stable platform that an AI estate can depend on". Each night proves that
OpenRappter installs and that the Mac app starts. Nothing proves that a member in use survives trouble and still knows what it was told.
Each way it fails should become a mend and a test, so that trouble leaves it stronger.

## Done when
- One script starts a member in a throwaway home on a spare port, the way the builder's live run does (docs/builder.md), with a stand-in for
  the model on the same machine: no account, no key, no cost. It uses it as a person does: asks something, has it remember a fact, teaches it an ability and uses that.
- It then makes trouble, one kind at a time: the gateway is killed in the middle of an answer; the model stops answering; a file it was writing is cut
  short; an update is broken off halfway; a build that does not answer is put in.
- After each it checks the same four things, without a hand: the gateway answers again within two minutes, the fact is still known, the ability still
  works, and no process or lock is left over. A failure names the trouble, what was lost, and the end of the log.
- What starts the gateway again is what does so on a real machine, not the script. Where nothing does today, that is a failure it reports.
- A test shows that the script fails when memory is lost, and when the gateway stays down.
- It runs on Linux once a night on `main` in a job of its own with `contents: read`, in 20 minutes at most, and by hand with one command.
- Trouble it does not survive yet is listed in one file with the reason, as `typescript/windows-pending.txt` does it. A listed one is still run and reported; one
  that passes has to leave the list. A test shows both.
- `docs/homeostasis.md` says in a few lines what it tries.

## Leave alone
- It never touches a real home, a running gateway or a paired member. It refuses a home that it did not make.
- No new command, setting or background job in the product. This is a check.
- Faults it finds are not mended in the same change, only listed.
- Checks that are there today stay as they are.

# Runbook: "Your Brainstem isn't running"

**Signal:** the face shows the line; `openrappter stack` exits 3 and prints it; `~/.openrappter/stack.json` has it.
1. `openrappter stack --json` — which address is expected (`brainstem`) and whether the keeper is there.
2. OpenRappter already asked the keeper to heal (`rar-keeper brainstem ensure`). Check: `rar-keeper brainstem status --json`.
3. If the keeper is missing: reinstall the bundle (`install.sh`), which ensures the keeper and then the Brainstem.
4. Never start a Brainstem by hand from OpenRappter and never bind its port.
5. Postmortem within 5 days if a person saw the line for more than 2 minutes; add the test that would have caught it.

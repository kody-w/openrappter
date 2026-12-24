# ADR 0001: One brain — OpenRappter uses the person's global Brainstem

- Status: accepted (2026-12-14)
- Context: OpenRappter shipped its own kernel copy (`~/.openrappter/kernel`, port 18790) beside the person's global
  Brainstem. Two brains meant two sets of agents, memory and sign-ins, and paths to both were hardcoded in many files.
- Decision: OpenRappter is a client of the global Brainstem only, through its published API (`/health`, `/chat`,
  `/agents`) and its `agents/` folder. Every Brainstem path and port lives in `src/brainstem.rs`; `scripts/layer_lint.py`
  fails the build if any other file names one. The kernel copy is retired: nothing starts it. `openrappter migrate`
  moves its agents into the global Brainstem with a backup and an exact `--undo`.
- Consequences: OpenRappter never binds the Brainstem's port and never changes the person's model choice. A test or
  proof home only ever uses a Brainstem folder inside itself (`brainstem::dir_for_home`).
- Changed 2026-12-24 (4.0.0): OpenRappter thinks with a copy of the Brainstem's program (`src/one_mind.rs`). Where the
  person has no Brainstem, that copy and a Python are fetched once at pinned commits (`src/own_brainstem.rs`), into
  `~/.openrappter/mind`. The person's Brainstem still comes first, is only read, and gets no sign-in from here.
- Packaging: the Mac app and the Windows zip carry no `kernel/` (release.yml and test.yml check its absence). Judge v3
  (`install-judge.yml`), which judged that kernel, runs by hand only; the fresh-machine install is judged by
  `stack-e2e.yml` through the product installer (`install.sh`, `install.ps1`, `bundle.lock`).

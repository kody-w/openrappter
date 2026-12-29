### Added

- Every rappter can look after its own computer, also with no AI: `Health` (disk, load, memory, failing jobs), `Jobs` (start what failed again), `CleanUp` (old download caches) and `ColdStore` (a folder to your own private GitHub repository, every file compared, then the Trash, and back). Each is one `agent.py` that also runs in any Brainstem. What removes or restarts something asks you on a card first.
- These files can be swapped while OpenRappter runs: they lie in `~/.openrappter/body/`, and an update leaves what you changed or removed alone. An `agent.py` that says `"replaces"` can take the place of a built-in agent, which comes back when the file goes.

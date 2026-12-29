### Fixed
- Cleaning up the memory (`Dream`) no longer deletes a fact because it is worded like another one. "The spare key of the house is with Sam" and the same about the car counted as one, and the older was gone. Now only the same words, from the same person and about the same, are removed; what is alike is named.
- What it removes is kept in `memory-removed.json` beside the memory file. Before, it was gone for good. Forgetting a fact, and `reset`, reach that file too.
- "Dream big" no longer starts it, and the daily tip no longer says that it runs every night: nothing does that by itself.

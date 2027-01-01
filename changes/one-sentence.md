### Changed
- `raptr "…"` now gives the sentence to the AI with all its tools, as the conversation does. Before, one word in it could call the wrong agent: "how do I store potatoes?" was stored as a memory, and "what does the cat eat?" went to the shell. `raptr -c` goes on from there, and at a terminal you see each step.
- Without an AI nothing is guessed any more: only what is plainly said is done, and it tells how to get an AI.

### Fixed
- An answer from memory no longer has technical details under it.
- "Git is great" and "Web pages are slow" no longer start the agent of that name.

### Added
- `raptr load maker` loads one of your rappters over your Brainstem, while it runs, beside those that are there. Each is one file that also works when you copy it into any Brainstem by hand. The Brainstem's own files are never changed; if it does not take the rappter, everything is put back. `raptr unload maker` takes it out, and `raptr unload` leaves the plain Brainstem.
- Every AI has a guid. Send it as the first message of a conversation, or as `user_guid`, and that AI answers in that conversation, with its own agents and its own memory. It is the rule of the RAPP grail, and works with the Brainstem's own page and its saved chats.
- Every guid is a room, and a room is just static data: a folder. A call that names the guid works in that folder, in a process of its own, with the AI's agents and the Brainstem's. So whatever they save, also in the background, is that AI's. No other AI is shown its memory.
- `raptr story maker` shows the whole history of that AI, as a chain in which nothing can be changed unnoticed. `--back-to 12` brings back its code and data as they were at that entry.

### Fixed
- The page about [the stack](docs/stack.md) said that OpenRappter stands beside the Brainstem and has nothing to do with it. It is built on it.

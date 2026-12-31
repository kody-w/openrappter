### Changed

- A rappter works in its own room whoever asks it: the main chat, a job, `raptr estate ask`, or a call that names its guid. So it has one memory and can remember things by itself, also in the Brainstem. **What its agents wrote before, asked through the main chat, they no longer find:** it lies in `~/.openrappter/brainstem/`, where all of them wrote, and nobody can tell whose it was. To give a rappter something of it, move the file into its room, `.brainstem_data/rooms/<guid>/data/` in the Brainstem's folder. `raptr load` shows the guid.
- Somebody else who writes in a chat app has a room of their own with each rappter, and hears nothing of what it remembers of you.

### Fixed

- What a card allowed later is done in the room it was asked in, and for the one who asked. Two people in a chat app who call themselves the same get a card each. A card for a rappter's limit says when somebody else asks, and who.

### Added
- Without an AI, a question shows what the memory holds when one memory has all that it asks about, in the chat and with `openrappter "…"`. In the chat the question also still waits for the AI.
- `openrappter "…"` gives the AI what the memory holds about a question.

### Changed
- Memory says what it remembers, and not only how many things it found.
- "Forget Sam" with several memories about Sam lists them and forgets none until it is clear which one. It took all of them before, and also those that only held the letters.

### Fixed
- The account that you pick stays after a restart. Another account no longer answers with what was saved for the one before, and removing an account removes the saved copy of its sign-in. A token of your own in `.env` is left alone.
- One odd saved chat, or one broken record of what another computer sent, no longer empties the whole list of chats or skills.
- A skill from another computer of the pack is marked as such in the list, and cannot hide one that came with OpenRappter.
- A double click no longer deletes a chat or an account.
- Notices of updates that were undone go away by themselves once a later update works.

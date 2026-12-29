### Added

- `Skills`: OpenRappter can now read the skills that come with it and your own in `~/.openrappter/skills`, in the chat and with `openrappter tools run Skills`. A skill that another pack member sent is marked as such and takes the place of none of yours. Before, the Skills page listed them and nothing could use them.
- The Logs page shows what the gateway says, with a search, "Only problems" and Copy. Before, it was always empty.

### Changed

- The Skills page says which skills are ready on this computer and what each of the others still needs. Before, it called every one of them ready.
- The Health page says what is wrong, what still works and where to look. It really checks the disk now, and says that the AI model answers only after it did.

### Fixed

- A Telegram bot that was disconnected while it connected or listened stays disconnected.
- `~/.openrappter/.env` can also be saved where it cannot be replaced, such as a single file given to a container.
- The npm package holds the skills. They were missing in it.

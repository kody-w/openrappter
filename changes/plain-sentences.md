### Added
- Without an AI, `openrappter "what can you do?"` tells what works then, and `openrappter "weather in Paris, France"` and `openrappter "list my downloads"` are simply done.

### Changed
- What an agent found is shown at a terminal in words, not as JSON. A program that reads it still gets JSON.

### Fixed
- `openrappter "remind me tomorrow at 9 to call the bank"` says that nothing was set. It searched its memory and ended as if all was well.
- `openrappter "what is the weather"` asks which place, with an example. It said that the task had failed.

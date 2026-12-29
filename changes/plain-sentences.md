### Added
- Without an AI, `openrappter "what can you do?"` tells what works then, and `openrappter "weather in Paris, France"` and `openrappter "list my downloads"` are simply done.

### Changed
- What an agent found and gave as JSON is shown in words at a terminal. A program still gets the JSON.
- A long folder listing says how many more there are, and starts at the beginning of the alphabet.

### Fixed
- `openrappter "remind me tomorrow at 9 to call the bank"` says that nothing was set. It searched its memory and ended as if all was well.
- `openrappter "what is the weather"` asks which place, with an example. It said that the task had failed.

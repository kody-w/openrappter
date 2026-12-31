### Changed

- `raptr channel`, `raptr autostart`, `raptr token`, `raptr traits` and `raptr senses` now say which command does that here.

### Fixed

- The hidden command `raptr channel` is gone. It never worked, and would have put your changes aside and moved OpenRappter to another branch. `raptr update` gets new versions, tries them first, and goes back by itself.

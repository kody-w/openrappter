### Fixed

- `raptr onboard` no longer writes over settings it cannot read, for example with a comment or a missing bracket in `config.json`. It leaves the file as it is and says which file to mend.
- `raptr status` still answers when the settings cannot be read or a value does not fit, and says so; other commands name the file and the reason.
- Settings are saved whole or not at all: a computer that stops meanwhile no longer leaves half a file.

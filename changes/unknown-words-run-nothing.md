### Fixed
- A command that is given a word it does not know says so and does nothing. It ignored the word and ran: `openrappter bar status` opened the menu bar app, and `openrappter gateway status` started a gateway. A script that passed a stray word now gets exit code 1.
- `openrappter bar` says that the gateway started only when it answers.

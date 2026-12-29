### Added

- `openrappter tools` lets another AI or a script use every agent as a plain tool, with no model: a list with what goes into each, JSON in, one line of JSON out, and exit codes that can be trusted. Also on another computer of the pack with `--on`.
- `openrappter --help` is sorted by what you want to do, the everyday things first. The options are behind `--help --all`.
- Somebody who starts `openrappter` for the first time gets the opening, not an empty prompt.

### Changed

- `openrappter pack` shows your computers and what waits for you. Everything else is behind `openrappter pack --all`.
- `--exec Agent '{"action":"…"}'` passes on what you wrote, and an agent that is not there is an error for a script too.

### Fixed

- `--exec Git status` ran the `status` of OpenRappter itself.
- Git status cut the first letter off the name of the first changed file.
- A message about something that failed no longer begins with the name twice.
- The Git agent called a commit done that git had refused, and a folder without a repository clean. It says now what git said.
- A value that is no value, such as `dry_run=yes` or `count=many`, is no longer taken for "no" or for nothing when a tool is named in the chat.
- A question whether a program may use OpenRappter no longer holds back an update or a restart. It outlives both.

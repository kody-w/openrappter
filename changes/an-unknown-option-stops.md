### Fixed

- **A mistyped option no longer runs the command.** `openrappter update --status` updated the machine: the option was taken for one of `openrappter` itself and dropped. An option a command does not have is now refused, and so is a stray word behind `update`.

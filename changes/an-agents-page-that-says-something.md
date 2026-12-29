### Changed

- The Agents page says what each agent does, what it can be asked and told, and which actions ask you first. A click puts it into the chat box for you to finish and send. The tabs for tools, skills, channels and capabilities are gone: they were empty or the same for every agent.
- `skills.md`, which other AIs read to set OpenRappter up, is written anew: the one-line install, the tools, jobs, new abilities and what to do when something is wrong. It said that a model is required, described three terminals, and recommended deleting `~/.openrappter`, which holds a person's memory and the identity of their computer.

### Fixed

- `openrappter tools run Cron` works from a terminal and for other AIs: it asks the background service of this computer. It only said that jobs run elsewhere. The answer to a new job says when it is next due.
- A job that another member of the pack adds, turns on or runs here asks you first, as a message or a pull request does. It would go on as a job of this computer and ask nobody.
- A chat picked under Past chats opens. It opened an empty one.
- `openrappter reset` says beforehand, in its help too, that it deletes memory and saved chats.

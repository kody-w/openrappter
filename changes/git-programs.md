### Fixed

- A folder you unpacked can bring git settings that name programs, also in a repository inside it. Looking at it with "git status" or "git diff" started them without asking. Now OpenRappter knows which settings are harmless, and for any other you get a card that names it first. Git LFS and git-crypt go on without one.

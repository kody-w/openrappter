# The agents you already have

Agents and skills pile up: in repos, in Downloads, in the folders of other AIs. One command finds them and makes a set of rappters from them.

    openrappter estate                 search, show, and ask before each step
    openrappter estate --all           the same, naming every file
    openrappter estate --in ~/work     search only there
    openrappter estate build --yes     make the rappters without a question
    openrappter estate ask maker "What can you do?"
    openrappter estate tidy            move loose copies aside
    openrappter estate undo            take the last step back
    openrappter estate log             what was made and moved

**The search changes nothing.** It reads `*_agent.py` files that hold an agent, and `SKILL.md` files. It leaves out what builds, tests, backups and installed apps made, linked worktrees, and every file that may hold a password or a key (it names those with `--all`).

**The rappters are copies.** The newest version of each name that is not in Downloads goes to `~/.openrappter/rappters/<name>`, sorted by what it is for: Builder, Maker, Business, Researcher, Organizer, Keeper and Helper. The sorting goes by the category, the name and the description of a file, so some will land in a neighbour's folder; move a file and it counts from the next question. Build again and a newer version takes the place of the older copy, unless you changed that copy; where you already have a rappter called Maker, the new one is Maker 2. A file in Downloads is taken only when you have none of that name elsewhere, and a newer one there is named. An agent that another computer of your pack sent waits until you choose it. At most 24 agents of a rappter are at hand, the newest; the others are in its `more` folder.

**A rappter thinks before it acts.** It reads your question with the model and calls the agents it needs. None runs because it was found. It uses the sign-in and the model of your main chat. It does start the Python of its own agents to read what they are, so make rappters from files you trust. The gateway knows new rappters after its next start; `estate ask` knows them at once.

**Tidying is small on purpose.** Only an agent file lying straight in Downloads, on the Desktop or in the home folder is moved, not one in a folder there, only when a rappter has the very same file, and never from a repo or a backup. It goes to `~/.openrappter/estate/aside`; nothing is deleted. `undo` puts it back and leaves alone what you changed since.

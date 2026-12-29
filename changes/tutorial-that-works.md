### Fixed
- The tutorial on the website shows commands that exist. It used an option that was never there and an agent you had to build; now it is six short steps, and an agent is one file that works as soon as it is saved.
- `openrappter "Greeter Alice"` hands Alice to an agent that needs one thing. It ended in a Python error.
- The documentation on the website describes the program as it is. It named a settings file, a port, variables and a "production lockdown" that never existed. A test now checks its commands, links and settings.
- The home page no longer says that nothing leaves your computer. What you ask goes to the model you choose; with a local one it stays with you.
- `openrappter login` signs you in with GitHub. It asked for the name of a service. A GitHub token of your own in `.env` stays when you sign in from a chat.
- `openrappter reset` deletes the accounts you signed in with, and `config.json5`. You stayed signed in after it.
- `openrappter needs` lists what waits for you.
- The help no longer offers `openrappter channel`, which has not worked for a long time. `openrappter update` gets new versions.

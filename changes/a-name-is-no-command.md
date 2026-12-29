### Fixed

- `openrappter "How do I make my website load faster"` ran the Web agent, and "Write a message to my landlord" the Message agent, because an agent's name was found inside the words. A name now calls its agent only when the message begins with it: `git status`, `use Web`, `ask HackerNews`. The words that call Shell and Memory have to be whole words as well: "tools" and "education" ran Shell, because they hold `ls` and `cat`.

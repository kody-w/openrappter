### Added

- **It notices what it cannot do, and learns it.** When an answer says that an ability is missing, that is remembered in the home folder. When it is asked for again, the answer offers to learn it, and a card comes before anything new runs. The card says what the new code reaches: files, the network, other programs.

### Fixed

- **What it learns works.** LearnNew had no model, so a learned agent only repeated its input, and nobody could use it before a restart. It now writes with the model that answers, throws away code that is no program or does not load, and the new agent can be used at once in every conversation. Packages go beside the agent, not into the folder the program was started in.

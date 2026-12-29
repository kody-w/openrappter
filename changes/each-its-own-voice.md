### Added

- Every rappter can have its own character: voice mode on or off, the voice it speaks with, and how it answers. `openrappter estate traits maker --voice on` sets it for one, `all` for every one. Voice mode stays off unless you turn it on. It counts from the next question and survives building the rappters again.
- Senses for each rappter: the same answer once more in emoji, as for a five-year-old, as a headline, or in a way of your own. `openrappter estate traits maker --senses emoji,eli5` picks them, `openrappter estate senses new` makes one from a sentence. They are the sense files RAR has, read as data and never run.
- `openrappter table voice <name> on` and `openrappter table senses <name> emoji,tldr` do the same for one brainstem at the table. The Brainstem's own files stay as they are.
- Limits for each rappter: tools it does not get (`--without`), tools it asks you about on a card before each use (`--ask-first`), and what it is told never to do (`--never`). They only add up, and when they cannot be read the rappter has no tools until they can.
- Handoffs: `openrappter estate traits maker --handoff "business: anything about money"` lets one rappter give a question to the one whose work it is, and answer with what comes back.
- Character cards: `openrappter estate card save`, `wear` and `off` swap a whole character in and out. A card is one `agent.py` that also works in any Brainstem.
- Basic work goes on while no AI answers at all: a rappter does what you name (`Price red boat`, `business: …`) within its limits, or its one usual thing (`--without-ai`), and says plainly when something needs thinking. The main chat still remembers, recalls and reads this computer, and keeps every other question for later.

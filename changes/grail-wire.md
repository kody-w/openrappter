### Added

- A call to OpenRappter's own `/chat` can name an AI by its guid, as a Brainstem's can: as `user_guid`, as the first message, or as a message that is only the guid. That one AI answers, with only the agents in its folder and with its own memory, which it shares with the Brainstem. Moving a file into that folder or out of it counts from the next call.

### Changed

- `/chat` answers as the Brainstem does: the same refusals in the same order, the same words for a tool that is missing, fails or is called with something that is no JSON object, and unknown parts of a question are passed over. `voice_mode` is true only when the answer brought words to be spoken.
- The history that comes with a question is all that was said before, also when none comes. Who wants a conversation to go on from what OpenRappter keeps sends the question as `message` too, as the SDK does now.
- A model that makes the same call with the same result three times in a row is stopped and asked for an answer.
- An unknown address answers a program with 404. A browser still gets the page.

### Changed

- `/chat` answers as the Brainstem does: the same refusals in the same order, the same words for a tool that is missing, fails or is called with something that is no JSON object, and unknown parts of a question are passed over. A history that comes with a question is the history that counts. `voice_mode` is true only when the answer brought words to be spoken.
- An unknown address answers a program with 404. A browser still gets the page.

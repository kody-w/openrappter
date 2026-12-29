### Fixed
- An empty answer of the AI, or a sign-in that was broken off, is told as such, and ends with exit code 1.
- A scheduled job no longer counts as done when one of several things you allowed broke off.
- The line "Using the global brainstem's Copilot sign-in" no longer stands in the output that a script reads.
- `openrappter status` and `openrappter doctor` say when the AI service takes no more questions, and until when. They said that all was well.
- `openrappter doctor` sees the sign-in it uses from your Brainstem, and no longer warns that nothing was remembered yet.
- After a limit, an account you switch to is asked at once. It was told that it had no questions left, which was true of the other one.

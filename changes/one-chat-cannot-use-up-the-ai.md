### Fixed
- One program cannot use up the AI for everybody. One that asked in a loop closed it for hours. A program now gets 120 answers an hour for each conversation through `/chat`, and 60 through the `agent` method, and all programs together 240; after that it gets an error with the time it may go on. People in the chat window and in channels are not counted.
- While the AI is closed, 10 questions of a chat are kept, and it says so when it did not keep one. When the AI opens again, each chat gets one answer in turn. A line in the list that was cut off no longer stops all the others.

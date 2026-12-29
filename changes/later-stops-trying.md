### Fixed
- An answer that is sent later goes out five times at most when the sending breaks off in the middle. It was tried every few minutes without end, and one that had arrived in spite of the error came again and again. While there is no way to that chat at all, it still waits as long as it takes.
- A question that was put aside and fails five times gets an answer that says so.
- Telegram sends a message a second time as plain text only where the formatting was refused, not after any error.

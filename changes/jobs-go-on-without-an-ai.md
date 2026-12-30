### Added

- Scheduled jobs go on when the AI account has nothing left. A job that names its steps (`Health look`, one on each line) is done by the agents and asks no AI. One that took the same steps twice running is repeated without an AI. Any other waits and is done once an AI answers; it is no longer marked as failed.

### Fixed

- The jobs the `Cron` agent made in a chat were never run: it kept a list of its own. It now makes and changes the ones the scheduler runs, and they show on the Cron page.
- The self-builder counted an AI account with nothing left as a failed try and gave a fault up after three. It now uses the other assistant, or waits.
- An answer on an approval card for an `agent.py` is used once.

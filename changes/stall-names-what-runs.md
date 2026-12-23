### Fixed

- **A gateway stall no longer blames a check-in that has already ended.** Once the first check-in had started, every
  later stall was put down to "check-in", whatever was running. Now a stall is named after what ran for most of the
  time the gateway did not answer: "check-in" when one was in progress, "between check-ins" otherwise.

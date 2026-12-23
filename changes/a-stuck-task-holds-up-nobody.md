### Fixed

- **A task that never ends no longer stops a machine from looking after itself, nor the others from updating.** One question that hung kept a machine from its checks and updates for hours, and the others waited for it without knowing why. After an hour the machine goes on with its light checks and says since when a task has been running; after two hours the others update without it. The task itself is not cut off.

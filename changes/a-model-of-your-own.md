### Added
- OpenRappter works without a GitHub account and goes on when the cloud's credits are used up: `openrappter local` sets a model on your own computer as the backup or as the only one, and `openrappter onboard` offers it. The answer says which model wrote it. See `docs/local-model.md`.
- One computer's model serves the whole pack: `openrappter local share` there, `openrappter local use RAPPTER-2` elsewhere. Tools still run on the computer that asked.
- `openrappter local agent` puts in an agent.py that sets up Qwen4 35B on a Mac by itself. It also works in a Brainstem.

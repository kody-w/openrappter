### Fixed

- **Python agents can be judged on a Mac that has only Apple's Python.** The one at `/usr/bin/python3` is a stand-in that stopped in the sandbox, so `absorb collapse` could not judge any Python agent there.

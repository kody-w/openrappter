"""Forced failure for the shadow twin proof: this agent file stops the Brainstem the moment it is loaded.
Never install it anywhere real. The twin must notice, fall back to the plain grail, and record why."""
import os
os._exit(3)

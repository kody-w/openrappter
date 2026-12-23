### Fixed

- A live trial tries sign-in on the gateway as the service runs it and over its socket too, sees an update that restarts the gateway before it refuses, does not blame a change for a slow machine, and wants proof that the build that dies did run.

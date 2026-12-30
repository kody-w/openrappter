### Fixed
- An update that dies halfway no longer leaves the gateway down: a small helper starts it again.
- An update that dies before the new files are in place is finished by the next `openrappter update`. It used to say "Already on the newest build" for ever.
- A copy says the build its files were made from, also when its checkout is already ahead of them.

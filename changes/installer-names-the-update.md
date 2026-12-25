### Changed

- When the installer leaves an existing OpenRappter checkout alone, it now says how to update it: `openrappter update`. The step in `install.sh` that should restart a gateway is gone: it waited for a file that nothing writes.

### Fixed

- A new install no longer counts as changed because of the log that the installer itself wrote.

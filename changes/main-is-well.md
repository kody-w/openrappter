### Added

- `scripts/main_is_well.py` says whether `main` is well before anything more is merged: it goes by the last real answer of every check, so a cancelled one does not hide a failure, and names the changes that may have broken it. While `main` is broken, only the mend or the undo goes in.

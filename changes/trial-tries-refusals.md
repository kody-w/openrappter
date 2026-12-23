### Changed

- Before the builder proposes a change, the member it runs it on now also tries what the change must refuse: an update whose
  gateway does not last has to be put back, and callers without the token have to be turned away. Until now a change that
  lost either of these passed the live run.

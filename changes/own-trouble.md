### Fixed

- A build that one machine cannot take for a reason of its own, such as dependencies that do not install, no longer makes the
  whole pack wait. That machine tries again by itself after two hours, or at once with `openrappter update`.

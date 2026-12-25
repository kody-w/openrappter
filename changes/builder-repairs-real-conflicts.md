### Fixed

- **The builder can settle a conflict with `main` in this package's own code.** Installing compiles the package, and with git's marks in a
  file that never went through: every such repair ended before the writer had begun, and used up one of its two tries.

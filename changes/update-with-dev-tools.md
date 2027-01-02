### Fixed

- **Updates work again where the gateway was started with `NODE_ENV=production`.** There npm left out the compiler, so a source checkout could not build as soon as the list of packages had changed, 5.0.0 included. A computer that is stuck takes the next build once its gateway was started without that setting.

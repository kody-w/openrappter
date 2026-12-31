### Fixed

- When an update is cut off half way, the program that puts the old files back now waits for a file that Windows still holds, for up to half a minute. Before, it could end there, and no gateway was started. When another update begins meanwhile, it leaves everything to that one.

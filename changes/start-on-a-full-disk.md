### Fixed
- A gateway that started while the disk was full can be stopped again, and updates go in. It writes down its run as soon as there is room; until then a stop asks the gateway itself which run it is.

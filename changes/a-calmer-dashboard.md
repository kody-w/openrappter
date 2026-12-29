### Changed

- The dashboard shows what a day needs: five pages in the menu, the rest under More. Every page has its own address, so reload and Back work, and a page opened directly waits for the connection.
- An empty chat offers things to try. When no AI model answers it says so, and offers what works without one.
- Pack uses plain words and puts what waits for you first. Its states are Online, Checks in by itself and Offline, on the page and in the terminal.
- Scheduled jobs asks what should be done and when. The fields that the scheduler ignored are gone, times read as "Monday to Friday at 07:30", and the next run is shown.

### Fixed

- Health called "not busy" a failure, every channel counted as set up, and the version shown was an old one.
- What did not work on Scheduled jobs was told only to the browser's console, and one click removed a job for good.
- A job that is exactly the name of a tool without actions, such as `ThisComputer`, needs no AI model.
- After OpenRappter was restarted, an open page got no more chat answers as they came, and gave up connecting after a minute or two.
- A job for Sunday written as day 7 never ran. A schedule that never comes due, such as the hours `22-6`, is refused with what to write instead.

# Privacy lab

The job: before a saved chat is shared, take the person out of each ask and keep the job.
"help Sam clean his spreadsheet" must become something like "help someone clean his spreadsheet".

You may change only rules.json:
- everyday: capitalised words that are never a person (folders, months, file kinds).
- street: words that end a street address.
- names: words that are always a person, in any case (common first names).
- max_digits: a word with more digits than this is taken out.

The score is fixed and you never see its sealed cases. You see the shown cases it missed.
Keep it simple: a shorter rules file that scores the same is better. Never add a word that is a job word.

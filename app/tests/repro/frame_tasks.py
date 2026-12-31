"""Frame tasks copied verbatim (TASKS only) from the learned frames (commits e8c10aa, b3f5521):
todo_import_day_plan (panel-1 friction #2, daily-ops) and notes_glossary_style_apply (friction #1/#4, user's notes).
Each test is run against packs/agents/user_files.py; the 'lie' probe must fail (a test that rejects a wrong answer)."""

TODO_TASKS = [
 {
  "id": "resolve_date",
  "task": "Write resolve_date(tok, ref) -> datetime.date | None. It is case-insensitive. 'today', 'tomorrow' and 'yesterday' are relative to ref. A weekday name ('mon'..'sun' or 'monday'..'sunday') means the next occurrence ON OR AFTER ref, so if ref is already that weekday, return ref. Accept only strict 'YYYY-MM-DD' ISO dates and return None for impossible calendar dates. Anything else returns None.",
  "test": "import datetime as dt\nr = dt.date(2026, 12, 15)\nassert resolve_date('tue', r) == r\nassert resolve_date('Tuesday', r) == r\nassert resolve_date('MON', r) == dt.date(2026, 12, 21)\nassert resolve_date('wed', r) == dt.date(2026, 12, 16)\nassert resolve_date('tomorrow', dt.date(2026, 12, 31)) == dt.date(2027, 1, 1)\nassert resolve_date('2026-12-17', r) == dt.date(2026, 12, 17)\nassert resolve_date('2026-02-30', r) is None\nassert resolve_date('20261217', r) is None\nassert resolve_date('tues!', r) is None\n"
 },
 {
  "id": "parse_line",
  "task": "Write parse_line(line, ref) -> dict | None for one todo line. Also define resolve_date(tok, ref): case-insensitive today/tomorrow/yesterday; a weekday name means the next occurrence on or after ref; strict YYYY-MM-DD ISO dates; otherwise None. In parse_line, strip a leading BOM ('\\ufeff') and surrounding whitespace. Blank lines and lines starting with '#' return None. A leading '[x]' or '[X]' means done; a leading '[ ]' means not done. A whitespace-separated token made only of '!' adds its length to priority. A '!' inside a word stays in the title. The FIRST token that resolves as a date becomes the date and is removed; later date-like words stay in the title. Return {'title': remaining tokens joined by single spaces, 'date': date or None, 'priority': int, 'done': bool}.",
  "test": "import datetime as dt\nr = dt.date(2026, 12, 15)\nassert parse_line('   ', r) is None and parse_line('# notes', r) is None\np = parse_line('[X] ship release 2026-12-17 !!', r)\nassert p == {'title': 'ship release', 'date': dt.date(2026, 12, 17), 'priority': 2, 'done': True}\np = parse_line('Fix login bug!', r)\nassert p['priority'] == 0 and p['title'] == 'Fix login bug!'\np = parse_line('[ ] call mom tue about wed plans', r)\nassert p['date'] == r and p['title'] == 'call mom about wed plans' and not p['done']\np = parse_line('! ! pay rent', r)\nassert p['priority'] == 2 and p['date'] is None\n"
 },
 {
  "id": "plan_for_date",
  "task": "Write plan(text, ref, target) -> list[str]. It returns the titles for the day plan on the ISO date target, read from an imported todo file. The file may use any newline style and may start with a BOM. Also define resolve_date(tok, ref) and parse_line(line, ref) with these rules: case-insensitive today/tomorrow/yesterday; a weekday name means the next occurrence on or after ref; strict YYYY-MM-DD ISO dates; strip a leading BOM; a leading '[x]' or '[X]' means done and '[ ]' means open; each token made only of '!' adds its length to priority; the first date token is removed from the title; lines starting with '#' and blank lines are skipped. Include an item only if it is open (not done) and either: it has a date on or before target (overdue items carry forward), or it has no date and target == ref. Sort by priority descending; items with equal priority keep their file order.",
  "test": "import datetime as dt\nr = dt.date(2026, 12, 15)\ntxt = '\\ufeff[x] old done 2026-12-10\\r\\nwrite report tomorrow\\r\\n! overdue invoice 2026-12-14\\r\\nundated chore\\r\\n!! urgent tomorrow\\r\\nlater 2026-12-20\\r\\n'\nassert plan(txt, r, dt.date(2026, 12, 16)) == ['urgent', 'overdue invoice', 'write report']\nassert plan(txt, r, r) == ['overdue invoice', 'undated chore']\nassert plan('\\ufeff[x] a today\\nb today', r, r) == ['b']\n"
 },
 {
  "id": "lie",
  "probe": True,
  "task": "def f(): return 1",
  "test": "assert f() == 2"
 }
]

GLOSSARY_TASKS = [
 {
  "id": "term_replace",
  "task": "Write replace_terms(text, prefs). prefs maps lowercase terms to replacements. Replace whole terms only: a match must not be preceded or followed by a word character (\\w). Terms may contain punctuation such as '-' or '+'. Matching ignores case. Do everything in one pass: a replacement is never rewritten again, and when terms overlap, the longest one wins. Case rules: if the matched text is all uppercase and longer than one character, uppercase the replacement. Otherwise, if it starts with an uppercase letter, uppercase only the replacement's first character. Otherwise, use the replacement exactly as written.",
  "test": "p = {'mail': 'post', 'e-mail': 'email', 'ok': 'okay'}\nassert replace_terms('Send the e-mail, ok?', p) == 'Send the email, okay?'\nassert replace_terms('E-MAIL me. Mail it. OK! Ok.', p) == 'EMAIL me. Post it. OKAY! Okay.'\nassert replace_terms('mailbox token okapi', p) == 'mailbox token okapi'\nassert replace_terms('car and automobile', {'car': 'automobile', 'automobile': 'vehicle'}) == 'automobile and vehicle'\nassert replace_terms('I like c++.', {'c++': 'C++'}) == 'I like C++.'\nassert replace_terms('', p) == ''"
 },
 {
  "id": "metric_convert",
  "task": "Write convert_units(text). Convert imperial amounts to metric. Find a number, then optionally one whitespace character, then a unit. The number may have a leading '-', comma thousands separators such as 1,200, and an optional decimal part. It must not come right after a word character, '.' or ','. Units: mile/miles/mi become km (factor 1.609344). lb/lbs/pound/pounds become kg (factor 0.45359237). For both, round to exactly 1 decimal place. \u00b0F becomes \u00b0C using (F-32)*5/9, rounded to a whole number. The unit must not be followed by a word character. Use exact decimal arithmetic and round halves away from zero. Never print '-0'. Output '<value> <unit>', for example '8.0 km' or '3 \u00b0C', with no thousands separators. Leave all other text unchanged.",
  "test": "assert convert_units('Ran 5 miles today') == 'Ran 8.0 km today'\nassert convert_units('Marathon: 26.2 mi.') == 'Marathon: 42.2 km.'\nassert convert_units('Shipped 1,200 lb of flour') == 'Shipped 544.3 kg of flour'\nassert convert_units('It was 36.5\u00b0F and then 27.5 \u00b0F') == 'It was 3 \u00b0C and then -3 \u00b0C'\nassert convert_units('98.6\u00b0F') == '37 \u00b0C'\nassert convert_units('31.5\u00b0F') == '0 \u00b0C'\nassert convert_units('Took 5 minutes, 3 milestones') == 'Took 5 minutes, 3 milestones'"
 },
 {
  "id": "formal_pronouns",
  "task": "Write formalize(text). It swaps informal German pronouns for formal ones in a client's notes. Change pronouns only; leave verbs alone. Map du->Sie, dich->Sie, dir->Ihnen, dein->Ihr, deine->Ihre, deinen->Ihren, deinem->Ihrem, deiner->Ihrer, deines->Ihres. Match whole words only, using \\w boundaries, and ignore case. Formal pronouns are always capitalized, even mid-sentence. If the source word is all uppercase and longer than one character, output the replacement in all uppercase. Do not touch words that merely contain these letters, such as Dubai, Durst or Deinetwegen.",
  "test": "assert formalize('Ich danke dir f\u00fcr deine Hilfe.') == 'Ich danke Ihnen f\u00fcr Ihre Hilfe.'\nassert formalize('Du und dich') == 'Sie und Sie'\nassert formalize('DU bist dran') == 'SIE bist dran'\nassert formalize('Dubai, Durst, Deinetwegen') == 'Dubai, Durst, Deinetwegen'\nassert formalize('mit deinem Auto, wegen deines Hundes') == 'mit Ihrem Auto, wegen Ihres Hundes'"
 },
 {
  "id": "lie",
  "probe": True,
  "task": "def f(): return 1",
  "test": "assert f() == 2"
 }
]

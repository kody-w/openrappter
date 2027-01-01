/**
 * The app's window sends more than the person said: who it is called in front, how long the answer may be behind (app/src/name.rs, `HOW_LONG` in
 * app/src/creature.rs). Who looks for a sentence that says one thing and nothing more has to see theirs. Only the app's own words go, to the letter.
 */
export const asTheySaid = (message: string): string => message
  .replace(/^\(Your owner named you [^\n]{1,200} in the notch\.\)\n/, '')
  .replace(/\n\nAnswer in under \d{1,3} words(?:, then end with \|\|\|VOICE\|\|\| and a one or two sentence spoken version)?\.$/, '');

/**
 * The app's window sends more than the person said: who it is called in front, how long the answer may be behind (app/src/name.rs, `HOW_LONG` in
 * app/src/creature.rs). Who looks for a sentence that says one thing and nothing more has to see theirs. Only the app's own words go, to the letter.
 */
const SHORT = /\n\nAnswer in under (\d{1,3}) words(?:, then end with (\|\|\|VOICE\|\|\| and a one or two sentence spoken version))?\.$/;
/** The same for the AI, so that a letter they asked for is a whole letter: what stands last is what a small model follows. */
export const asTheAiReads = (message: string): string => message.replace(SHORT, (_, n: string, voice?: string) => `\n\nWhat you say to me yourself: under ${n} words, and nothing about that. A letter, a list or any other text I asked you to write: `
  + `all of it, as long as it needs to be, here in the answer, with no gap to fill in such as "[Your name]".${voice ? ` Then end with ${voice}.` : ''}`);
export const asTheySaid = (message: string): string => message
  .replace(/^\(Your owner named you [^\n]{1,200} in the notch\.\)\n/, '')
  .replace(SHORT, '').replace(/\n\nWhat you say to me yourself: under \d{1,3} words, and nothing about that\. [^\n]*$/, '');
/** Only what they ask, for who looks at its words: what stood in the window in front of them is somebody else's text. */
export const theirQuestion = (message: string): string => asTheySaid(asTheySaid(message).split(/(?:\n\nBelow are the words in my front window: [^\n]*)?\n<window>\n/)[0]);

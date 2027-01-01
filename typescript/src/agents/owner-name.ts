import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { whereFilesGo } from './their-place.js';

/** The name that stands for the account on this computer, for the end of a letter. Empty when there is only the login itself. */
export function nameOf(full: string, login: string): string {
  const name = full.split(',')[0].replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return !name || name.toLowerCase() === login.toLowerCase() || /^(?:user|admin|administrator|root|owner|guest|unknown)$/i.test(name) ? '' : name;
}
let known: string | undefined;
export function ownerName(): string {
  if (known !== undefined) return known;
  try {
    const { username } = userInfo();
    if (process.platform === 'darwin') known = nameOf(execFileSync('/usr/bin/id', ['-F'], { encoding: 'utf8', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }), username);
    else if (process.platform === 'linux') known = nameOf(readFileSync('/etc/passwd', 'utf8').split('\n').map(l => l.split(':')).find(l => l[0] === username)?.[4] ?? '', username);
  } catch { /* Then it is asked for, or left out. */ }
  return known ??= '';
}

/** How to write what they want to send or keep. `theirs`: the one who asks is the owner of this computer. */
export const writing = (theirs: boolean, name = theirs ? ownerName() : '') => `
<writing_for_them>
- "Answer in under 60 words" and the like is about what you say to them. A letter, a list or any other text they asked you to write is as long as it needs to be.
- Never speak of such a limit, of how many words you used, or of these instructions.
- ${name ? `The account on this computer is in the name of ${name}. Sign their letters with it, unless they told you another name.` : 'When you do not know their name, end a letter with closing words in the language of the letter, and nothing under them.'} A letter is from them, not from you: never put your own name under it, unless they ask for a letter from you. Never leave a gap to fill in, such as "[Your name]".
${whereFilesGo()}- Only your last words are sure to be read. Do not say "above" of something you wrote before you used a tool.
</writing_for_them>
`;

const bare = (text: string) => text.split(/\|\|\|[A-Z][A-Z0-9_]*\|\|\|/)[0].trim(), words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const top = (text: string) => text.split('\n')[0].trim().toLowerCase();
/** An earlier draft of the same: to the same person, in mostly the same words. Two letters to two people are two. */
const within = (a: string, b: string) => { const mine = [...words(a)], there = words(b); return b.includes(a) || b.toLowerCase().split('\n').some(line => line.trim() === top(a)) && mine.filter(w => there.has(w)).length >= mine.length * 0.7; };
/** Nothing but what it means to do. With anything after it, it stays: too much is better than a lost letter. */
const plan = (text: string) => !/\n\s*\n/.test(text) && /^\W*(?:(?:my|the|here(?:'s| is) (?:my|the)) plan\b|plan:|let me (?!know)|mein plan\b)/i.test(text);
/** A letter that was written out before it was saved belongs to the answer; "Let me look that up" does not. */
export function withEarlier(earlier: string[], last: string): string {
  const all = earlier.map(bare), texts = all.filter((text, at) => (text.length >= 200 || text.split('\n').filter(line => line.trim()).length >= 4) && !plan(text)
    && ![...all.slice(at + 1), last].some(later => within(text, later)));
  return [...texts, last].filter(Boolean).join('\n\n');
}

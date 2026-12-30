/** The last lines this process said, for the Logs page. In memory only: what is written to a file is not touched. */
import { homedir } from 'node:os';
import { formatWithOptions, stripVTControlCharacters } from 'node:util';
import { redact } from '../findings/complaints.js';
import { secret } from '../lan/holding-files.js';

export interface Line { id: number; at: string; level: 'info' | 'warn' | 'error'; text: string }
const most = 500;
/** Beside what `redact` knows: keys and passwords by their names, short tokens, and the code of a sign-in. */
const also = new RegExp(`(?:${secret.source}|Basic\\s+\\S+|xox\\w-|eyJ[\\w-]+\\.)[\\w./+=-]*`, 'gi'), code = /\b(?=[\dA-Z-]*[A-Z])[\dA-Z]{4}-[\dA-Z]{4}\b/g;
const lines: Line[] = [];
let last = 0, listening = false;

export function keepRecent() {
  if (listening) return;
  listening = true;
  for (const [name, level] of [['log', 'info'], ['info', 'info'], ['warn', 'warn'], ['error', 'error']] as const) {
    const say = console[name];
    console[name] = (...args: unknown[]) => {
      say.apply(console, args);
      try {
        const text = redact(stripVTControlCharacters(formatWithOptions({ depth: 2 }, ...args)).slice(0, 4000).replaceAll(homedir(), '~').replace(also, '…').replace(code, '…')).trim();
        if (text) lines.push({ id: ++last, at: new Date().toISOString(), level, text });
        if (lines.length > most) lines.splice(0, lines.length - most);
      } catch { /* Keeping a line must never break what said it. */ }
    };
  }
}

export const recent = (after = 0) => lines.filter(line => line.id > after);

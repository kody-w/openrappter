/** The last lines this process said, for the Logs page. In memory only: what is written to a file is not touched. */
import { homedir } from 'node:os';
import { formatWithOptions, stripVTControlCharacters } from 'node:util';
import { redact } from '../findings/complaints.js';

export interface Line { id: number; at: string; level: 'info' | 'warn' | 'error'; text: string }
const most = 500;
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
        const text = redact(stripVTControlCharacters(formatWithOptions({ depth: 2 }, ...args)).replaceAll(homedir(), '~')).trim().slice(0, 4000);
        if (text) lines.push({ id: ++last, at: new Date().toISOString(), level, text });
        if (lines.length > most) lines.splice(0, lines.length - most);
      } catch { /* Keeping a line must never break what said it. */ }
    };
  }
}

export const recent = (after = 0) => lines.filter(line => line.id > after);

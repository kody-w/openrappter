import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOME_DIR } from '../env.js';

/** Until when the AI service said it takes no questions, for `status` and `doctor`. They tell it; whoever has a question still asks. */
const file = () => join(HOME_DIR, 'model-closed.json');
/** Another account is not closed because this one is. The sign-in itself is not written down. */
const whose = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 16);

export function noteClosed(token: string | null, until: number) {
  if (!token) return;
  try { mkdirSync(HOME_DIR, { recursive: true }); writeFileSync(file(), JSON.stringify({ for: whose(token), until }), { mode: 0o600 }); } catch { /* only a note */ }
}

export function closedUntil(token: string | null | undefined, now = Date.now()): number | undefined {
  if (!token) return;
  try {
    const it = JSON.parse(readFileSync(file(), 'utf8')) as { for?: unknown; until?: unknown };
    return it.for === whose(token) && typeof it.until === 'number' && it.until > now ? it.until : undefined;
  } catch { return; }
}

/** It answered, also before the time it had named. */
export function noteOpen(token: string | null) {
  if (closedUntil(token)) rmSync(file(), { force: true });
}

export const when = (until: number) => new Date(until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOME_DIR } from '../env.js';
import { readBorrowedBrainstemToken } from './borrowed-token.js';

/** Until when the AI service said that a model takes no questions, for `status` and `doctor`. They tell it; whoever has a question still asks. */
export interface Closed { until: number; model: string }
const file = () => join(HOME_DIR, 'model-closed.json');
/** Another account is not closed because this one is. The sign-in itself is not written down; one borrowed from the Brainstem is made new every few hours. */
const whose = (token: string, borrowed = token === readBorrowedBrainstemToken()) => borrowed ? 'brainstem' : createHash('sha256').update(token).digest('hex').slice(0, 16);

// Only a note: whatever goes wrong with it, the answer to a question must not suffer.
export function noteClosed(token: string | null, model: string, until: number, borrowed?: boolean) {
  if (!token) return;
  try { mkdirSync(HOME_DIR, { recursive: true }); writeFileSync(file(), JSON.stringify({ for: whose(token, borrowed), model, until }), { mode: 0o600 }); } catch { /* see above */ }
}

export function closedNow(token: string | null | undefined, borrowed?: boolean, now = Date.now()): Closed | undefined {
  if (!token) return;
  try {
    const it = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Closed> & { for?: unknown };
    return typeof it.until === 'number' && it.until > now && typeof it.model === 'string' && it.for === whose(token, borrowed) ? { until: it.until, model: it.model } : undefined;
  } catch { return; }
}

/** This model answered, also before the time it had named. The limits are per model, so another one says nothing about it. */
export function noteOpen(token: string | null, model: string, borrowed?: boolean) {
  try { if (closedNow(token, borrowed)?.model === model) rmSync(file(), { force: true }); } catch { /* see above */ }
}

export const untilWhen = (until: number) => new Date(until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
export const saysClosed = ({ until, model }: Closed) => `Signed in, but ${model || 'the AI service'} takes no more questions until ${untilWhen(until)}`;

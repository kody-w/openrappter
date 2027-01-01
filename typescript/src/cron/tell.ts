import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { putInChat, showHere } from '../gateway/later.js';
import { readable } from '../gateway/plain.js';
import { OWN, onScreen } from '../gateway/reminders.js';
import type { CronEvent, CronJob } from './types.js';

/**
 * What a job found goes back to where it was asked for, on this computer: on the screen for somebody who asked in the window, in the chat for somebody
 * who asked there. Only a job that was asked for in such a chat is told (`tell`): one of a guest's chat would carry what is the owner's out of the house.
 * One that goes wrong each morning isn't told each morning: the first time, the second with what happens now, then each seventh, and when it works again.
 */
interface Told { wrong?: number; waits?: boolean; said?: string; at?: number; card?: string; /** The last fault that was told, and when. */ fault?: string; faultAt?: number; /** It was told that it goes on, and when that was last said. */ down?: boolean; downAt?: number }
const DAY = 86_400_000;
/** The same fault, also when it took 1002 ms this time and 998 the last. */
const kind = (why: string) => why.replace(/\d+/g, '#').slice(0, 300);
export const ways = { show: showHere, chat: putInChat, screen: onScreen };

export class TellJobs {
  private readonly file: string;
  private told: Record<string, Told> = {};
  private turn: Promise<unknown> = Promise.resolve();
  constructor(home: string, private readonly job: (id: string) => Pick<CronJob, 'id' | 'name' | 'tell'> | undefined,
    private readonly out: typeof ways & { there(chat: string): boolean }, private readonly now = Date.now) {
    this.file = join(home, 'cron-told.json');
    try { const kept: unknown = JSON.parse(readFileSync(this.file, 'utf8')); if (kept && typeof kept === 'object' && !Array.isArray(kept)) this.told = kept as Record<string, Told>; } catch { /* Nothing told yet. */ }
  }
  private save() {
    const next = `${this.file}.${randomUUID()}.tmp`;
    try { writeFileSync(next, JSON.stringify(this.told), { mode: 0o600 }); renameSync(next, this.file); } catch (error) { console.error('What was told of a job could not be written down:', error); }
  }

  /** What the person hears of it, if anything. */
  words(event: CronEvent, name: string, before: Told): { title: string; said: string; next: Told } | { next: Told } {
    const data = (event.data ?? {}) as { result?: string; error?: string }, now = this.now();
    if (event.type === 'job:waiting') {
      // One that waits for a card has that card. One that waits for an AI says so once.
      if (!data.result?.startsWith('No AI answers')) return { next: before };
      return before.waits ? { next: before } : { title: `${name}: waits for an AI`, said: data.result, next: { ...before, waits: true } };
    }
    if (event.type === 'job:quiet') {
      const next: Told = { ...before, wrong: 0, waits: false, down: false };
      return before.down ? { title: name, said: 'It works again. There is nothing to tell just now.', next } : { next };
    }
    if (event.type === 'job:error') {
      const wrong = (before.wrong ?? 0) + 1, next: Told = { ...before, wrong, waits: false };
      if (wrong > 2 && wrong % 7) return { next };
      const why = data.error?.trim() || 'It did not say why.';
      // One that comes and goes is not told each time it comes.
      const last = wrong === 1 ? before.faultAt : wrong === 2 ? before.downAt : undefined;
      if (last !== undefined && before.fault === kind(why) && now - last < DAY / 2) return { next };
      Object.assign(next, { fault: kind(why), faultAt: now, ...(wrong > 1 ? { down: true, downAt: now } : {}) });
      return { title: `${name}: that did not work`, next, said: wrong === 1 ? why : `${why}\n\nIt has not worked ${wrong} times in a row. I try it again each time it is due, and tell you when it works again.` };
    }
    const result = readable(data.result ?? '').split('|||VOICE|||')[0].trim() || 'Done.', said = createHash('sha256').update(result).digest('hex');
    const again = !!before.down;
    const next: Told = { ...before, wrong: 0, waits: false, down: false, said, at: now };
    // The same words each morning are an answer each morning. Each five minutes they are not.
    if (!again && before.said === said && now - (before.at ?? 0) < DAY * 0.8) return { next: { ...next, at: before.at } };
    return { title: name, said: again ? `It works again.\n\n${result}` : result, next };
  }

  /** One after the other: two runs of one job would both take the same card for the last one. */
  hear(event: CronEvent): Promise<unknown> { return this.turn = this.turn.then(() => this.one(event)).catch(error => console.error(`What came of the job ${event.jobId} could not be told:`, error)); }
  private async one(event: CronEvent) {
    if (event.type === 'job:removed') { if (this.told[event.jobId]) { delete this.told[event.jobId]; this.save(); } return; }
    if (!['job:executed', 'job:error', 'job:waiting', 'job:quiet'].includes(event.type)) return;
    const job = this.job(event.jobId);
    if (!job?.tell) return;
    const before = this.told[job.id] ?? {}, it = this.words(event, job.name, before);
    const keep = (next: Told) => { if (JSON.stringify(next) !== JSON.stringify(before) ) { this.told[job.id] = next; this.save(); } };
    if (!('said' in it)) return keep(it.next);
    if (job.tell === OWN.sessionId || !this.out.there(job.tell)) { // A chat that was deleted does not come back for this.
      const card = `${job.id.replace(/[^A-Za-z0-9]/g, '-')}-${this.now()}`;
      await this.out.show(card, it.title, it.said, before.card);
      keep({ ...it.next, card });
    } else {
      this.out.chat(job.tell, it.title, it.said);
      this.out.screen(it.title, 'OpenRappter');
      keep(it.next);
    }
  }
}

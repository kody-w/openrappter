import { byItself } from '../gateway/elsewhere.js';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Step } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { modelUnavailable } from '../gateway/later.js';
import { command, exactly, own, readable } from '../gateway/plain.js';
import { nobodyThought } from '../agents/RappterAgent.js';
import { failed } from '../lan/life.js';
import { get, readAnswer } from '../needs/index.js';
import { typed, waitsForCard, type Waiting } from '../security/ask-first.js';
import type { CronService } from './service.js';
import { JobQuiet, JobWaits, type CronJob } from './types.js';

/**
 * A scheduled job is steps that agents do; a model is needed only where something has to be judged. So:
 * 1. A job that names its steps ("Health look", one on each line) is done by those agents, and no model is asked.
 * 2. Any other is given to the model, and the steps it took are written down. Took it the same ones twice running, the job is
 *    practiced: when no model answers, the agents do just those again, with their cards and limits as always.
 *    A step that shows a card waits for the owner's answer, and the job goes on from there.
 * 3. What is not practiced waits, and is done once a model answers. It is not lost, and it has not failed.
 */
type Agents = Map<string, BasicAgent>;
interface Learned { for: string; steps: Step[]; times: number; at: string }
interface Kept { learned: Record<string, Learned>; waiting: Record<string, string> }
interface Thinks { getResponse(message: string, onDelta: undefined, context: undefined, key: string): Promise<{ content: string; steps?: Step[] }> }

const PRACTICED = 2, MOST_STEPS = 20;
/** They write code and run it: never without somebody who thinks, unless an action was named. */
const WRITES_CODE = ['LearnNew', 'Wish', 'Ouroboros'];
const same = (a: Step, b: Step) => a.tool === b.tool && sorted(a.args) === sorted(b.args);
const sorted = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
const words = (job: Pick<CronJob, 'agentId' | 'message'>) => createHash('sha256').update(`${job.agentId}\n${job.message}`).digest('hex');

/** The steps a job names, when every line of it is one: an agent, an action, and values only as name="value". Any other word is for
 * somebody who thinks: "Web search for news and sum it up" is no step. */
export function named(message: string, agents: Agents): Step[] | undefined {
  const steps = message.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const it = exactly(line, agents) ?? own(line, agents);
    return it && (it.kwargs.action !== undefined || !WRITES_CODE.includes(it.tool)) ? { tool: it.tool, args: it.kwargs } : undefined;
  });
  return steps.length && steps.every(s => !!s) ? steps : undefined;
}

/** An agent that watches has nothing to tell most of the time, and says so with `"quiet": true`. */
const quiet = (result: string) => { try { const it = JSON.parse(result); return it?.quiet === true && it.success !== false && [undefined, 'success', 'ok'].includes(it.status); } catch { return false; } };
/** "I put up a card" is told like an error, and is none. */
const waits = (result: string) => { try { return JSON.parse(result)?.approval === 'pending'; } catch { return false; } };

export class Automation {
  private readonly file: string;
  private catching = false;
  /** What goes on once a card is answered. Kept only while this runs, like the approvals themselves. */
  private readonly cards = new Map<string, { card: string; for: string; goOn: () => Promise<string> }>();
  /** Jobs under way. The clock, a person and what waited can all start one: it runs once. */
  private readonly running = new Set<string>();
  /** Removed while they ran: what they did is not kept either. */
  private readonly removed = new Set<string>();
  constructor(home: string, private readonly agents: () => Agents, private readonly assistant: Thinks) { this.file = join(home, 'cron-steps.json'); }

  private read(): Kept {
    const none: Kept = { learned: {}, waiting: {} };
    try { const k = JSON.parse(readFileSync(this.file, 'utf8')) as Kept; return k?.learned && k.waiting ? k : none; } catch { return none; }
  }
  private change(how: (kept: Kept) => void) {
    const kept = this.read(), before = JSON.stringify(kept);
    how(kept);
    if (JSON.stringify(kept) === before) return;
    if (!existsSync(join(this.file, '..'))) mkdirSync(join(this.file, '..'), { recursive: true, mode: 0o700 });
    const next = `${this.file}.${randomUUID()}.tmp`; // What an agent was given can be private.
    writeFileSync(next, JSON.stringify(kept, null, 2), { mode: 0o600 }); renameSync(next, this.file);
  }
  waiting(): string[] { return Object.keys(this.read().waiting); }

  /** Do one thing; when it puts up a card, the job waits for that and goes on with `then`. */
  private async withCards(job: CronJob, act: () => Promise<string>, then: (result: string) => string | Promise<string>, before: string[] = []): Promise<string> {
    const waiting: Waiting[] = [];
    let cut = '';
    const result = await waitsForCard.run(one => { if (!waiting.some(w => w.card === one.card)) waiting.push(one); }, act).catch((error: Error) => {
      if (!waiting.length) throw error;
      cut = `\n\n(It was cut off after it had asked you, so only this was done: ${error.message})`; // The card is there, and a yes to it has to count.
      return '';
    });
    if (!waiting.length) return then(result);
    this.change(k => { delete k.waiting[job.id]; });
    // More than one only when an AI asked for several: each is done once it is allowed, one after the other.
    const [first, ...more] = waiting;
    // Somebody said yes to this and wants to know what came of it, also when that is nothing much.
    const told = async (done: string) => { try { return await then(done); } catch (error) { if (error instanceof JobQuiet) return error.message; throw error; } };
    let came = '', asked = false; // Whether it put up a card that the job goes on from. A click in a browser has none.
    this.cards.set(job.id, { card: first.card, for: words(job), goOn: () => this.withCards(job, async () => {
      for (const other of more) waitsForCard.getStore()?.(other);
      // What was allowed and then broke off did not work, whatever other cards say later.
      const hear = waitsForCard.getStore();
      return came = await waitsForCard.run(one => { asked = true; hear?.(one); }, first.again).catch((error: Error) => JSON.stringify({ status: 'error', message: error.message }));
    }, async done => {
      if (done === came) return await told(done) + cut;
      // It put up a card of its own: no failure, and what came of that is told by `done`.
      if (asked && waits(came)) return await told(done) + cut;
      if (failed(came)) throw new Error([readable(came), readable(done)].join('\n\n')); // One no among several is told, not covered by the last yes.
      return more.length ? [readable(came), await told(done) + cut].join('\n\n') : await told(done) + cut;
    }, before) });
    throw new JobWaits([...before, 'It has put a card to you, and goes on once you allow it.'].join('\n\n'));
  }

  /** One after the other. Stops at the first that does not work: the next may build on it. */
  private async take(job: CronJob, steps: Step[], said: string[] = [], many = steps.length > 1, began = false): Promise<string> {
    if (!steps.length) return said.join('\n\n');
    const [{ tool, args }, ...rest] = steps, agent = this.agents().get(tool);
    if (!agent) throw new Error([...said, `There is no agent ${tool} here any more.`].join('\n\n'));
    return this.withCards(job, () => agent.execute({ ...args }), result => {
      const now = [...said, many ? `${tool}: ${readable(result)}` : readable(result)];
      if (failed(result) && !said.length && !began && nobodyThought(result)) this.waitForAI(job); // Nothing is done yet, and it needs somebody who thinks.
      if (failed(result)) throw new Error(now.join('\n\n'));
      if (!many && !rest.length && !said.length && !began && quiet(result)) throw new JobQuiet(readable(result));
      return this.take(job, rest, now, many);
    }, said);
  }

  async run(job: CronJob, main: (agentId: string) => boolean): Promise<string> {
    if (this.running.has(job.id)) throw new JobWaits('It is still at work from the time before.');
    this.running.add(job.id); this.removed.delete(job.id);
    try { return await typed.run('', () => byItself.run(true, () => this.once(job, main))); } finally { this.running.delete(job.id); } // Nobody typed it now, whichever way it is done.
  }
  private async once(job: CronJob, main: (agentId: string) => boolean): Promise<string> {
    const over = () => this.change(k => { delete k.waiting[job.id]; });
    const card = this.cards.get(job.id);
    if (card && card.for === words(job)) {
      if (!await this.answered(card.card)) throw new JobWaits('It waits for your answer on its card.');
      this.cards.delete(job.id);
      return card.goOn();
    }
    this.cards.delete(job.id); // It was about what the job said before.
    if (!main(job.agentId)) {
      over();
      const agent = this.agents().get(job.agentId);
      if (!agent) throw new Error(`There is no agent ${job.agentId} here.`);
      const it = command(`${job.agentId} ${job.message}`, new Map([[job.agentId, agent]]));
      const args = { query: job.message, ...(it && !it.missing && it.kwargs.action !== undefined ? it.kwargs : {}) };
      return this.withCards(job, () => agent.execute(args), result => { if (failed(result)) throw new Error(readable(result)); if (quiet(result)) throw new JobQuiet(readable(result)); return result; });
    }
    const steps = named(job.message, this.agents());
    if (steps) { over(); return this.take(job, steps); }
    let thought = '';
    try {
      return await this.withCards(job, async () => {
        const { content, steps: took = [] } = await this.assistant.getResponse(job.message, undefined, undefined, `cron_${job.agentId}_${Date.now()}`);
        if (!content.trim() && !took.length) throw new Error('Empty model response');
        this.learn(job, took); over();
        return thought = content;
      }, result => {
        if (result === thought) return thought;
        const all = [thought, readable(result)].filter(Boolean).join('\n\n'); // What came of the card.
        if (failed(result)) throw new Error(all);
        return all;
      });
    } catch (error) {
      if (error instanceof JobWaits) throw error;
      if (!modelUnavailable(error)) { over(); throw error; }
      return this.without(job, (error as { ran?: Step[] }).ran ?? []);
    }
  }

  private learn(job: CronJob, took: Step[]) {
    if (this.removed.has(job.id)) return;
    this.change(k => {
      const before = k.learned[job.id], id = words(job);
      // One that failed, or that made or changed an agent, is nothing to do again unseen. Nor is a message sent after a look:
      // whether it is still true is for somebody to judge.
      if (!took.length || took.length > MOST_STEPS || took.some(s => s.failed || WRITES_CODE.includes(s.tool)) ||
        took.some((s, n) => n > 0 && s.tool === 'Message')) { delete k.learned[job.id]; return; }
      const again = before?.for === id && before.steps.length === took.length && took.every((s, n) => same(s, before.steps[n]));
      k.learned[job.id] = { for: id, steps: took.map(({ tool, args }) => ({ tool, args })), times: again ? before.times + 1 : 1, at: new Date().toISOString() };
    });
  }

  /** `ran`: what was done before the model stopped answering. That is not done a second time. */
  private async without(job: CronJob, ran: Step[]): Promise<string> {
    const it = this.read().learned[job.id];
    const knows = it?.for === words(job) && it.times >= PRACTICED && !it.steps.some(s => WRITES_CODE.includes(s.tool)) && ran.every((s, n) => !s.failed && it.steps[n] && same(s, it.steps[n]));
    if (knows) {
      this.change(k => { delete k.waiting[job.id]; });
      const text = await this.take(job, it.steps.slice(ran.length), undefined, undefined, ran.length > 0);
      return `${text || 'Done.'}\n\n(No AI answers right now. These are the steps this job always takes, done without one. Nobody has read or summed up what came of them.)`;
    }
    if (ran.length) this.change(k => { delete k.waiting[job.id]; });
    if (ran.length) throw new Error(`The AI stopped answering after ${ran.map(s => s.tool).join(', ')} ran. I do not do that twice by myself. The job runs again at its next time.`);
    return this.waitForAI(job);
  }
  private waitForAI(job: CronJob): never {
    this.change(k => { const since = k.waiting[job.id] ?? new Date().toISOString(); delete k.waiting[job.id]; k.waiting[job.id] = since; }); // To the end: one that never gets an answer holds up no other.
    // "Health look", and Health is not here (any more): the job was made to need no AI, so say what it lacks.
    const here = new Set([...this.agents().keys()].map(name => name.toLowerCase()));
    const gone = job.message.split('\n').map(line => /^\s*([A-Z][A-Za-z]+) [a-z]+\s*$/.exec(line)?.[1]).find(name => name && !here.has(name.toLowerCase()));
    throw new JobWaits(`No AI answers right now, and this job needs one. It waits and is done as soon as one answers. ${gone ? `If ${gone} is meant as an agent: there is none of that name here now.` : 'A job that names its steps, such as "Health look", needs none.'}`);
  }

  /** Answered, or too late to be. */
  private async answered(id: string) {
    const [card, reply] = await Promise.all([get(id), readAnswer(id)]);
    return !!reply || card?.expires == null || card.expires <= Date.now() / 1000;
  }
  /** Each by itself: one that takes long must not let the card of another run out. */
  async afterCards(service: Pick<CronService, 'getJob' | 'executeJob'>) {
    await Promise.all([...this.cards].map(async ([id, { card, for: about }]) => {
      const job = service.getJob(id);
      if (!job?.enabled || words(job) !== about) this.cards.delete(id); // An answer to the old words starts nothing new.
      else if (!this.running.has(id) && await this.answered(card) && !this.running.has(id)) await service.executeJob(id, 'force');
    }));
  }
  /** What a removed job was given goes with it. */
  forget(id: string) { this.removed.add(id); this.cards.delete(id); this.change(k => { delete k.waiting[id]; delete k.learned[id]; }); }

  /** What waited, one after the other, for as long as a model answers. */
  async catchUp(service: Pick<CronService, 'getJob' | 'executeJob'>) {
    if (this.catching) return;
    this.catching = true;
    try {
      for (const id of this.waiting()) {
        if (!service.getJob(id)?.enabled) { this.change(k => { delete k.waiting[id]; }); continue; }
        if (this.running.has(id) || !this.waiting().includes(id)) continue; // The clock may have done it meanwhile.
        await service.executeJob(id, 'force');
        if (this.waiting().includes(id)) return; // Still nobody to think: the others wait for the same.
      }
    } finally { this.catching = false; }
  }
}

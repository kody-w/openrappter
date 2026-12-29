import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Step } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { modelUnavailable } from '../gateway/later.js';
import { command, readable } from '../gateway/plain.js';
import { failed } from '../lan/life.js';
import { get, readAnswer } from '../needs/index.js';
import { waitsForCard, type Waiting } from '../security/ask-first.js';
import type { CronService } from './service.js';
import { JobWaits, type CronJob } from './types.js';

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
const same = (a: Step, b: Step) => a.tool === b.tool && sorted(a.args) === sorted(b.args);
const sorted = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
const words = (job: Pick<CronJob, 'agentId' | 'message'>) => createHash('sha256').update(`${job.agentId}\n${job.message}`).digest('hex');

/** The steps a job names, when every line of it is one. */
export function named(message: string, agents: Agents): Step[] | undefined {
  const steps = message.split('\n').map(line => line.trim()).filter(Boolean).map(line => command(line, agents));
  return steps.length && steps.every(s => s && !s.missing && s.kwargs.action !== undefined) ? steps.map(s => ({ tool: s!.tool, args: s!.kwargs })) : undefined;
}

export class Automation {
  private readonly file: string;
  private catching = false;
  /** What goes on once a card is answered. Kept only while this runs, like the approvals themselves. */
  private readonly cards = new Map<string, { waiting: Waiting; goOn: () => Promise<string> }>();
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

  /** One after the other. Stops at the first that does not work: the next may build on it. */
  private async take(id: string, steps: Step[], before: string[] = [], many = steps.length > 1, first?: () => Promise<string>): Promise<string> {
    const said = [...before];
    for (const [n, { tool, args }] of steps.entries()) {
      const agent = this.agents().get(tool);
      if (!agent) throw new Error([...said, `There is no agent ${tool} here any more.`].join('\n\n'));
      const waiting: Waiting[] = [];
      const result = await waitsForCard.run(one => { waiting.push(one); }, first && !n ? first : () => agent.execute({ ...args }));
      if (waiting.length && failed(result)) {
        this.cards.set(id, { waiting: waiting[0], goOn: () => this.take(id, steps.slice(n), said, many, waiting[0].again) });
        throw new JobWaits([...said, `${tool} has put a card to you, and goes on once you allow it.`].join('\n\n'));
      }
      said.push(many ? `${tool}: ${readable(result)}` : readable(result));
      if (failed(result)) throw new Error(said.join('\n\n'));
    }
    return said.join('\n\n');
  }

  async run(job: CronJob, main: (agentId: string) => boolean): Promise<string> {
    const done = (text: string) => { this.change(k => { delete k.waiting[job.id]; }); return text; };
    const card = this.cards.get(job.id);
    if (card) {
      if (!await this.answered(card.waiting.card)) throw new JobWaits('It waits for your answer on its card.');
      this.cards.delete(job.id);
      return card.goOn();
    }
    if (!main(job.agentId)) {
      const agent = this.agents().get(job.agentId);
      if (!agent) throw new Error(`There is no agent ${job.agentId} here.`);
      const it = command(`${job.agentId} ${job.message}`, new Map([[job.agentId, agent]]));
      return agent.execute({ query: job.message, ...(it && !it.missing && it.kwargs.action !== undefined ? it.kwargs : {}) });
    }
    const steps = named(job.message, this.agents());
    if (steps) { this.change(k => { delete k.waiting[job.id]; }); return this.take(job.id, steps); }
    try {
      const { content, steps: took = [] } = await this.assistant.getResponse(job.message, undefined, undefined, `cron_${job.agentId}_${Date.now()}`);
      if (!content.trim() && !took.length) throw new Error('The AI gave no answer.');
      this.learn(job, took);
      return done(content);
    } catch (error) {
      if (!modelUnavailable(error)) { done(''); throw error; }
      return done(await this.without(job, (error as { ran?: Step[] }).ran ?? []));
    }
  }

  private learn(job: CronJob, took: Step[]) {
    this.change(k => {
      const before = k.learned[job.id], id = words(job);
      // One that failed, or that made or changed an agent, is nothing to do again unseen. Nor is a message sent after a look:
      // whether it is still true is for somebody to judge.
      if (!took.length || took.length > MOST_STEPS || took.some(s => s.failed || ['LearnNew', 'Wish'].includes(s.tool)) ||
        took.some((s, n) => n > 0 && s.tool === 'Message')) { delete k.learned[job.id]; return; }
      const again = before?.for === id && before.steps.length === took.length && took.every((s, n) => same(s, before.steps[n]));
      k.learned[job.id] = { for: id, steps: took.map(({ tool, args }) => ({ tool, args })), times: again ? before.times + 1 : 1, at: new Date().toISOString() };
    });
  }

  /** `ran`: what was done before the model stopped answering. That is not done a second time. */
  private async without(job: CronJob, ran: Step[]): Promise<string> {
    const it = this.read().learned[job.id];
    const knows = it?.for === words(job) && it.times >= PRACTICED && ran.every((s, n) => !s.failed && it.steps[n] && same(s, it.steps[n]));
    if (knows) {
      this.change(k => { delete k.waiting[job.id]; });
      const text = await this.take(job.id, it.steps.slice(ran.length));
      return `${text || 'Done.'}\n\n(No AI answers right now. These are the steps this job always takes, done without one. Nobody has read or summed up what came of them.)`;
    }
    if (ran.length) this.change(k => { delete k.waiting[job.id]; });
    if (ran.length) throw new Error(`The AI stopped answering after ${ran.map(s => s.tool).join(', ')} ran. I do not do that twice by myself. The job runs again at its next time.`);
    this.change(k => { k.waiting[job.id] ??= new Date().toISOString(); });
    throw new JobWaits('No AI answers right now, and this job needs one. It waits and is done as soon as one answers. A job that names its steps, such as "Health look", needs none.');
  }

  /** Answered, or too late to be. */
  private async answered(id: string) {
    const [card, reply] = await Promise.all([get(id), readAnswer(id)]);
    return !!reply || card?.expires == null || card.expires <= Date.now() / 1000;
  }
  async afterCards(service: Pick<CronService, 'getJob' | 'executeJob'>) {
    for (const [id, { waiting }] of [...this.cards]) {
      if (!service.getJob(id)?.enabled) this.cards.delete(id);
      else if (await this.answered(waiting.card)) await service.executeJob(id, 'force');
    }
  }

  /** What waited, one after the other, for as long as a model answers. */
  async catchUp(service: Pick<CronService, 'getJob' | 'executeJob'>) {
    if (this.catching) return;
    this.catching = true;
    try {
      for (const id of this.waiting()) {
        if (!service.getJob(id)?.enabled) { this.change(k => { delete k.waiting[id]; }); continue; }
        await service.executeJob(id, 'force');
        if (this.waiting().includes(id)) return; // Still nobody to think: the others wait for the same.
      }
    } finally { this.catching = false; }
  }
}

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { BasicAgent } from '../agents/BasicAgent.js';
import { ApprovalSession, approvalPolicy, askFirst, blocked, waitsForCard } from '../security/ask-first.js';
import { failed } from '../lan/life.js';
import { readable } from './plain.js';
import { EVERYBODY, type HandOff, type Limits } from './traits.js';

const names = (list: string[] | undefined, tool: string) => !!list?.some(name => name === EVERYBODY || name.toLowerCase() === tool.toLowerCase());
const SHOWN = 3000;

/** Who asks, where its yes is kept, and whether it can wait for one (a terminal can, a gateway's caller asks again). */
export interface Asker { id: string; name: string; session: ApprovalSession; waits?: () => void }

/** Set around a question that a chat gives to a rappter: that chat's sign-in, model and stop, also for those the rappter asks in turn. */
export const asking = new AsyncLocalStorage<{ signal?: AbortSignal; thinksWith?: { githubToken?: string; model?: string; waits?: () => void } }>();

/** Nothing when the owner said yes, else what the model is told. `act`: what the card names. Where a later yes is heard, it is done then. */
export async function permit(who: Asker, tool: string, kwargs: Record<string, unknown>, act?: () => Promise<string>): Promise<string | undefined> {
  const words = JSON.stringify(kwargs, null, 1), more = words.length - SHOWN;
  // Shown in part and pinned as a whole: a yes counts for exactly these.
  const detail = `${tool}: ${words.slice(0, SHOWN)}${more > 0 ? `\n(${more} more characters are not shown here)` : ''}`;
  const turn = asking.getStore(); // A later yes thinks with the same sign-in, and that chat's stop is over by then.
  const ask = () => askFirst(`limits.${who.id}.${tool}`, `May ${who.name} use ${tool}?`, detail,
    // "Never ask me" is for the main chat. Who set this limit wants to be asked.
    { session: who.session, approvalPolicy: approvalPolicy() === 'deny' ? 'deny' : 'allowlist', request: createHash('sha256').update(words).digest('hex'),
      again: act && !who.waits ? () => asking.run({ ...turn, signal: undefined }, async () => await permit(who, tool, kwargs, act) ?? done(await act())) : undefined });
  let said = await ask();
  if (said === 'pending' && who.waits) { who.waits(); while (said === 'pending') { await sleep(1000, undefined, { signal: asking.getStore()?.signal }); said = await ask(); } }
  return said === 'allowed' ? undefined : blocked(said, undefined, !!act && !who.waits && !!waitsForCard.getStore());
}

const done = (result: string) => JSON.stringify({ status: failed(result) ? 'error' : 'success', message: readable(result) });
export const kept = (agents: Map<string, BasicAgent>, limits: Limits = {}) => new Map([...agents].filter(([key, agent]) => !names(limits.without, key) && !names(limits.without, agent.metadata?.name ?? key)));
export const asksFor = (limits: Limits | undefined, tool: string) => names(limits?.ask, tool);
/** The tools it is given: none it is not to have, and those to ask for ask by themselves. */
export function within(agents: Map<string, BasicAgent>, limits: Limits | undefined, who: Asker): Map<string, BasicAgent> {
  const left = kept(agents, limits);
  for (const [key, agent] of left) if (asksFor(limits, key) || asksFor(limits, agent.metadata.name))
    left.set(key, Object.create(agent, { execute: { value: async (kwargs: Record<string, unknown> = {}) => await permit(who, agent.metadata.name, kwargs, () => agent.execute(kwargs)) ?? agent.execute(kwargs) } }) as BasicAgent);
  return left;
}

/** Give a question to the rappter it belongs to. That one answers with its own tools and within its own limits. */
export class HandOffAgent extends BasicAgent {
  readonly to: string[] = [];
  constructor(private readonly ways: HandOff[], private readonly give: (to: string, question: string) => Promise<string>) {
    super('HandOff', { name: 'HandOff', description: `Give a question to another rappter whose work it is, and get its answer back. Do this instead of answering yourself:\n${ways.map(w => `- ${w.to}: ${w.when}`).join('\n')}`,
      parameters: { type: 'object', properties: { to: { type: 'string', enum: [...new Set(ways.map(w => w.to))], description: 'Which one' },
        question: { type: 'string', description: 'The whole question with everything needed to answer it. It has not read this conversation.' } }, required: ['to', 'question'] } });
  }
  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const to = this.ways.find(w => w.to === kwargs.to)?.to, question = typeof kwargs.question === 'string' ? kwargs.question.trim() : '';
    if (!to || !question) return JSON.stringify({ status: 'error', message: 'Say to whom, and the whole question.' });
    const answer = await this.give(to, question);
    this.to.push(to);
    return JSON.stringify({ status: 'success', from: to, answer });
  }
}

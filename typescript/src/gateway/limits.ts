import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BasicAgent } from '../agents/BasicAgent.js';
import { ApprovalSession, approvalPolicy, askFirst, blocked, waitsForCard } from '../security/ask-first.js';
import { failed } from '../lan/life.js';
import type { LLMProvider } from '../providers/types.js';
import { homeDir } from '../lan/peers.js';
import { readable } from './plain.js';
import { askedIn } from './reminders.js';
import { NAMES, shown, somebodyElse } from './whose-memory.js';
import { EVERYBODY, type HandOff, type Limits } from './traits.js';

const names = (list: string[] | undefined, tool: string) => !!list?.some(name => name === EVERYBODY || name.toLowerCase() === tool.toLowerCase());
const SHOWN = 3000;

/** Who asks, where its yes is kept, and whether it can wait for one (a terminal can, a gateway's caller asks again). */
export interface Asker { id: string; name: string; session: ApprovalSession; waits?: () => void }

/** Set around a question that a chat gives to a rappter: that chat's sign-in, model and stop, also for those the rappter asks in turn.
 * `said`: what the person typed in this turn, empty where nobody did. `byItself`: they named nobody, and the chat's model chose the rappter.
 * `looksWith`: the AI of the conversation that calls Image. It goes with the call, also past a card: an agent is shared by several conversations. */
export const asking = new AsyncLocalStorage<{ signal?: AbortSignal; thinksWith?: { githubToken?: string; model?: string; waits?: () => void }; said?: string; byItself?: boolean; looksWith?: { provider: LLMProvider; model?: string } }>();

/** Whether what the person typed begins by giving it to this one: "ask maker …", "@maker …", "Maker, …". A name later on is none:
 * rappters are called Mail and Business, and "do not let mail send it" is the opposite. */
export function calledFor(said: string, ...names: string[]): boolean {
  const one = names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`^\\s*(?:(?:hey|please|now|and|then|can you|could you|would you)[\\s,]+)*(?:(?:${one})\\s*[:,]|(?:@|(?:ask|tell|let|have)\\s+)(?:${one})(?=[\\s,:!?]|$)|use\\s+(?:${one})\\s+(?:to|for)\\s)`, 'iu').test(said);
}

/** Tools of a rappter that may always be used when a model chose it: the code that was allowed, and no later one. */
const allowedFile = () => join(homeDir(), 'allowed-by-itself.json');
const allowedNow = (): Record<string, string> => { try { const all = JSON.parse(readFileSync(allowedFile(), 'utf8')) as unknown; return all && typeof all === 'object' && !Array.isArray(all) ? all as Record<string, string> : {}; } catch { return {}; } };
function allowAlways(which: string, sha256: string): void {
  const file = allowedFile(), next = `${file}.${randomUUID()}`;
  writeFileSync(next, `${JSON.stringify({ ...allowedNow(), [which]: sha256 }, null, 1)}\n`, { mode: 0o600 }); renameSync(next, file);
}

/** Nothing when the owner said yes, else what the model is told. `act`: what the card names. Where a later yes is heard, it is done then.
 * `from`: the file it runs. Two can hold a tool of one name, and a yes is for one of them, as it was then. */
export async function permit(who: Asker, tool: string, kwargs: Record<string, unknown>, act?: () => Promise<string>, code?: string, from?: { file?: string; sha256?: string }): Promise<string | undefined> {
  const words = JSON.stringify(kwargs, null, 1), more = words.length - SHOWN;
  // Shown in part and pinned as a whole: a yes counts for exactly these.
  const beside = from?.file && basename(dirname(from.file)) === 'more' ? `From ${basename(from.file)}, which lies beside its other tools.\n` : '';
  const where = askedIn.getStore(), other = somebodyElse() ? `Somebody else asks${where ? ` in ${NAMES[where.channel] ?? where.channel}${where.by ? `. They call themselves ${shown(where.by, 60)}` : ''}. Their number or name there is ${shown(where.from ?? where.conversationId, 80)}` : ''}. The answer goes to them.\n` : '';
  const detail = `${other}${beside}${tool}: ${words.slice(0, SHOWN)}${more > 0 ? `\n(${more} more characters are not shown here)` : ''}`;
  const turn = asking.getStore(); // A later yes thinks with the same sign-in, and that chat's stop is over by then.
  const ask = () => askFirst(`${code ? 'first' : 'limits'}.${who.id}.${tool}`, `May ${who.name} use ${tool}?`, code ? `The chat chose ${who.name} by itself.\n${detail}` : detail,
    // "Never ask me" is for the main chat. Who set a limit wants to be asked.
    { session: who.session, ...(code ? { always: () => allowAlways(`${who.id}/${tool}`, code) } : { approvalPolicy: approvalPolicy() === 'deny' ? 'deny' as const : 'allowlist' as const }), request: createHash('sha256').update(from?.sha256 ? `${from.sha256}\n${words}` : words).digest('hex'),
      again: act && !who.waits ? () => asking.run({ ...turn, signal: undefined }, async () => await permit(who, tool, kwargs, act, code, from) ?? done(await act())) : undefined });
  let said = await ask();
  if (said === 'pending' && who.waits) { who.waits(); while (said === 'pending') { await sleep(1000, undefined, { signal: asking.getStore()?.signal }); said = await ask(); } }
  return said === 'allowed' ? undefined : blocked(said, undefined, !!act && !who.waits && !!waitsForCard.getStore());
}

const done = (result: string) => JSON.stringify({ status: failed(result) ? 'error' : 'success', message: readable(result) });
export const kept = (agents: Map<string, BasicAgent>, limits: Limits = {}) => new Map([...agents].filter(([key, agent]) => !names(limits.without, key) && !names(limits.without, agent.metadata?.name ?? key)));
export const asksFor = (limits: Limits | undefined, tool: string) => names(limits?.ask, tool);
/** The tools it is given: none it is not to have, and those to ask for ask by themselves. Code of its own (`sha256`) also asks when a
 * model chose this rappter: what that model had read, a web page or a mail, may have led it here. */
export function within(agents: Map<string, BasicAgent>, limits: Limits | undefined, who: Asker): Map<string, BasicAgent> {
  const left = kept(agents, limits);
  for (const [key, agent] of left) {
    const tool = agent.metadata.name, always = asksFor(limits, key) || asksFor(limits, tool), from = agent as { file?: string; sha256?: string }, { sha256 } = from;
    if (!always && !sha256) continue;
    left.set(key, Object.create(agent, { execute: { value: async (kwargs: Record<string, unknown> = {}) => {
      const code = always || !asking.getStore()?.byItself || allowedNow()[`${who.id}/${tool}`] === sha256 ? undefined : sha256;
      return (always || code ? await permit(who, tool, kwargs, () => agent.execute(kwargs), code, from) : undefined) ?? agent.execute(kwargs);
    } } }) as BasicAgent);
  }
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

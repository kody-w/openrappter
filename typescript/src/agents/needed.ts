/**
 * Which tools a conversation carries: the few for every day, and those that it has used or asked for. That is the working set of a
 * transcript (https://kody-w.github.io/shared-presents/paper.html): nothing is kept beside it, so the same transcript carries the same
 * tools anywhere. The others are named in one short line each, and are opened when they are needed. Words do not decide: that would be a
 * second thing to keep right.
 */
import type { Message, Tool } from '../providers/types.js';
import type { BasicAgent } from './BasicAgent.js';

/** So few are no burden, and all of them come along. */
export const FEW = 12;
const ALWAYS = new Set(['Memory', 'Shell', 'Web', 'Rappter', 'Beside', 'Todo']);
/** What the tool is called that opens the others: a name that none of them has. */
export function opener(agents: BasicAgent[]): string { let name = 'Tools'; while (agents.some(agent => agent.metadata.name === name)) name = `More${name}`; return name; }

const given = (json: string): string[] => { try { const { names } = JSON.parse(json) as { names?: unknown }; return (Array.isArray(names) ? names : [names]).filter(name => typeof name === 'string'); } catch { return []; } };

export function needed(agents: BasicAgent[], transcript: Pick<Message, 'role' | 'content' | 'tool_calls'>[]): BasicAgent[] {
  if (agents.length <= FEW) return agents;
  const OPEN = opener(agents), open = new Set(ALWAYS), calls = transcript.flatMap(message => message.tool_calls ?? []);
  for (const { function: { name, arguments: args } } of calls) for (const one of name === OPEN ? given(args) : [name]) open.add(one);
  // What was learned a moment ago is there for the same question.
  if (calls.some(call => call.function.name === 'LearnNew')) for (const { role, content } of transcript) if (role === 'tool') for (const { metadata: { name } } of agents) if (content.includes(`"${name}"`)) open.add(name);
  return agents.filter(agent => open.has(agent.metadata.name)); // In their own order, so that the same set is the same text.
}

const MOST = 260;
/** Whole sentences of what it is for, as many as fit: also when to choose it stands there. */
export function inShort(agent: BasicAgent): string {
  const said = agent.metadata.description.replace(/\s+/g, ' ').trim();
  let words = ''; for (const one of said.match(/.+?(?:[.!?](?=\s|$)|$)\s*/g) ?? []) { if ((words + one).trimEnd().length > MOST) break; words += one; }
  return `- ${agent.metadata.name}: ${words.trimEnd() || `${said.slice(0, MOST - 1)}…`}`;
}
export const openTool = (name: string): Tool => ({ type: 'function', function: { name, description: 'Opens tools of the list that you need and do not have at hand. They are there with your next step. Never say that you cannot do something before you looked in the list.',
  parameters: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, description: 'Their names, as in the list' } }, required: ['names'] } } });
export function opened(json: string, agents: BasicAgent[]): string {
  const has = agents.map(agent => agent.metadata.name), asked = given(json), there = asked.filter(name => has.includes(name)), not = asked.filter(name => !has.includes(name));
  return JSON.stringify({ status: there.length ? 'success' : 'error', message: [there.length ? `You have ${there.join(', ')} now.` : '', not.length || !asked.length ? `Not there: ${not.join(', ') || 'you named none'}. There are: ${has.join(', ')}.` : ''].filter(Boolean).join(' ') });
}

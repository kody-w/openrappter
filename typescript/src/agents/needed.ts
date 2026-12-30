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
const ALWAYS = new Set(['Memory', 'Shell', 'Rappter']);
export const OPEN = 'Tools';

const given = (json: string): string[] => { try { const { names } = JSON.parse(json) as { names?: unknown }; return (Array.isArray(names) ? names : [names]).filter(name => typeof name === 'string'); } catch { return []; } };

export function needed(agents: BasicAgent[], transcript: Pick<Message, 'role' | 'content' | 'tool_calls'>[]): BasicAgent[] {
  if (agents.length <= FEW) return agents;
  const open = new Set(ALWAYS), calls = transcript.flatMap(message => message.tool_calls ?? []);
  for (const { function: { name, arguments: args } } of calls) for (const one of name === OPEN ? given(args) : [name]) open.add(one);
  // What was learned a moment ago is there for the same question.
  if (calls.some(call => call.function.name === 'LearnNew')) for (const { role, content } of transcript) if (role === 'tool') for (const { metadata: { name } } of agents) if (content.includes(`"${name}"`)) open.add(name);
  return agents.filter(agent => open.has(agent.metadata.name)); // In their own order, so that the same set is the same text.
}

/** One line for each in the prompt: enough to know that it is there. */
export const inShort = (agent: BasicAgent) => { const said = agent.metadata.description.replace(/\s+/g, ' ').trim(), first = /^.*?[.!?](?=\s|$)/.exec(said)?.[0] ?? said; return `- ${agent.metadata.name}: ${first.length > 90 ? `${first.slice(0, 89)}…` : first}`; };
export const openTool: Tool = { type: 'function', function: { name: OPEN, description: 'Opens tools of the list that you need and do not have at hand. They are there with your next step, and stay for this conversation. Never say that you cannot do something before you looked in the list.',
  parameters: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, description: 'Their names, as in the list' } }, required: ['names'] } } };
export function opened(json: string, agents: BasicAgent[]): string {
  const has = agents.map(agent => agent.metadata.name), asked = given(json), there = asked.filter(name => has.includes(name)), not = asked.filter(name => !has.includes(name));
  return JSON.stringify({ status: there.length ? 'success' : 'error', message: [there.length ? `You have ${there.join(', ')} now.` : '', not.length || !asked.length ? `Not there: ${not.join(', ') || 'you named none'}. There are: ${has.join(', ')}.` : ''].filter(Boolean).join(' ') });
}

import type { BasicAgent } from '../agents/BasicAgent.js';
import type { AgentMetadata } from '../agents/types.js';
import { describe as told, runTool, type Outcome } from '../cli/tools.js';
import { forChat, free } from '../gateway/chat-may.js';
import { OWN, askedIn } from '../gateway/reminders.js';
import { McpServer } from './server.js';

type Tools = Map<string, BasicAgent>;
/** Less than the minute after which some AIs give up on a tool. */
const SECONDS = 50;
const SAYS = 'OpenRappter keeps what all AIs of this person know in one place, on this computer. '
  + 'find: when they refer to something said or decided before, or with another AI. recall and remember: what every AI of theirs should know, such as a preference; remember only what they want kept. '
  + 'tools and use: the agents they have here, when one does what is needed and you have nothing of your own for it. '
  + 'Some of it asks the person first, on a card. Only they can answer that. Say so, and call again once they have.';

/** What the other AIs on this computer get: five tools, and behind them everything. Not a list of forty in every conversation. */
export function door(agents: () => Promise<Tools>, write?: (line: string) => void, seconds = SECONDS): McpServer {
  const server = new McpServer({ instructions: SAYS, ...(write ? { write } : {}) });
  let all: Promise<Tools> | undefined;
  const here = () => all ??= agents().catch((error: unknown) => { all = undefined; throw error; });
  const late = (it: Outcome) => !it.ok && it.why === 'not_allowed' ? { ...it, next: 'Tell the person that OpenRappter asks them on a card (in its window, on its page, or: raptr needs). Do not answer it for them. Call this again once they have.' } : it;
  const run = async (tool: string, kwargs: unknown, tools: Tools) => JSON.stringify(late(await runTool(tool, [JSON.stringify(kwargs ?? {})], tools, undefined, seconds)));
  const text = (description: string) => ({ type: 'string', description });
  const give = (name: string, description: string, properties: Record<string, object>, required: string[], act: (kwargs: Record<string, unknown>) => Promise<string>) => {
    const metadata = { name, description, parameters: { type: 'object', properties, required } } as AgentMetadata;
    server.registerAgent({ name, metadata, execute: async (kwargs: Record<string, unknown>) => {
      const missing = required.find(one => typeof kwargs[one] !== 'string' || !(kwargs[one] as string).trim());
      return missing ? JSON.stringify({ ok: false, tool: name, why: 'bad_call', error: `${name} needs "${missing}".` }) : act(kwargs);
    } } as unknown as BasicAgent);
  };
  give('find', 'What was said, decided or done before in any AI of this person on this computer: old talks, memories and instruction files of Claude Code, Codex, Copilot, Gemini and others.',
    { words: text('A few telling words that stood in it, such as names. No whole question.') }, ['words'], async ({ words }) => run('WhatTheyKnow', { action: 'find', query: words }, await here()));
  give('recall', 'What this person wants all their AIs to know, looked up by words.', { about: text('What it is about') }, ['about'], async ({ about }) => run('Memory', { action: 'recall', query: about }, await here()));
  give('remember', 'Keep one thing for all AIs of this person. Only what they want kept, and never a password.', { what: text('One sentence that is clear by itself') }, ['what'],
    async ({ what }) => run('Memory', { action: 'remember', message: what }, await here()));
  give('tools', 'The agents this person has here. With a name: what goes into that one.', { name: text('One of them, for its input') }, [], async ({ name }) => {
    const tools = await here(), one = typeof name === 'string' ? [...tools.keys()].find(key => key.toLowerCase() === name.trim().toLowerCase()) : undefined;
    if (one) return JSON.stringify(told(one, tools.get(one)!));
    return `${name ? `There is no "${String(name)}" here. ` : ''}${[...tools].sort(([a], [b]) => a.localeCompare(b)).map(([key, agent]) => `${key}: ${agent.metadata.description.split(/(?<=[.!?])\s/)[0].slice(0, 160)}`).join('\n')}`;
  });
  give('use', 'Run one of those agents. See tools for its name and input.', { tool: text('Its name'), input: { type: 'object', description: 'What goes into it' } }, ['tool'], async ({ tool, input }) => {
    // As from a chat: this AI needs one yes of the person before it reaches this computer through here.
    const all = await here(), tools = forChat(all), who = (server.client ?? 'one that gives no name').replace(/[^\w .-]/g, '').slice(0, 60);
    // A reminder comes to the person, and not to this AI.
    const remind = /^reminder$/i.test(String(tool).trim()) && all.has('Reminder') && free('Reminder', all.get('Reminder')!);
    return askedIn.run(remind ? OWN : { channel: 'mcp', conversationId: who, sessionId: `mcp_${who}` }, () => run(tool as string, input, tools));
  });
  return server;
}

// OpenRappter as a tool in the hands of another AI, a script or a person: name it, say what goes in, read JSON. No model takes part,
// so it works the same when none answers. One line of JSON on stdout, everything else on stderr, and an exit code that can be trusted.
import type { Command } from 'commander';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { command } from '../gateway/plain.js';
import { wait as answered } from '../needs/index.js';
import { waitsForCard, type Waiting } from '../security/ask-first.js';

type Tools = Map<string, BasicAgent>;
type Parameter = { type?: string; enum?: unknown[] };
/** `bad_call`: nothing was done, and `use` says how. `not_allowed`: the owner said no, or nobody answered; nothing was done either. */
export type Why = 'unknown_tool' | 'bad_call' | 'not_allowed' | 'failed';
export type Outcome = { ok: true; tool: string; on?: string; result: unknown } | { ok: false; tool: string; on?: string; why: Why; error: string; use?: unknown };
export const exitCode = (o: Outcome) => o.ok ? 0 : { failed: 1, unknown_tool: 2, bad_call: 2, not_allowed: 75 }[o.why];

export const describe = (name: string, agent: BasicAgent) => {
  const { asks_first, takes_seconds } = agent.metadata;
  return { name, description: agent.metadata.description, parameters: agent.metadata.parameters, ...(asks_first ? { asks_owner_first: asks_first } : {}), ...(takes_seconds ? { takes_seconds } : {}) };
};
const find = (name: string, tools: Tools) => tools.has(name) ? name : [...tools.keys()].find(n => n.toLowerCase() === name.toLowerCase());
const fits = (value: unknown, type?: string) => !type || (type === 'array' ? Array.isArray(value) : type === 'integer' ? Number.isInteger(value) : type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : typeof value === type);

/** What goes in, checked before anything runs: a wrong call does nothing and is told what is right. */
export function input(tool: string, agent: BasicAgent, words: string): { kwargs: Record<string, unknown> } | { error: string } {
  const { properties = {}, required = [] } = (agent.metadata.parameters ?? {}) as { properties?: Record<string, Parameter>; required?: string[] };
  let kwargs: Record<string, unknown>;
  if (/^\s*[{[]/.test(words)) {
    try { kwargs = JSON.parse(words) as Record<string, unknown>; } catch (error) { return { error: `This is no JSON: ${(error as Error).message}` }; }
    if (Array.isArray(kwargs)) return { error: 'One JSON object goes in, no list.' };
  } else {
    const it = command(`${tool} ${words}`, new Map([[tool, agent]]))!;
    if (it.missing && (words.trim() || required.length)) return { error: `${tool} needs ${it.missing}.` };
    kwargs = it.kwargs;
  }
  for (const [name, value] of Object.entries(kwargs)) {
    if (name === 'approval_id') continue; // Of an answered card; the tool itself checks it.
    if (!Object.hasOwn(properties, name)) return { error: `${tool} knows no "${name}". It takes: ${Object.keys(properties).join(', ') || 'nothing'}.` };
    if (!fits(value, properties[name].type)) return { error: `"${name}" has to be of type ${properties[name].type}.` };
    if (properties[name].enum && !properties[name].enum.includes(value)) return { error: `"${name}" is one of: ${properties[name].enum.join(', ')}.` };
  }
  const open = required.filter(name => kwargs[name] === undefined);
  return open.length ? { error: `${tool} needs ${open.join(', ')}.` } : { kwargs };
}

/** What a tool answered, as data. Its own "it did not work" counts as that. */
export function outcome(tool: string, text: string): Outcome {
  let result: unknown = text;
  try { result = JSON.parse(text); } catch { /* Plain words are an answer too. */ }
  const o = (result && typeof result === 'object' && !Array.isArray(result) ? result : {}) as Record<string, unknown>;
  if (o.status !== 'error') return { ok: true, tool, result };
  const error = String(o.message ?? o.error ?? 'It did not work.');
  return { ok: false, tool, why: o.approval !== undefined || o.approval_required ? 'not_allowed' : 'failed', error };
}

/** Run one tool. Where the owner is asked first, it waits for their answer: nobody would do it after this command ended. */
export async function runTool(name: string, words: string, tools: Tools, tell: (text: string) => void = () => {}, seconds = 300): Promise<Outcome> {
  const tool = find(name, tools);
  if (!tool) return { ok: false, tool: name, why: 'unknown_tool', error: `There is no tool "${name}" here.`, use: [...tools.keys()].sort() };
  const agent = tools.get(tool)!, it = input(tool, agent, words);
  if ('error' in it) return { ok: false, tool, why: 'bad_call', error: it.error, use: agent.metadata.parameters };
  try {
    let waiting: Waiting | undefined;
    const noted = (work: () => Promise<string>) => waitsForCard.run(one => { waiting = one; }, work);
    let text = await noted(() => agent.execute(it.kwargs));
    const until = Date.now() + seconds * 1000;
    while (waiting && Date.now() < until) {
      const { card, again }: Waiting = waiting;
      tell('This needs the owner\'s yes. A card is out (openrappter needs list), and I wait for the answer.');
      if (!await answered(card, Math.ceil((until - Date.now()) / 1000))) break;
      waiting = undefined;
      text = await noted(again);
    }
    if (waiting) return { ok: false, tool, why: 'not_allowed', error: 'Nobody answered the card in time, so nothing was done.' };
    return outcome(tool, text);
  } catch (error) { return { ok: false, tool, why: 'failed', error: error instanceof Error ? error.message : String(error) }; }
}

/** The line that another computer of the pack understands, also one with an older version. */
export function line(name: string, words: string): string {
  if (!/^\s*\{/.test(words)) return `${name} ${words}`.trim();
  const kwargs = JSON.parse(words) as Record<string, unknown>;
  return [name, ...Object.entries(kwargs).map(([key, value]) => {
    if (!['string', 'number', 'boolean'].includes(typeof value) || /["\n]/.test(String(value))) throw new Error(`"${key}" cannot go to another computer yet: only one line of text without ", a number, or true and false.`);
    return `${key}="${value}"`;
  })].join(' ');
}

const stdin = async () => { let all = ''; for await (const part of process.stdin) all += part; return all; };

/** Nothing but the answer may stand on stdout: agents and what they use write there as they like. */
async function apart<T>(work: () => Promise<T>): Promise<T> {
  const { write } = process.stdout;
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof write;
  try { return await work(); } finally { process.stdout.write = write; }
}

export function registerToolsCommand(program: Command, agents: () => Promise<Tools>): void {
  const cmd = program.command('tools').description('Use its agents as plain tools, with no model: JSON in, JSON out');
  const print = async (value: unknown, code = 0) => {
    process.exitCode = code;
    await new Promise<void>(r => { process.stdout.write(`${JSON.stringify(value)}\n`, () => r()); });
    process.exit();
  };
  cmd.command('list', { isDefault: true }).description('What there is, for a person; --json for an AI, with what goes into each').option('--json', 'All of it, as JSON').action(async (o: { json?: boolean }) => {
    const all = [...await apart(agents)].sort(([a], [b]) => a.localeCompare(b));
    if (o.json) return print(all.map(([name, agent]) => describe(name, agent)));
    for (const [name, agent] of all) { const d = agent.metadata.description.split(/(?<=[.!?])\s/)[0]; console.log(`  ${name.padEnd(18)}${d.length > 90 ? `${d.slice(0, 89)}…` : d}`); }
    console.log('\nOne of them:  openrappter tools show Git\nRun it:       openrappter tools run Git \'{"action":"status"}\'');
    process.exit(0);
  });
  cmd.command('show <tool>').description('What goes into one, as JSON').action(async (name: string) => {
    const tools = await apart(agents), tool = find(name, tools);
    if (tool) return print(describe(tool, tools.get(tool)!));
    return print({ ok: false, tool: name, why: 'unknown_tool', error: `There is no tool "${name}" here.`, use: [...tools.keys()].sort() }, 2);
  });
  cmd.command('run <tool> [input...]').description('Run one: input as JSON, as name="value", or - to read JSON from stdin')
    .option('--on <member>', 'On another computer of the pack; its owner is asked there')
    .option('--wait <seconds>', 'How long to wait for the owner where a tool asks first', Number, 300)
    .action(async (name: string, given: string[], o: { on?: string; wait: number }) => {
      const words = given.length === 1 && given[0] === '-' ? await stdin() : given.join(' ');
      const done = await apart(async (): Promise<Outcome> => {
        if (!o.on) return runTool(name, words, await agents(), text => console.error(text), o.wait);
        let asked: string;
        try { asked = line(name, words); } catch (error) { return { ok: false, tool: name, on: o.on, why: 'bad_call', error: (error as Error).message }; }
        try { return { ...outcome(name, await (await import('./lan.js')).remoteTask(o.on, asked, { ttl: o.wait })), on: o.on }; }
        catch (error) { return { ok: false, tool: name, on: o.on, why: 'failed', error: (error as Error).message }; }
      });
      return print(done, exitCode(done));
    });
}

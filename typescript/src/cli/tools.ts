// OpenRappter as a tool in the hands of another AI, a script or a person: name it, say what goes in, read JSON. No model takes part,
// so it works the same when none answers. One line of JSON on stdout, everything else on stderr, and an exit code that can be trusted.
import { writeSync } from 'node:fs';
import type { Command } from 'commander';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { wait as answered } from '../needs/index.js';
import { canCross, forPack, TAKES_CALLS } from '../lan/call.js';
import { slip } from '../words.js';
import { answerUsed, waitsForCard, type Waiting } from '../security/ask-first.js';

type Tools = Map<string, BasicAgent>;
type Parameter = { type?: string; enum?: unknown[] };
/** `bad_call`: nothing was done, and `use` says how. `not_allowed`: the owner said no, or nobody answered; nothing was done either. */
export type Why = 'unknown_tool' | 'bad_call' | 'not_allowed' | 'failed';
export type Outcome = { ok: true; tool: string; on?: string; result: unknown } | { ok: false; tool: string; on?: string; why: Why; error: string; use?: unknown; parts?: Outcome[]; /** Its card is still out. */ waits?: true };
const CODES: Record<Why, number> = { failed: 1, unknown_tool: 2, bad_call: 2, not_allowed: 75 };
export const exitCode = (o: Outcome) => o.ok ? 0 : CODES[o.why] ?? 1;

export const describe = (name: string, agent: BasicAgent) => {
  const { asks_first, takes_seconds } = agent.metadata;
  return { name, description: agent.metadata.description, parameters: agent.metadata.parameters, ...(asks_first ? { asks_owner_first: asks_first } : {}), ...(takes_seconds ? { takes_seconds } : {}) };
};
const find = (name: string, tools: Tools) => tools.has(name) ? name : [...tools.keys()].find(n => n.toLowerCase() === name.toLowerCase());
const unknownTool = (name: string, tools: Tools): Outcome => {
  const near = [...tools.keys()].find(n => slip(name.toLowerCase(), n.toLowerCase()));
  return { ok: false, tool: name, why: 'unknown_tool', error: `There is no tool "${name}" here.${near ? ` Did you mean ${near}?` : ''}`, use: [...tools.keys()].sort() };
};
const fits = (value: unknown, type?: string) => !type || (type === 'array' ? Array.isArray(value) : type === 'integer' ? Number.isInteger(value) : type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : typeof value === type);

/** `status`, `times=3 dry_run=true`: an action first, then values. `properties` undefined: nobody here knows this tool. */
function pairs(given: string[], properties?: Record<string, Parameter>): { kwargs: Record<string, unknown> } | { error: string } {
  const kwargs: Record<string, unknown> = {};
  for (const [at, word] of given.entries()) {
    const pair = /^(\w+)=([\s\S]*)$/.exec(word);
    if (!pair) {
      if (at || (properties && !properties.action?.enum?.includes(word))) return { error: `I do not guess what "${word}" means. Give a JSON object, or name="value".` };
      kwargs.action = word; continue;
    }
    const [, name, text] = pair, type = properties && Object.hasOwn(properties, name) ? properties[name].type : undefined;
    if (type === 'array' || type === 'object') return { error: `"${name}" is a list or an object. Give the input as JSON.` };
    kwargs[name] = (type === 'number' || type === 'integer') && text.trim() && Number.isFinite(Number(text)) ? Number(text) : type === 'boolean' && /^(?:true|false)$/i.test(text) ? /^true$/i.test(text) : text;
  }
  return { kwargs };
}

/** What goes in, checked before anything runs: a wrong call does nothing and is told what is right. One JSON object, or an action
 * and name=value. Loose words are no input: "commit everything" is a sentence, for somebody who thinks. */
export function input(tool: string, agent: BasicAgent, given: string[]): { kwargs: Record<string, unknown> } | { error: string } {
  const { properties = {}, required = [] } = (agent.metadata.parameters ?? {}) as { properties?: Record<string, Parameter>; required?: string[] };
  let kwargs: Record<string, unknown> = {};
  if (/^\s*[{[]/.test(given[0] ?? '')) {
    try { kwargs = JSON.parse(given.join(' '), (_, v: unknown) => { if (v === Infinity || v === -Infinity) throw new Error('a number is too large'); return v; }) as Record<string, unknown>; } catch (error) { return { error: `This is no JSON: ${(error as Error).message}` }; }
    if (Array.isArray(kwargs)) return { error: 'One JSON object goes in, no list.' };
  } else {
    const it = pairs(given, properties);
    if ('error' in it) return it;
    kwargs = it.kwargs;
  }
  for (const [name, value] of Object.entries(kwargs)) {
    if (name === 'approval_id' && typeof value === 'string') continue; // Of an answered card; the tool itself checks it.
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
export async function runTool(name: string, given: string[], tools: Tools, tell: (text: string) => void = () => {}, seconds = 300): Promise<Outcome> {
  const tool = find(name, tools);
  if (!tool) return unknownTool(name, tools);
  const agent = tools.get(tool)!, it = input(tool, agent, given);
  if ('error' in it) return { ok: false, tool, why: 'bad_call', error: it.error, use: agent.metadata.parameters };
  const waiting: Waiting[] = [], done: Outcome[] = [], until = Date.now() + seconds * 1000;
  const noted = (work: () => Promise<string>) => waitsForCard.run(one => { if (!waiting.some(w => w.card === one.card)) waiting.push(one); }, work);
  const go = async (work: () => Promise<string>) => {
    const before = waiting.length;
    let text: string;
    try { text = await noted(work); } catch (error) { done.push({ ok: false, tool, why: 'failed', error: error instanceof Error ? error.message : String(error) }); return; }
    if (waiting.length === before) done.push(outcome(tool, text)); // Else it only says that it waits.
  };
  await go(() => agent.execute(it.kwargs));
  // A tool can ask for more than one thing, also after a yes. Each is waited for, and each yes does what its card said.
  for (let at = 0; at < waiting.length; at++) {
    const { card, again } = waiting[at];
    if (answerUsed(card)) continue;
    tell('This needs the owner\'s yes. A card is out (raptr needs list), and I wait for the answer.');
    if (await answered(card, Math.max(0, (until - Date.now()) / 1000))) await go(again);
    else done.push({ ok: false, tool, why: 'not_allowed', error: 'Nobody answered the card in time, so what it asks for was not done.', waits: true });
  }
  if (done.length < 2) return done[0] ?? { ok: false, tool, why: 'failed', error: 'It said nothing.' };
  const wrong = done.find(d => !d.ok);
  return wrong ? { ...wrong, parts: done } as Outcome : { ok: true, tool, result: done.map(d => (d as { result: unknown }).result) };
}

/** An answer that is no `Outcome` is a refusal at the door there, or no answer to this at all. */
export function heard(tool: string, answer: string): Outcome {
  try {
    const it = JSON.parse(answer) as Outcome;
    if (it?.ok === true && typeof it.tool === 'string') return it;
    if (it?.ok === false && typeof it.tool === 'string') return { ...it, error: String(it.error), why: Object.hasOwn(CODES, it.why) ? it.why : 'failed' };
  } catch { /* Below. */ }
  const it = outcome(tool, answer);
  return it.ok ? { ok: false, tool, why: 'failed', error: `It answered something else: ${answer.slice(0, 300)}` } : it;
}

async function onMember(name: string, given: string[], on: string, seconds: number, tools: Tools): Promise<Outcome> {
  const tool = find(name, tools) ?? name, bad = (error: string): Outcome => ({ ok: false, tool, on, why: 'bad_call', error });
  if (!canCross(tool)) return bad(`"${tool}" is no name of a tool.`);
  // What goes into a tool of another computer is known and checked there. Here it only has to be readable.
  let kwargs: Record<string, unknown>;
  if (/^\s*[{[]/.test(given[0] ?? '')) {
    try { kwargs = JSON.parse(given.join(' '), (_, v: unknown) => { if (v === Infinity || v === -Infinity) throw new Error('a number is too large'); return v; }) as Record<string, unknown>; } catch (error) { return bad(`This is no JSON: ${(error as Error).message}`); }
    if (Array.isArray(kwargs)) return bad('One JSON object goes in, no list.');
  } else {
    const it = pairs(given, tools.get(tool)?.metadata.parameters?.properties as Record<string, Parameter> | undefined);
    if ('error' in it) return bad(it.error);
    kwargs = it.kwargs;
  }
  try {
    const { paired, remoteTask } = await import('./lan.js'), { lastAdvert } = await import('../lan/carrier-state.js'), { homeDir } = await import('../lan/peers.js'), peer = paired(on);
    if (!lastAdvert(homeDir(), peer)?.advert?.abilities.includes(TAKES_CALLS)) return { ok: false, tool, on: peer.name, why: 'failed', error: `${peer.name} has not said yet that it takes such calls, so nothing was sent. It does after "raptr update" there and its next check-in.` };
    return { ...heard(tool, await remoteTask(on, forPack(tool, kwargs), { ttl: seconds })), on: peer.name };
  } catch (error) { return { ok: false, tool, on, why: 'failed', error: (error as Error).message }; }
}

const stdin = async () => { let all = ''; for await (const part of process.stdin) all += part; return all; };

/** Nothing but the answer may stand on stdout: agents and what they use write there as they like. */
export async function apart<T>(work: () => Promise<T>): Promise<T> {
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
  const which = () => print({ ok: false, tool: '', why: 'bad_call', error: 'Which tool? raptr tools list --json has them all.' }, 2);
  /** An AI that mistypes something reads JSON too. */
  const inJson = (error: { exitCode: number; message: string }): never => {
    if (!error.exitCode) process.exit(0);
    writeSync(1, `${JSON.stringify({ ok: false, tool: '', why: 'bad_call', error: error.message })}\n`); process.exit(2);
  };
  const show = async (name?: string) => {
    if (!name) return which();
    const tools = await apart(agents), tool = find(name, tools);
    if (tool) return print(describe(tool, tools.get(tool)!));
    return print(unknownTool(name, tools), 2);
  };
  cmd.command('list [tool]', { isDefault: true }).description('What there is, for a person; --json for an AI, with what goes into each. With a name: that one').option('--json', 'All of it, as JSON').exitOverride(inJson).action(async (one: string | undefined, o: { json?: boolean }) => {
    if (one) return show(one);
    const all = [...await apart(agents)].sort(([a], [b]) => a.localeCompare(b));
    if (o.json) return print(all.map(([name, agent]) => describe(name, agent)));
    for (const [name, agent] of all) { const d = agent.metadata.description.split(/(?<=[.!?])\s/)[0]; console.log(`  ${name.padEnd(18)}${d.length > 90 ? `${d.slice(0, 89)}…` : d}`); }
    console.log('\nOne of them:  raptr tools show Git\nRun it:       raptr tools run Git \'{"action":"status"}\'');
    process.exit(0);
  });
  cmd.command('show [tool]').description('What goes into one, as JSON').option('--json', 'Nothing more: the answer always is JSON').exitOverride(inJson).action(name => show(name));
  cmd.command('run [tool] [input...]').description('Run one: input as JSON, as name="value", or - to read JSON from stdin')
    .option('--on <member>', 'On another computer of the pack; its owner is asked there')
    .option('--wait <seconds>', 'How long to wait for the owner where a tool asks first', '300')
    .option('--json', 'Nothing more: the answer always is JSON')
    .exitOverride(inJson)
    .action(async (name: string | undefined, given: string[], o: { on?: string; wait: string }) => {
      const seconds = Number(o.wait);
      if (!name) return which();
      if (!(seconds > 0 && seconds <= 86_400)) return print({ ok: false, tool: name, why: 'bad_call', error: '--wait takes seconds, from 1 to 86400.' }, 2);
      const words = given.length === 1 && given[0] === '-' ? [await stdin()] : given;
      const done = await apart(async () => o.on ? onMember(name, words, o.on, seconds, await agents()) : runTool(name, words, await agents(), text => console.error(text), seconds));
      return print(done, exitCode(done));
    });
}

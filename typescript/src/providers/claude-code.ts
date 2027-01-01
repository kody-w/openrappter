/** Claude Code as the one who thinks. The person's own `claude` is started as it is, signed in by themselves, and this program never sees that sign-in.
 * Its own tools, hooks and settings are off: it says which tools of ours to use, and what they do goes through our cards as ever. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { withoutPictures } from './messages.js';
import type { ChatOptions, Message, ProviderResponse, StreamDelta, Tool, ToolCall } from './types.js';

const MARK = 'claude:';
/** Set around what a person asks in the terminal. Only there is it their own plan that they use themselves. */
export const atTerminal = new AsyncLocalStorage<true>();
const open = new Set<() => void>();
process.on('exit', () => { for (const end of open) end(); }); // Nothing of a conversation stays behind, and nothing goes on alone.
/** Also when a signal ends this program, which is no `exit`. Listened to only during a call: elsewhere a signal does what it always does. */
const ended = (sign: NodeJS.Signals) => { for (const end of open) end(); process.off(sign, ended); if (!process.listenerCount(sign)) process.exit(128 + constants.signals[sign]); };
const SIGNS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const opened = (end: () => void) => { if (!open.size) for (const sign of SIGNS) process.on(sign, ended); open.add(end); };
const closed = (end: () => void) => { if (open.delete(end) && !open.size) for (const sign of SIGNS) process.off(sign, ended); };
/** The newest of each kind. A whole name, such as `claude-opus-5-5`, does as well. */
export const CLAUDE_MODELS: Record<string, string> = { opus: 'for complex work and everyday tasks', fable: 'for the toughest', sonnet: 'for simpler tasks', haiku: 'the fastest' };
/** `opus` and `claude-opus-5-5` are Claude Code's. A name with a dot in it, as in `claude-opus-5.5`, is another service's. */
export const asClaude = (model: string) => model.startsWith(MARK) ? model : Object.hasOwn(CLAUDE_MODELS, model.toLowerCase()) ? MARK + model.toLowerCase() : undefined;
export const claudeModel = (model?: string) => model?.startsWith(MARK) ? model.slice(MARK.length) : undefined;

const HOW = `You cannot act by yourself here. In "tool_calls" you name the tools to use, and their results come with the next message. In "say" you write what the person reads, as Markdown: your whole answer when you are done, and before that at most a short sentence when you found something out or change course. Otherwise leave it empty: the person sees the tools at work. Leave "tool_calls" empty only when you are done or need the person.`;
const schemaFor = (tools: Tool[]) => ({ type: 'object', properties: { say: { type: 'string' }, tool_calls: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', enum: tools.map(tool => tool.function.name) }, arguments: { type: 'object', description: 'What that tool takes' } }, required: ['name', 'arguments'] } } }, required: ['say', 'tool_calls'] });

/** As it names them itself. Text within text is full of backslashes, and those take time to write. */
const asObject = (text: string): unknown => { try { return JSON.parse(text) as unknown; } catch { return text; } };

/** Each message is a line of JSON, so that nothing in a file or a web page can pass for a message of its own. Claude Code puts a file in the
 * place of `@path`, and that would go past our cards: here no @ is one, besides the switch below. */
export function asked(messages: Message[]): string {
  const rest = messages.filter(one => one.role !== 'system');
  return `The conversation so far, a message on each line. Go on from the last one.\n${rest.map(({ role, content, tool_calls, tool_call_id }) => JSON.stringify({ role, content, ...(tool_calls ? { tool_calls: tool_calls.map(call => ({ id: call.id, name: call.function.name, arguments: asObject(call.function.arguments) })) } : {}), ...(tool_call_id ? { result_of: tool_call_id } : {}) }).replaceAll('@', '\\u0040')).join('\n')}`;
}

const ROOM = 20_000_000;
/** The same with the pictures that went along, each named where it belongs. The newest first, as long as there is room. */
export function askedWithPictures(messages: Message[]): string | object[] {
  let room = ROOM; const keep = new Set<Message>();
  for (const one of [...messages].reverse()) if (one.images?.length && (room -= one.images.reduce((sum, { data }) => sum + data.length, 0)) >= 0) keep.add(one);
  const blocks: object[] = [];
  const told = withoutPictures(messages, 'had to be left out for want of room', one => keep.has(one)).map(one => !one.images?.length ? one : { ...one, content: `${one.content}\n${one.images.map(({ type, data }) => {
    blocks.push({ type: 'text', text: `Picture ${blocks.length / 2 + 1}:` }, { type: 'image', source: { type: 'base64', media_type: type, data } }); return `[Picture ${blocks.length / 2} went along here: you see it below.]`; }).join('\n')}` });
  return blocks.length ? [{ type: 'text', text: asked(told) }, ...blocks] : asked(told);
}

/** What stands in `say` so far, of JSON that is still coming in. */
export function sayOf(json: string): string {
  const from = /^\s*\{\s*"say"\s*:\s*"/.exec(json)?.[0].length;
  if (from === undefined) return '';
  const body = /^(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/.exec(json.slice(from))![0].replace(/\\u[dD][89abAB][0-9a-fA-F]{2}$/, ''); // Half a sign waits for its other half.
  return JSON.parse(`"${body.replace(/[\x00-\x1f]/g, sign => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`) as string;
}

interface Line { type?: string; subtype?: string; is_error?: boolean; result?: unknown; structured_output?: { say?: unknown; tool_calls?: unknown }; event?: { type?: string; content_block?: { type?: string }; delta?: { type?: string; partial_json?: string; text?: string } } }

/** What it named, also where it wrote that a little differently than asked. */
function named(calls: unknown): { name: string; arguments: string }[] {
  let list = calls; if (typeof list === 'string') try { list = JSON.parse(list); } catch { return []; }
  return (Array.isArray(list) ? list as ({ name?: unknown; arguments?: unknown } | null)[] : []).flatMap(call => typeof call?.name === 'string' ? [{ name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments || '{}' : JSON.stringify(call.arguments ?? {}) }] : []);
}

interface Kind { model: string; system: string; schema?: string; path: string }
interface Started { child: ChildProcessWithoutNullStreams; folder: string; over: Promise<void>; wrong: string; failed?: Error; end: () => void }
function start({ model, system, schema, path }: Kind): Started {
  const folder = mkdtempSync(join(tmpdir(), 'raptr-claude-')), file = join(folder, 'system.txt');
  try {
    writeFileSync(file, system, { mode: 0o600 });
    // With a key it would not use the person's plan, and we say that it does.
    const { OPENRAPPTER_TOKEN: _own, CLAUDECODE: _in, CLAUDE_CODE_ENTRYPOINT: _by, ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ...env } = process.env;
    const child = spawn('claude', ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--setting-sources', '', '--settings', '{"disableAllHooks":true}',
      '--system-prompt-file', file, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', ...(schema ? ['--json-schema', schema] : [])],
    { cwd: folder, env: { ...env, PATH: path, CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const atExit = () => { child.kill('SIGKILL'); rmSync(folder, { recursive: true, force: true }); };
    const it: Started = { child, folder, wrong: '', over: new Promise(done => { child.on('error', error => { it.failed = error; done(); }); child.on('close', () => done()); }),
      end: () => {
        rmSync(folder, { recursive: true, force: true }); keepsUs(it, false);
        if (child.exitCode !== null || child.signalCode || it.failed) { closed(atExit); return; }
        child.kill('SIGTERM'); const hard = setTimeout(() => child.kill('SIGKILL'), 1500); hard.unref(); void it.over.then(() => { clearTimeout(hard); closed(atExit); });
      } };
    opened(atExit);
    child.stderr.setEncoding('utf8').on('data', text => { it.wrong = (it.wrong + text).slice(-2000); });
    child.stdin.on('error', () => { /* It ended first: `close` tells. */ });
    return it;
  } catch (error) { rmSync(folder, { recursive: true, force: true }); throw error; }
}

/** One of each kind stands ready for the next question, as starting it takes a good part of a second. It was asked nothing, knows of no
 * conversation, and goes when nobody needs it for a while. */
const spare = new Map<string, { it: Started; timer: NodeJS.Timeout }>();
const STAYS = 45_000;
const keepsUs = (it: Started, yes: boolean) => { for (const one of [it.child, it.child.stdin, it.child.stdout, it.child.stderr] as { ref?: () => void; unref?: () => void }[]) if (yes) one.ref?.(); else one.unref?.(); };
function ready(kind: Kind): Started {
  const key = JSON.stringify(kind), there = spare.get(key);
  if (!there) return start(kind);
  spare.delete(key); clearTimeout(there.timer);
  if (there.it.failed || there.it.child.exitCode !== null || there.it.child.signalCode) { there.it.end(); return start(kind); }
  keepsUs(there.it, true); return there.it;
}
function drop(key: string): void { const old = spare.get(key); if (old) { spare.delete(key); clearTimeout(old.timer); old.it.end(); } }
/** None stands ready any more. */
export const nobodyWaits = () => { for (const key of [...spare.keys()]) drop(key); };
function makeReady(kind: Kind): void {
  const key = JSON.stringify(kind), there = spare.get(key); if (there) { there.timer.refresh(); return; }
  if (spare.size > 1) drop(spare.keys().next().value!); // One for the work and one for a second look are enough.
  try { const it = start(kind); keepsUs(it, false); const timer = setTimeout(() => drop(key), STAYS); timer.unref(); spare.set(key, { it, timer }); } catch { /* Then the next one starts anew. */ }
}

/** Refuses whoever is not the person at this computer. */
async function onlyTheirs(): Promise<void> {
  // It is the plan of the person at this computer, and for nobody else.
  const [{ byItself, elsewhere }, { forMember }] = await Promise.all([import('../gateway/elsewhere.js'), import('../security/ask-first.js')]);
  // An agent that works for somebody else can start `raptr -p`: its marks come along.
  if (!atTerminal.getStore() || process.env.OPENRAPPTER_NOT_HERE || process.env.OPENRAPPTER_FOR_MEMBER || byItself.getStore() || elsewhere() || forMember()) throw new Error('Claude Code answers only the person at this computer, in the terminal.');
}
/** Which one it takes for this, if they may have it at all. */
async function kindFor(messages: Message[], options: ChatOptions): Promise<Kind> {
  await onlyTheirs();
  const { ownPath } = await import('../builder/watch.js'), tools = options.tools ?? [];
  const system = [...messages.filter(one => one.role === 'system').map(one => one.content), ...(tools.length ? [HOW, `The tools:\n${tools.map(tool => JSON.stringify(tool.function)).join('\n')}`] : [])].join('\n\n') || 'You are a helpful assistant.';
  return { model: claudeModel(options.model) ?? 'opus', system, schema: tools.length ? JSON.stringify(schemaFor(tools)) : undefined, path: ownPath() };
}
/** One stands ready before the question is there, while the person still writes it. Nothing of what they write goes to it. */
export async function readyClaude(told: () => Promise<[Message[], ChatOptions]>): Promise<void> {
  await onlyTheirs(); // First: to put together what it is told can run agents of the person's.
  const [messages, options] = await told(); makeReady(await kindFor(messages.filter(one => one.role === 'system'), options));
}

export async function* streamClaude(messages: Message[], options: ChatOptions = {}): AsyncGenerator<StreamDelta> {
  const kind = await kindFor(messages, options), tools = options.tools ?? [];
  options.signal?.throwIfAborted();
  const mine = ready(kind);
  try {
    const { child } = mine;
    const stop = () => { child.kill('SIGTERM'); };
    options.signal?.addEventListener('abort', stop, { once: true });
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: askedWithPictures(messages) } })}\n`);
    let json = '', told = '', last: Line | undefined;
    try {
      for await (const text of createInterface({ input: child.stdout })) {
        let line: Line; try { line = JSON.parse(text) as Line; } catch { continue; }
        if (line.type === 'result') { last = line; break; } // It needs a moment more to close. Nobody has to wait for that.
        const { event } = line;
        if (event) makeReady(kind); // Not sooner: this one goes first.
        if (event?.type === 'content_block_start' && event.content_block?.type === 'tool_use') json = '';
        if (event?.type !== 'content_block_delta') continue;
        const now = event.delta?.type === 'input_json_delta' && tools.length ? sayOf(json += event.delta.partial_json ?? '') : event.delta?.type === 'text_delta' && !tools.length ? told + (event.delta.text ?? '') : '';
        if (now.length > told.length && now.startsWith(told)) { yield { content: now.slice(told.length), done: false }; told = now; }
      }
      if (!last) await mine.over;
    } finally { options.signal?.removeEventListener('abort', stop); }
    options.signal?.throwIfAborted();
    if ((mine.failed as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw new Error('Claude Code is not on this computer. To get it: raptr rars get claude');
    if (mine.failed) throw mine.failed;
    if (!last || last.is_error || (tools.length && !last.structured_output)) throw new Error(`Claude Code did not answer: ${String(last?.result || mine.wrong.trim().split('\n').at(-1) || 'it ended without a word').slice(0, 400)}${/log ?in|auth/i.test(`${String(last?.result)} ${mine.wrong}`) ? ' Start it once with: raptr claude' : ''}`);
    const say = String((tools.length ? last.structured_output!.say : last.result) ?? '');
    // It can begin a second time with other words. Then those are the answer.
    if (say.startsWith(told)) { if (say.length > told.length) yield { content: say.slice(told.length), done: false }; } else if (say.trim() !== told.trim()) yield { content: `\n\n${say}`, done: false };
    const calls = named(last.structured_output?.tool_calls);
    options.answered?.(null);
    if (calls.length) yield { tool_calls: calls.map((call, index) => ({ index, id: `call_${mine.folder.slice(-6)}_${index}`, type: 'function', function: call })), done: false };
    yield { done: true, finish_reason: calls.length ? 'tool_calls' : 'stop' };
  } finally { mine.end(); }
}

export async function chatClaude(messages: Message[], options: ChatOptions = {}): Promise<ProviderResponse> {
  let content = ''; const calls: ToolCall[] = [];
  for await (const part of streamClaude(messages, options)) { content += part.content ?? ''; for (const call of part.tool_calls ?? []) calls.push({ id: call.id!, type: 'function', function: { name: call.function!.name!, arguments: call.function!.arguments! } }); }
  return { content: content || null, tool_calls: calls.length ? calls : null };
}

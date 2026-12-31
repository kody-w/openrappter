/** Claude Code as the one who thinks. The person's own `claude` is started as it is, signed in by themselves, and this program never sees that sign-in.
 * Its own tools, hooks and settings are off: it says which tools of ours to use, and what they do goes through our cards as ever. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ChatOptions, Message, ProviderResponse, StreamDelta, Tool, ToolCall } from './types.js';

const MARK = 'claude:';
/** The newest of each kind. A whole name, such as `claude-opus-5-5`, does as well. */
export const CLAUDE_MODELS: Record<string, string> = { opus: 'for complex work and everyday tasks', fable: 'for the toughest', sonnet: 'for simpler tasks', haiku: 'the fastest' };
/** `opus` and `claude-opus-5-5` are Claude Code's. A name with a dot in it, as in `claude-opus-5.5`, is another service's. */
export const asClaude = (model: string) => model.startsWith(MARK) ? model : Object.hasOwn(CLAUDE_MODELS, model.toLowerCase()) ? MARK + model.toLowerCase() : undefined;
export const claudeModel = (model?: string) => model?.startsWith(MARK) ? model.slice(MARK.length) : undefined;

const HOW = `You cannot act by yourself here. In "tool_calls" you name the tools to use, and their results come with the next message. In "say" you write what the person reads, as Markdown: a short sentence on what you are doing, or your whole answer. Leave "tool_calls" empty only when you are done or need the person.`;
const schemaFor = (tools: Tool[]) => ({ type: 'object', properties: { say: { type: 'string' }, tool_calls: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', enum: tools.map(tool => tool.function.name) }, arguments: { type: 'string', description: 'A JSON object, as text' } }, required: ['name', 'arguments'] } } }, required: ['say', 'tool_calls'] });

/** Each message is a line of JSON, so that nothing in a file or a web page can pass for a message of its own. */
export function asked(messages: Message[]): string {
  const rest = messages.filter(one => one.role !== 'system');
  if (rest.length === 1 && rest[0].role === 'user') return rest[0].content;
  return `The conversation so far, a message on each line. Go on from the last one.\n${rest.map(({ role, content, tool_calls, tool_call_id }) => JSON.stringify({ role, content, ...(tool_calls ? { tool_calls: tool_calls.map(call => ({ id: call.id, name: call.function.name, arguments: call.function.arguments })) } : {}), ...(tool_call_id ? { result_of: tool_call_id } : {}) })).join('\n')}`;
}

/** What stands in `say` so far, of JSON that is still coming in. */
export function sayOf(json: string): string {
  const from = /^\s*\{\s*"say"\s*:\s*"/.exec(json)?.[0].length;
  if (from === undefined) return '';
  const body = /^(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/.exec(json.slice(from))![0].replace(/\\u[dD][89abAB][0-9a-fA-F]{2}$/, ''); // Half a sign waits for its other half.
  return JSON.parse(`"${body}"`) as string;
}

interface Line { type?: string; subtype?: string; is_error?: boolean; result?: unknown; structured_output?: { say?: unknown; tool_calls?: { name: string; arguments: unknown }[] }; event?: { type?: string; content_block?: { type?: string }; delta?: { type?: string; partial_json?: string; text?: string } } }

export async function* streamClaude(messages: Message[], options: ChatOptions = {}): AsyncGenerator<StreamDelta> {
  // It is the plan of the person at this computer, and for nobody else.
  const [{ elsewhere }, { forMember }, { ownPath }] = await Promise.all([import('../gateway/elsewhere.js'), import('../security/ask-first.js'), import('../builder/watch.js')]);
  if (elsewhere() || forMember()) throw new Error('Claude Code answers only the person at this computer.');
  options.signal?.throwIfAborted();
  const tools = options.tools ?? [], folder = mkdtempSync(join(tmpdir(), 'raptr-claude-')), system = join(folder, 'system.txt');
  try {
    writeFileSync(system, [...messages.filter(one => one.role === 'system').map(one => one.content), ...(tools.length ? [HOW, `The tools:\n${tools.map(tool => JSON.stringify(tool.function)).join('\n')}`] : [])].join('\n\n') || 'You are a helpful assistant.', { mode: 0o600 });
    const { OPENRAPPTER_TOKEN: _own, CLAUDECODE: _in, CLAUDE_CODE_ENTRYPOINT: _by, ...env } = process.env;
    const child = spawn('claude', ['-p', '--model', claudeModel(options.model) ?? 'opus', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--setting-sources', '', '--settings', '{"disableAllHooks":true}',
      '--system-prompt-file', system, '--output-format', 'stream-json', '--verbose', '--include-partial-messages', ...(tools.length ? ['--json-schema', JSON.stringify(schemaFor(tools))] : [])],
    { cwd: folder, env: { ...env, PATH: ownPath() }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let wrong = '', failed: Error | undefined;
    const ended = new Promise<void>(done => { child.on('error', error => { failed = error; done(); }); child.on('close', () => done()); });
    const stop = () => { child.kill('SIGTERM'); };
    options.signal?.addEventListener('abort', stop, { once: true });
    child.stderr.setEncoding('utf8').on('data', text => { wrong = (wrong + text).slice(-2000); });
    child.stdin.on('error', () => { /* It ended first: `close` tells. */ });
    child.stdin.end(asked(messages));
    let json = '', told = '', last: Line | undefined;
    try {
      for await (const text of createInterface({ input: child.stdout })) {
        let line: Line; try { line = JSON.parse(text) as Line; } catch { continue; }
        if (line.type === 'result') last = line;
        const { event } = line;
        if (event?.type === 'content_block_start' && event.content_block?.type === 'tool_use') json = '';
        if (event?.type !== 'content_block_delta') continue;
        const now = event.delta?.type === 'input_json_delta' && tools.length ? sayOf(json += event.delta.partial_json ?? '') : event.delta?.type === 'text_delta' && !tools.length ? told + (event.delta.text ?? '') : '';
        if (now.length > told.length && now.startsWith(told)) { yield { content: now.slice(told.length), done: false }; told = now; }
      }
      await ended;
    } finally { options.signal?.removeEventListener('abort', stop); if (child.exitCode === null) stop(); }
    options.signal?.throwIfAborted();
    if ((failed as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw new Error('Claude Code is not on this computer. To get it: raptr rars get claude');
    if (failed) throw failed;
    if (!last || last.is_error || (tools.length && !last.structured_output)) throw new Error(`Claude Code did not answer: ${String(last?.result || wrong.trim().split('\n').at(-1) || 'it ended without a word').slice(0, 400)}${/log ?in|auth/i.test(`${String(last?.result)} ${wrong}`) ? ' Start it once with: raptr claude' : ''}`);
    const say = String((tools.length ? last.structured_output!.say : last.result) ?? '');
    if (say.startsWith(told) && say.length > told.length) yield { content: say.slice(told.length), done: false };
    const calls = last.structured_output?.tool_calls ?? [];
    options.answered?.(null);
    if (calls.length) yield { tool_calls: calls.map((call, index) => ({ index, id: `call_${folder.slice(-6)}_${index}`, type: 'function', function: { name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments || '{}' : JSON.stringify(call.arguments) } })), done: false };
    yield { done: true, finish_reason: calls.length ? 'tool_calls' : 'stop' };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

export async function chatClaude(messages: Message[], options: ChatOptions = {}): Promise<ProviderResponse> {
  let content = ''; const calls: ToolCall[] = [];
  for await (const part of streamClaude(messages, options)) { content += part.content ?? ''; for (const call of part.tool_calls ?? []) calls.push({ id: call.id!, type: 'function', function: { name: call.function!.name!, arguments: call.function!.arguments! } }); }
  return { content: content || null, tool_calls: calls.length ? calls : null };
}

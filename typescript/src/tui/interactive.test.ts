import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { Assistant } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { ShellAgent } from '../agents/ShellAgent.js';
import { ModelClosedError } from '../providers/model-closed.js';
import { Chat } from '../terminal/chats.js';
import { width } from './screen.js';
import { doing, outcome, shown, startInteractiveChat, whenNoAnswer, words, type InteractiveChatOptions } from './interactive.js';

/** A terminal that is none: what is written to it, without the steering. */
async function talk(keys: (type: (text: string) => Promise<void>, seen: () => string) => Promise<void>, assistant: Record<string, unknown> = {}, more: Partial<InteractiveChatOptions> = {}) {
  let out = '', raw = false;
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: (on: boolean) => { raw = on; } });
  const output = Object.assign(new EventEmitter(), { isTTY: true, columns: 80, rows: 30, write: (text: string) => { out += text; return true; } });
  const it = { getModel: () => 'gpt-4.1', setModel: vi.fn(), setCharacter: vi.fn(), recall: vi.fn(), clearConversation: vi.fn(), condense: vi.fn(async () => 7), getResponseStreaming: vi.fn(), ...assistant };
  const over = startInteractiveChat({ assistant: it as never, home, input: input as never, output: output as never, ...more });
  const wait = (ms = 60) => new Promise<void>(done => { setTimeout(done, ms); });
  await vi.waitFor(() => { expect(raw).toBe(true); });
  await wait();
  await keys(async text => { input.write(text); await wait(90); }, () => stripVTControlCharacters(out));
  input.write('\x03\x03\x03\x03'); await over;
  expect(raw).toBe(false); // The terminal is given back as it was.
  return { it, out: stripVTControlCharacters(out) };
}
type Streams = Parameters<Assistant['getResponseStreaming']>;
const answer = (content: string) => ({ content, agentLogs: [], steps: [] });

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'talk-')); vi.stubEnv('TERM', 'xterm'); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }); });

describe('the conversation in the terminal', () => {
  it('shows the answer as it comes, what is done meanwhile, and keeps it to go on with', async () => {
    const getResponseStreaming = vi.fn(async (...[, onDelta, , , hear]: Streams) => {
      onDelta('I look.\n'); hear!({ tool: 'Shell', args: { action: 'edit', path: 'a.txt', old_text: 'hi', new_text: 'good day' } });
      hear!({ tool: 'Shell', args: { action: 'edit', path: 'a.txt', old_text: 'hi', new_text: 'good day' }, result: '{"status":"success"}' });
      onDelta('**Do'); onDelta('ne** now'); return answer('**Done** now');
    });
    const { out, it: assistant } = await talk(async type => { await type('make it polite'); await type('\r'); }, { getResponseStreaming });
    for (const part of ['● I look.', '⎿ Updated a.txt +1 -1', '1 -hi', '1 +good day', '● Done now', 'raptr -c', 'OpenRappter', '\\VVv']) expect(out).toContain(part);
    expect(assistant.setCharacter).toHaveBeenCalledWith({ voice: false });
    const kept = Chat.open(home, process.cwd())!;
    expect(kept.messages.map(({ content }) => content)).toEqual(['make it polite', '**Done** now']);
    const again = await talk(async () => {}, {}, { chat: kept });
    expect(again.it.recall).toHaveBeenCalledWith(kept.id, [{ role: 'user', content: 'make it polite' }, { role: 'assistant', content: '**Done** now' }]);
    expect(again.out).toContain('make it polite');
  });

  it('stops at Esc, forgets what waited, and gives the question back', async () => {
    let signal: AbortSignal | undefined;
    const getResponseStreaming = vi.fn((...[, , , stop]: Streams) => new Promise((_, no) => { signal = stop; stop!.addEventListener('abort', () => no(new Error('aborted'))); }));
    const { out } = await talk(async (type, seen) => {
      await type('first\r'); await type('second\r'); expect(seen()).toContain('waits: second');
      await type('\x1b'); await type('');
    }, { getResponseStreaming });
    expect(signal!.aborted).toBe(true);
    expect(out).toContain('Stopped.');
    expect(getResponseStreaming).toHaveBeenCalledTimes(1);
    expect(Chat.open(home, process.cwd())).toBeUndefined();
  });

  it('lets the person leave while something does not end that was stopped', async () => {
    let left = false;
    const { out } = await talk(async (type, seen) => {
      await type('first\r');
      for (let press = 0; press < 3; press++) { await type('\x03'); await new Promise(done => { setTimeout(done, 300); }); } // As slowly as a person does.
      left = seen().includes('See you');
    }, { getResponseStreaming: () => new Promise(() => {}) });
    expect(left).toBe(true); expect(out).toContain('Ctrl+C again to leave'); expect(out).not.toContain('undefined');
  }, 10_000);

  it('leaves only while the hint for it stands there', async () => {
    let end = () => {}, left = true;
    await talk(async (type, seen) => {
      await type('first\r'); await type('\x03'); await type('second\r'); await type('\x03'); expect(seen()).toContain('Ctrl+C again to leave');
      end(); await vi.waitFor(() => { expect(seen()).toContain('the second answer'); }, 5000); await type(''); await type('\x03');
      left = seen().includes('See you');
    }, { getResponseStreaming: async (asked: string) => { if (asked === 'second') return answer('the second answer'); await new Promise<void>(done => { end = done; }); return answer('late'); } });
    expect(left).toBe(false);
  }, 10_000);

  it('takes what is typed meanwhile one after the other', async () => {
    const order: string[] = [];
    await talk(async type => { await type('one\r'); await type('two\r'); await type('three\r'); await type(''); await type(''); await type(''); await type(''); },
      { getResponseStreaming: async (asked: string) => { order.push(asked); await new Promise(done => { setTimeout(done, 120); }); return answer('ok'); } });
    expect(order).toEqual(['one', 'two', 'three']);
  });

  it('runs what the person types after !, and lets the AI see it, but not after !!', async () => {
    const getResponseStreaming = vi.fn(async (..._: Streams) => answer('ok'));
    const { out } = await talk(async (type, seen) => {
      await type('!!node -p "`secret-${1+1}`"\r'.replace(/`/g, process.platform === 'win32' ? '`' : '\\`').replace('$', process.platform === 'win32' ? '$' : '\\$')); await vi.waitFor(() => { expect(seen()).toContain('  secret-2'); }, 5000); await type('');
      await type('!node -p 40+2\r'); await vi.waitFor(() => { expect(seen()).toContain('  42'); }, 5000); await type(''); await type('what was that?\r'); await type('again\r');
      await vi.waitFor(() => { expect(getResponseStreaming).toHaveBeenCalledTimes(2); }, 8000); // A slow shell ends later than it speaks.
    }, { getResponseStreaming });
    expect(out).toContain('You run this, not the AI');
    const [first, second] = getResponseStreaming.mock.calls.map(call => call[0]);
    expect(first).toContain('node -p 40+2'); expect(first).toContain('42'); expect(first).toContain('what was that?'); expect(first).not.toContain('secret');
    expect(second).toBe('again');
  }, 20_000);

  it('has its commands, and completes them', async () => {
    const { it: assistant, out } = await talk(async type => { await type('/mod\t'); await type('gpt-4o\r'); await type('/compact\r'); await type('/new\r'); await type('/nonsense\r'); await type('/usr/bin is a path?\r'); },
      { getResponseStreaming: async () => answer('yes') });
    expect(assistant.setModel).toHaveBeenCalledWith('gpt-4o');
    expect(assistant.condense).toHaveBeenCalled(); expect(assistant.clearConversation).toHaveBeenCalled();
    expect(out).toContain('7 messages are now one summary'); expect(out).toContain('There is no /nonsense'); expect(out).toContain('● yes');
  });

  it('tells what it did in a few words, what was not run, and draws nothing wider than the window', async () => {
    const getResponseStreaming = vi.fn(async (...[, onDelta, , , hear]: Streams) => {
      const did = (args: object, result: string, bad = false) => { hear!({ tool: 'Shell', args: args as never }); hear!({ tool: 'Shell', args: args as never, result, failed: bad }); };
      onDelta('First.\n'); did({ action: 'bash', command: 'git status' }, '{"status":"success","output":"clean"}'); did({ action: 'read', path: 'a.txt' }, '{"status":"success","content":"hi"}');
      did({ action: 'bash', command: 'npm test' }, '{"status":"error","approval_required":true}', true); onDelta('Then.\n'); return answer('x');
    });
    const { out } = await talk(async type => { await type('go\r'); await type(''); }, { getResponseStreaming });
let at = -1; // In this order; what is drawn anew stands between them.
    for (const part of ['● First.', 'Ran 1 shell command, read 1 file, did not run 1 other call', '⎿ $ git status', '⎿ Read(a.txt)', '⎿ $ npm test', 'Not run: this one needs a person', '● Then.']) { const next = out.indexOf(part, at + 1); expect(next, part).toBeGreaterThan(at); at = next; }
    expect(out).toContain('1 command not run · ! and the command runs it yourself'); expect(out).toContain('▸▸ asks first · gpt-4.1');
    for (const line of out.split(/[\r\n]/)) expect(width(line), line).toBeLessThanOrEqual(80);
  });

  it('asks before a command that is not safe, and does what the person says, for exactly that one', async () => {
    const shell = new ShellAgent(), came: string[] = [], print = (what: string) => `node -p "'${what}'+40"`;
    const getResponseStreaming = vi.fn(async (asked: string) => { for (const command of asked === 'long' ? [`${print('L')} ${'# more\n'.repeat(9)}`] : asked === 'hidden' ? [`${print('H')} # a\u202eb\x1b[2Jc`] : [print(asked[0]), ...asked.endsWith('again') ? [print(asked[0])] : []]) came.push(await shell.execute({ action: 'bash', command })); return answer('ok'); });
    const wait = (ms: number) => new Promise(done => { setTimeout(done, ms); });
    const { out } = await talk(async (type, seen) => {
      const asks = async (n: number) => { await vi.waitFor(() => { expect(seen().split('May it run this command?').length).toBeGreaterThan(n); }, 3000); await wait(650); }, done = (n: number) => vi.waitFor(() => { expect(came).toHaveLength(n); }, 8000);
      await type('A\r'); await vi.waitFor(() => { expect(seen()).toContain('May it run this command?'); }); await type('1'); expect(came).toEqual([]); // Too soon: that was typed for something else.
      await wait(650); await type('1'); await done(1);
      const shown = () => seen().split('May it run this command?').length;
      let before = shown(); await type('B again\r'); await asks(before); await type('2'); await done(3); // Asked once.
      before = shown(); await type('C\r'); await asks(before); await type('\x1b[B\x1b[B'); await type('\r'); await done(4);
      before = shown(); await type('hidden\r'); await asks(before); await type('3'); await done(5);
      before = shown(); await type('long\r'); await asks(before); await type('\x1b'); await done(6); await wait(100);
    }, { getResponseStreaming });
    expect(came.map(said => JSON.parse(said).output?.trim() ?? JSON.parse(said).said_no)).toEqual(['A40', 'B40', 'B40', true, true, true]);
    expect(out).toContain('node can change things on this computer or start other programs.');
    expect(out).toContain('What should it do instead?'); expect(out).toContain('a\\u{202e}b\\u{1b}[2Jc'); expect(out).toContain('It wants to run:'); expect(out).toMatch(/all \d+ lines stand above/); expect(out).toContain('Stopped.');
  }, 40_000);

  it('never lets an answer or a tool steer the terminal', async () => {
    const { out } = await talk(async type => { await type('x\r'); }, { getResponseStreaming: async (...[, onDelta, , , hear]: Streams) => {
      hear!({ tool: 'Shell', args: { action: 'bash', command: 'ls\x1b]0;owned\x07' } }); hear!({ tool: 'Shell', args: { action: 'bash' }, result: '{"status":"success","output":"\x1b[2Jgone\x07"}' });
      onDelta('a\x1b[2J\x1b]52;c;aGk=\x07b\n'); return answer('ab');
    } });
    expect(out).not.toContain('owned'); expect(out).not.toContain('\x07'); expect(out).toContain('ab');
  });

  it('says which command waits for a person, and does not run it', () => {
    expect(stripVTControlCharacters(outcome('Shell', { action: 'bash', command: 'npm test' }, '{"status":"error","blocked":true,"approval_required":true,"approval_id":"x"}', true).join())).toMatch(/^Not run: this one needs a person/);
    expect(doing('Shell', { command: 'a\nb' })).toBe('Run(a)'); expect(doing('Weather', { place: 'Oslo' })).toBe('Weather(place: Oslo)');
  });

  it('keeps what is only to be heard off the screen', () => {
    expect(shown('Long.\n|||VOICE|||\nShort.')).toEqual({ text: 'Long.', spoken: 'Short.' });
    expect(shown('Long.\n|||VOI').text).toBe('Long.\n');
    expect(words('battle a b "two words" \'and three\'')).toEqual(['battle', 'a', 'b', 'two words', 'and three']);
  });
});

describe('while no AI answers', () => {
  const closed = new ModelClosedError(Date.now() + 3_600_000);
  const agents = () => {
    const agent = (name: string, said: string) => [name, { name, metadata: { name, description: name, parameters: { type: 'object', properties: {}, required: [] } }, execute: vi.fn().mockResolvedValue(said) } as unknown as BasicAgent] as const;
    return new Map([agent('ThisComputer', JSON.stringify({ status: 'success', now: 'Tuesday, December 29, 2026 at 5:00 AM', time_zone: 'Europe/Paris' })), agent('Weather', '{"status":"success","sky":"clear"}')]);
  };

  it('still does what needs none', async () => {
    expect(await whenNoAnswer('what time is it?', closed, agents())).toBe('It is Tuesday, December 29, 2026 at 5:00 AM (Europe/Paris).');
    expect((await whenNoAnswer('weather in Oslo', closed, agents())).trim()).toBe('sky: clear');
    const reminder = { name: 'Reminder', metadata: { name: 'Reminder', description: '', parameters: { type: 'object', properties: {}, required: [] } }, execute: vi.fn().mockResolvedValue('{"status":"success","message":"I will remind you"}') } as unknown as BasicAgent;
    expect(await whenNoAnswer('remind me at 9 to call', closed, agents().set('Reminder', reminder))).toBe('I will remind you');
  });

  it('greets with sentences to type here, not with commands', async () => {
    const said = await whenNoAnswer('hello', closed, agents());
    expect(said).toMatch(/takes no more questions/);
    expect(said).toContain('\n  weather in Paris, France\n');
    expect(said).not.toContain('raptr "');
  });

  it('says why, and what to ask, for all else', async () => {
    expect(await whenNoAnswer('write me a poem', closed, agents())).toMatch(/takes no more questions[^]*what can you do\?/);
  });

  it('says what to do first when there is no AI at all, and names the model that runs here', async () => {
    const setup = await import('../local-setup.js'), nobody = new Error('No GitHub token found. Set GITHUB_TOKEN, or run `raptr onboard`.');
    const ready = vi.spyOn(setup, 'ready').mockResolvedValue(undefined);
    try {
      const said = await whenNoAnswer('write me a poem', nobody, agents());
      expect(said).toContain('I have no AI to think with yet. To give me one: raptr onboard.\nWhat works without an AI'); expect(said).not.toMatch(/Error|GITHUB_TOKEN/);
      ready.mockResolvedValue({ url: 'http://127.0.0.1:11434/v1', model: 'qwen3:4b' });
      expect(await whenNoAnswer('write me a poem', nobody)).toBe('I have no AI to think with yet. An AI model runs on this computer already. To use it, with no account: raptr local use. Or sign in: raptr onboard');
    } finally { ready.mockRestore(); }
  });

  it('does nothing of this when something else went wrong', async () => {
    const all = agents();
    expect(await whenNoAnswer('weather in Oslo', new Error('bad picture'), all)).toContain('Error: bad picture');
    expect(all.get('Weather')!.execute).not.toHaveBeenCalled();
  });
});

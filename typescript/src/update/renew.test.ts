import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { bodyDir, layBody } from '../agents/body.js';
import { takeInPython } from '../agents/python.js';
import { answer, listOpen } from '../needs/index.js';
import { renew } from './renew.js';

let home: string, rapp: string, server: Server, repo: Record<string, string>, sent: Record<string, string>, asked: string[], agents: Map<string, BasicAgent>;
const blob = (text: string) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
const at = (name: string) => join(bodyDir(rapp), name), read = (name: string) => readFileSync(at(name), 'utf8');
const settings = (update: object) => writeFileSync(join(rapp, 'config.json'), JSON.stringify({ update }));
const agent = (name: string, says: string) => `class A:
    def __init__(self):
        self.name = "${name}"
        self.metadata = {"name": "${name}", "description": "x", "parameters": {"type": "object", "properties": {}, "required": []}}
    def perform(self, **_): return "${says}"
`;
/** What the running copy answers to the next message. Nothing is started anew: these are the same agents all along. */
const next = async (name: string) => { await takeInPython(agents); return agents.get(name)?.perform({}); };
const HOUR = 3_600_000, START = Date.now();

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'renew-')); rapp = join(home, '.openrappter'); mkdirSync(rapp);
  sent = {}; asked = [];
  server = createServer((q, r) => {
    asked.push(q.url!);
    if (q.url!.endsWith('/commits/main')) return void r.end('a'.repeat(40));
    if (q.url!.includes('/contents/')) return void r.end(JSON.stringify(Object.entries(repo).map(([name, text]) => ({ name, type: 'file', sha: blob(text) }))));
    const name = q.url!.split('/').at(-1)!; r.end(sent[name] ?? repo[name]);
  });
  await new Promise<void>(go => server.listen(0, '127.0.0.1', go));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [k, v] of Object.entries({ HOME: home, USERPROFILE: home, OPENRAPPTER_HOME: rapp, OPENRAPPTER_NEEDS_DIR: join(home, 'needs'), OPENRAPPTER_RENEW_API: url, OPENRAPPTER_RENEW_RAW: url, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' })) vi.stubEnv(k, v);
  // This build came with one more agent, in its first version.
  layBody(rapp); const from = join(home, 'build'); mkdirSync(from);
  writeFileSync(join(from, 'greet_agent.py'), agent('Greet', 'one')); layBody(rapp, from);
  repo = { 'greet_agent.py': agent('Greet', 'one') };
  agents = new Map();
});
afterEach(async () => { vi.unstubAllEnvs(); await new Promise(done => server.close(done)); rmSync(home, { recursive: true, force: true }); });

it('a newer file in the repository answers the next message, in the copy that runs, and a restart keeps it', async () => {
  settings({ mode: 'auto' });
  expect(await next('Greet')).toBe('one');
  expect(await renew(rapp, START, true)).toEqual([]);
  repo = { 'greet_agent.py': agent('Greet', 'two'), 'brand_new_agent.py': agent('BrandNew', 'hello') };
  expect(await renew(rapp, START + HOUR / 2, true)).toEqual([]); // Not yet time to look.
  expect(await next('Greet')).toBe('one');
  expect(await renew(rapp, START + HOUR, true)).toEqual([]);
  expect(await next('Greet')).toBe('two');
  expect(await next('BrandNew')).toBe('hello');
  expect(await listOpen()).toEqual([]);
  layBody(rapp, join(home, 'build')); // It starts again, from the build that holds the first version.
  expect(await next('Greet')).toBe('two');
  writeFileSync(join(home, 'build', 'greet_agent.py'), agent('Greet', 'three')); layBody(rapp, join(home, 'build')); // And a newer build goes on from there.
  expect(await next('Greet')).toBe('three');
}, 60_000);

it('one card asks for each set, a no holds, and Always is kept', async () => {
  repo['greet_agent.py'] = agent('Greet', 'two');
  expect(await renew(rapp, START, true)).toEqual(['Waiting for your answer: newer agents']);
  const [card] = await listOpen();
  expect(card.title).toMatch(/No restart/); expect(await next('Greet')).toBe('one');
  await answer(card.id, 2, 'cli');
  expect(await renew(rapp, START + 60_000, true)).toEqual([]);
  expect(await renew(rapp, START + 7 * HOUR, true)).toEqual([]);
  expect(await listOpen()).toEqual([]); expect(await next('Greet')).toBe('one');
  repo['greet_agent.py'] = agent('Greet', 'three');
  await renew(rapp, START + 14 * HOUR, true);
  await answer((await listOpen())[0].id, 3, 'cli');
  await renew(rapp, START + 14 * HOUR + 60_000, true);
  expect(await next('Greet')).toBe('three');
  expect(JSON.parse(readFileSync(join(rapp, 'config.json'), 'utf8')).update).toEqual({ agents: 'auto' });
}, 60_000);

it('what is broken, damaged on the way, changed here or taken out here is left alone', async () => {
  settings({ mode: 'auto' });
  const first = read('greet_agent.py');
  const bad: [string, string | undefined, RegExp][] = [['def (', undefined, /cannot be read/], ['import no_such_thing_x\n', undefined, /no_such_thing_x/],
    [agent('Other', 'x'), undefined, /missing from it/], [agent('Greet', 'two'), agent('Greet', 'evil'), /not what the repository lists/]];
  for (const [n, [text, arrives, why]] of bad.entries()) {
    repo['greet_agent.py'] = text; if (arrives) sent['greet_agent.py'] = arrives;
    expect((await renew(rapp, START + n * HOUR, true)).join()).toMatch(why);
    expect(read('greet_agent.py')).toBe(first);
  }
  sent = {}; repo['greet_agent.py'] = agent('Greet', 'two');
  writeFileSync(at('greet_agent.py'), agent('Greet', 'mine'));
  expect(await renew(rapp, START + 9 * HOUR, true)).toEqual([]);
  expect(await next('Greet')).toBe('mine');
  unlinkSync(at('greet_agent.py'));
  expect(await renew(rapp, START + 18 * HOUR, true)).toEqual([]);
  expect(existsSync(at('greet_agent.py'))).toBe(false);
}, 60_000);

it('in a chat a person says yes on a card, and can go back; what they went back from is not offered again', async () => {
  repo['greet_agent.py'] = agent('Greet', 'two');
  await takeInPython(agents);
  const ask = async (args: object) => JSON.parse(await agents.get('Renew')!.perform({ ...args })) as { message: string; approval?: string; out?: string[] };
  const yes = async (args: object) => { expect((await ask(args)).approval).toBe('pending'); await answer((await listOpen())[0].id, 1, 'cli'); return ask(args); };
  expect((await ask({ action: 'look' })).out).toEqual(['greet_agent.py']);
  expect((await ask({ action: 'take', approved: 'x' })).approval).toBe('pending'); // A model cannot say yes.
  expect((await yes({ action: 'take' })).message).toMatch(/without a restart/);
  expect(await next('Greet')).toBe('two');
  expect((await yes({ action: 'back' })).message).toMatch(/Back to the versions/);
  expect(await next('Greet')).toBe('one');
  expect((await ask({ action: 'look' })).out).toEqual([]);
}, 60_000);

it('nothing is looked for where the owner keeps new things out, or in a copy run from source', async () => {
  for (const [update, installed] of [[{ mode: 'off' }, true], [{ mode: 'auto', onlyProven: true }, true], [{ mode: 'auto', channel: 'stable' }, true], [{ agents: 'off' }, true], [{ mode: 'auto' }, false]] as const) {
    settings(update); expect(await renew(rapp, START, installed)).toEqual([]);
  }
  expect(asked).toEqual([]);
});

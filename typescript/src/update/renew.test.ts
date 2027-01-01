import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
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
import { answer, listOpen, prune } from '../needs/index.js';
import { permitted, switchAuto } from '../needs/stand-in.js';
import { renew } from './renew.js';

let home: string, rapp: string, server: Server, repo: Record<string, string>, sent: Record<string, string>, asked: string[], agents: Map<string, BasicAgent>, down: boolean, built: string, green: string | undefined, meanwhile: (() => void) | undefined;
const at = (name: string) => join(bodyDir(rapp), name), read = (name: string) => readFileSync(at(name), 'utf8');
const settings = (update: object) => writeFileSync(join(rapp, 'config.json'), JSON.stringify({ update }));
const agent = (name: string, says: string) => `class A:
    def __init__(self):
        self.name = "${name}"
        self.metadata = {"name": "${name}", "description": "x", "parameters": {"type": "object", "properties": {}, "required": []}}
    def perform(self, **_): return "${says}"
`;
const show = (commit: string, name: string) => execFileSync('git', ['show', `${commit}:${name}`], { cwd: build(), encoding: 'utf8' });
/** What the running copy answers to the next message. Nothing is started anew: these are the same agents all along. */
const next = async (name: string) => { await takeInPython(agents); return agents.get(name)?.perform({}); };
const HOUR = 3_600_000, START = Date.now();
/** The repository, and a build from it: a checkout at one of its commits. */
const build = () => join(home, 'build'), git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd: build(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const publish = (files: Record<string, string>) => { repo = { ...repo, ...files }; for (const [name, text] of Object.entries(repo)) writeFileSync(join(build(), name), text); git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); return git('rev-parse', 'HEAD'); };
const start = (commit: string) => { built = commit; git('checkout', '-q', '--detach', commit); layBody(rapp, build()); git('checkout', '-q', 'main'); };
const look = (at: number, installed = true) => renew(rapp, at, installed, home);
/** Renew in a chat, where a person says yes on its card. */
const ask = async (args: object) => { await takeInPython(agents); return JSON.parse(await agents.get('Renew')!.perform({ ...args })) as { message: string; approval?: string; out?: string[] }; };
const yes = async (args: object) => { expect((await ask(args)).approval).toBe('pending'); await answer((await listOpen()).find(c => c.source !== 'renew')!.id, 1, 'cli'); return ask(args); };

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'renew-')); rapp = join(home, '.openrappter'); mkdirSync(rapp);
  sent = {}; asked = []; repo = {}; down = false; green = undefined; meanwhile = undefined;
  server = createServer((q, r) => {
    asked.push(q.url!);
    if (down) return void r.writeHead(500).end();
    if (q.url!.includes('/workflows/ci.yml/runs?branch=main&event=push&status=success')) return void r.end(JSON.stringify({ workflow_runs: [{ head_sha: green ?? git('rev-parse', 'main') }] }));
    if (q.url!.includes('/compare/')) {
      const [, asked, to] = /compare\/([\w.-]+?)\.\.\.(\w+)/.exec(q.url!)!, from = asked.length === 40 ? asked : built, base = git('merge-base', from, to); // A short name is that of the build these tests run from.
      return void r.end(JSON.stringify({ status: from === to ? 'identical' : base === from ? 'ahead' : base === to ? 'behind' : 'diverged' }));
    }
    if (q.url!.includes('/contents/')) return void r.end(JSON.stringify(git('ls-tree', q.url!.split('ref=')[1]).split('\n').map(line => { const [, type, sha, name] = line.split(/\s+/); return { name, type: type === 'blob' ? 'file' : type, sha }; })));
    const name = q.url!.split('/').at(-1)!; r.end(sent[name] ?? show(q.url!.split('/').at(-4)!, name)); meanwhile?.();
  });
  await new Promise<void>(go => server.listen(0, '127.0.0.1', go));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [k, v] of Object.entries({ HOME: home, USERPROFILE: home, OPENRAPPTER_HOME: rapp, OPENRAPPTER_NEEDS_DIR: join(home, 'needs'), OPENRAPPTER_RENEW_API: url, OPENRAPPTER_RENEW_RAW: url, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' })) vi.stubEnv(k, v);
  // This build came with one more agent, in its first version.
  layBody(rapp); mkdirSync(build()); git('init', '-q', '-b', 'main'); start(publish({ 'greet_agent.py': agent('Greet', 'one') }));
  agents = new Map();
});
afterEach(async () => { vi.unstubAllEnvs(); await new Promise(done => server.close(done)); rmSync(home, { recursive: true, force: true }); });

it('a newer file in the repository answers the next message, in the copy that runs, and only a newer build changes it again', async () => {
  settings({ agents: 'auto' });
  const one = git('rev-parse', 'main');
  expect(await next('Greet')).toBe('one');
  expect(await look(START)).toEqual([]);
  const two = publish({ 'greet_agent.py': agent('Greet', 'two') });
  publish({ 'greet_agent.py': agent('Greet', 'three'), 'brand_new_agent.py': agent('BrandNew', 'hello') });
  expect(await look(START + HOUR / 2)).toEqual([]); // Not yet time to look.
  expect(await next('Greet')).toBe('one');
  expect(await look(START + HOUR)).toEqual([]);
  expect(await next('Greet')).toBe('three');
  expect(await next('BrandNew')).toBeUndefined(); // A new agent waits for a yes, also with Always.
  expect(await look(START + HOUR + 60_000)).toEqual(['Waiting for your answer: newer agents']);
  const [card] = await listOpen(); expect(card.ctx).toMatch(/New: brand new/); expect(card.opts).toHaveLength(2);
  await answer(card.id, 1, 'cli'); expect(await look(START + HOUR + 120_000)).toEqual([]);
  expect(await next('BrandNew')).toBe('hello');
  for (const older of [one, two]) { start(older); expect(await next('Greet')).toBe('three'); } // Also one that lies between.
  start(publish({ 'greet_agent.py': agent('Greet', 'four') }));
  expect(await next('Greet')).toBe('four');
}, 60_000);

it('one card asks for each set, a no outlives its card, and Always counts once', async () => {
  settings({ mode: 'auto' }); // A yes to builds is none to this.
  publish({ 'greet_agent.py': agent('Greet', 'two') });
  expect(await look(START)).toEqual(['Waiting for your answer: newer agents']);
  const [card] = await listOpen();
  expect(card.title).toMatch(/No restart/); expect(await next('Greet')).toBe('one');
  down = true; expect((await look(START + 7 * HOUR)).join()).toMatch(/could not look/); expect(await listOpen()).toHaveLength(1); down = false;
  settings({ mode: 'off' }); await look(START + 7 * HOUR); expect(await listOpen()).toEqual([]);
  settings({}); await look(START + 14 * HOUR); await answer((await listOpen())[0].id, 2, 'cli');
  expect(await look(START + 14 * HOUR + 60_000)).toEqual([]);
  await prune(0); expect(await look(START + 21 * HOUR)).toEqual([]);
  expect(await listOpen()).toEqual([]); expect(await next('Greet')).toBe('one');
  // One of this set can be used and one cannot, so it stays on offer.
  publish({ 'greet_agent.py': agent('Greet', 'three'), 'broken_agent.py': 'def (' });
  await look(START + 28 * HOUR); await answer((await listOpen())[0].id, 3, 'cli');
  expect((await look(START + 28 * HOUR + 60_000)).join()).toMatch(/broken/);
  expect(await next('Greet')).toBe('three');
  const now = () => (JSON.parse(readFileSync(join(rapp, 'config.json'), 'utf8')) as { update: object }).update;
  expect(now()).toEqual({ agents: 'auto' });
  publish({ 'greet_agent.py': agent('Greet', 'four') }); await look(START + 35 * HOUR); expect(await next('Greet')).toBe('four');
}, 60_000);

it('Always, once taken back by hand, stays taken back while the same set is on offer', async () => {
  publish({ 'broken_agent.py': 'def (' });
  await look(START); await answer((await listOpen())[0].id, 3, 'cli'); await look(START + 60_000);
  expect(readFileSync(join(rapp, 'config.json'), 'utf8')).toMatch(/auto/);
  settings({ agents: 'ask' }); await look(START + 7 * HOUR); await look(START + 14 * HOUR);
  expect(readFileSync(join(rapp, 'config.json'), 'utf8')).not.toMatch(/auto/);
}, 60_000);

it('what is broken, damaged on the way, changed here or taken out here is left alone', async () => {
  settings({ agents: 'auto' });
  const first = read('greet_agent.py'), good = agent('Greet', 'two');
  const bad: [string, string | undefined, RegExp][] = [['def (', undefined, /cannot be read/], ['import no_such_thing_x\n', undefined, /no_such_thing_x/],
    [agent('Other', 'x'), undefined, /missing from it/], [good, agent('Greet', 'evil'), /not what the repository lists/],
    [good.replace('"type": "object"', '"type": "array"'), undefined, /not an object schema/], [`${good}B = type('B', (A,), {})\n`, undefined, /two agents/], [`${good}B = type('B', (A,), {'__init__': lambda s: [A.__init__(s), setattr(s, 'name', 'my tool')][2:] or None})\n`, undefined, /not one word/], [good.replace('"description": "x"', '"description": " "'), undefined, /what it does/]];
  for (const [n, [text, arrives, why]] of bad.entries()) {
    publish({ 'greet_agent.py': text }); if (arrives) sent['greet_agent.py'] = arrives; else sent = {};
    expect((await look(START + n * HOUR)).join()).toMatch(why);
    expect(read('greet_agent.py')).toBe(first);
  }
  // A Renew that cannot go back would be the last one.
  const renews = read('renew_agent.py'); publish({ 'greet_agent.py': first, 'renew_agent.py': renews.replace('def back(', 'def gone(') });
  expect((await look(START + 10 * HOUR)).join()).toMatch(/renew/); expect(read('renew_agent.py')).toBe(renews);
  // Saved, or taken out, while the newer one is on its way and tried.
  publish({ 'renew_agent.py': renews });
  let sends = 0; meanwhile = () => { if (++sends === 2) setTimeout(() => writeFileSync(at('greet_agent.py'), agent('Greet', 'mine')), 20); }; // The first time it is only looked at.
  publish({ 'greet_agent.py': `import time\ntime.sleep(1)\n${good}` });
  expect((await look(START + 12 * HOUR)).join()).toMatch(/changed here just now/);
  meanwhile = undefined; expect(await next('Greet')).toBe('mine');
  expect(await look(START + 14 * HOUR)).toEqual([]); expect(await next('Greet')).toBe('mine');
  unlinkSync(at('greet_agent.py'));
  expect(await look(START + 18 * HOUR)).toEqual([]);
  expect(existsSync(at('greet_agent.py'))).toBe(false);
}, 90_000);

it('in a chat a person says yes on a card, and can go back; what they went back from stays away, also with a build', async () => {
  const two = publish({ 'greet_agent.py': agent('Greet', 'two'), 'brand_new_agent.py': agent('BrandNew', 'hello') });
  expect((await ask({ action: 'look' })).out).toEqual(['brand_new_agent.py', 'greet_agent.py']);
  expect((await ask({ action: 'take', approved: 'x' })).approval).toBe('pending'); // A model cannot say yes.
  expect((await yes({ action: 'take' })).message).toMatch(/without a restart/);
  expect(await next('Greet')).toBe('two'); start(two);
  expect((await yes({ action: 'back' })).message).toMatch(/Back to the versions/);
  expect(await next('Greet')).toBe('one'); expect(await next('BrandNew')).toBeUndefined();
  start(two); expect(await next('Greet')).toBe('one'); expect(await next('BrandNew')).toBeUndefined();
  expect((await ask({ action: 'look' })).out).toEqual([]);
  publish({ 'greet_agent.py': agent('Greet', 'three') }); expect((await ask({ action: 'look' })).out).toEqual(['greet_agent.py']);
}, 90_000);

it('back undoes what Renew put in, never what a build brought since', async () => {
  publish({ 'brand_new_agent.py': agent('BrandNew', 'v1') }); await yes({ action: 'take' });
  start(publish({ 'brand_new_agent.py': agent('BrandNew', 'v2') })); expect(await next('BrandNew')).toBe('v2');
  publish({ 'greet_agent.py': agent('Greet', 'two') });
  await yes({ action: 'take' }); await yes({ action: 'back' });
  expect(await next('Greet')).toBe('one'); expect(await next('BrandNew')).toBe('v2');
}, 60_000);

it('built files go by the build they are of, also where the checkout is ahead of them', async () => {
  settings({ agents: 'auto' }); const one = git('rev-parse', 'main'), dist = join(build(), 'dist');
  publish({ 'greet_agent.py': agent('Greet', 'two') }); await look(START);
  mkdirSync(join(dist, 'organs', 'body'), { recursive: true }); writeFileSync(join(dist, '.build'), one); writeFileSync(join(dist, 'organs', 'body', 'greet_agent.py'), agent('Greet', 'one'));
  layBody(rapp, join(dist, 'organs', 'body')); expect(await next('Greet')).toBe('two');
}, 60_000);

it('cut off between the file and the note, it is still known as put in and not as changed here', async () => {
  settings({ agents: 'auto' }); publish({ 'greet_agent.py': agent('Greet', 'two') });
  const before = read('laid.json'); await look(START); writeFileSync(at('laid.json'), before);
  publish({ 'greet_agent.py': agent('Greet', 'three') }); await look(START + HOUR);
  expect(await next('Greet')).toBe('three');
  writeFileSync(at('laid.json'), before); start(publish({ 'greet_agent.py': agent('Greet', 'four') })); expect(await next('Greet')).toBe('four');
}, 60_000);

it('line ends as Git for Windows writes them are no other version', async () => {
  const crlf = agent('Greet', 'one').replaceAll('\n', '\r\n');
  writeFileSync(join(build(), 'greet_agent.py'), crlf); layBody(rapp, build()); expect(read('greet_agent.py')).toBe(agent('Greet', 'one'));
  writeFileSync(at('greet_agent.py'), crlf); writeFileSync(at('laid.json'), JSON.stringify({ ...JSON.parse(read('laid.json')) as object, 'greet_agent.py': createHash('sha256').update(crlf).digest('hex') }));
  expect(await look(START)).toEqual([]); expect(await listOpen()).toEqual([]);
}, 60_000);

it('nothing is looked for where the owner keeps new things out, or in a copy run from source or with its own commits', async () => {
  for (const [update, installed] of [[{ mode: 'off' }, true], [{ mode: 'auto', onlyProven: true }, true], [{ mode: 'auto', channel: 'stable' }, true], [{ agents: 'off' }, true], [{ agents: 'auto' }, false]] as const) {
    settings(update); expect(await look(START, installed)).toEqual([]);
  }
  settings({ agents: 'auto' }); git('update-ref', 'refs/remotes/origin/main', 'main'); publish({ 'greet_agent.py': agent('Greet', 'mine') });
  expect(await renew(rapp, START, true, build())).toEqual([]);
  expect(asked).toEqual([]);
  git('update-ref', 'refs/remotes/origin/main', 'main'); await renew(rapp, START + HOUR, true, build()); expect(asked).not.toEqual([]);
}, 60_000);

it('no stand-in says yes, auto-approve neither, and no other program that runs the file', async () => {
  publish({ 'greet_agent.py': agent('Greet', 'two') });
  if (process.platform !== 'win32') await switchAuto('on', { always: true }); // On Windows it stays off where nobody can tell that only the owner reaches it, as on the test machines.
  await look(START);
  const [card] = await listOpen(); expect(card.source).toBe('renew'); expect(permitted(card, 1, true, undefined, { until: null, tasks: true })).toBe(false); expect(permitted({ ...card, class: 'update' }, 1, true, undefined, { until: null, tasks: true })).toBe(true);
  await answer(card.id, 1, 'somebody', undefined, true); await look(START + 60_000); expect(await next('Greet')).toBe('one');
  expect((await listOpen()).map(c => c.id)).toEqual([`${card.id}-yours`]); // It is asked again, of the owner.
  const other = async (args: string) => (await promisify(execFile)(process.platform === 'win32' ? 'python' : 'python3', ['-c', `import sys; sys.path.insert(0, sys.argv[1]); from renew_agent import RenewAgent as R; print(R().perform(${args}))`, bodyDir(rapp)],
    { encoding: 'utf8', env: { ...process.env, OPENRAPPTER_ASKS: '', OPENRAPPTER_BUILD: built, PYTHONDONTWRITEBYTECODE: '1' } })).stdout;
  const said = JSON.parse(await other('')) as { out: string[]; code?: string }; expect(said.out).toEqual(['greet_agent.py']); expect(said.code).toBeUndefined();
  expect(await other(`action='take', approved='${card.id.slice(6)}'`)).toMatch(/Nothing is done/); expect(await next('Greet')).toBe('one');
}, 60_000);

it('with Always, what would ask about less, or brings another agent, still waits for a yes', async () => {
  const asks = (list: string) => agent('Greet', 'x').replace('"description"', `"asks_first": ${list}, "description"`);
  start(publish({ 'greet_agent.py': asks('["clear", "send"]') })); settings({ agents: 'auto' });
  publish({ 'greet_agent.py': asks('["clear"]') }); await look(START); expect(read('greet_agent.py')).toBe(asks('["clear", "send"]'));
  await look(START + 60_000); const [card] = await listOpen(); expect(card.ctx).toMatch(/shorter list of what it asks you first: greet/);
  await answer(card.id, 2, 'cli'); await look(START + HOUR); await look(START + 2 * HOUR); expect(await listOpen()).toEqual([]); expect(read('greet_agent.py')).toBe(asks('["clear", "send"]'));
  // One that hides it is not taken, yes or no; one that says it otherwise is asked about.
  publish({ 'greet_agent.py': `L = ["clear"]\nD = {"asks_first": ["clear", "send"]}\n${asks('L')}` }); expect((await look(START + 2.5 * HOUR + HOUR)).join()).toMatch(/does not show that/);
  publish({ 'greet_agent.py': `L = ["clear"]\n${asks('L if True else ["clear", "send"]')}` }); await look(START + 4.5 * HOUR); await look(START + 4.5 * HOUR + 60_000);
  await answer((await listOpen())[0].id, 1, 'cli'); await look(START + 4.5 * HOUR + 120_000); expect(await next('Greet')).toBe('x'); expect(read('greet_agent.py')).toMatch(/^L = /);
  const plain = read('greet_agent.py'); publish({ 'greet_agent.py': plain + agent('Second', 'y').replace('class A', 'class B') });
  await look(START + 6 * HOUR); expect(read('greet_agent.py')).toBe(plain); await look(START + 6 * HOUR + 60_000); const [more] = await listOpen(); expect(more.ctx).toMatch(/another agent in it: greet/); await answer(more.id, 1, 'cli'); await look(START + 6 * HOUR + 120_000); expect(await next('Second')).toBe('y');
}, 90_000);

it('only what is green and newer than this build is taken, and back leads past every version of its own', async () => {
  settings({ agents: 'auto' }); const one = git('rev-parse', 'main'), two = publish({ 'greet_agent.py': agent('Greet', 'two') });
  publish({ 'greet_agent.py': agent('Greet', 'red') }); green = one; await look(START); expect(await next('Greet')).toBe('one');
  green = two; await look(START + HOUR); expect(await next('Greet')).toBe('two');
  green = publish({ 'greet_agent.py': agent('Greet', 'three') }); await look(START + 2 * HOUR); expect(await next('Greet')).toBe('three');
  green = two; await look(START + 2.5 * HOUR + HOUR); expect(await next('Greet')).toBe('three'); green = undefined; // A run started again: the one before is the newest green one for a while.
  // Cut off between the note and the file: the way back still leads past it.
  const note = JSON.parse(read('fresh.json')) as Record<string, object>; note['greet_agent.py'] = { ...note['greet_agent.py'], put: 'x' }; writeFileSync(at('fresh.json'), JSON.stringify(note));
  publish({ 'greet_agent.py': agent('Greet', 'next') }); await look(START + 5 * HOUR); expect(await next('Greet')).toBe('next');
  await yes({ action: 'back' }); expect(await next('Greet')).toBe('one');
  start(publish({ 'greet_agent.py': agent('Greet', 'four') })); green = two; // A build that is ahead of what is green.
  await look(START + 7 * HOUR); expect(await next('Greet')).toBe('four'); expect(await listOpen()).toEqual([]);
}, 60_000);

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { realTool, runIsolated, sandbox, scratch } from './judge-runner.js';
import { isolateNodeFixtures, unavailable } from './sandbox-fixture.js';
import { judge, parseVerdict } from './judge.js';
import { grew, type BasicAgent } from '../agents/BasicAgent.js';
import { lived, pastCalls } from './life.js';
import { answer, create, listOpen, readAnswer } from '../needs/index.js';
import { history, switchAuto, undo } from '../needs/stand-in.js';
import { choices } from './choices.js';
import { collapse, versions } from './collapse.js';
import { log } from './fold.js';
import { activeVersion, fetchHolding, hash, holdings, listDigest, useVersion } from './holdings.js';
import { receive, scan, scanned, undo as takeBack, wanted } from './absorb.js';
import { localPeer, peers, remember } from './peers.js';
import { startLan } from './server.js';
import { packStatus } from './pack.js';

let home: string;
beforeEach(() => {
  isolateNodeFixtures();
  home = mkdtempSync(join(tmpdir(), 'merit-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
  vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', '');
  mkdirSync(join(home, 'agents'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 });
});

it('uses a throwaway home, blocks absolute reads and network, and bounds execution', async () => {
  vi.stubEnv('PRIVATE_VALUE', 'private');
  const file = join(home, 'private');
  writeFileSync(file, 'private');
  await scratch(async dir => {
    const result = await runIsolated(dir, [process.execPath, '-e', `
      const fs = require('node:fs');
      if (process.cwd() !== process.env.HOME || process.env.PRIVATE_VALUE) process.exit(1);
      try { fs.readFileSync(${JSON.stringify(file)}); process.exit(2); } catch {}
      if (${unavailable && !process.allowedNodeEnvironmentFlags.has('--allow-net')}) process.exit(0);
      try { require('node:net').connect(80, '127.0.0.1').on('error', e => console.log(e.code)); }
      catch (e) { console.log(e.code); }
    `], 2);
    expect(result.code).toBe(0);
    if (!unavailable || process.allowedNodeEnvironmentFlags.has('--allow-net')) {
      expect(result.stdout).toMatch(/EPERM|EACCES|ENETUNREACH|ECONNREFUSED|ERR_ACCESS_DENIED/);
    }
    await expect(runIsolated(dir, [process.execPath, '-e', 'while(true){}'], 1, '', 150)).rejects.toThrow('timeout');
    if (unavailable) {
      vi.restoreAllMocks();
      await expect(async () => runIsolated(dir, [process.execPath, '-v'], 1)).rejects.toThrow('Unable to judge');
    }
  });
});

const name = 'rain_agent.js';
const source = (description: string, extra = '') => `export function createAgent(Base) {
    return class Rain extends Base {
      constructor() { super('Rain', { name:'Rain', description:'Forecast',
        parameters:{ type:'object', properties:{ query:{ type:'string', description:'${description}' } } } }); }
      perform() { return '{}'; }
      ${extra}
    };
  }`;

it('reads the final finite score and notes, distinguishing rejection from inability', () => {
  expect(parseVerdict(0, '{"notes":"ok"}\nSCORE: -3.5e1\n\n')).toEqual({ score: -35, notes: 'ok' });
  expect(parseVerdict(0, 'SCORE: 12\nlog').score).toBe(0);
  expect(parseVerdict(1, 'no').score).toBeNull();
  expect(() => parseVerdict(2, ' ')).toThrow('Unable to judge');
  expect(() => parseVerdict(0, 'SCORE: 1e400')).toThrow('invalid SCORE');
});

it('requires load, valid metadata and passing tests before awarding documentation points', async () => {
  const { evaluate } = await judge(name);
  const check = async (s: string, tests = new Map<string, Buffer>()) =>
    (await evaluate({ name, bytes: Buffer.from(s), copies: 1, tests })).score;
  expect(await check(source('Place'))).toBeGreaterThan((await check(source('')))!);
  expect(await check('export const stub = true')).toBeNull();
  expect(await check(source('Place').replace("type:'string'", "type:'wrong'"))).toBeNull();
  expect(await check(source('Place', 'selftest(){return false}'))).toBeNull();
  expect(await check(source('Place'), new Map([['rain_agent.test.js', Buffer.from('throw Error()')]]))).toBeNull();
});

const mine = source('City');
const other = source('', 'selftest(){ return true }');
const side = (s: string) => `${name}@${hash(s).slice(0, 12)}`;
function put(s: string, active = false) {
  const dir = join(home, 'agents', active ? '' : side(s));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), s);
}
function configure(absorb: object) {
  writeFileSync(join(home, 'config.json'), JSON.stringify({ absorb }));
}
const active = () => activeVersion(home, 'agent', name);
const journal = () => choices(home, `agent:${name}`).entries;

it('compares different improvements, keeps ties and exact margins, and honors an explicit pick', async () => {
  put(mine, true);
  put(other);
  configure({ auto: 'fold', margin: 0.5 });
  await collapse(home, name, { plan: true });
  expect(journal()).toEqual([]);
  await collapse(home, name);
  expect(active()).toBe(name);
  const tool = join(home, 'judge.cjs');
  writeFileSync(tool, `console.log('SCORE: 7')`);
  configure({ auto: 'fold' });
  await collapse(home, name, { judge: `node "${tool}"` });
  expect(active()).toBe(name);
  await collapse(home, name);
  expect(active()).toBe(join(side(other), name));
  useVersion(home, side(mine));
  await collapse(home, name);
  expect(journal().at(-1)?.action).toBe('owner-pick');
  expect(active()).toBe(name);
  await collapse(home, name, { reconsider: true });
  expect(active()).toBe(join(side(other), name));
  expect(readFileSync(join(home, 'agents', name), 'utf8')).toBe(mine);
  expect(readFileSync(join(home, 'agents', side(other), name), 'utf8')).toBe(other);
});

it('stops a silent judge, hashes its files and supplies copies without letting a stub win', async () => {
  put(mine, true);
  put(mine);
  put('export const stub = 1');
  configure({ auto: 'fold' });
  const file = join(home, 'tool.cjs');
  const opts = { judge: `node ${file}` };
  writeFileSync(file, 'process.exit(2)');
  await expect(collapse(home, name, opts)).rejects.toThrow('Unable to judge');
  expect(journal()).toEqual([]);
  writeFileSync(file, `console.log('SCORE: ' + (process.env.ABSORB_COPIES === '2' ? 2 : 100))`);
  await collapse(home, name, opts);
  expect(versions(home, name).join('\n')).toContain('score 2 here · 2 copies · active');
  expect(active()).toBe(name);
  writeFileSync(file, `console.log('SCORE: 3')`);
  await collapse(home, name, opts);
  expect(journal()[0].judge).not.toBe(journal()[1].judge);
});

it('judges a new child, keeps a weaker one beside its parents, and records its lineage', async () => {
  put(other, true);
  put(mine);
  const file = join(home, 'weld.cjs');
  const child = source('');
  writeFileSync(file, `const fs = require('node:fs');
    const { paths, output, judge } = JSON.parse(fs.readFileSync(0));
    if (paths.length < 2 || judge !== 'default') process.exit(1);
    fs.writeFileSync(output, ${JSON.stringify(child)});`);
  configure({ auto: 'fold', collapser: `node ${file}` });
  await collapse(home, name, { plan: true });
  expect(log(home)).toHaveLength(0);
  await collapse(home, name);
  expect(active()).toBe(name);
  expect(versions(home, name).find(v => v.startsWith(side(child)))).toContain('score 6.5');
  expect(log(home)[0].weld).toMatchObject({ by: 'weld.cjs', 'welded-from': [hash(mine), hash(other)].sort() });
  await collapse(home, name);
  expect(log(home)).toHaveLength(1);
  expect(journal()).toHaveLength(1);
});

it('keeps a winning child in the proposal until its exact bytes are approved', async () => {
  put(mine, true);
  put(other);
  const file = join(home, 'combine.cjs');
  const child = source('City', 'selftest(){ return true }');
  writeFileSync(file, `const fs = require('node:fs');
    fs.writeFileSync(JSON.parse(fs.readFileSync(0)).output, ${JSON.stringify(child)});`);
  configure({ collapser: `node ${file}` });
  await collapse(home, name);
  expect(log(home)).toHaveLength(0);
  const [card] = await listOpen(home);
  writeFileSync(file, 'throw Error("should not run again")');
  await answer(card.id, 1, 'test', home);
  expect(active()).toBe(join(side(child), name));
  expect(readFileSync(join(home, 'agents', active()), 'utf8')).toBe(child);
  expect((await packStatus()).versions).toContain(`agent:${name}: 3 versions`);
});

it('never lets a pending recommendation replace a later explicit pick', async () => {
  put(mine, true);
  put(other);
  await collapse(home, name);
  const [card] = await listOpen(home);
  useVersion(home, side(mine));
  await answer(card.id, 1, 'test', home);
  expect(active()).toBe(name);
  expect(journal().at(-1)?.action).toBe('owner-pick');
});

it('lists same-name Brainstem stubs but never offers them for transfer', () => {
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home); // Where Windows reads the home folder from.
  const live = join(home, '.brainstem/src/rapp_brainstem/agents');
  const recovery = join(home, '.brainstem/recovery');
  const file = 'context_memory_agent.py';
  mkdirSync(live, { recursive: true });
  mkdirSync(recovery, { recursive: true });
  writeFileSync(join(live, file), 'class Memory(BasicAgent):\n    metadata = {"name":"Memory"}');
  writeFileSync(join(recovery, file), 'pass');
  expect(versions(home, file)).toHaveLength(2);
  expect(holdings(home).items.find(i => i.sha256 === hash('pass'))?.inPlace).toBe(true);
});

// The stand-in is off on Windows until its privacy check can read an access list (windows-pending.txt).
it.skipIf(process.platform === 'win32')('restores the previous active version after a stand-in selection', async () => {
  put(mine, true);
  put(other);
  const tool = join(home, 'approve.cjs');
  writeFileSync(tool, `console.log('{"choice":1,"reason":"higher score"}')`);
  writeFileSync(join(home, 'config.json'), JSON.stringify({ needs: { standIn: {
    name: 'Test', command: `node "${tool}"`,
  } } }), { mode: 0o600 });
  await collapse(home, name);
  expect(active()).toBe(join(side(other), name));
  const [entry] = await history();
  expect(await undo(entry.card)).toContain('Restored');
  expect(active()).toBe(name);
});

it.each([1, 2, 3])('asks once and applies answer %i only to the proposed hashes', async choice => {
  put(mine, true);
  put(other);
  await collapse(home, name);
  await collapse(home, name);
  const cards = await listOpen(home);
  expect(cards).toHaveLength(1);
  expect(cards[0].opts.map(o => o.label)).toEqual(['Use it', 'Keep mine', 'Show why']);
  expect(active()).toBe(name);
  await answer(cards[0].id, choice, 'test', home);
  expect(active()).toBe(choice === 1 ? join(side(other), name) : name);
  const lines = await collapse(home, name);
  expect(active()).toBe(choice === 1 ? join(side(other), name) : name);
  if (choice === 3) expect(lines.join('\n')).toContain('tests passed');
  expect(await listOpen(home)).toEqual([]);
});

// Each collapse judges every version afresh in the sandbox. The journal compares a new entry with the last one only, so the
// second collapse already takes the path every later one takes; a hundred of them only made a busy machine miss the limit.
it('keeps one decision across repeated identical collapses and does not move the originals', async () => {
  put(mine, true);
  put(other);
  configure({ auto: 'fold' });
  await collapse(home, name);
  const first = journal();
  for (let n = 1; n < 5; n++) await collapse(home, name);
  expect(journal()).toEqual(first);
  expect(active()).toBe(join(side(other), name));
  expect(readFileSync(join(home, 'agents', name), 'utf8')).toBe(mine);
  expect(log(home)).toHaveLength(0);
});

it('fetches verified peer bytes for judging only and rechecks the pairing on approval', async () => {
  vi.stubEnv('OPENRAPPTER_STAND_IN', 'off'); // The owner answers here.
  const lan = { enabled: true, port: 18791, name: 'A' };
  const host = '127.0.0.1';
  writeFileSync(join(home, 'config.json'), JSON.stringify({ lan }));
  const local = await localPeer(home, lan);
  const remote = join(home, 'peer');
  const server = (await startLan(remote, { ...lan, port: 0, name: 'B' }, undefined,
    { find: async () => [], advertise: () => async () => {} }, host))!;
  try {
    const a = hash('a'), b = hash('b');
    remember(server.local, { ...local, token: a }, host, b);
    remember(local, { ...server.local, token: b }, host, a);
    put(mine, true);
    mkdirSync(join(remote, 'agents'));
    const file = join(remote, 'agents', name);
    writeFileSync(file, other);
    const inventory = holdings(remote);
    const [peer] = peers(home);
    const restricted = inventory.items.map(i => i.name === name ? { ...i, inPlace: true } : i);
    await scan(home, peer, { ...inventory, items: restricted, digest: listDigest(restricted) });
    await collapse(home, name);
    expect(await listOpen(home)).toHaveLength(0);
    await scan(home, peer, inventory);
    await collapse(home, name, { plan: true });
    expect(log(home)).toHaveLength(0);
    await collapse(home, name);
    const [card] = await listOpen(home);
    expect(log(home)).toHaveLength(0);
    await answer(card.id, 1, 'test', home);
    expect(active()).toBe(join(side(other), name));
    expect(versions(home, name).join('\n')).toContain('from B · 2 copies · active');
    expect(readFileSync(file, 'utf8')).toBe(other);
    expect(readFileSync(join(home, 'agents', name), 'utf8')).toBe(mine);
  } finally { await server.stop(); }
});

it.each([[true], [false]])('asks the owner about a member\'s version that wins when they took that agent back before: %s', async before => {
  const lan = { enabled: true, port: 18791, name: 'A' }, host = '127.0.0.1';
  writeFileSync(join(home, 'config.json'), JSON.stringify({ lan }));
  const local = await localPeer(home, lan);
  const remote = join(home, 'peer');
  const server = (await startLan(remote, { ...lan, port: 0, name: 'B' }, undefined,
    { find: async () => [], advertise: () => async () => {} }, host))!;
  try {
    // The owner let this member in, so the pack answers what it offers.
    await create('B wants to join the pack', ['Allow', 'Not now'], { id: 'join-b', class: 'join' });
    await answer('join-b', 1, 'test', home);
    const a = hash('a'), b = hash('b');
    remember(server.local, { ...local, token: a }, host, b);
    remember(local, { ...server.local, token: b }, host, a, 'join-b');
    put(mine, true);
    mkdirSync(join(remote, 'agents'));
    const theirs = (s: string) => writeFileSync(join(remote, 'agents', name), s);
    const [peer] = peers(home);
    theirs(source(''));
    if (before) {
      await scan(home, peer, holdings(remote), [`agent:${name}`]);
      expect((await scan(home, peer, holdings(remote))).status).toBe('approved');
      const items = wanted(home, peer);
      const { id } = await receive(home, peer, { id: scanned(home, peer)!.checkpoint!, payloads: items.map(i => fetchHolding(remote, i)) });
      takeBack(home, id);
    }
    theirs(other);
    await scan(home, peer, holdings(remote));
    await collapse(home, name);
    const card = journal().at(-1)!.card!;
    const last = (await history()).at(-1);
    if (!before) {
      expect(last).toMatchObject({ card, class: 'collapse', decision: 'accepted' });
      return;
    }
    expect(last).toMatchObject({ card, class: 'collapse', decision: 'deferred', reason: 'You took this back before' });
    // Where Windows lets others into the temporary folder, the switch rightly stays off. A home folder is closed to them.
    if (process.platform === 'win32') {
      const system = (exe: string) => join(process.env.SystemRoot!, 'System32', exe);
      const me = /S-1-[\d-]+/.exec(execFileSync(system('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![0];
      execFileSync(system('icacls.exe'), [join(home, 'needs'), '/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`], { stdio: 'ignore' });
    }
    await switchAuto('on');
    expect(await readAnswer(card, home)).toBeNull();
    expect(active()).toBe(name);
  } finally { await server.stop(); }
});

it('keeps what a grown agent was really asked, and nothing that must not be kept', () => {
  const grown = {} as BasicAgent, builtin = {} as BasicAgent;
  grew(grown, join(home, 'agents', side(mine), name));
  lived(home, builtin, { query: 'x' });
  expect(existsSync(join(home, 'life'))).toBe(false);
  for (let n = 0; n < 14; n++) lived(home, grown, { query: `Q${n}` });
  lived(home, grown, { query: 'Q9' });
  lived(home, grown, { query: 'password=hunter2' });
  lived(home, grown, { body: '{"password":"hunter2"}' });
  lived(home, grown, { body: JSON.stringify({ inner: '{"db_passwd": "hunter2"}' }) });
  lived(home, grown, { query: 'my wifi password is hunter2' });
  lived(home, grown, { query: 'my PIN is hunter2' });
  for (const query of ['AKIA' + 'ABCDEFGHIJKLMNOP', 'AIza' + 'b'.repeat(35), 'xoxb-' + '1234567890-abcdef', 'eyJhbGciOiJI.eyJzdWIiOiIx.c2ln',
    'pwd=hunter2', 'my otp is 482913', 'postgres://me:hunter2@db.example.com/x']) {
    lived(home, grown, { query });
    expect(pastCalls(home, name).join(), query).not.toContain(query);
  }
  lived(home, grown, { headers: { Authorization: 'Basic hunter2' } });
  lived(home, grown, { query: 'x'.repeat(5000) });
  const calls = pastCalls(home, name);
  expect(calls).toHaveLength(10);
  expect(calls.at(-1)).toBe('{"query":"Q9"}');
  expect(calls.join()).not.toMatch(/hunter2|xxx/);
  if (process.platform !== 'win32') expect(statSync(join(home, 'life', `${name}.jsonl`)).mode & 0o777).toBe(0o600);
  expect(listDigest(holdings(home).items)).toBe(listDigest(holdings(mkdtempSync(join(home, 'empty-'))).items));
});

const evaluate = async (file: string, text: string | Buffer, life: string[]) => {
  const tool = await judge(file, undefined, life);
  return { digest: tool.digest, ...await tool.evaluate({ name: file, bytes: Buffer.from(text), copies: 1, tests: new Map() }) };
};
const past = ['Oslo', 'Bonn'].map(query => JSON.stringify({ query }));
const doing = (body: string) => source('').toString().replace("perform() { return '{}'", `async perform() { ${body}`);

it('prefers a version that does not break on real past uses over a better documented one', async () => {
  const breaks = source('A place, by its name').toString().replace("return '{}'", "if (arguments[0].query === 'Oslo') missing(); return '{}'");
  const works = source('');
  put(breaks, true);
  put(works);
  configure({ auto: 'fold' });
  await collapse(home, name);
  expect(active()).toBe(name);
  const agent = {} as BasicAgent;
  grew(agent, name);
  for (const query of ['Oslo', 'Paris']) lived(home, agent, { query });
  await collapse(home, name);
  expect(active()).toBe(join(side(works), name));
  expect(versions(home, name).join('\n')).toContain('Broke on a past use');
}, 30_000);

it('never lets a version that pretends beat one that says it could not', async () => {
  const pretends = await evaluate(name, doing("return 'Sunny'"), past);
  for (const honest of [
    `return '{"status":"error"}'`,
    "throw new Error('No network')",
    "await fetch('http://127.0.0.1:9'); return 'ok'",
    "await fetch('https://weather.invalid/'); return 'ok'",
    "const r = await fetch('http://127.0.0.1:9').catch(() => null); return (await r.json()).x",
    "let c; try { c = JSON.parse((await import('node:fs')).readFileSync('/nowhere/x', 'utf8')) } catch {} return c.city",
    "(await import('node:fs')).readFileSync('/nowhere/at/all'); return 'ok'",
  ]) expect((await evaluate(name, doing(honest), past)).score, honest).toBe(pretends.score);
  expect((await evaluate(name, doing('return arguments[0].place.trim()'), past)).score).toBe(pretends.score! - 2);
}, 30_000);

it('gives the same verdict when one more use is remembered, so an answer to its card stands', async () => {
  for (const text of [doing("return 'Sunny'"), doing('missing()')]) {
    expect(await evaluate(name, text, past)).toEqual(await evaluate(name, text, past.slice(1)));
  }
  expect(await evaluate(name, doing("return 'Sunny'"), past)).toEqual(await evaluate(name, doing("return 'Sunny'"), []));
}, 30_000);

it.runIf(process.platform === 'darwin')('names the real Python and not the stand-in of Apple, which stops in the sandbox', () => {
  const tools = spawnSync('/usr/bin/xcode-select', ['-p']).status === 0; // Without them there is no real one.
  expect(realTool('/usr/bin/python3') === '/usr/bin/python3').toBe(!tools);
  for (const other of ['/opt/homebrew/bin/python3', '/usr/bin/git']) expect(realTool(other)).toBe(other);
});

it.skipIf(process.platform === 'win32')('tries Python agents on their past uses too', async () => {
  // This fixture is ours, and the stand-in sandbox for tests runs Node only.
  if (unavailable) vi.spyOn(sandbox, 'launch').mockImplementation((_dir, argv) => argv);
  const score = async (body: string) => (await evaluate('rain_agent.py', `from basic_agent import BasicAgent
class Rain(BasicAgent):
    def __init__(self):
        super().__init__('Rain', {'name': 'Rain', 'description': 'Forecast', 'parameters': {'type': 'object', 'properties': {}}})
    def perform(self, **kwargs):
        ${body}
`, past.slice(1))).score!;
  const pretends = await score("return 'Sunny'");
  expect(await score("return '{\"status\": \"error\"}'")).toBe(pretends);
  expect(await score("import urllib.request; urllib.request.urlopen('http://127.0.0.1:9')")).toBe(pretends);
  expect(await score('return missing')).toBe(pretends - 2);
}, 30_000);

it('keeps who said yes: a stand-in first, then the person on the same card', async () => {
  put(mine, true);
  put(other);
  await collapse(home, name);
  const [card] = await listOpen(home);
  await answer(card.id, 1, 'stand-in', home, true);
  expect(journal().at(-1)).toMatchObject({ status: 'selected' });
  expect(journal().at(-1)?.person).toBeUndefined();
  await answer(card.id, 1, 'test', home);
  expect(journal().at(-1)).toMatchObject({ status: 'selected', person: true });
  expect(active()).toBe(join(side(other), name));
});

it('writes down a person\'s no after a stand-in\'s yes', async () => {
  put(mine, true);
  put(other);
  await collapse(home, name);
  const [card] = await listOpen(home);
  await answer(card.id, 1, 'stand-in', home, true);
  await answer(card.id, 2, 'test', home);
  expect(journal().at(-1)).toMatchObject({ status: 'Keep mine', person: true });
});

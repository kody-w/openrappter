import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import { listPeers, registerLanCommand, remoteTask } from '../cli/lan.js';
import { registerNeedsCommand } from '../cli/needs.js';
import { registerVisitCommand } from '../cli/visit.js';
import { registerPackCommand } from '../cli/pack.js';
import { registerAbsorbCommand } from '../cli/absorb.js';
import { AgentRegistry } from '../agents/AgentRegistry.js';
import { SkillsRegistry } from '../skills/registry.js';
import { packStatus } from './pack.js';
import { saveConfig } from '../env.js';
import { answer, create, get, listOpen, needsDir, readAnswer, withdraw, type Card } from '../needs/index.js';
import { registerLoginCommand } from '../cli/login.js';
import { ApprovalSession, askFirst } from '../security/ask-first.js';
import { VERSION } from '../version.js';
import { addVisit, listVisits, thisMachine } from '../visits/index.js';
import { watchPresence } from '../visits/presence.js';
import { call, freshToken, joinPack, pair, task } from './client.js';
import { offerCard } from './cards.js';
import { bonjour, type Discovery, type Found } from './discovery.js';
import { config, homeDir, localPeer, peers, setCallsign, updatePeer } from './peers.js';
import { enqueue, newClaim, newTicket, outbox, waitForResult } from './outbox.js';
import { readPairKey, socketPath, startLan, watchLan } from './server.js';
import { exchange, fold, locations, receive, scan, scanned, undo, wanted } from './absorb.js';
import { activeVersion, fetchHolding, hash, holdings, key, useVersion } from './holdings.js';
import { log } from './fold.js';
import { addRepo, cap, importBundle } from './repos.js';

const host = '127.0.0.1';
const settings = { enabled: true, port: 0, name: 'A' };
const run = vi.fn(async (text: string) => `Answer: ${text}`);
const visible = new Map<string, Found>();
const fake: Discovery = {
  advertise(peer) {
    visible.set(peer.id, peer);
    return async () => { visible.delete(peer.id); };
  },
  async find() { return [...visible.values()]; },
};

describe('LAN peers', () => {
  let root: string;
  let a: NonNullable<Awaited<ReturnType<typeof startLan>>>;
  let b: typeof a;
  let display: Socket;
  const target = () => ({ host, port: b.local.port });

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'lan-'));
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
    a = (await startLan(join(root, 'a'), settings, run, fake, host))!;
    b = (await startLan(join(root, 'b'), { ...settings, name: 'B' }, run, fake, host))!;
  });
  afterEach(async () => {
    display?.destroy();
    await Promise.all([a?.stop(), b?.stop()]);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  async function show(server = b) {
    display = createConnection(socketPath(server.local.home));
    display.write(`${readPairKey(server.local.home)}\n`);
    const [line] = await once(display, 'data');
    expect(String(line)).toMatch(/^(?:[ABC]|RAPPTER-1): \d{6}\n$/);
    return String(line).trim().slice(-6);
  }

  async function decide(choice: number) {
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1));
    const [card] = await listOpen();
    await answer(card.id, choice, 'cli');
    return card;
  }

  async function joinCards(count = 2) {
    return vi.waitFor(async () => {
      const cards = await listOpen();
      expect(cards).toHaveLength(count);
      return cards;
    }, { timeout: 10_000 });
  }

  function put(home: string, path: string, text: string) {
    mkdirSync(join(home, path, '..'), { recursive: true });
    writeFileSync(join(home, path), text);
  }

  it('exposes only bounded public code, not state, links or stale bytes', async () => {
    const home = b.local.home;
    const secret = 'never-publish-this';
    for (const path of ['config.json', 'credentials/github-token.json', 'memory.json', 'logs/x.js', '.env',
      'skills/demo/.env', 'skills/demo/peers.json', 'skills/demo/config.json', 'skills/demo/credentials/key',
      'skills/demo/memory.json', 'skills/demo/logs/x.txt', 'agents/token.js']) {
      put(home, path, JSON.stringify({ token: secret }));
    }
    put(home, 'skills/demo/SKILL.md', 'description: weather');
    for (let n = 0; n < 6; n++) put(home, `skills/huge/file${n}`, 'x'.repeat(1024 ** 2));
    put(home, 'agents/big.js', 'a'.repeat(1024 ** 2 + 1));
    put(home, 'agents/demo.py', 'print(1)');
    symlinkSync(join(home, 'memory.json'), join(home, 'agents/link.py'));
    symlinkSync(join(home, 'credentials'), join(home, 'skills/links'));
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const { items, digest } = holdings(home);
    expect(items.filter(i => i.kind !== 'organ').map(i => i.name)).toEqual(['big.js', 'demo.py', 'demo', 'huge']);
    expect(items[0].description).toBe('too large');
    expect(items[3].description).toBe('too large');
    expect(() => fetchHolding(home, items[3])).toThrow('unavailable');
    const skill = fetchHolding(home, items[2]);
    expect(skill).toEqual({ files: { 'SKILL.md': Buffer.from('description: weather').toString('base64') } });
    const reply = await call(a.local, peer, 'peer.holdings', {}, peer.token_we_use);
    const fetched = await call(a.local, peer, 'peer.fetch', items[2], peer.token_we_use);
    expect(fetched.result).toEqual(skill);
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    const pack = await packStatus();
    expect(pack.peers[0]).toMatchObject({ holds: { agent: 2, skill: 2 }, newToYou: 4, absorb: 'waiting for an answer' });
    for (const text of [secret, peer.token_we_use, peer.token_for_them_to_use, 'PRIVATE KEY']) {
      expect(JSON.stringify([pack, fetched.result, reply.result])).not.toContain(text);
    }
    await expect(call(a.local, peer, 'peer.holdings', {})).rejects.toThrow('403');
    put(home, 'agents/demo.py', 'print(2)');
    expect(holdings(home).digest).not.toBe(digest);
    for (const name of ['demo.py', '../memory.json', 'link.py']) {
      await expect(call(a.local, peer, 'peer.fetch', { ...items[1], name }, peer.token_we_use)).rejects.toThrow('403');
    }
  });

  it.each([false, true])('offers only the older checkout metadata, never its path or bytes (Git: %s)', async hasGit => {
    const repo = join(root, 'private-checkout');
    let head = 'a'.repeat(40);
    if (hasGit) {
      execFileSync('git', ['init', '-q', '-b', 'main', repo]);
      const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
      head = git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit-tree', git('write-tree'), '-m', 'private');
      git('update-ref', 'HEAD', head);
    }
    put(repo, 'private.txt', 'unpublished');
    put(b.local.home, 'config.json', JSON.stringify({
      absorb: { repos: [repo] },
      olderBody: { repo, folder: root, head, commits: 19, changes: 53, stashes: 1, running: 8 },
    }));
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const scan = scanned(a.local.home, peer)!;
    expect(scan.missing).toContain('repo:openrappter');
    expect(scan.remote.items.filter(i => i.kind === 'repo')).toHaveLength(1);
    expect(JSON.stringify(scan.remote)).not.toMatch(/private-checkout|unpublished/);
    const item = scan.remote.items.find(i => i.kind === 'repo')!;
    expect(() => fetchHolding(b.local.home, item)).toThrow('unavailable');
    expect((await decide(1)).title).toContain('19 commits and unsaved work');
    expect((await exchange(a.local, peer)).status).toBe('used in place');
    expect(wanted(a.local.home, peer)).toEqual([]);
    put(a.local.home, 'config.json', '{"absorb":{"auto":"fold"}}');
    expect((await exchange(a.local, peer, ['repo:openrappter'])).selected).toEqual([]);
  });

  it.each([1, 2, 3])('scans on join, asks once and honors answer %i on check-in', async choice => {
    const home = a.local.home;
    put(b.local.home, 'agents/rain_agent.py', 'print(1)');
    const joining = joinPack(a.local, target());
    const request = (await joinCards()).find(c => c.title.includes('wants to join'))!;
    await answer(request.id, 1, 'cli');
    await joining;
    const [peer] = peers(home);
    const [card] = await listOpen(home);
    expect(card.ctx).toContain('rain_agent.py');
    expect(locations(home, 'Rain')).toEqual(['agent:rain_agent.py on B']);
    await exchange(a.local, peer);
    expect(await listOpen(home)).toEqual([card]);
    expect(existsSync(join(home, 'agents'))).toBe(false);
    await answer(card.id, choice, 'imessage', home);
    await a.checkIn();
    expect(scanned(home, peer)?.status).toBe(['absorbed', 'used in place', 'not now'][choice - 1]);
    expect(existsSync(join(home, 'agents/rain_agent.py'))).toBe(choice === 1);
    await a.checkIn();
    expect(await listOpen(home)).toHaveLength(0);
    put(b.local.home, 'agents/sun.py', 'print(2)');
    await a.checkIn();
    expect(await listOpen(home)).toHaveLength(1);
  });

  it('checks bytes before installing, hot loads, and restores exact lock and paths', async () => {
    const home = a.local.home;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    const registry = new AgentRegistry(home);
    expect(await registry.getAgent('Rain')).toBeUndefined();
    const lock = 'skills/openrappter-skills.lock';
    const original = '{ "skills": [] }\n';
    put(home, lock, original);
    put(home, 'config.json', '{"absorb":{"auto":"off"}}');
    put(b.local.home, 'agents/rain_agent.js', `export function createAgent(Base) {
      return class extends Base { constructor() { super('Rain', {}); } };
    }`);
    put(b.local.home, 'skills/demo/SKILL.md', '# Demo');
    put(b.local.home, 'skills/demo/scripts/run.sh', 'echo test');
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    expect(await fold(a.local, peer)).toEqual([]);
    expect(await listOpen(home)).toHaveLength(0);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    await exchange(a.local, peer);
    wanted(home, peer);
    await expect(receive(home, peer, { id: log(home)[0].id, payloads: [{ bytes: 'YQ==' }] })).rejects.toThrow('hash');
    expect(existsSync(join(home, 'agents'))).toBe(false);
    expect(scanned(home, peer)?.status).toBe('fold failed');
    await exchange(a.local, peer, []);
    const [j] = await fold(a.local, peer);
    expect((await registry.getAgent('Rain'))?.name).toBe('Rain');
    expect(j.files).toHaveLength(3);
    expect(readFileSync(join(home, lock), 'utf8')).toContain('demo');
    undo(home, j.id);
    expect(await registry.getAgent('Rain')).toBeUndefined();
    expect(readFileSync(join(home, lock), 'utf8')).toBe(original);
    expect(existsSync(join(home, 'skills/demo'))).toBe(false);
    expect(existsSync(join(home, 'agents'))).toBe(false);
    await a.checkIn();
    expect(existsSync(join(home, 'agents'))).toBe(false);
  });

  it('limits a CLI fold to the requested items, across batches under one checkpoint', async () => {
    const home = a.local.home;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.spyOn(bonjour, 'find').mockImplementation(fake.find);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port } }));
    const cli = new Command();
    registerAbsorbCommand(cli);
    const run = (...args: string[]) => cli.parseAsync(['absorb', ...args], { from: 'user' });
    await run('auto', 'off');
    const only = Array.from({ length: 9 }, (_, n) => `agent:a${n}.py`);
    for (const id of [...only, 'agent:leave.py']) put(b.local.home, `agents/${id.slice(6)}`, `print('${id}')`);
    await pair(a.local, target(), await show());
    await run('auto', 'ask');
    await run('fold', 'B', '--only', ...only);
    const [card] = await listOpen(home);
    expect(card.ctx).not.toContain('leave.py');
    expect(existsSync(join(home, 'agents'))).toBe(false);
    await answer(card.id, 1, 'cli', home);
    await run('fold', 'B', '--only', ...only);
    expect(log(home)).toHaveLength(1);
    expect(log(home)[0].files).toHaveLength(9);
    expect(existsSync(join(home, 'agents/leave.py'))).toBe(false);
    await run('where', 'leave');
    expect(output).toHaveBeenCalledWith('agent:leave.py on B');
    await run('restore');
    expect(existsSync(join(home, 'agents'))).toBe(false);
  });

  it('keeps differing code beside only on an explicit fold', async () => {
    const home = a.local.home;
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    put(home, 'agents/a.py', 'mine');
    put(b.local.home, 'agents/a.py', 'theirs');
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    expect(scanned(home, peer)?.details).toContain('agent:a.py: 2 versions, both available');
    expect(log(home)).toHaveLength(0);
    await exchange(a.local, peer, ['agent:a.py']);
    await fold(a.local, peer);
    expect(readFileSync(join(home, 'agents/a.py'), 'utf8')).toBe('mine');
    const spec = `a.py@${hash('theirs').slice(0, 12)}`;
    expect(activeVersion(home, 'agent', 'a.py')).toBe('a.py');
    useVersion(home, spec);
    expect(readFileSync(join(home, 'agents', activeVersion(home, 'agent', 'a.py')), 'utf8')).toBe('theirs');
    const remote = holdings(b.local.home);
    const state = join(home, 'absorb', `${peer.id}.json`);
    const saved = statSync(state).mtimeMs;
    for (let n = 0; n < 100; n++) {
      await scan(home, peer, remote, []);
      expect(await fold(a.local, peer)).toEqual([]);
    }
    expect(log(home)).toHaveLength(1);
    expect(statSync(state).mtimeMs).toBe(saved);
    expect(holdings(home).items.filter(i => i.name === 'a.py')).toHaveLength(2);
    undo(home);
    expect(activeVersion(home, 'agent', 'a.py')).toBe('a.py');
  });

  it('resolves selected JS and skill versions without rewriting either original', async () => {
    const home = a.local.home;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    for (const local of [a.local, b.local]) {
      put(local.home, 'agents/test_agent.js', `export function createAgent(Base) {
        return class extends Base { constructor() { super('${local.name}', {}); } };
      }`);
      put(local.home, 'skills/demo/SKILL.md', `---\nprompts:\n  - ${local.name}\n---\n`);
    }
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    await exchange(a.local, peer, []);
    await fold(a.local, peer);
    expect(await new AgentRegistry(home).getAgent('B')).toBeUndefined();
    for (const i of holdings(b.local.home).items.filter(i => i.kind !== 'organ')) {
      useVersion(home, `${i.name}@${i.sha256.slice(0, 12)}`);
    }
    expect((await new AgentRegistry(home).getAgent('B'))?.name).toBe('B');
    expect((await new SkillsRegistry(join(home, 'skills')).loadSkill('demo'))?.prompts).toEqual(['B']);
    expect(readFileSync(join(home, 'skills/demo/SKILL.md'), 'utf8')).toContain('- A');
    expect(readFileSync(join(home, 'agents/test_agent.js'), 'utf8')).toContain("super('A'");
  });

  it('carries the first pin across A-B-C, filters return offers and remembers a hash across routes', async () => {
    const c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    try {
      const home = a.local.home;
      put(b.local.home, 'config.json', '{"absorb":{"auto":"fold"}}');
      put(c.local.home, 'agents/rain.py', 'rain');
      put(c.local.home, 'agents/rain2.py', 'rain');
      expect(holdings(c.local.home).items[0].copies).toBe(2);
      await pair(b.local, { host, port: c.local.port }, await show(c));
      display.destroy();
      expect(holdings(b.local.home, c.local.id).items.some(i => i.name === 'rain.py')).toBe(false);
      await pair(a.local, target(), await show());
      const [peer] = peers(home);
      expect(peers(home)).toHaveLength(1);
      const [card] = await listOpen(home);
      expect(card.ctx).toContain('from C via B');
      await answer(card.id, 1, 'cli', home);
      await exchange(a.local, peer);
      await fold(a.local, peer);
      const provenance = { origin: { id: c.local.id, name: 'C' }, via: { id: b.local.id, name: 'B' } };
      expect(log(home)[0].items[0]).toMatchObject(provenance);
      expect(holdings(home).items[0]).toMatchObject(provenance);
      vi.stubEnv('OPENRAPPTER_HOME', home);
      expect((await packStatus()).peers[0].absorb).toContain('from C via B');
      expect(readFileSync(join(home, 'agents/rain.py'), 'utf8')).toBe('rain');
      put(b.local.home, 'agents/sun.py', 'sun');
      await exchange(a.local, peer);
      await answer((await listOpen(home))[0].id, 3, 'cli', home);
      await exchange(a.local, peer);
      put(c.local.home, 'agents/other.py', 'sun');
      display.destroy();
      await pair(a.local, { host, port: c.local.port }, await show(c));
      expect(await listOpen(home)).toHaveLength(0);
    } finally { await c.stop(); }
  });

  it('scans clones, folds verified branches and explicit work beside, then restores only those refs', async () => {
    const home = a.local.home;
    const left = join(root, 'left');
    const right = join(root, 'right');
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', dir, ...args],
      { encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
    const advance = (dir: string, text: string, parent?: string) => {
      put(dir, 'file', text);
      git(dir, 'add', 'file');
      const id = git(dir, 'commit-tree', git(dir, 'write-tree'), '-m', text, ...parent ? ['-p', parent] : []);
      git(dir, 'update-ref', 'refs/heads/main', id);
      return id;
    };
    git(root, 'init', '-q', '-b', 'main', left);
    git(left, 'config', 'user.name', 'Test');
    git(left, 'config', 'user.email', 'test@example.invalid');
    const base = advance(left, 'base');
    git(root, 'clone', '-q', left, right);
    git(right, 'config', 'user.name', 'Test');
    git(right, 'config', 'user.email', 'test@example.invalid');
    git(left, 'remote', 'add', 'origin', 'git@example.org:pack/demo.git');
    git(right, 'remote', 'set-url', 'origin', 'https://user:private-value@example.org/pack/demo.git?token=private-value');
    advance(left, 'left', base);
    const tip = advance(right, 'right', base);
    git(right, 'branch', 'new/idea');
    git(left, 'update-ref', 'refs/absorbed/old/demo', base);
    put(right, 'file', 'staged');
    git(right, 'add', 'file');
    put(right, 'file', 'unsaved');
    put(right, 'notes', 'loose');
    put(left, 'file', 'local work');
    put(home, 'config.json', '{"absorb":{"auto":"off"}}');
    addRepo(home, left);
    const id = addRepo(b.local.home, right);
    const tree = (dir: string) => [git(dir, 'rev-parse', 'HEAD'), git(dir, 'branch', '-v', '--no-abbrev'),
      readFileSync(join(dir, '.git/index')), readFileSync(join(dir, 'file')), git(dir, 'status', '--porcelain')];
    const before = [tree(left), tree(right)];
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    const s = await exchange(a.local, peer);
    expect(s.details.join()).toContain('ahead 1 [new/idea], behind 1 [], diverged; 1 uncommitted, 1 untracked');
    expect(JSON.stringify(s.remote)).not.toContain('private-value');
    expect(JSON.stringify(s.remote)).not.toContain(root);
    expect([tree(left), tree(right)]).toEqual(before);
    const here = holdings(home).items.find(i => i.repo)!.repo!;
    const item = s.remote.items.find(i => i.repo)!;
    const payload = fetchHolding(b.local.home, item);
    for (const bundle of ['YWJj', Buffer.alloc(cap + 1).toString('base64')]) {
      expect(() => importBundle(home, here, item.repo!, 'B', { ...payload, bundle })).toThrow();
    }
    if (!('bundle' in payload)) throw new Error('Expected bundle');
    const damaged = Buffer.from(payload.bundle, 'base64');
    damaged[damaged.length - 1] ^= 1;
    expect(() => importBundle(home, here, item.repo!, 'B', {
      bundle: damaged.toString('base64'), sha256: hash(damaged),
    })).toThrow();
    expect(git(left, 'for-each-ref', '--format=%(refname)', 'refs/absorbed')).toBe('refs/absorbed/old/demo');
    put(home, 'config.json', JSON.stringify({ absorb: { auto: 'fold', repos: [left] } }));
    await exchange(a.local, peer, []);
    const [j] = await fold(a.local, peer);
    expect(j.refs.map(r => r.ref)).toEqual([`refs/absorbed/B/${id}/main`, `refs/absorbed/B/${id}/new/idea`]);
    expect(git(left, 'rev-parse', j.refs[0].ref)).toBe(tip);
    await exchange(a.local, peer, [key(s.remote.items.find(i => i.repo?.wip)!)]);
    const [wip] = await fold(a.local, peer);
    expect(git(left, 'show', 'refs/absorbed/B/wip:file')).toBe('unsaved');
    expect(git(left, 'show', 'refs/absorbed/B/wip^2:file')).toBe('staged');
    expect(git(left, 'show', 'refs/absorbed/B/wip:notes')).toBe('loose');
    expect([tree(left), tree(right)]).toEqual(before);
    const third = join(root, 'third');
    git(root, 'clone', '-q', left, third);
    git(third, 'remote', 'set-url', 'origin', 'ssh://git@example.org/pack/demo');
    const c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    try {
      put(c.local.home, 'config.json', '{"absorb":{"auto":"fold"}}');
      addRepo(c.local.home, third);
      display.destroy();
      await pair(c.local, { host, port: a.local.port }, await show(a));
      const [hop] = peers(c.local.home);
      expect(git(third, 'rev-parse', `refs/absorbed/B/${id}/main`)).toBe(tip);
      expect(log(c.local.home)[0].items[0]).toMatchObject({ origin: { id: b.local.id }, via: { id: a.local.id } });
      await exchange(c.local, hop, [key(s.remote.items.find(i => i.repo?.wip)!)]);
      await fold(c.local, hop);
      expect(git(third, 'show', 'refs/absorbed/B/wip:file')).toBe('unsaved');
    } finally { await c.stop(); }
    undo(home, wip.id);
    undo(home, j.id);
    expect(git(left, 'for-each-ref', '--format=%(refname)', 'refs/absorbed')).toBe('refs/absorbed/old/demo');
    const ids = [id];
    for (const name of ['second', 'third']) {
      const dir = join(root, `copy-${name}`);
      git(root, 'clone', '-q', right, dir);
      git(dir, 'remote', 'set-url', 'origin', 'git@example.org:pack/demo.git');
      git(dir, 'branch', '-m', name);
      git(dir, 'branch', 'new/idea');
      ids.push(addRepo(b.local.home, dir));
    }
    await exchange(a.local, peer, ['repo:demo']);
    const [copies] = await fold(a.local, peer);
    for (const checkout of ids) {
      expect(git(left, 'rev-parse', `refs/absorbed/B/${checkout}/new/idea`)).toBe(tip);
    }
    await exchange(a.local, peer, ['repo:demo']);
    expect(await fold(a.local, peer)).toEqual([]);
    undo(home, copies.id);
    expect(git(left, 'for-each-ref', '--format=%(refname)', 'refs/absorbed')).toBe('refs/absorbed/old/demo');
  }, 90000); // real git work across three checkouts: 25 to 35 s on a loaded machine

  it('absorbs both ways when only B can call out', async () => {
    for (const { local } of [a, b]) put(local.home, 'config.json', '{"absorb":{"auto":"fold"}}');
    await pair(a.local, target(), await show());
    await b.stop();
    put(a.local.home, 'agents/a.py', 'from a');
    put(b.local.home, 'agents/b.py', 'from b');
    b = (await startLan(b.local.home, { ...settings, name: 'B' }, run, fake, host))!;
    visible.delete(b.local.id);
    await vi.waitFor(() => expect(existsSync(join(b.local.home, 'agents/a.py'))).toBe(true));
    await b.checkIn();
    expect(readFileSync(join(a.local.home, 'agents/b.py'), 'utf8')).toBe('from b');
  });

  it.each([true, false])('joins by card with matching fingerprints (explicit host: %s)', async explicit => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    setCallsign(a.local.home);
    const find = vi.spyOn(bonjour, 'find').mockImplementation(fake.find);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cli = new Command();
    registerLanCommand(cli);
    const args = explicit ? ['join', `${host}:${b.local.port}`] : ['join'];
    const waiting = cli.parseAsync(args, { from: 'user' });
    const cards = await joinCards();
    const request = cards.find(c => c.title === 'A new machine wants to join the pack as RAPPTER-2')!;
    const notice = cards.find(c => c.title.startsWith('Joining B'))!;
    for (const { local: { id } } of [a, b]) {
      const print = `${id.slice(0, 4)}-${id.slice(4, 8)}`;
      expect(request.ctx).toContain(print);
      expect(notice.title).toContain(print);
    }
    expect(request.opts.map(o => o.label)).toEqual(['Allow', 'Not now']);
    expect(peers(b.local.home)).toEqual([]);
    await answer(request.id, 1, 'imessage');
    await waiting;
    const [member] = peers(a.local.home);
    const [joiner] = peers(b.local.home);
    expect(member.token_we_use).toBe(joiner.token_for_them_to_use);
    expect(joiner.token_we_use).toBe(member.token_for_them_to_use);
    expect(JSON.stringify([log.mock.calls, cards])).not.toContain(member.token_we_use);
    expect(JSON.stringify([log.mock.calls, cards])).not.toContain(joiner.token_we_use);
    await cli.parseAsync(args, { from: 'user' });
    expect(peers(a.local.home)).toEqual([member]);
    expect(await listOpen()).toEqual([]);
    if (explicit) expect(find).not.toHaveBeenCalled();
  }, 30_000);

  it('checks the Hatch pin before asking the member, then still requires the member card', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    const joinPinned = (pin: string) => {
      const cli = new Command();
      registerLanCommand(cli);
      return cli.parseAsync(['join', `${host}:${b.local.port}`, `--pin=${pin}`], { from: 'user' });
    };
    await expect(joinPinned(a.local.id)).rejects.toThrow('Peer identity mismatch');
    expect(await listOpen()).toEqual([]);
    const waiting = joinPinned(b.local.id);
    const request = (await joinCards()).find(c => c.opts.length === 2)!;
    expect(peers(b.local.home)).toEqual([]);
    await answer(request.id, 2, 'cli');
    await expect(waiting).rejects.toThrow('declined');
    expect(peers(a.local.home)).toEqual([]);
  }, 30_000);

  it('assigns an automatic joiner above the member and its paired peers', async () => {
    const c = await localPeer(join(root, 'c'), { ...settings, name: 'RAPPTER-7', port: 18791 });
    await pair(c, target(), await show());
    const waiting = joinPack(a.local, target());
    const request = (await joinCards()).find(c => c.opts.length === 2)!;
    await answer(request.id, 1, 'cli');
    expect(await waiting).toContain('RAPPTER-8');
    expect(config(a.local.home).callsign).toBe('RAPPTER-8');
    expect(peers(b.local.home).find(p => p.id === a.local.id)?.name).toBe('RAPPTER-8');
    // No local notifier: the joiner's approval cards now go to the phone through the member it joined.
    expect(config(a.local.home).data.needs).toMatchObject({ relay: 'B', relayId: b.local.id });
  }, 30_000);

  it.each(['declined', 'expired'])('does not pair when the request is %s', async status => {
    const waiting = joinPack(a.local, target());
    const request = (await joinCards()).find(c => c.opts.length === 2)!;
    if (status === 'declined') await answer(request.id, 2, 'cli');
    else vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601_000);
    await expect(waiting).rejects.toThrow(status);
    expect(peers(a.local.home)).toEqual([]);
    expect(peers(b.local.home)).toEqual([]);
    expect(await listOpen()).toEqual([]);
  }, 30_000);

  it('checks TLS identity and limits join cards to one open and three per source per hour', async () => {
    const { id, name, port } = a.local;
    const send = (pin = id) => call(a.local, target(), 'peer.join', { id: pin, name, port, token: freshToken() });
    await expect(send(b.local.id)).rejects.toThrow('403');
    for (let i = 0; i < 3; i++) {
      const pending = send();
      const [request] = await joinCards(1);
      expect((await send()).result).toEqual({ status: 'busy' });
      await answer(request.id, 2, 'cli');
      expect((await pending).result).toEqual({ status: 'declined' });
    }
    expect((await send()).result).toEqual({ status: 'busy' });
    expect(await listOpen()).toEqual([]);
  }, 30_000);

  it('lan pair-code --notify uses the local invitation without printing the code', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', b.local.home);
    await saveConfig({ lan: { enabled: true } }, join(b.local.home, 'config.json'));
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const program = new Command();
    registerLanCommand(program);
    const waiting = program.parseAsync(['lan', 'pair-code', '--notify'], { from: 'user' });
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1));
    const [card] = await listOpen();
    expect(card.title).toBe('Pairing code for B');
    expect(card.ctx).toMatch(/^\d{6}$/);
    expect(card.expires! - card.created).toBeCloseTo(300, 0);
    await pair(a.local, target(), card.ctx!);
    await waiting;
    expect(JSON.stringify(output.mock.calls)).not.toContain(card.ctx);
    await vi.waitFor(async () => expect(await get(card.id)).toBeNull());
    await expect(pair(a.local, target(), card.ctx!)).rejects.toThrow('403');
  });

  it('withdraws the phone card when the five-minute invitation expires', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      display = createConnection(socketPath(b.local.home));
      display.write(`${readPairKey(b.local.home)} notify\n`);
      await once(display, 'data');
      const [card] = await listOpen();
      const closed = once(display, 'close');
      vi.advanceTimersByTime(300_000);
      await closed;
      vi.useRealTimers();
      await vi.waitFor(async () => expect(await get(card.id)).toBeNull());
    } finally { vi.useRealTimers(); }
  });

  async function firewalled() {
    await pair(a.local, target(), await show());
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // B's advertised inbound port refuses connections; its client can still reach A.
    await b.stop();
    return peers(a.local.home)[0];
  }

  it('shows both paddocks and visits without forwarding pairing or approval data', async () => {
    await pair(a.local, target(), await show());
    vi.spyOn(bonjour, 'find').mockImplementation(fake.find);
    await visit(b, 'add', 'Attach drive');
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    const [peer] = peers(a.local.home);
    const pending = addVisit(`Check ${peer.token_we_use}`, { machine: 'B' });
    const card = await create('Private', ['Secret option'], { ctx: 'Secret context' });
    const snapshot = await packStatus();
    expect(snapshot).toMatchObject({
      local: { name: 'A', os: process.platform, version: VERSION, lan: true },
      peers: [{ name: 'B', status: 'inbound', os: process.platform, version: VERSION,
        fingerprint: expect.stringMatching(/^.{4}-.{4}$/), lastSeen: expect.any(Number) }],
      openCards: 1, unavailable: [],
    });
    expect(snapshot.visits).toContainEqual({ machine: 'B', what: 'Attach drive', waiting: false });
    expect(snapshot.visits).toContainEqual({ machine: 'B', what: 'Check [redacted]', waiting: true });
    const text = JSON.stringify(snapshot);
    for (const secret of [peer.token_we_use, peer.token_for_them_to_use, peer.id, a.local.id,
      'PRIVATE KEY', readPairKey(a.local.home), pending.link!.ticket, card.id, 'Secret option', 'Secret context']) {
      expect(text).not.toContain(secret);
    }
  });

  it('prints the same pack as JSON and phone lines, distinguishing pull-only and offline', async () => {
    const peer = await firewalled();
    outbox(a.local.home, peer, true);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cli = new Command();
    registerPackCommand(cli);
    await cli.parseAsync(['pack'], { from: 'user' });
    const output = log.mock.calls.flat().join('\n');
    for (const label of ['Paddocks', 'Gates', 'B: Pull-only', 'Ranger visits', 'Radio', 'Hatchery', '--join', '-Join']) {
      expect(output).toContain(label);
    }
    expect(output.split('Hatchery')[0].split('\n').every(line => line.length <= 40)).toBe(true);
    log.mockClear();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 90_000);
    await cli.parseAsync(['pack', '--json'], { from: 'user' });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      peers: [{ name: 'B', status: 'offline', lastSeen: expect.any(Number) }], unavailable: ['B'],
    });
  });

  async function visit(server: typeof a, ...args: string[]) {
    vi.stubEnv('OPENRAPPTER_HOME', server.local.home);
    setCallsign(server.local.home, server.local.name);
    const cli = new Command();
    registerVisitCommand(cli);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await cli.parseAsync(['visit', ...args], { from: 'user' });
    const output = log.mock.calls.flat().join('\n');
    log.mockRestore();
    return output;
  }

  it('delivers visits directly, lists the pack once and includes arrivals on the presence card', async () => {
    await pair(a.local, target(), await show());
    await visit(a, 'add', 'Plug in cable');
    await visit(a, 'add', 'Click Allow', '--machine', 'b', '--why', 'Firewall');
    expect(await visit(b, 'list')).toMatch(/Click Allow[\s\S]*from A/);
    const [received] = listVisits();
    expect(received).toMatchObject({ machine: 'B', from: 'A', why: 'Firewall' });
    const stop = watchPresence({ idle: () => 0 });
    await stop.tick();
    stop();
    expect((await listOpen())[0].ctx).toContain('Click Allow');
    const pack = await visit(a, 'list', '--all');
    expect(pack).toContain('Plug in cable');
    expect(pack.match(/Click Allow/g)).toHaveLength(1);
    await visit(b, 'done', received.id);
    expect(await visit(a, 'list')).not.toContain('Click Allow');
    expect(listVisits()).toHaveLength(1);
    expect(run).not.toHaveBeenCalled();
  });

  it('retries a visit on pull and returns completion even when only one side can call out', async () => {
    await firewalled();
    await visit(a, 'add', 'Reboot', '--machine', 'B');
    expect(await visit(a, 'list')).toContain('waiting to reach B');
    expect(await visit(a, 'list', '--all')).toContain('B: not reachable now');
    b = (await startLan(b.local.home, { ...settings, name: 'B' }, run, fake, host))!;
    await vi.waitFor(() => expect(listVisits()[0].link?.pending).toBeUndefined());
    expect(await visit(a, 'list')).not.toContain('waiting');
    expect(await visit(b, 'list')).toContain('Reboot');
    await visit(b, 'done', listVisits()[0].id);
    expect(await visit(a, 'list')).toContain('Nothing needs hands');
    await visit(b, 'add', 'Connect drive', '--machine', 'A');
    await visit(a, 'list');
    await visit(a, 'done', listVisits()[0].id);
    await b.checkIn();
    expect(await visit(b, 'list')).toContain('Nothing needs hands');
  });

  it('refuses misdirected, forged and oversized visits and cannot close unrelated work', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const send = (params: object) => call(a.local, peer, 'peer.visits', params, peer.token_we_use);
    await visit(b, 'add', 'Local only', '--machine', 'Unknown');
    const ticket = newClaim().id;
    const add = { op: 'add', machine: 'B', what: 'Click', ticket };
    for (const invalid of [{ machine: 'C' }, { from: 'C' }, { what: 'a'.repeat(1025) }, { why: '\x1b[2J' }]) {
      await expect(send({ ...add, ...invalid })).rejects.toThrow('403');
    }
    await expect(send({ op: 'done', ticket })).rejects.toThrow('403');
    await send(add);
    const c = await localPeer(join(root, 'c'), { ...settings, port: 18791, name: 'C' });
    await pair(c, target(), await show());
    const [other] = peers(c.home);
    await expect(call(c, other, 'peer.visits', { op: 'done', ticket }, other.token_we_use)).rejects.toThrow('403');
    await send(add);
    expect(listVisits()).toHaveLength(2);
    await send({ op: 'done', ticket });
    await send(add);
    expect(listVisits().map(v => v.what)).toEqual(['Local only']);
  });

  async function relayHomes() {
    await pair(a.local, target(), await show());
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', undefined);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    await saveConfig({ needs: { notify: '/usr/bin/true' } }, join(b.local.home, 'config.json'));
    const cli = new Command();
    registerNeedsCommand(cli);
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const relay = (...args: string[]) => cli.parseAsync(['needs', 'relay', ...args], { from: 'user' });
    await relay('B');
    return { relay, log };
  }

  it('mirrors once over pinned LAN: deadline kept, labels only on the mirror, the original action on the answer', async () => {
    const { relay, log } = await relayHomes();
    await relay();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('B (online'));
    const original = await create('Private?', ['No', { label: 'Yes', action: 'allow', rec: true }], { ctx: 'detail', ttl: 90 });
    await Promise.all([a.checkIn(), b.checkIn()]);
    await a.checkIn();
    const copies = await listOpen(b.local.home);
    expect(copies).toMatchObject([{
      title: 'A: Private?', source: 'relay:A', ctx: original.ctx, expires: original.expires,
      opts: [{ label: 'No' }, { label: 'Yes', rec: true }],
    }]);
    expect(JSON.stringify(copies[0].opts)).not.toContain('allow');
    expect(copies[0].id).not.toBe(original.id);
    await answer(copies[0].id, 2, 'imessage', b.local.home);
    await a.checkIn();
    expect(await readAnswer(original.id)).toMatchObject({ choice: 2, action: 'allow', by: 'imessage via B' });
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('Private?'));
    await relay('off');
    await create('Local only', ['OK']);
    await a.checkIn();
    expect(await listOpen(b.local.home)).toEqual([]);
  });

  it('retires a superseded device code on the phone as well as the installer', async () => {
    await relayHomes();
    const login = async (code: string) => {
      const cli = new Command();
      registerLoginCommand(cli);
      await cli.parseAsync(['login', '--remote', '--brainstem-code', code], { from: 'user' });
      await a.checkIn();
    };
    await login('OLD1-1234');
    const [first] = await listOpen();
    const [copy] = await listOpen(b.local.home);
    expect(copy.ctx).toContain('OLD1-1234');
    await login('NEXT-5678');
    expect(await get(first.id)).toMatchObject({ closedReason: 'superseded' });
    await expect(answer(first.id, 1, 'phone')).rejects.toThrow('closed');
    expect(await get(copy.id, b.local.home)).toBeNull();
    expect(await listOpen(b.local.home)).toMatchObject([{
      title: expect.stringContaining('New code (the last one expired)'), ctx: expect.stringContaining('NEXT-5678'),
    }]);
  });

  it('forwards new file cards and phone answers on change without waiting for the next pull', async () => {
    await relayHomes();
    const original: Card = {
      v: 1, id: 'external', title: 'External', opts: [{ label: 'OK' }], created: Date.now() / 1000,
    };
    writeFileSync(join(await needsDir(), 'external.json'), JSON.stringify(original));
    a.cardsChanged([original]);
    await vi.waitFor(async () => expect(await listOpen(b.local.home)).toHaveLength(1));
    const [copy] = await listOpen(b.local.home);
    await answer(copy.id, 1, 'sms', b.local.home);
    b.cardsChanged([]);
    await vi.waitFor(async () => expect(await readAnswer(original.id)).toMatchObject({ by: 'sms via B' }));
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', '/usr/bin/true');
    await create('Local', ['OK']);
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', undefined);
    await a.checkIn();
    expect(await listOpen(b.local.home)).toEqual([]);
  });

  it('pulls cards through a firewall and closes withdrawals in either direction', async () => {
    await relayHomes();
    await b.stop();
    const first = await create('Answer', ['Yes']);
    const second = await create('Withdraw here', ['Yes']);
    const third = await create('Withdraw there', ['Yes']);
    const home = b.local.home;
    await a.checkIn();
    expect(await listOpen(home)).toEqual([]);
    b = (await startLan(home, { ...settings, name: 'B' }, run, fake, host))!;
    await vi.waitFor(async () => expect(await listOpen(home)).toHaveLength(3));
    const copies = await listOpen(home);
    await answer(copies.find(c => c.title === 'A: Answer')!.id, 1, 'phone', home);
    await withdraw(second.id);
    await withdraw(copies.find(c => c.title === 'A: Withdraw there')!.id, home);
    await b.checkIn();
    expect(await readAnswer(first.id)).toMatchObject({ by: 'phone via B' });
    expect(await get(third.id)).toBeNull();
    expect(await listOpen(home)).toEqual([]);
  });

  it('rejects unknown, wrong-peer, replayed, disabled and expired relay replies', async () => {
    const { relay } = await relayHomes();
    const c = await localPeer(join(root, 'c'), { ...settings, port: 18791, name: 'C' });
    await pair(c, { host, port: a.local.port }, await show(a));
    const [origin] = peers(b.local.home);
    const pull = async () => {
      const { result } = await call(b.local, origin, 'peer.pull', { cards: true }, origin.token_we_use);
      const cards = offerCard.array().parse((result as { cards: unknown }).cards);
      return cards.find(o => o.card)!.ticket;
    };
    const post = (ticket: string, from = b.local) => {
      const [target] = peers(from.home);
      return call(from, target, 'peer.cardResult', { ticket, reply: { choice: 1, by: 'phone' } }, target.token_we_use);
    };
    const card = await create('Private', ['OK']);
    const ticket = await pull();
    await expect(post(crypto.randomUUID())).rejects.toThrow('403');
    await expect(post(ticket, c)).rejects.toThrow('403');
    expect(await readAnswer(card.id)).toBeNull();
    await post(ticket);
    await expect(post(ticket)).rejects.toThrow('403');
    const expired = await create('Short', ['OK'], { ttl: 5 });
    const late = await pull();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    await expect(post(late)).rejects.toThrow('403');
    expect(await readAnswer(expired.id)).toBeNull();
    await create('Revoked', ['OK']);
    const active = await pull();
    await relay('off');
    await expect(post(active)).rejects.toThrow('403');
  });

  it('pulls on startup, asks on B and returns the first result once across repeated pulls', async () => {
    const peer = await firewalled();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const waiting = remoteTask('B', 'private task');
    await vi.waitFor(() => expect(outbox(a.local.home, peer)).toHaveLength(1));
    const [item] = outbox(a.local.home, peer);
    expect(item.expires - item.created).toBe(3600_000);
    expect(statSync(join(a.local.home, 'lan', 'outbox', peer.id, `${item.id}.queued`)).mode & 0o777).toBe(0o600);
    b = (await startLan(b.local.home, { ...settings, name: 'B' }, run, fake, host))!;
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1));
    expect(run).not.toHaveBeenCalled();
    await b.checkIn();
    expect((await decide(1)).ctx).toBe('private task');
    await expect(waiting).resolves.toBe('Answer: private task');
    const [sender] = peers(b.local.home);
    await call(b.local, sender, 'peer.result', { id: item.id, answer: 'replacement' }, sender.token_we_use);
    expect(await waitForResult(a.local.home, peer, item)).toBe('Answer: private task');
    await b.checkIn();
    expect(run).toHaveBeenCalledTimes(1);
    await listPeers(bonjour);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('B  paired  pull-only'));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("B can't take incoming connections"));
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('private task'));
  });

  it('distinguishes a denial from an unanswered card and never runs either task', async () => {
    const peer = await firewalled();
    await remoteTask('B', 'deny', { wait: false });
    const [first] = outbox(a.local.home, peer);
    b = (await startLan(b.local.home, { ...settings, name: 'B' }, run, fake, host))!;
    await decide(2);
    expect(await waitForResult(a.local.home, peer, first)).toContain('declined');
    const waiting = remoteTask('B', 'no answer');
    await vi.waitFor(() => expect(outbox(a.local.home, peer)).toHaveLength(1));
    const checking = b.checkIn();
    await vi.waitFor(async () => expect(await listOpen()).toHaveLength(1));
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    await checking;
    expect(await waiting).toContain('expired');
    expect(run).not.toHaveBeenCalled();
  });

  it('binds pull and result to the authenticated peer, not a supplied ID', async () => {
    await firewalled();
    const id = await remoteTask('B', 'only B', { wait: false });
    const c = await localPeer(join(root, 'c'), { ...settings, port: 18791, name: 'C' });
    await pair(c, { host, port: a.local.port }, await show(a));
    const [sender] = peers(c.home);
    const [reverse] = peers(b.local.home);
    await expect(call(c, sender, 'peer.pull', {}, reverse.token_we_use)).rejects.toThrow('403');
    expect((await call(c, sender, 'peer.pull', { peer: b.local.id }, sender.token_we_use)).result).toEqual([]);
    expect((await call(b.local, reverse, 'peer.pull', {}, reverse.token_we_use)).result).toMatchObject([{ id }]);
    await expect(call(c, sender, 'peer.result', { id, answer: 'fake' }, sender.token_we_use)).rejects.toThrow('403');
  });

  it('lists and drops queued IDs without logging text, and expires uncollected work', async () => {
    const peer = await firewalled();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const id = await remoteTask('B', 'private', { wait: false });
    const cli = new Command();
    registerLanCommand(cli);
    await cli.parseAsync(['lan', 'outbox'], { from: 'user' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(id));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('private'));
    await cli.parseAsync(['lan', 'outbox', 'drop', id], { from: 'user' });
    expect(outbox(a.local.home, peer)).toEqual([]);
    const waiting = remoteTask('B', 'expire', { ttl: 10 });
    await vi.waitFor(() => expect(outbox(a.local.home, peer)).toHaveLength(1));
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000);
    await expect(waiting).rejects.toThrow('expired');
    const [sender] = peers(b.local.home);
    expect((await call(b.local, sender, 'peer.pull', {}, sender.token_we_use)).result).toEqual([]);
  });

  it('does not re-run a delivered direct task or queue authentication failures', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const claim = newClaim(5);
    const first = task(a.local, peer, 'direct', claim);
    await decide(1);
    expect(await first).toBe('Answer: direct');
    // The direct reply was lost. The fallback window starts after the timeout.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
    const item = newTicket(claim);
    enqueue(a.local.home, peer, item, 'direct');
    await b.checkIn();
    expect(await waitForResult(a.local.home, peer, item)).toBe('Answer: direct');
    expect(run).toHaveBeenCalledTimes(1);
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    updatePeer(b.local.home, a.local.id);
    await expect(remoteTask('B', 'bad auth', { wait: false })).rejects.toThrow('403');
    expect(outbox(a.local.home, peer)).toEqual([]);
  });

  it('pairs once, stores reciprocal private tokens and revokes immediately', async () => {
    const logs = (['log', 'warn', 'error', 'info', 'debug'] as const).map(key =>
      vi.spyOn(console, key).mockImplementation(() => {}));
    const code = await show();
    await expect(pair(a.local, target(), code)).resolves.toBe('B');
    await expect(pair(a.local, target(), code)).rejects.toThrow('403');
    const [remote] = peers(a.local.home);
    const [reverse] = peers(b.local.home);
    expect(remote.token_we_use).toBe(reverse.token_for_them_to_use);
    expect(remote.token_for_them_to_use).toBe(reverse.token_we_use);
    expect(remote.token_we_use).not.toBe(remote.token_for_them_to_use);
    for (const local of [a.local, b.local]) {
      expect(statSync(join(local.home, 'peers.json')).mode & 0o777).toBe(0o600);
      expect(readFileSync(join(local.home, 'peer-id'), 'utf8')).toBe(local.id);
      expect((await localPeer(local.home, settings)).id).toBe(local.id);
    }
    await expect(call(b.local, reverse, 'peer.hello', {}, reverse.token_we_use))
      .resolves.toMatchObject({ result: { name: 'A', version: VERSION, capabilities: ['peer.task'] } });
    for (const method of ['peer.task', 'peer.hello']) {
      await expect(call(a.local, remote, method, {}, freshToken())).rejects.toThrow('403');
    }
    await expect(call(a.local, remote, 'config.get', {}, remote.token_we_use)).rejects.toThrow('403');
    updatePeer(b.local.home, a.local.id);
    await expect(task(a.local, remote, 'no')).rejects.toThrow('403');
    expect(run).not.toHaveBeenCalled();
    const output = JSON.stringify(logs.map(spy => spy.mock.calls));
    expect(output).not.toContain(remote.token_we_use);
    expect(output).not.toContain(remote.token_for_them_to_use);
  });

  it('denies unpaired calls and burns a code after five wrong guesses', async () => {
    await expect(call(a.local, target(), 'peer.task', { task: 'no' })).rejects.toThrow('403');
    const code = await show();
    for (let i = 0; i < 5; i++) await expect(pair(a.local, target(), '000000')).rejects.toThrow('403');
    await expect(pair(a.local, target(), code)).rejects.toThrow('403');
    expect(peers(b.local.home)).toEqual([]);
  });

  it('limits repeated calls from one address, even with a valid token', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    const hello = () => call(a.local, peer, 'peer.hello', {}, peer.token_we_use);
    for (let i = 0; i < 29; i++) await hello();
    await expect(hello()).rejects.toThrow('403');
  });

  it('expires after five minutes even before timer cleanup', async () => {
    const code = await show();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300_000);
    await expect(pair(a.local, target(), code)).rejects.toThrow('403');
  });

  it('cancels when the local display exits', async () => {
    const code = await show();
    display.end();
    await once(display, 'close');
    await expect(pair(a.local, target(), code)).rejects.toThrow('403');
  });

  it('waits for local consent, including nested tools, without borrowing full or session grants', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const denied = task(a.local, peer, 'skip');
    expect((await decide(2)).ctx).toBe('skip');
    await expect(denied).resolves.toContain('declined');
    expect(run).not.toHaveBeenCalled();
    const session = new ApprovalSession();
    session.allowed.add('create');
    run.mockImplementationOnce(async text => {
      const decision = await askFirst('create', 'Create?', text, { session, approvalPolicy: 'full' });
      return `Answer: ${decision} ${peer.token_we_use}`;
    });
    const result = task(a.local, peer, 'test');
    expect((await decide(1)).title).toContain('A');
    expect((await decide(1)).title).toBe('Create?');
    await expect(result).resolves.toBe('Answer: allowed [redacted]');
    expect(run.mock.calls).toEqual([['test']]);
  });

  it('advertises only public data and disappears on shutdown; disabled does not bind', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await fake.find(0)).toEqual([a, b].map(({ local }) => ({
      id: local.id, name: local.name, version: VERSION, host, port: local.port,
    })));
    await listPeers(fake);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('B  discovered  online'));
    await pair(a.local, target(), await show());
    await listPeers(fake);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('B  paired  online'));
    await b.stop();
    await listPeers(fake);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('B  paired  offline'));
    expect(await fake.find(0)).toHaveLength(1);
    expect(await startLan(b.local.home, { ...settings, port: b.local.port, enabled: false }, run, fake, host))
      .toBeUndefined();
    await expect(call(a.local, target(), 'peer.hello', {})).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('renumbers only the auto joiner and refuses duplicate or invalid manual names', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cli = new Command();
    registerLanCommand(cli);
    const sign = (...args: string[]) => cli.parseAsync(['callsign', ...args], { from: 'user' });
    await sign('auto');
    expect(config().data).toMatchObject({ callsign: 'RAPPTER-1', callsignAuto: true });
    await b.stop();
    b = (await startLan(b.local.home, { ...settings, name: 'RAPPTER-1' }, run, fake, host))!;
    await pair(await localPeer(homeDir(), config().lan), target(), await show());
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Renumbered to RAPPTER-2'));
    expect(config().data).toMatchObject({ callsign: 'RAPPTER-2', callsignAuto: true });
    await expect(sign('set', 'rappter-1')).rejects.toThrow('already uses');
    await expect(sign('set', 'bad\nname')).rejects.toThrow();
    await sign('set', 'North Star');
    await sign();
    expect(log).toHaveBeenCalledWith('North Star (manual)');
    expect(addVisit('Click Allow').machine).toBe('North Star');
    await sign('auto');
    expect(thisMachine()).toBe('RAPPTER-2');
  });

  it('keeps a manual name on join and learns both names from one authenticated check-in', async () => {
    const home = a.local.home;
    setCallsign(home, 'B');
    await pair({ ...a.local, name: config(home).lan.name }, target(), await show());
    expect(config(home).callsign).toBe('B');
    const [remote] = peers(home);
    const [reverse] = peers(b.local.home);
    await expect(call(a.local, remote, 'peer.hello', { name: 'Bad\nName' }, remote.token_we_use)).rejects.toThrow('403');
    expect(peers(b.local.home)).toEqual([reverse]);
    await a.stop();
    await b.stop();
    const renamed = setCallsign(home, 'RAPPTER-2');
    const other = setCallsign(b.local.home, 'Studio');
    b = (await startLan(b.local.home, { ...settings, name: other }, run, fake, host))!;
    a = (await startLan(home, { ...settings, name: renamed }, run, fake, host))!;
    await a.checkIn();
    expect(peers(home)).toEqual([{ ...remote, name: 'Studio' }]);
    expect(peers(b.local.home)).toEqual([{ ...reverse, name: 'RAPPTER-2' }]);
    const result = task(a.local, { ...remote, port: b.local.port }, 'hello');
    expect((await decide(2)).title).toBe('Run a task from RAPPTER-2?');
    await expect(result).resolves.toContain('declined');
  });

  it('assigns above the highest paired number and follows live settings through malformed edits', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', b.local.home);
    const path = join(homeDir(), 'config.json');
    const { port, id } = b.local;
    await pair({ ...a.local, name: 'RAPPTER-7' }, target(), await show());
    await b.stop();
    vi.spyOn(fake, 'find').mockResolvedValue([]);
    await a.stop();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stop = await watchLan(homeDir(), fake, host);
    const wait = { timeout: 3000 };
    try {
      await saveConfig({ lan: { ...settings, port } }, path);
      await vi.waitFor(() => expect(visible.get(id)?.name).toBe('RAPPTER-8'), wait);
      expect(config().data).toMatchObject({ callsign: 'RAPPTER-8', callsignAuto: true, lan: { name: 'A' } });
      await expect(call(a.local, target(), 'peer.hello', {})).rejects.toThrow('403');
      writeFileSync(path, '{');
      await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining('LAN'), 'SyntaxError'), wait);
      await expect(call(a.local, target(), 'peer.hello', {})).rejects.toThrow('403');
      await saveConfig({ callsign: 'Renamed', lan: { ...settings, port } }, path);
      await vi.waitFor(() => expect(visible.get(id)?.name).toBe('Renamed'), wait);
      await saveConfig({ lan: { enabled: false } }, path);
      await vi.waitFor(() => expect(visible.has(id)).toBe(false), wait);
      await expect(call(a.local, target(), 'peer.hello', {})).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    } finally { await stop(); }
  }, 15_000);

  it.skipIf(process.env.OPENRAPPTER_REAL_MDNS !== '1')('finds a real Bonjour announcement', async () => {
    const stop = bonjour.advertise(visible.get(a.local.id)!);
    try {
      expect(await bonjour.find(3500)).toContainEqual(expect.objectContaining({ id: a.local.id, name: 'A' }));
    } finally { await stop(); }
  }, 10_000);

  it('shows no pairing code to a local caller without the owner\'s key', async () => {
    {
      const reply = await new Promise<string>((resolve) => {
        const s = createConnection(socketPath(a.local.home));
        let out = '';
        s.setEncoding('utf8').on('data', (c: string) => { out += c; }).on('close', () => resolve(out));
        s.write('not-the-key\n');
      });
      expect(reply).toContain('Not allowed');
      expect(reply).not.toMatch(/\d{6}/);
    }
  });

  it('uses a per-home named pipe on Windows', () => {
    const real = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      const p = socketPath('D:\\data\\one');
      expect(p).toMatch(/^\\\\\.\\pipe\\openrappter-lan-[0-9a-f]{16}$/);
      expect(socketPath('D:\\data\\two')).not.toBe(p);
    } finally {
      Object.defineProperty(process, 'platform', { value: real });
    }
  });
});

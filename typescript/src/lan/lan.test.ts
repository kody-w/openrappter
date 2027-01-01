import { once } from 'node:events';
import { ClientRequest, ServerResponse } from 'node:http';
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { members } from '../update/follow.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import { listPeers, registerLanCommand, remoteTask } from '../cli/lan.js';
import { registerNeedsCommand } from '../cli/needs.js';
import { registerVisitCommand } from '../cli/visit.js';
import { registerPackCommand } from '../cli/pack.js';
import { registerBenchCommand } from '../cli/bench.js';
import { registerLeaseCommand } from '../cli/lease.js';
import { openBenches } from './benches.js';
import { registerAbsorbCommand } from '../cli/absorb.js';
import { AgentRegistry } from '../agents/AgentRegistry.js';
import { loadWorkspaceFiles } from '../agents/workspace.js';
import { SkillsRegistry } from '../skills/registry.js';
import { packStatus } from './pack.js';
import { packChecks } from './pack-health.js';
import { BUILD, buildOf } from '../version.js';
import { findOffers, packFind } from './find.js';
import { saveConfig } from '../env.js';
import { answer, create, get, listOpen, needsDir, readAnswer, withdraw, type Card } from '../needs/index.js';
import { history as decisions, switchAuto } from '../needs/stand-in.js';
import { trusted, vouch, vouchers } from './vouch.js';
import { registerLoginCommand } from '../cli/login.js';
import { ApprovalSession, askFirst, blocked } from '../security/ask-first.js';
import { VERSION } from '../version.js';
import { addVisit, listVisits, thisMachine } from '../visits/index.js';
import { watchPresence } from '../visits/presence.js';
import { call, freshToken, helloDetails, joinPack, joinWindow, pair, peerStatus, task, unreachable } from './client.js';
import { offerCard } from './cards.js';
import { bonjour, type Discovery, type Found } from './discovery.js';
import { config, homeDir, localPeer, peers, remember, setCallsign, turnAway, turnedAway, updatePeer } from './peers.js';
import { complete, directTask, enqueue, interval, lastPull, lastSeenAt, newClaim, newTicket, noteDirect, outbox, savedAnswer, tooLarge, waitForResult } from './outbox.js';
import { readPairKey, socketPath, startLan, watchLan } from './server.js';
import { exchange, fold, locations, receive, scan, scanned, undo, wanted } from './absorb.js';
import { activeVersion, collect, fetchHolding, freshHoldings, hash, holdings, inventory, key, listDigest, localAbilities, quickHoldings, release, serveHoldings, useVersion, verify, type Inventory } from './holdings.js';
import { invalidate, scanStatus } from './inventory-cache.js';
import { log } from './fold.js';
import { addRepo, cap, discoverRepos, importBundle, isBundleOf, permissions } from './repos.js';
import { holds } from './pack-types.js';
import { append, changes, exchangeDeltas, history, merge } from './ledger.js';
import { tend } from './homeostasis.js';
import { isAway, realDeps } from '../update/index.js';
import * as presence from '../visits/index.js';
import { DreamAgent } from '../agents/DreamAgent.js';
import { acceptChannel, channels, watchChannels } from './channels.js';
import { carrierState, reserve, statePath, wideRoute } from './carrier-state.js';
import { day, vitals } from './rest-store.js';
import { bestMember } from './abilities.js';
import { inspectEnvelope, seal, unseal } from './envelope.js';
import { queueWide } from './carriers.js';
import { visitOffers } from './visits.js';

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

// A notifier that starts and does nothing. It is run directly with the card id as its one argument, never through a
// shell. Windows has no /usr/bin/true; where.exe looks the id up as a file name, finds none and exits.
const quietNotifier = process.platform === 'win32'
  ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe') : '/usr/bin/true';

// Windows keeps no owner-only permission bits, so the 0o600 checks apply elsewhere.
const posixModes = process.platform !== 'win32';

/**
 * A link for the "never follow links" tests. Windows needs a privilege for symbolic links; a directory junction needs
 * none, is the link a Windows user really has, and is reported as a link the same way. A file link without the
 * privilege cannot be made at all, so that one step is left out there (false) and the rest of the test still runs.
 */
function link(target: string, path: string) {
  try {
    symlinkSync(target, path);
    return true;
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) return false;
    symlinkSync(target, path, 'junction');
    return true;
  }
}

describe('LAN peers', () => {
  let root: string;
  let a: NonNullable<Awaited<ReturnType<typeof startLan>>>;
  let b: typeof a;
  let display: Socket;
  const target = () => ({ host, port: b.local.port });

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'lan-'));
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(root, 'needs'));
    vi.stubEnv('OPENRAPPTER_STAND_IN', 'off'); // These cover the owner's own answers.
    // A member also checks in by itself: every 30 seconds, and once as it starts. These tests drive check-ins by hand. On
    // a slow machine one of its own can land in the middle, add a request or replace what is about to be folded. So here
    // the timer never comes round, and a test begins when both have finished starting.
    const every = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((work: () => void, ms?: number, ...rest: []) =>
      every(work, ms === interval ? 2 ** 31 - 1 : ms, ...rest)) as typeof setInterval);
    a = (await startLan(join(root, 'a'), settings, run, fake, host))!;
    b = (await startLan(join(root, 'b'), { ...settings, name: 'B' }, run, fake, host))!;
    await Promise.all([a.checkIn(), b.checkIn()]);
  });
  afterEach(async () => {
    display?.destroy();
    await Promise.all([a?.stop(), b?.stop()]);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    // Windows can hold a deleted file for some seconds, and work that was under way can still write one. rmSync looks into a folder
    // only once and its own retries do not see what came later, so all of it is tried again.
    await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000 });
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

  it('declares before work, compares local names and shares only bench metadata through paired gateways', async () => {
    const home = a.local.home;
    const left = join(root, 'left');
    const right = join(root, 'right');
    const git = (...args: string[]) => execFileSync('git', ['-C', left, ...args],
      { encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
    mkdirSync(left);
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    put(left, 'shared.txt', 'base');
    git('add', 'shared.txt');
    const base = git('commit-tree', git('write-tree'), '-m', 'base');
    git('update-ref', 'refs/heads/main', base);
    git('worktree', 'add', '-q', '-b', 'view', right);
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    async function cli(...args: string[]) {
      out.mockClear();
      const program = new Command();
      registerBenchCommand(program);
      registerLeaseCommand(program);
      await program.parseAsync(args, { from: 'user' });
      return out.mock.calls.flat().join('\n');
    }
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    const first = await cli('bench', 'open', '--repo', left, '--who', 'Claude', '--intent', 'build rounds');
    put(left, 'shared.txt', 'local bytes');
    put(right, 'shared.txt', 'other bytes');
    const second = await cli('bench', 'open', '--repo', right, '--who', 'Copilot', '--intent', 'pack view');
    expect(second).toContain('Claude');
    expect(second).toContain('main');
    expect(second).toContain('build rounds');
    expect(second).toContain('Overlap: shared.txt');
    expect(second).not.toMatch(/collision|conflict|differs|error|\x1b/i);
    const id = second.split('\n').at(-1)!;
    expect(openBenches(home).find(b => b.id === id)?.worktree).toBe('right');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30 * 60_000);
    expect(await cli('bench', 'list')).toContain('(quiet)');
    await cli('bench', 'beat', id);
    expect((await cli('bench', 'list')).match(/quiet/g)).toHaveLength(1);
    now.mockRestore();
    await cli('lease', 'take', 'gateway', '--who', 'Private holder', '--for', '2');
    await pair(a.local, target(), await show());
    await a.checkIn();
    vi.stubEnv('OPENRAPPTER_HOME', b.local.home);
    const remote = scanned(b.local.home, peers(b.local.home)[0])!;
    expect(remote.missing).toEqual([]);
    expect(remote.selected).toEqual([]);
    const items = remote.remote.items.filter(i => i.kind === 'bench');
    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toMatch(/shared\.txt|local bytes|other bytes|Private holder|"tip"|"base"/);
    expect(() => fetchHolding(home, items[0])).toThrow('unavailable');
    expect(await cli('bench', 'list')).toBe('');
    expect(await cli('bench', 'list', '--all')).toContain('Copilot on A');
    expect((await packStatus()).benches?.flat()).toContain('pack view');
    vi.stubEnv('OPENRAPPTER_HOME', home);
    git('add', 'shared.txt');
    const next = git('commit-tree', git('write-tree'), '-p', base, '-m', 'private subject');
    git('update-ref', 'refs/heads/main', next);
    const closed = await cli('bench', 'close', id, '--note', 'local note');
    expect(closed).toContain('shared.txt');
    expect(closed).not.toMatch(/private subject|local bytes/);
    expect(git('rev-parse', 'view')).toBe(base);
    expect(readFileSync(join(right, 'shared.txt'), 'utf8')).toBe('other bytes');
    addRepo(home, left);
    await a.checkIn();
    expect(JSON.stringify(scanned(b.local.home, peers(b.local.home)[0])?.remote)).not.toMatch(/local note|Copilot/);
    expect(openBenches(home).map(b => b.id)).toEqual([first]);
    vi.stubEnv('OPENRAPPTER_HOME', b.local.home);
    const peerScan = await cli('bench', 'open', '--repo', right, '--who', 'B helper', '--intent', 'review');
    expect(peerScan).toContain('Claude on A');
    expect(peerScan).toContain('Overlap: shared.txt');
    expect(git('rev-parse', 'view')).toBe(base);
  }, 15000);

  const kernel = '.brainstem/src/rapp_brainstem';
  const agent = 'class RainAgent(BasicAgent):\n    metadata = {"name":"Rain"}\n    def perform(self): return 1\n';

  it('shows distinct declared Brainstem versions, prefers live names and preserves the whole source tree', async () => {
    const { home } = a.local;
    const source = b.local.home;
    const name = 'context_memory_agent.py';
    put(source, `${kernel}/.env`, 'AGENTS_PATH="live"');
    put(source, `${kernel}/live/${name}`, agent);
    put(source, '.brainstem/recovery/agent-collisions-123/old_agent.py', agent);
    put(source, `.brainstem/recovery/active-agents-123/${name}`, agent + '# two');
    put(source, `.brainstem/recovery/active-agents-456/${name}`, agent + '# three');
    put(source, `${kernel}/live/validate_agent.py`, 'print(1)');
    put(source, `${kernel}/live/helper_agent.py`, '"""' + agent + '"""');
    put(source, `${kernel}/live/test_rain_agent.py`, agent + '# test');
    for (const dir of ['venv', 'node_modules', '.git', 'worktrees', 'tests', '.pytest-away']) {
      put(source, `.brainstem/recovery/${dir}/rain_agent.py`, agent + dir);
    }
    const tree = () => readdirSync(join(source, '.brainstem'), { recursive: true, withFileTypes: true })
      .filter(f => f.isFile()).map(f => [f.parentPath, f.name, hash(readFileSync(join(f.parentPath, f.name)))]);
    const before = tree();
    const items = holdings(source).items.filter(i => i.kind === 'brainstem-agent');
    expect(items.map(i => i.name)).toEqual([name, name, name]);
    expect(items[0]).toMatchObject({ copies: 2, sha256: hash(agent) });
    mkdirSync(join(home, kernel, 'agents'), { recursive: true });
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    expect((await listOpen())[0].ctx).toContain(`${name}: 3 versions, all available`);
    expect(locations(home, name)[0]).toContain('callable there');
    const only = [`brainstem-agent:${name}`];
    await exchange(a.local, peer, only);
    const card = await decide(1);
    expect(card.ctx).toContain(`${name}: 3 versions, all available`);
    expect(card.ctx).not.toMatch(/collision|conflict|differs|error/i);
    await a.checkIn();
    const live = join(home, kernel, 'agents');
    expect(readdirSync(live).sort()).toEqual(items.map(i => `${name}@${i.sha256.slice(0, 12)}`).sort());
    useVersion(home, `${name}@${items[1].sha256.slice(0, 12)}`);
    expect(hash(readFileSync(activeVersion(home, 'brainstem-agent', name)))).toBe(items[1].sha256);
    const remote = holdings(source);
    for (let n = 0; n < 100; n++) {
      await scan(home, peer, remote, only);
      expect(await fold(a.local, peer)).toEqual([]);
    }
    expect(log(home)).toHaveLength(1);
    expect(tree()).toEqual(before);
    undo(home);
    expect(readdirSync(live)).toEqual([]);
  });

  it('offers large agents separately and holds them without making them live on a machine without Brainstem', async () => {
    put(a.local.home, 'config.json', '{"absorb":{"auto":"fold"}}');
    const large = agent + '# ' + 'x'.repeat(1_480_000);
    put(b.local.home, `${kernel}/agents/rain_agent.py`, large);
    put(b.local.home, `${kernel}/agents/wind_agent.py`, agent + '# ' + 'x'.repeat(510_000));
    const bigger = agent + '# ' + 'x'.repeat(cap);
    put(b.local.home, `${kernel}/agents/snow_agent.py`, bigger);
    const [peerLarge] = holdings(b.local.home).items.filter(i => i.name === 'snow_agent.py');
    expect(peerLarge).toMatchObject({ large: true, sha256: hash(bigger) });
    expect(() => fetchHolding(b.local.home, peerLarge)).toThrow('unavailable');
    await pair(a.local, target(), await show());
    expect(log(a.local.home)).toHaveLength(0);
    const card = await decide(1);
    expect(card.ctx).toContain('Large: rain_agent.py');
    expect(card.ctx).toContain('Large: snow_agent.py, use there only');
    expect(card.ctx).toContain('absorb/held/');
    await a.checkIn();
    const [j] = log(a.local.home);
    expect(j.files).toHaveLength(1);
    expect(readFileSync(join(a.local.home, j.files[0].path), 'utf8')).toBe(large);
    expect(holdings(a.local.home).items.some(i => i.sha256 === hash(large))).toBe(true);
  });

  it('installs an explicitly selected agent only in the configured local Brainstem directory', async () => {
    const { home } = a.local;
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    put(home, `${kernel}/.env`, 'AGENTS_PATH=custom');
    mkdirSync(join(home, kernel, 'custom'));
    put(b.local.home, `${kernel}/agents/forecast.py`, agent);
    await pair(a.local, target(), await show());
    expect(log(home)).toHaveLength(0);
    const [peer] = peers(home);
    await exchange(a.local, peer, ['brainstem-agent:forecast.py']);
    await fold(a.local, peer);
    expect(readFileSync(join(home, kernel, 'custom/forecast.py'), 'utf8')).toBe(agent);
    undo(home);
    expect(readdirSync(join(home, kernel, 'custom'))).toEqual([]);
  });

  it('calls Brainstem there through an approved peer task without copying Python', async () => {
    put(b.local.home, `${kernel}/agents/rain_agent.py`, agent);
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const chat = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ response: 'Rain tomorrow' }));
    const result = task(a.local, peer, 'brainstem-agent:rain_agent.py Forecast?');
    expect(chat).not.toHaveBeenCalled();
    await decide(1);
    expect(await result).toBe('Rain tomorrow');
    expect(chat).toHaveBeenCalledWith('http://127.0.0.1:7071/chat', expect.objectContaining({
      body: expect.stringContaining('rain_agent.py'),
    }));
    expect(log(a.local.home)).toHaveLength(0);
  });

  it('keeps workspace bytes beside, including later versions and absent originals; only use changes the view', async () => {
    const { home } = a.local;
    put(b.local.home, 'config.json', '{"absorb":{"auto":"off"}}');
    put(home, 'workspace/SOUL.md', 'mine');
    for (const name of ['SOUL', 'USER', 'BOOTSTRAP', 'IDENTITY', 'OTHER']) put(b.local.home, `workspace/${name}.md`, `B ${name}`);
    put(b.local.home, 'agents/one.py', 'print(1)');
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    const card = await decide(1);
    expect(card.ctx).toContain('1 agent\n4 workspace docs');
    await a.checkIn();
    vi.stubEnv('OPENRAPPTER_HOME', home);
    expect(holds((await packStatus()).local.holds)).toContain('1 agent\n5 workspace docs');
    expect(readFileSync(join(home, 'workspace/SOUL.md'), 'utf8')).toBe('mine');
    const beside = join(home, `workspace/SOUL.md@${hash('B SOUL').slice(0, 12)}/SOUL.md`);
    expect(readFileSync(beside, 'utf8')).toBe('B SOUL');
    expect(existsSync(join(home, 'workspace/USER.md'))).toBe(false);
    expect(readdirSync(join(home, 'workspace')).some(f => /OTHER|\.from-/.test(f))).toBe(false);
    put(b.local.home, 'workspace/SOUL.md', 'new');
    await exchange(a.local, peer);
    await decide(1);
    await a.checkIn();
    const read = async () => (await loadWorkspaceFiles(join(home, 'workspace')))[0].content;
    expect(await read()).toBe('mine');
    useVersion(home, `SOUL.md@${hash('new').slice(0, 12)}`);
    expect(await read()).toBe('new');
    expect(readFileSync(beside, 'utf8')).toBe('B SOUL');
    undo(home);
    expect(await read()).toBe('mine');
  });

  it('requires a source-verified one-store card even with auto fold; no contents or onward offer', async () => {
    const { home } = a.local;
    const data = '[{"text":"private phrase"},2]';
    put(home, 'memory.json', '[]');
    put(b.local.home, 'memory.json', data);
    put(b.local.home, 'source/memory.json', data);
    put(b.local.home, 'sessions.json', '[1]');
    put(b.local.home, 'workspace/USER.md', 'visitor');
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    const normal = await decide(1);
    expect(JSON.stringify(normal)).not.toMatch(/memory|sessions|private phrase/);
    await a.checkIn();
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    const s = await exchange(a.local, peer);
    expect(await fold(a.local, peer)).toEqual([]);
    const stores = s.remote.items.filter(i => i.kind === 'memory-store');
    expect(stores).toHaveLength(2);
    expect(stores[0]).toMatchObject({ name: 'memory.json', entries: 2, copies: 2, size: data.length });
    expect(JSON.stringify(s)).not.toContain('private phrase');
    const fetch = (input: object) => call(a.local, peer, 'peer.fetch', input, peer.token_we_use);
    await expect(fetch(stores[0])).rejects.toThrow('403');
    expect(() => fetchHolding(b.local.home, stores[0])).toThrow('card');
    const only = ['memory-store:memory.json'];
    const pending = await exchange(a.local, peer, only);
    await expect(fetch(pending.memory!)).rejects.toThrow('403');
    expect(wanted(home, peer)).toEqual([]);
    const card = await decide(1);
    expect(card.title).toBe("Copy B's memories (2 entries) to this machine?");
    await expect(fetch({ ...stores[1], ticket: pending.memory!.ticket })).rejects.toThrow('403');
    await a.checkIn();
    expect(readFileSync(join(home, 'memory.json'), 'utf8')).toBe('[]');
    expect(readFileSync(join(home, `memory.json@${hash(data).slice(0, 12)}/memory.json`), 'utf8')).toBe(data);
    expect(holdings(home, 'other').items.some(i => i.sha256 === hash(data))).toBe(false);
    expect(existsSync(join(home, 'sessions.json'))).toBe(false);
    await exchange(a.local, peer, only);
    expect(await listOpen()).toHaveLength(0);
  });

  it('waits for the store card on the pull path and never reuses an answer for changed bytes', async () => {
    put(b.local.home, 'sessions.json', '[1]');
    await pair(a.local, target(), await show());
    const { home } = a.local;
    const [peer] = peers(home);
    const only = ['memory-store:sessions.json'];
    const s = await scan(home, peer, holdings(b.local.home), only);
    await b.checkIn();
    await decide(1);
    put(b.local.home, 'sessions.json', '[2]');
    await expect(call(a.local, peer, 'peer.fetch', s.memory!, peer.token_we_use)).rejects.toThrow('403');
    await scan(home, peer, holdings(b.local.home), only);
    await b.checkIn();
    expect(log(home)).toEqual([]);
    await decide(1);
    await b.checkIn();
    await b.checkIn();
    const [j] = log(home);
    expect(readFileSync(join(home, j.files[0].path), 'utf8')).toBe('[2]');
    expect(existsSync(join(home, 'sessions.json'))).toBe(false);
  });

  it('counts oversized stores without publishing nested entries or permitting a transfer', () => {
    const data = JSON.stringify([{ note: 'private, "text"' + 'x'.repeat(cap) }, ['a', 'b']]);
    put(a.local.home, 'sessions.json', data);
    const i = holdings(a.local.home).items.find(i => i.kind === 'memory-store')!;
    expect(i).toMatchObject({ entries: 2, large: true, size: data.length, sha256: hash(data) });
    expect(JSON.stringify(i)).not.toContain('private');
    expect(() => fetchHolding(a.local.home, i)).toThrow('card');
  });

  it('does not follow links into identity, memory or Brainstem files', () => {
    const { home } = a.local;
    put(root, 'outside/SOUL.md', 'private');
    put(root, 'outside/memory.json', '[1]');
    put(root, 'outside/rain_agent.py', agent);
    mkdirSync(join(home, kernel), { recursive: true });
    link(join(root, 'outside'), join(home, 'workspace'));
    link(join(root, 'outside'), join(home, kernel, 'agents'));
    link(join(root, 'outside/memory.json'), join(home, 'memory.json'));
    expect(holdings(home).items.filter(i => i.kind !== 'organ')).toEqual([]);
  });

  function initRepo(dir: string, owner: string) {
    const git = (...args: string[]) => execFileSync('git', args, { env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } });
    git('init', '-q', dir);
    git('-C', dir, 'remote', 'add', 'origin', `https://user:private@example.org/${owner}/weather.git`);
  }

  it('discovers only direct home checkouts, offering identity before adding them', async () => {
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    const { home } = a.local;
    initRepo(join(root, 'weather'), 'team');
    initRepo(join(root, 'nested/ignore'), 'other');
    put(root, 'weather/private.txt', 'not listed');
    link(join(root, 'weather'), join(root, 'link'));
    expect(await discoverRepos(home)).toEqual(['weather (example.org/team/weather)']);
    expect(permissions(home).repos).toEqual([]);
    expect(holdings(home, 'peer').items.some(i => i.repo)).toBe(false);
    const card = await decide(1);
    expect(JSON.stringify(card)).not.toMatch(/private|nested|not listed/);
    await discoverRepos(home);
    expect(permissions(home).repos).toEqual([join(root, 'weather')]);
  });

  it('skips Git while a discovery card is unanswered and rechecks the list after approval', async () => {
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    const { home } = a.local;
    initRepo(join(root, 'weather'), 'team');
    await discoverRepos(home);
    const pending = permissions(home).discovery;
    expect(pending).toBeDefined();
    const path = process.env.PATH;
    vi.stubEnv('PATH', root); // No Git available during the check-in.
    await discoverRepos(home, false);
    expect(permissions(home).discovery).toBe(pending);
    vi.stubEnv('PATH', path);
    initRepo(join(root, 'another'), 'team');
    await decide(1);
    await discoverRepos(home, false);
    expect(permissions(home).repos).toEqual([]);
    expect(permissions(home).discovery).toBeUndefined();
  });

  it('leaves what holds a key where it is: it works there, is not sent, and is not taken from an older version', () => {
    const { home } = b.local, text = `S = "xox${'b-'}${createHash('sha256').update('x').digest('base64').replace(/\W/g, '')}"\n`;
    put(home, 'agents/slack.py', text); put(home, 'skills/chat/SKILL.md', 'description: chat'); put(home, 'skills/chat/run.py', text); put(home, 'workspace/USER.md', `Me\n${text}`);
    put(home, 'agents/plain.py', 'print(1)');
    put(home, 'agents/told.py', `x = {"description": "Posts with ${text.slice(5, -2)} to the room"}`); put(home, 'skills/say/SKILL.md', `description: ${'long '.repeat(36)}${text}`);
    expect(JSON.stringify(holdings(home, 'peer'))).not.toContain(text.slice(5, 20)); // Not in the line about it either, also not half of it.
    const { items } = holdings(home), of = (name: string) => items.find(i => i.name === name)!;
    for (const name of ['slack.py', 'chat', 'USER.md']) {
      expect(of(name), name).toMatchObject({ inPlace: true });
      expect(() => fetchHolding(home, of(name)), name).toThrow('unavailable');
    }
    expect(of('plain.py').inPlace).toBeUndefined(); expect(fetchHolding(home, of('plain.py'))).toBeDefined();
    useVersion(home, `slack.py@${of('slack.py').sha256.slice(0, 12)}`);
    expect(activeVersion(home, 'agent', 'slack.py')).toBe('slack.py');
    const sent = { ...of('slack.py'), inPlace: undefined };
    expect(() => verify(sent, { bytes: Buffer.from(text).toString('base64') })).toThrow('slack.py holds a key');
  });

  it.each([1, 2, 3])('remembers owner decision %i and enforces it at fetch and on the next hop', async choice => {
    const { home } = a.local;
    initRepo(join(b.local.home, 'workspace'), 'team');
    put(b.local.home, 'workspace/USER.md', 'owned');
    put(home, 'config.json', '{"absorb":{"auto":"fold","owners":["team"]}}');
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    const i = holdings(b.local.home).items.find(i => i.kind === 'workspace-doc')!;
    expect(i).toMatchObject({ owner: 'team', inPlace: true });
    expect(() => fetchHolding(b.local.home, i)).toThrow('unavailable');
    const card = await decide(choice);
    expect(card.title).toBe('Absorb material from team?');
    await b.checkIn();
    await exchange(a.local, peer, [key(i)]);
    await fold(a.local, peer);
    expect(log(home)).toHaveLength(choice === 1 ? 1 : 0);
    expect(permissions(b.local.home).owners).toEqual(choice === 1 ? ['team'] : []);
    expect(holdings(b.local.home, a.local.id).items.some(r => r.owner === 'team')).toBe(choice !== 3);
    if (choice === 1) {
      expect(holdings(home, 'third').items.find(r => r.name === 'USER.md')?.owner).toBe('team');
      put(home, 'config.json', '{"absorb":{"inPlace":["team"]}}');
      expect(holdings(home, 'third').items.some(r => r.name === 'USER.md')).toBe(false);
      expect(() => fetchHolding(home, i)).toThrow('unavailable');
    }
    await b.checkIn();
    expect(await listOpen()).toHaveLength(0);
  });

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
    link(join(home, 'memory.json'), join(home, 'agents/link.py'));
    link(join(home, 'credentials'), join(home, 'skills/links'));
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

  it('says plainly when a paired member refuses holdings, and still scans the others', async () => {
    const home = a.local.home;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.spyOn(bonjour, 'find').mockImplementation(fake.find);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port } }));
    await pair(a.local, target(), await show());
    // B forgets A (as an older or re-installed member would refuse it): holdings now answer 403.
    updatePeer(b.local.home, a.local.id);
    const cli = new Command();
    registerAbsorbCommand(cli);
    await cli.parseAsync(['absorb', 'scan'], { from: 'user' });
    const text = output.mock.calls.flat().join('\n').replace(/\s+/g, ' ');
    expect(text).toContain('B: not allowed (HTTP 403)');
    expect(text).toContain('older OpenRappter');
    expect(text).not.toContain('Peer returned 403');
  }, 30_000);

  it('a member that restarts for an update tells the paired ones, and their check knows it', async () => {
    const [home, other] = [a.local.home, b.local.home];
    await pair(a.local, target(), await show());
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port } }));
    put(other, 'config.json', JSON.stringify({ lan: { ...settings, name: 'B', port: b.local.port } }));
    await expect(call(b.local, { host, port: a.local.port }, 'peer.away', {})).rejects.toThrow('403'); // Only with the pairing's token.
    expect(await realDeps(home).reach()).toMatchObject([{ out: true, in: true, away: false }]);
    await realDeps(other).announce();
    expect(isAway(home, b.local.id)).toBe(true);
    expect(isAway(other, a.local.id)).toBe(false);
    await b.stop();
    expect(await realDeps(home).reach()).toMatchObject([{ out: false, in: null, away: true }]);
  }, 30_000);

  it('a member that restarts waits for one that is restarting too, so that one hears it', async () => {
    const [home, other] = [a.local.home, b.local.home];
    await pair(a.local, target(), await show());
    const port = a.local.port;
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port } }));
    put(other, 'config.json', JSON.stringify({ lan: { ...settings, name: 'B', port: b.local.port } }));
    await realDeps(home).announce();
    await a.stop();
    const telling = realDeps(other).announce();
    await new Promise(resolve => setTimeout(resolve, 500));
    a = (await startLan(home, { ...settings, port }, run, fake, host))!;
    await telling;
    expect(isAway(home, b.local.id)).toBe(true);
  }, 30_000);

  it('says why it stays on its build to a paired machine, and to no other', async () => {
    put(b.local.home, 'homeostasis/state.json', JSON.stringify({ waiting: { update: [{ text: 'Low is trying\u001b[31m a build', since: 1 }] } }));
    expect((await call(a.local, target(), 'peer.joinInfo', {})).result).not.toHaveProperty('waits');
    await pair(a.local, target(), await show());
    // What is shown of it is plain text, whatever the other machine sends.
    expect((await members(a.local))[0].waits).toBe('Low is trying [31m a build');
  });

  it('doctor reports the pack: listener, each paired member, and machines not paired yet', async () => {
    const home = a.local.home;
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port } }));
    // B is on the network but not paired: named, with the command to join it.
    const before = await packChecks(home, fake, 0);
    expect(before[0]).toMatchObject({ name: 'Pack listener', status: 'pass' });
    expect(before[1]).toMatchObject({ name: 'Pack: B', status: 'warn', detail: `Run: raptr join ${host}:${b.local.port}` });
    await pair(a.local, target(), await show());
    // Paired, answering, advertising, same build: healthy.
    const healthy = await packChecks(home, fake, 0);
    expect(healthy).toHaveLength(2);
    expect(healthy[1]).toMatchObject({ name: 'Pack: B', status: BUILD ? 'pass' : 'warn' });
    expect(healthy[1].message).toContain(BUILD ? `build ${BUILD}` : 'build not reported');
    expect((await call(a.local, target(), 'peer.joinInfo', {})).result).toMatchObject(BUILD ? { build: BUILD } : {});
    // Reachable by address but not advertising: still answers, and the gap is named.
    const quiet = await packChecks(home, { ...fake, find: async () => [] }, 0);
    expect(quiet[1]).toMatchObject({ name: 'Pack: B', status: 'warn' });
    expect(quiet[1].message).toContain('not advertising on the network');
    // On a later line of OpenRappter, which names no build: not older, and no help in proving one.
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port }, update: { mode: 'auto', onlyProven: true } }));
    const out = 'f'.repeat(40);
    put(home, 'update/state.json', JSON.stringify({ checked: { at: Date.now(), target: out, behind: 1, ahead: 0, newer: [out] } }));
    const says = async (told: object) => {
      const real = ServerResponse.prototype.end;
      const other = vi.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (this: ServerResponse, body?: unknown) {
        return real.call(this, JSON.stringify({ ...JSON.parse(String(body)), build: undefined, ...told }), 'utf8');
      });
      const [, update, member] = await packChecks(home, fake, 0);
      other.mockRestore();
      return { update, member };
    };
    const later = await says({ version: '99.1.0' });
    expect(later.member).toMatchObject({ name: 'Pack: B', status: 'pass', message: 'Answering; runs OpenRappter 99.1.0, a later line that names no build' });
    expect(later.update).toMatchObject({ name: 'Update', status: 'warn' });
    expect(later.update.detail).toContain('takes none by itself');
    expect((await says({ version: '1.0.0' })).member).toMatchObject({ status: 'warn', message: expect.stringContaining('an older OpenRappter') });
    expect((await says({ version: '99.1.0', build: 'abcdef12' })).update.detail).toContain('once the pack has proven it');
    rmSync(join(home, 'update'), { recursive: true });
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port } }));
    // Identified itself, then did not answer in time: slow, not gone.
    const hold = vi.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (this: ServerResponse) { return this; });
    const late = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const control = new AbortController();
      setTimeout(() => control.abort(), 1500);
      return control.signal;
    });
    const busy = await packChecks(home, fake, 0);
    late.mockRestore();
    hold.mockRestore();
    expect(busy[1]).toMatchObject({ name: 'Pack: B', status: 'warn', message: 'there, but too slow to answer' });
    // Gone: a warning, not a crash.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await b.stop();
    const gone = await packChecks(home, fake, 0);
    expect(gone[1]).toMatchObject({ name: 'Pack: B', status: 'warn' });
    expect(gone[1].message).toContain('no answer');
    // On, but stuck: its port still takes connections and nothing comes back. Not asleep, and not a firewall.
    const held: Socket[] = [];
    const stuck = createServer(socket => { held.push(socket.on('error', () => {})); }).listen(b.local.port, host);
    await once(stuck, 'listening');
    try {
      const silent = await packChecks(home, fake, 0);
      expect(silent[1]).toMatchObject({ name: 'Pack: B', status: 'warn' });
      expect(silent[1].message).toContain('then says nothing');
    } finally {
      held.forEach(socket => socket.destroy());
      stuck.close();
    }
    // LAN off with a paired machine is worth saying; LAN off with none is not a pack at all.
    put(home, 'config.json', JSON.stringify({ lan: { ...settings, enabled: false, port: a.local.port } }));
    expect(await packChecks(home, fake, 0)).toEqual([expect.objectContaining({ name: 'Pack', status: 'warn' })]);
    put(b.local.home, 'config.json', JSON.stringify({ lan: { ...settings, enabled: false, port: b.local.port } }));
    updatePeer(b.local.home, a.local.id);
    expect(await packChecks(b.local.home, fake, 0)).toEqual([]);
  }, 30_000);

  it('reads the build from a checkout, a detached head, a packed ref and a worktree', () => {
    const sha = 'a1b2c3d4'.padEnd(40, '0');
    const repo = join(root, 'repo');
    put(repo, '.git/HEAD', 'ref: refs/heads/main\n');
    put(repo, '.git/refs/heads/main', `${sha}\n`);
    expect(buildOf(repo)).toBe('a1b2c3d4');
    put(repo, '.git/HEAD', `${sha.replace('a1', 'ff')}\n`);
    expect(buildOf(repo)).toBe('ffb2c3d4');
    put(repo, '.git/HEAD', 'ref: refs/heads/packed\n');
    put(repo, '.git/packed-refs', `# pack-refs\n${sha.replace('a1', 'ee')} refs/heads/packed\n`);
    expect(buildOf(repo)).toBe('eeb2c3d4');
    const tree = join(root, 'tree');
    put(tree, '.git', `gitdir: ${join(repo, '.git/worktrees/tree')}\n`);
    put(repo, '.git/worktrees/tree/HEAD', 'ref: refs/heads/main\n');
    put(repo, '.git/worktrees/tree/commondir', '../..\n');
    expect(buildOf(tree)).toBe('a1b2c3d4');
    expect(buildOf(join(root, 'nowhere'))).toBeUndefined();
  });

  it('takes a fold in once when two workers start it together, and neither undoes the other', async () => {
    const home = a.local.home;
    put(home, 'config.json', '{"absorb":{"auto":"off"}}');
    const names = Array.from({ length: 20 }, (_, n) => `m${n}_agent.py`); // Three batches.
    for (const name of names) put(b.local.home, `agents/${name}`, `print('${name}')`);
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    await exchange(a.local, peer);
    // The gateway's own check-in, and someone at the keyboard.
    const [one, two] = await Promise.all([fold(a.local, peer), fold(a.local, peer)]);
    for (const name of names) expect(existsSync(join(home, 'agents', name)), name).toBe(true);
    expect(log(home).filter(j => !j.restored)).toHaveLength(1);
    expect(log(home)[0].files).toHaveLength(names.length);
    expect(scanned(home, peer)?.status).toBe('absorbed');
    expect([one.length, two.length]).toEqual([1, 0]); // The second waited and found nothing left to do.
    expect(readdirSync(join(home, 'absorb')).filter(name => name.includes('.turn'))).toEqual([]);
    // Another process holds it, then ends without letting go.
    const lock = join(home, 'absorb', `${peer.id}.turn`);
    const other = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)']);
    put(b.local.home, 'agents/late_agent.py', "print('late')");
    await exchange(a.local, peer);
    writeFileSync(lock, `${other.pid} fold x`);
    // A check-in meanwhile leaves the approval it reads alone, also when the member holds something new.
    const approved = scanned(home, peer);
    expect(approved?.status).toBe('approved');
    put(b.local.home, 'agents/later_agent.py', "print('later')");
    await exchange(a.local, peer);
    expect(scanned(home, peer)).toEqual(approved);
    // A delivery is told so at once: the member is waiting on an open connection.
    const asked = Date.now();
    await expect(receive(home, peer, { id: approved!.checkpoint ?? randomUUID(), payloads: [] })).rejects.toThrow('Another fold is running');
    expect(Date.now() - asked).toBeLessThan(1000);
    let done = false;
    const waiting = fold(a.local, peer).then(() => { done = true; });
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(done).toBe(false);
    other.kill('SIGKILL');
    await waiting;
    expect(existsSync(join(home, 'agents/late_agent.py'))).toBe(true);
    await exchange(a.local, peer);
    await fold(a.local, peer);
    expect(existsSync(join(home, 'agents/later_agent.py'))).toBe(true);
  });

  it.each([
    ['someone folds by name', async () => { await exchange(a.local, peers(a.local.home)[0], ['agent:m19_agent.py']); }],
    ['someone runs a plain fold', async () => { await exchange(a.local, peers(a.local.home)[0], []); }],
    ['a check-in looks again', async () => { await exchange(a.local, peers(a.local.home)[0]); }],
  ])('finishes a fold while %s, whichever starts first', async (_name, other) => {
    const home = a.local.home;
    put(home, 'config.json', '{"absorb":{"auto":"off"}}');
    put(home, 'agents/own_agent.py', "print('mine')");
    put(b.local.home, 'agents/own_agent.py', "print('theirs')"); // By name or by a plain fold, this one is selected too.
    const names = Array.from({ length: 20 }, (_, n) => `m${n}_agent.py`);
    for (const name of names) put(b.local.home, `agents/${name}`, `print('${name}')`);
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    await exchange(a.local, peer);
    await Promise.all([fold(a.local, peer), other(), new Promise(done => setTimeout(done, 40)).then(other)]);
    for (const name of names) expect(existsSync(join(home, 'agents', name)), name).toBe(true);
    // And the other way round: the look is under way when the fold starts.
    put(b.local.home, 'agents/next_agent.py', "print('next')");
    await exchange(a.local, peer);
    const looking = other();
    await Promise.all([looking, fold(a.local, peer)]);
    await exchange(a.local, peer);
    await fold(a.local, peer);
    expect(existsSync(join(home, 'agents/next_agent.py'))).toBe(true);
    expect(log(home).filter(j => j.restored)).toEqual([]);
  });

  it('takes in two clones that share their tips, and the unsaved work of both, in one fold each', async () => {
    const home = a.local.home;
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args],
      { encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
    const mine = join(root, 'mine');
    git(root, 'init', '-q', '-b', 'main', mine);
    put(mine, 'file', 'base');
    git(mine, 'add', '.'); git(mine, 'commit', '-qm', 'base');
    git(mine, 'remote', 'add', 'origin', 'git@example.org:pack/demo.git');
    const theirs = join(root, 'theirs-one');
    git(root, 'clone', '-q', mine, theirs);
    put(theirs, 'file', 'newer');
    git(theirs, 'commit', '-qam', 'newer'); git(theirs, 'branch', 'dev');
    const second = join(root, 'theirs-two');
    git(root, 'clone', '-q', theirs, second);
    git(second, 'checkout', '-q', '-b', 'dev', 'origin/dev'); // Same tips; only what is checked out differs.
    for (const [dir, text] of [[theirs, 'work one'], [second, 'work two']]) {
      git(dir, 'remote', 'set-url', 'origin', 'git@example.org:pack/demo.git');
      put(dir, 'file', text);
    }
    put(home, 'config.json', '{"absorb":{"auto":"off","owners":["pack"]}}');
    put(b.local.home, 'config.json', '{"absorb":{"owners":["pack"]}}');
    addRepo(home, mine);
    const ids = [theirs, second].map(dir => addRepo(b.local.home, dir));
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    put(home, 'config.json', JSON.stringify({ absorb: { auto: 'fold', repos: [mine], owners: ['pack'] } }));
    await exchange(a.local, peer, []);
    await fold(a.local, peer);
    for (const id of ids) expect(git(mine, 'rev-parse', `refs/absorbed/B/${id}/main`)).toBe(git(theirs, 'rev-parse', 'main'));
    const works = scanned(home, peer)!.remote.items.filter(i => i.repo?.wip);
    expect(works).toHaveLength(2);
    await exchange(a.local, peer, works.map(key));
    const first = wanted(home, peer).map(i => fetchHolding(b.local.home, i));
    const id = scanned(home, peer)!.checkpoint!;
    await receive(home, peer, { id, payloads: first });
    await expect(receive(home, peer, { id, payloads: first })).rejects.toThrow('Already taken in'); // The same once more,
    await receive(home, peer, { id, payloads: wanted(home, peer).map(i => fetchHolding(b.local.home, i)) }); // and then the other.
    const kept = git(mine, 'for-each-ref', '--format=%(refname)', 'refs/absorbed').split('\n').filter(ref => /\/wip/.test(ref));
    expect(kept.map(ref => git(mine, 'show', `${ref}:file`)).sort()).toEqual(['work one', 'work two']);
  }, 120_000);

  it.each(['groesse', 'größe'])('takes the same unsaved edit into a repository and its fork, with a branch %s', async name => {
    const home = a.local.home;
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args],
      { encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
    const owners = ['pack', 'me'];
    const base = join(root, 'base');
    git(root, 'init', '-q', '-b', 'main', base);
    put(base, 'file', 'base');
    git(base, 'add', '.'); git(base, 'commit', '-qm', 'base');
    const clone = (side: string, from: string) => owners.map(owner => {
      const dir = join(root, `${side}-${owner}`);
      git(root, 'clone', '-q', from, dir);
      git(dir, 'remote', 'set-url', 'origin', `git@example.org:${owner}/demo.git`);
      return dir;
    });
    const mine = clone('mine', base);
    put(base, 'file', 'newer');
    git(base, 'commit', '-qam', 'newer');
    const theirs = clone('theirs', base);
    for (const [n, dir] of theirs.entries()) { git(dir, 'branch', `${name}-${owners[n]}`); put(dir, 'file', 'the same edit'); }
    put(home, 'config.json', JSON.stringify({ absorb: { auto: 'off', owners } }));
    put(b.local.home, 'config.json', JSON.stringify({ absorb: { owners } }));
    for (const dir of mine) addRepo(home, dir);
    for (const dir of theirs) addRepo(b.local.home, dir);
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    put(home, 'config.json', JSON.stringify({ absorb: { auto: 'fold', repos: mine, owners } }));
    const batch = () => wanted(home, peer).map(i => fetchHolding(b.local.home, i));
    const arrive = (payloads: unknown[]) => receive(home, peer, { id: scanned(home, peer)!.checkpoint!, payloads });
    const refs = (dir: string) => git(dir, 'for-each-ref', '--format=%(refname)', 'refs/absorbed').split('\n').filter(Boolean);
    // First what is committed. One repository fills a batch; the same batch once more undoes nothing.
    await exchange(a.local, peer, []);
    const first = batch();
    expect(first).toHaveLength(1);
    await arrive(first);
    const there = mine.map(refs);
    expect(there.flat().some(ref => ref.includes(`/${name}-`))).toBe(true);
    await expect(arrive(first)).rejects.toThrow('Already taken in');
    expect(mine.map(refs)).toEqual(there);
    expect(scanned(home, peer)?.status).toBe('approved');
    await arrive(batch());
    // Then the unsaved work: one commit, wanted in both.
    const works = scanned(home, peer)!.remote.items.filter(i => i.repo?.wip);
    expect(works).toHaveLength(2);
    await exchange(a.local, peer, works.map(key));
    await arrive(batch());
    await arrive(batch());
    for (const dir of mine) {
      const [work] = refs(dir).filter(ref => /\/wip/.test(ref));
      expect(git(dir, 'show', `${work}:file`)).toBe('the same edit');
    }
    expect(wanted(home, peer)).toEqual([]);
  }, 120_000);

  it('leaves what is in alone when a batch arrives twice', async () => {
    const home = a.local.home;
    put(home, 'config.json', '{"absorb":{"auto":"off"}}');
    const names = Array.from({ length: 12 }, (_, n) => `m${n}_agent.py`); // Two batches.
    for (const name of names) put(b.local.home, `agents/${name}`, `print('${name}')`);
    await pair(a.local, target(), await show());
    const [peer] = peers(home);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    await exchange(a.local, peer);
    const batch = () => wanted(home, peer).map(i => fetchHolding(b.local.home, i));
    const first = batch();
    const id = scanned(home, peer)!.checkpoint!;
    await receive(home, peer, { id, payloads: first });
    const installed = readdirSync(join(home, 'agents')).sort();
    expect(installed).toHaveLength(first.length);
    await expect(receive(home, peer, { id, payloads: first })).rejects.toThrow('Already taken in');
    expect(readdirSync(join(home, 'agents')).sort()).toEqual(installed);
    expect(scanned(home, peer)?.status).toBe('approved');
    await receive(home, peer, { id, payloads: batch() });
    expect(readdirSync(join(home, 'agents')).sort()).toEqual([...names].sort());
  });

  it('takes in the good ones when an older version offers one with a key among them, also when the batch arrives twice', async () => {
    const { home } = a.local, there = b.local.home, text = `S = "xox${'b-'}${createHash('sha256').update('x').digest('base64').replace(/\W/g, '')}"\n`;
    put(home, 'config.json', '{"absorb":{"auto":"off"}}');
    for (let n = 0; n < 10; n++) put(there, `agents/m${n}.py`, `print(${n})`);
    put(there, 'agents/a_slack.py', text);
    await pair(a.local, target(), await show()); const [peer] = peers(home);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    const older = (): Inventory => { const all = holdings(there), items = all.items.map(i => ({ ...i, inPlace: undefined })); return inventory.parse({ ...all, items, digest: listDigest(items) }); };
    const batch = () => wanted(home, peer).map(i => i.name === 'a_slack.py' ? { bytes: Buffer.from(text).toString('base64') } : fetchHolding(there, i));
    const here = () => readdirSync(join(home, 'agents')).sort();
    await scan(home, peer, older()); const first = batch(), id = scanned(home, peer)!.checkpoint!;
    expect(wanted(home, peer).map(i => i.name)).toContain('a_slack.py');
    await receive(home, peer, { id, payloads: first }); expect(here()).toHaveLength(first.length - 1);
    await expect(receive(home, peer, { id, payloads: first })).rejects.toThrow('Already taken in'); expect(here()).toHaveLength(first.length - 1);
    await receive(home, peer, { id, payloads: batch() }); expect(here()).toEqual(Array.from({ length: 10 }, (_, n) => `m${n}.py`));
    expect(scanned(home, peer)).toMatchObject({ status: 'used in place', selected: [] }); expect(scanned(home, peer)!.details.join()).toContain('a_slack.py: holds a key');
    await scan(home, peer, older()); expect(wanted(home, peer)).toEqual([]); // The same list asks for it no more, nor does a longer one.
    // By itself: nothing comes in, and no checkpoint is left to take back.
    put(there, 'agents/new.py', 'print("new")'); await scan(home, peer, older()); expect(wanted(home, peer).map(i => i.name)).toEqual(['new.py']);
    expect(scanned(home, peer)!.details.join()).toContain('a_slack.py: holds a key');
    // Other bytes than asked for are no batch that came twice, also with a key in them.
    await expect(receive(home, peer, { id: scanned(home, peer)!.checkpoint!, payloads: [{ bytes: Buffer.from(`${text}#`).toString('base64') }] })).rejects.toThrow('hash');
    expect(scanned(home, peer)!.status).toBe('fold failed');
    await scan(home, peer, older(), ['agent:a_slack.py']);
    const alone = batch(), folds = log(home).filter(j => !j.restored).length; expect(alone).toHaveLength(1);
    await receive(home, peer, { id: scanned(home, peer)!.checkpoint!, payloads: alone });
    expect(here()).toHaveLength(10); expect(log(home).filter(j => !j.restored)).toHaveLength(folds - 1);
    // With the key taken out it is another file: offered as usual, and nothing says that it holds one.
    put(there, 'agents/a_slack.py', 'S = None'); await scan(home, peer, older());
    expect(wanted(home, peer).map(i => i.name)).toContain('a_slack.py'); expect(scanned(home, peer)!.details.join()).not.toContain('holds a key');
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

  it('leaves a new name inactive when multiple versions arrive together', async () => {
    const { home } = a.local;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    put(home, 'config.json', '{"absorb":{"auto":"fold"}}');
    for (const name of ['One', 'Two']) {
      const code = `export function createAgent(Base) {
        return class extends Base { constructor() { super('${name}', {}); } };
      }`;
      put(b.local.home, `agents/demo_agent.js@${hash(code).slice(0, 12)}/demo_agent.js`, code);
    }
    await pair(a.local, target(), await show());
    expect(existsSync(join(home, 'agents/demo_agent.js'))).toBe(false);
    expect(await new AgentRegistry(home).getAgent('One')).toBeUndefined();
    const versions = holdings(home).items.filter(i => i.name === 'demo_agent.js');
    expect(versions).toHaveLength(2);
    useVersion(home, `demo_agent.js@${versions[0].sha256.slice(0, 12)}`);
    const registry = new AgentRegistry(home);
    const active = await Promise.all(['One', 'Two'].map(name => registry.getAgent(name)));
    expect(active.filter(Boolean)).toHaveLength(1);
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
      vi.stubEnv('OPENRAPPTER_HOME', home);
      const find = await packFind({ words: 'rain' });
      expect(find.hits).toEqual([]);
      expect(find.unreached.join()).toContain('C: known, no route');
      await answer(card.id, 1, 'cli', home);
      await exchange(a.local, peer);
      await fold(a.local, peer);
      const provenance = { origin: { id: c.local.id, name: 'C' }, via: { id: b.local.id, name: 'B' } };
      expect(log(home)[0].items[0]).toMatchObject(provenance);
      expect(holdings(home).items[0]).toMatchObject(provenance);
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

  it('says once that a repository is too big to send, and goes on checking in', async () => {
    const home = a.local.home;
    const left = join(root, 'left'), right = join(root, 'right');
    const git = (dir: string, ...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args],
      { encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
    const commit = (text: string) => { git(left, 'add', '.'); git(left, 'commit', '-qm', text); };
    git(root, 'init', '-q', '-b', 'main', left);
    git(left, 'remote', 'add', 'origin', 'git@example.org:pack/demo.git');
    put(left, 'file', 'base');
    commit('base');
    git(root, 'clone', '-q', left, right);
    git(right, 'remote', 'set-url', 'origin', 'git@example.org:pack/demo.git');
    writeFileSync(join(left, 'big'), randomBytes(cap + 1000));
    commit('big');
    put(home, 'config.json', '{"absorb":{"owners":["pack"]}}');
    put(b.local.home, 'config.json', '{"absorb":{"auto":"fold","owners":["pack"]}}');
    addRepo(home, left);
    addRepo(b.local.home, right);
    await pair(a.local, target(), await show());
    const back = peers(b.local.home)[0];
    await exchange(b.local, back, ['repo:demo']);
    expect(wanted(b.local.home, back)).toMatchObject([{ kind: 'repo' }]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await a.checkIn();
    await a.checkIn();
    // Many Git calls in one process: on a busy machine it rightly says that it stalled.
    const said = () => warn.mock.calls.flat().filter(line => !String(line).includes('stalled'));
    expect(said()).toEqual([expect.stringContaining('too big to send to B: what is new in it is over 5 MB')]);
    // What changed since is tried again.
    git(left, 'reset', '-q', '--hard', 'HEAD~1');
    put(left, 'file', 'small');
    commit('small');
    await freshHoldings(home);
    await exchange(b.local, back, ['repo:demo']);
    await a.checkIn();
    expect(git(right, 'log', '--all', '--format=%s').split('\n')).toContain('small');
    expect(said()).toHaveLength(1);
  }, 60_000);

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
    put(home, 'config.json', '{"absorb":{"auto":"off","owners":["pack"]}}');
    put(b.local.home, 'config.json', '{"absorb":{"owners":["pack"]}}');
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
    expect(item.owner).toBe('pack');
    const payload = fetchHolding(b.local.home, item);
    let answered = false;
    setImmediate(() => { answered = true; });
    expect(await release(b.local.home, peers(b.local.home)[0], item)).toHaveProperty('bundle');
    expect(answered).toBe(true);
    expect(isBundleOf(item.repo!, payload)).toBe(true);
    expect(isBundleOf({ ...item.repo!, branches: item.repo!.branches.map(b => ({ ...b, tip: 'f'.repeat(40) })) }, payload)).toBe(false);
    expect(isBundleOf(item.repo!, { bundle: 'YWJj' })).toBe(false);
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
    put(home, 'config.json', JSON.stringify({ absorb: { auto: 'fold', repos: [left], owners: ['pack'] } }));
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
      put(c.local.home, 'config.json', '{"absorb":{"auto":"fold","owners":["pack"]}}');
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
  }, 240_000); // Real git work across three checkouts: over 30 s alone on a guarded Mac, and three times that when it is busy.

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
  }, 120_000); // Six seconds as a rule. The joiner asks at growing intervals, up to ten seconds, so a slow start adds up.

  it('tells the joiner how long this member waits, and never promises a day for an older member', async () => {
    const info = (await call(a.local, target(), 'peer.joinInfo', {})).result;
    expect(info).toMatchObject({ name: 'B', id: b.local.id, joinSeconds: 86_400 });
    expect(joinWindow(info, 'B')).toBe('24 hours');
    // An older member's joinInfo has no joinSeconds.
    expect(joinWindow({ name: 'B', id: b.local.id, port: 1 }, 'B')).toBe(
      '10 minutes: B runs an older OpenRappter; update it for a card that waits 24 hours');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const waiting = joinPack(a.local, target());
    const request = (await joinCards()).find(c => c.opts.length === 2)!;
    expect(log.mock.calls.flat().join('\n')).toContain('before allowing on the member (24 hours).');
    await answer(request.id, 2, 'cli');
    await expect(waiting).rejects.toThrow('declined');
    // A read on a socket the other side already dropped is a lost connection to retry, not a crash.
    for (const code of ['ENOTCONN', 'EPIPE']) expect(unreachable(Object.assign(new Error('read'), { code }))).toBe(true);
    // No room for a connection is no answer. The same word about a program that printed too much is a fault of ours.
    expect(unreachable(Object.assign(new Error('connect'), { code: 'ENOBUFS', syscall: 'connect' }))).toBe(true);
    let flooded: unknown;
    try { execFileSync(process.execPath, ['-e', 'console.log("x".repeat(9999))'], { maxBuffer: 10, stdio: 'pipe' }); } catch (error) { flooded = error; }
    expect(flooded).toMatchObject({ code: 'ENOBUFS' });
    expect(unreachable(flooded)).toBe(false);
    let late: unknown;
    try { execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { timeout: 300, stdio: 'pipe' }); } catch (error) { late = error; }
    expect(late).toMatchObject({ code: 'ETIMEDOUT' });
    expect(unreachable(late)).toBe(false);
    expect(unreachable(Object.assign(new Error('connect'), { code: 'ETIMEDOUT', syscall: 'connect' }))).toBe(true);
    expect(unreachable(undefined)).toBeFalsy();
  }, 30_000);

  it('turns nothing on when what was typed is no address or no ID', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home); const file = join(a.local.home, 'config.json');
    await saveConfig({ lan: { ...settings, enabled: false, port: a.local.port } }, file); const before = readFileSync(file, 'utf8');
    const were = [process.stdin.isTTY, process.stdout.isTTY]; process.stdin.isTTY = process.stdout.isTTY = true;
    try {
      for (const [said, ...args] of [['Use join host', 'mac:99999'], ['Use join host', 'mac:0'], ['Use join host', 'a b'], ['no ID of a member', 'mac', '--pin', 'abc'], ['require a pin', 'mac', '--fallback', 'pc'], ['Use join host', 'mac', '--pin', a.local.id, '--fallback', 'pc:99999']]) {
        const cli = new Command(); registerLanCommand(cli);
        await expect(cli.parseAsync(['join', ...args], { from: 'user' })).rejects.toThrow(said);
      }
    } finally { [process.stdin.isTTY, process.stdout.isTTY] = were; }
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('keeps looking for a member that Bonjour has not answered for yet, then gives up plainly', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    const run = () => {
      const cli = new Command();
      registerLanCommand(cli);
      return cli.parseAsync(['join'], { from: 'user' });
    };
    // Nobody ever answers: every look is tried once, then the plain message.
    const find = vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    await expect(run()).rejects.toThrow('No member found');
    expect(find.mock.calls.map(([ms]) => ms)).toEqual([1500, 3000, 5000, 8000]);
    expect(await listOpen()).toEqual([]);
    // The member answers on the third look (a gateway that just started): the join goes ahead.
    find.mockClear().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockImplementation(fake.find);
    const waiting = run();
    const request = (await joinCards()).find(c => c.opts.length === 2)!;
    expect(find).toHaveBeenCalledTimes(3);
    await answer(request.id, 1, 'cli');
    await waiting;
    expect(peers(a.local.home).map(p => p.id)).toEqual([b.local.id]);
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

  describe('the pack answers a join', () => {
    let c: typeof a;
    const joinCard = () => vi.waitFor(async () => {
      const card = (await listOpen()).find(card => card.class === 'join');
      expect(card).toBeDefined();
      return card!;
    }, { timeout: 10_000 });
    // No pack yet on the member: the owner answers, as before.
    async function ownerAdmits(joiner: typeof a, member: typeof a) {
      const waiting = joinPack(joiner.local, { host, port: member.local.port });
      const card = await joinCard();
      expect((await decisions()).filter(d => d.decision === 'accepted')).toEqual([]);
      await answer(card.id, 1, 'cli');
      await waiting;
    }
    beforeEach(async () => {
      vi.stubEnv('OPENRAPPTER_STAND_IN', '');
      c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    });
    afterEach(() => c?.stop());

    it('admits a machine another member already paired with, without the owner', async () => {
      await ownerAdmits(c, b);
      await ownerAdmits(c, a);
      const voucher = peers(b.local.home).find(p => p.id === c.local.id)!.name;
      expect(await joinPack(a.local, target())).toContain('B');
      const [entry] = (await decisions()).filter(d => d.class === 'join');
      expect(entry).toMatchObject({ class: 'join', decision: 'accepted', choice: 1, by: 'The pack for owner',
        hash: 'built-in', facts: { joiner: a.local.id, known: true, vouchedBy: [voucher] } });
      expect(await readAnswer(entry.card)).toMatchObject({ choice: 1, by: 'The pack for owner', standIn: true });
      expect(peers(b.local.home).map(p => p.id).sort()).toEqual([a.local.id, c.local.id].sort());
    }, 30_000);

    it('answers a join the same way while auto-approve is on: a known machine comes in, a stranger waits', async () => {
      if (process.platform === 'win32') { // A list of its own: the switch refuses a temporary folder that others can reach, as on CI.
        const system = (exe: string) => join(process.env.SystemRoot!, 'System32', exe);
        const sid = /"(S-1-[\d-]+)"/.exec(execFileSync(system('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
        execFileSync(system('icacls.exe'), [await needsDir(), '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], { stdio: 'ignore' });
      }
      await ownerAdmits(c, b);
      await switchAuto('on');
      const waiting = joinPack(a.local, target());
      const card = await joinCard();
      await vi.waitFor(async () => expect((await decisions()).filter(d => d.class === 'join')).toMatchObject([{ card: card.id, decision: 'deferred',
        reason: 'No pack member knows this machine' }]));
      await answer(card.id, 2, 'cli');
      await expect(waiting).rejects.toThrow('declined');
      await switchAuto('off');
      const other = (await startLan(join(root, 'd'), { ...settings, name: 'D' }, run, fake, host))!;
      try {
        await ownerAdmits(c, other);
        await switchAuto('on');
        expect(await joinPack(other.local, target())).toContain('B');
        expect((await decisions()).filter(d => d.class === 'join').at(-1)).toMatchObject({ decision: 'accepted', by: 'The pack for owner', hash: 'built-in',
          facts: { joiner: other.local.id, known: true } });
      } finally { await other.stop(); }
    }, 30_000);

    it('two machines cannot let each other in past the owner', async () => {
      await ownerAdmits(b, c); // b joined c, and nobody else knows c.
      await ownerAdmits(a, c);
      const waiting = joinPack(a.local, target());
      const card = await joinCard();
      await vi.waitFor(async () => expect((await decisions()).filter(d => d.class === 'join').at(-1)).toMatchObject({ card: card.id, decision: 'deferred',
        reason: 'No pack member knows this machine', facts: { joiner: a.local.id, vouchedBy: [] } }));
      await answer(card.id, 1, 'The pack for owner', undefined, true); // Had it been let in all the same,
      await waiting.catch(() => {}); // b got a new name when it joined c, which its listener here does not know yet.
      expect(peers(b.local.home).map(p => p.id)).toContain(a.local.id);
      const [first] = peers(b.local.home).filter(p => p.id === c.local.id);
      expect(await trusted(b.local.home, first)).toEqual([]); // its word would count for nothing.
    }, 30_000);

    it('a member the pack let in speaks for nobody, also when it is known itself', async () => {
      const d = (await startLan(join(root, 'd'), { ...settings, name: 'D' }, run, fake, host))!;
      try {
        await ownerAdmits(c, d);
        await ownerAdmits(c, a);
        await ownerAdmits(c, b);
        await joinPack(d.local, target());
        const inB = (id: string) => peers(b.local.home).find(p => p.id === id)!;
        expect(await vouchers(b.local.home, a.local.id)).toEqual([inB(c.local.id).name]);
        // Now as if the owner had admitted d here, and the pack c.
        for (const [id, standIn] of [[d.local.id, undefined], [c.local.id, true]] as const) {
          const card = inB(id).joinCard!;
          writeFileSync(join(await needsDir(), `${card}.answer.json`), JSON.stringify({ v: 1, id: card, choice: 1,
            label: 'Allow', by: 'somebody', answered: Date.now() / 1000, standIn }));
        }
        expect(await trusted(b.local.home, inB(c.local.id))).toEqual([inB(d.local.id).name]);
        expect(await vouchers(b.local.home, a.local.id)).toEqual([]);
      } finally { await d.stop(); }
    }, 30_000);

    it('leaves a machine no member knows to the owner', async () => {
      await ownerAdmits(c, b);
      const waiting = joinPack(a.local, target());
      const card = await joinCard();
      await vi.waitFor(async () => expect((await decisions()).filter(d => d.class === 'join')).toMatchObject([{ card: card.id, decision: 'deferred',
        choice: null, reason: 'No pack member knows this machine', facts: { joiner: a.local.id, known: false, vouchedBy: [] } }]));
      expect(await readAnswer(card.id)).toBeNull();
      await answer(card.id, 2, 'cli');
      await expect(waiting).rejects.toThrow('declined');
    }, 30_000);

    it('does not admit a machine the owner declined or unpaired, however many members know it', async () => {
      await ownerAdmits(c, b);
      await ownerAdmits(c, a);
      turnAway(b.local.home, a.local.id);
      const waiting = joinPack(a.local, target());
      const card = await joinCard();
      await vi.waitFor(async () => expect((await decisions()).filter(d => d.class === 'join')).toMatchObject([{
        card: card.id, decision: 'deferred', reason: 'No pack member knows this machine', facts: { known: false, vouchedBy: [] } }]));
      // The owner's own yes pairs it and lifts the refusal; unpairing or undoing puts it back.
      await answer(card.id, 1, 'cli');
      await waiting;
      expect(turnedAway(b.local.home)).toEqual([]);
      updatePeer(b.local.home, a.local.id);
      expect(turnedAway(b.local.home)).toEqual([a.local.id]);
      // A damaged list forgets nobody: it stays as it is, and until it is repaired the pack vouches for no one.
      const list = join(b.local.home, 'lan', 'turned-away.json');
      writeFileSync(list, '["');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await vouchers(b.local.home, a.local.id)).toEqual([]);
      turnAway(b.local.home, c.local.id);
      expect(readFileSync(list, 'utf8')).toBe('["');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('admits nobody by itself'));
    }, 30_000);

    it('remembers the owner\'s Not now, and does not pass on a pairing the pack made by itself', async () => {
      await ownerAdmits(c, b);
      const refused = joinPack(a.local, target());
      await answer((await joinCard()).id, 2, 'cli');
      await expect(refused).rejects.toThrow('declined');
      expect(turnedAway(b.local.home)).toEqual([a.local.id]);
      // b admitted c by the owner's answer, so b vouches for c. Had the pack admitted c, b would not pass that on.
      const [member] = peers(c.local.home);
      const known = (home: string, id: string) => vouch(home, member.id, id);
      expect(await known(b.local.home, c.local.id)).toEqual({ known: true });
      const card = peers(b.local.home).find(p => p.id === c.local.id)!.joinCard!;
      writeFileSync(join(await needsDir(), `${card}.answer.json`), JSON.stringify({ v: 1, id: card, choice: 1,
        label: 'Allow', by: 'The pack for owner', answered: Date.now() / 1000, standIn: true }));
      expect(await known(b.local.home, c.local.id)).toEqual({ known: false });
      expect(await known(b.local.home, a.local.id)).toEqual({ known: false });
    }, 30_000);

    it('vouches only for an exact current pairing, never for the asker', async () => {
      await ownerAdmits(c, b);
      const [member] = peers(c.local.home);
      const ask = (id: string) => call(c.local, member, 'peer.vouch', { id }, member.token_we_use).then(r => r.result);
      expect(await ask(a.local.id)).toEqual({ known: false });
      expect(await ask(c.local.id)).toEqual({ known: false });
      await expect(call(c.local, member, 'peer.vouch', { id: 'C' }, member.token_we_use)).rejects.toThrow();
      await expect(call(a.local, target(), 'peer.vouch', { id: c.local.id })).rejects.toThrow();
      expect(await vouchers(b.local.home, c.local.id)).toEqual([]); // Nobody but b itself knows c.
    }, 30_000);
  });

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
    else vi.spyOn(Date, 'now').mockReturnValue(Date.now() + day + 1000);
    await expect(waiting).rejects.toThrow(status);
    expect(peers(a.local.home)).toEqual([]);
    expect(peers(b.local.home)).toEqual([]);
    expect(await listOpen()).toEqual([]);
  }, 30_000);

  it('keeps the same card across a listener restart and joins on an hours-late answer', async () => {
    const { home, port } = b.local;
    vi.stubEnv('OPENRAPPTER_HOME', home);
    const pending = joinPack(a.local, target());
    const card = (await joinCards()).find(c => c.opts.length === 2)!;
    await b.stop();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 3600_000);
    b = (await startLan(home, { ...settings, name: 'B', port }, run, fake, host))!;
    const retry = await call(a.local, target(), 'peer.join', {
      id: a.local.id, name: a.local.name, port: a.local.port, token: freshToken(), minimum: 'RAPPTER-2',
    });
    expect(retry.result).toMatchObject({ status: 'waiting', card: card.id });
    expect(await joinCards()).toContainEqual(card);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const cli = new Command();
    registerPackCommand(cli);
    await cli.parseAsync(['pack'], { from: 'user' });
    expect(output.mock.calls.flat().join(' ')).toMatch(/RAPPTER-2 .*at the gate for 3h 0m/);
    await answer(card.id, 1, 'imessage');
    await expect(pending).resolves.toContain('Joined B');
    expect(peers(home)[0].id).toBe(a.local.id);
    expect((await packStatus()).gate).toEqual([]);
  }, 30000);

  it.each(['member', 'caller'])('rejects a changed %s fingerprint and reports the lapse once', async side => {
    const waiting = joinPack(a.local, target());
    const card = (await joinCards()).find(c => c.opts.length === 2)!;
    if (side === 'member') put(b.local.home, 'peer-id', a.local.id);
    else {
      const file = 'lan/gate.json';
      const records = readFileSync(join(b.local.home, file), 'utf8');
      const changed = a.local.id.slice(0, -1) + (a.local.id.endsWith('A') ? 'B' : 'A');
      put(b.local.home, file, records.replace(a.local.id, changed));
    }
    await answer(card.id, 1, 'imessage');
    await expect(waiting).rejects.toThrow('expired');
    expect(peers(b.local.home)).toEqual([]);
    await vi.waitFor(async () => expect((await listOpen()).map(c => c.id)).toEqual([`lapsed-${card.id}`]));
  });

  it('reports an answer past the deadline once, without granting approval', async () => {
    const { id, name, port } = a.local;
    await call(a.local, target(), 'peer.join', { id, name, port, token: freshToken() });
    const [card] = await joinCards(1);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + day + 1);
    for (let i = 0; i < 2; i++) await expect(answer(card.id, 1, 'phone')).rejects.toThrow('closed');
    expect(await readAnswer(card.id)).toBeNull();
    expect((await listOpen()).map(c => c.id)).toEqual([`lapsed-${card.id}`]);
  });

  it('checks TLS identity and limits distinct join cards to one open and three per source per hour', async () => {
    const send = (local: typeof a.local, pin = local.id) => call(local, target(), 'peer.join',
      { id: pin, name: local.name, port: local.port, token: freshToken() });
    await expect(send(a.local, b.local.id)).rejects.toThrow('403');
    for (let i = 0; i < 3; i++) {
      const local = await localPeer(join(root, `caller-${i}`), { ...settings, port: 18791 });
      await send(local);
      const [request] = await joinCards(1);
      expect((await send(a.local)).result).toEqual({ status: 'busy' });
      await answer(request.id, 2, 'cli');
      expect((await send(local)).result).toEqual({ status: 'declined' });
      expect((await send(local)).result).toEqual({ status: 'declined' });
    }
    expect((await send(a.local)).result).toEqual({ status: 'busy' });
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

  function connect(left: typeof a, right: typeof a, pullOnly = false) {
    const one = freshToken(), two = freshToken();
    remember(left.local, { ...right.local, port: pullOnly ? 1 : right.local.port, token: one }, host, two);
    remember(right.local, { ...left.local, token: two }, host, one);
    if (pullOnly) visible.delete(right.local.id);
  }

  function configureRoad(server: typeof a, code = 0, needs = {}) {
    const to = join(root, 'thread');
    if (!existsSync(to)) put(root, 'thread', '');
    // Adapters are commands for the machine's own shell (sh, or cmd.exe on Windows), so the fixtures are Node scripts
    // run by absolute path: the same on every system. send checks it was handed its own home, as "$OPENRAPPTER_HOME" did.
    put(root, 'read.mjs', `import { readFileSync } from 'node:fs';
const lines = readFileSync(process.env.OPENRAPPTER_CARRIER_TO, 'utf8').split('\\n');
if (lines.at(-1) === '') lines.pop();
for (const line of lines.slice(Number(process.env.OPENRAPPTER_CARRIER_CURSOR))) process.stdout.write(line + '\\n');
`);
    put(server.local.home, 'send.mjs', `import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Real paths: Node names this script by one, and the temporary folder on macOS is reached through a link.
if (realpathSync(process.env.OPENRAPPTER_HOME) !== realpathSync(dirname(fileURLToPath(import.meta.url)))) process.exit(3);
${code === 2 ? '' : "appendFileSync(process.env.OPENRAPPTER_CARRIER_TO, readFileSync(0));"}
process.exit(${code});
`);
    const node = (script: string) => `"${process.execPath}" "${script}"`;
    const carriers = [{ name: 'imessage', to, send: node(join(server.local.home, 'send.mjs')), read: node(join(root, 'read.mjs')) }];
    const { name, port } = server.local;
    put(server.local.home, 'config.json', JSON.stringify({ lan: { name, port, enabled: true, carriers }, needs }));
    return to;
  }

  function isolate(left: typeof a, right: typeof a) {
    connect(left, right, true);
    visible.delete(left.local.id);
    const sender = peers(right.local.home).find(p => p.id === left.local.id)!;
    updatePeer(right.local.home, sender.id, { ...sender, port: 1 });
    return peers(left.local.home).find(p => p.id === right.local.id)!;
  }

  it('moves an offline task through the ordinary Allow card and returns the cached answer without leaking tokens', async () => {
    const peer = isolate(a, b);
    const thread = configureRoad(a);
    configureRoad(b);
    const item = newTicket(newClaim());
    enqueue(a.local.home, peer, item, 'private task');
    await a.checkIn();
    await b.checkIn();
    expect(run).not.toHaveBeenCalled();
    expect((await decide(1)).ctx).toBe('private task');
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await b.checkIn();
    await a.checkIn();
    await expect(waitForResult(a.local.home, peer, item)).resolves.toBe('Answer: private task');
    const lines = readFileSync(thread, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatch(/^🦖pack1 [\w-]+$/);
      for (const secret of [peer.token_we_use, peer.token_for_them_to_use, 'private task']) expect(line).not.toContain(secret);
    }
    expect(carrierState(a.local.home, peer).data.received).toBe(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('relays only a ticketed card choice over the thread and shows the wide road in pack', async () => {
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    isolate(a, b);
    configureRoad(a, 0, { relay: 'B', relayId: b.local.id });
    configureRoad(b, 0, { notify: quietNotifier });
    const card = await create('Proceed?', ['Allow', 'No']);
    await a.checkIn();
    await b.checkIn();
    const [copy] = await listOpen(b.local.home);
    expect(copy.title).toBe('A: Proceed?');
    await answer(copy.id, 1, 'phone', b.local.home);
    await b.checkIn();
    await a.checkIn();
    expect(await readAnswer(card.id)).toMatchObject({ choice: 1, by: 'phone via B' });
    expect((await packStatus()).peers[0]).toMatchObject({ wide: 'wide road (imessage)', budget: '198/200 carrier sends left today' });
  });

  it('rejects tampering, replay, stale, unknown, self, unsigned, wrong recipient and oversized envelopes', async () => {
    const peer = isolate(a, b);
    const thread = configureRoad(b);
    const [sender] = peers(b.local.home);
    const expiry = Date.now() + 60_000;
    const text = JSON.stringify({ ping: randomUUID() });
    const valid = seal(a.local, peer, 1, expiry, text)!;
    const next = seal(a.local, peer, 2, expiry, text)!;
    const invalid = [next.slice(0, -4) + '!!!!', next.slice(0, -6) + (next.at(-6) === 'a' ? 'b' : 'a') + next.slice(-5),
      seal(a.local, peer, 3, Date.now() - 1, text), seal(a.local, { ...peer, id: 'x'.repeat(43) }, 4, expiry, text),
      seal({ ...a.local, id: 'x'.repeat(43) }, peer, 5, expiry, text), seal(b.local, sender, 6, expiry, text),
      'unsigned', '🦖pack1 ' + 'a'.repeat(4096), valid];
    put(root, 'thread', [valid, ...invalid].join('\n') + '\n');
    await b.checkIn();
    expect(carrierState(b.local.home, sender).data.received).toBe(1);
    expect(Number(readFileSync(statePath(b.local.home, 'dropped')))).toBe(invalid.length);
    expect(readFileSync(thread, 'utf8').trim().split('\n')).toHaveLength(invalid.length + 2);
    expect(seal(a.local, peer, 9, expiry, 'a'.repeat(4096))).toBeUndefined();
    expect(unseal(b.local, sender, inspectEnvelope(seal(a.local, peer, 2, expiry, text, true)!)!, 1)).toBe(text);
  });

  it('returns visit and find receipts over the carrier without sending holding bytes', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    const peer = isolate(a, b);
    configureRoad(a);
    configureRoad(b);
    put(b.local.home, 'agents/weather.js', 'description: "forecast"');
    addVisit('Connect the drive', { machine: 'B' });
    const query = await packFind({ words: 'forecast' });
    expect(query.hits).toEqual([]);
    await a.checkIn();
    await b.checkIn();
    await a.checkIn();
    await b.checkIn();
    expect(visitOffers(a.local.home, peer)).toEqual([]);
    expect((await packFind({ answers: query.id })).hits).toEqual([expect.stringContaining('weather.js on B')]);
    expect(findOffers(b.local.home, peers(b.local.home)[0])).toEqual([]);
    expect(existsSync(join(a.local.home, 'agents/weather.js'))).toBe(false);
  });

  async function lanCli(...args: string[]) {
    const cli = new Command();
    registerLanCommand(cli);
    await cli.parseAsync(['lan', ...args], { from: 'user' });
  }

  it('reports a real ping round trip and prefers direct and recent pull to the wide road', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const peer = isolate(a, b);
    configureRoad(a);
    configureRoad(b);
    await lanCli('route', 'B');
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('wide road (imessage)'));
    const test = lanCli('carriers', 'test', 'B');
    await a.checkIn();
    await b.checkIn();
    await a.checkIn();
    await test;
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/B round trip \d+ ms/));
    outbox(a.local.home, peer, true);
    await lanCli('route', 'B');
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('pull (recent check-in)'));
    updatePeer(a.local.home, peer.id, { ...peer, port: b.local.port });
    await lanCli('route', 'B');
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('direct'));
    await lanCli('carriers', 'status');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('199/200'));
  });

  it('prefers recent pull, retries explicit not-sent only, and counts ambiguous attempts against both limits', async () => {
    const peer = isolate(a, b);
    const home = a.local.home;
    const thread = configureRoad(a, 2);
    outbox(home, peer, true);
    enqueue(home, peer, newTicket(newClaim()), 'one');
    await a.checkIn();
    expect(outbox(home, peer)).toHaveLength(1);
    const now = Date.now() + 91_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    await a.checkIn();
    expect(carrierState(home, peer).data.last).toBe('not sent');
    configureRoad(a, 3);
    await a.checkIn();
    await a.checkIn();
    expect(carrierState(home, peer).data.last).toBe('ambiguous');
    expect(readFileSync(thread, 'utf8').trim().split('\n')).toHaveLength(1);
    for (let i = 2; i < 200; i++) {
      if (i % 6 === 0) {
        expect(reserve(home, peer, `blocked${i}`, now + day)).toBe('minute rate limit');
        clock.mockReturnValue(now + (i / 6) * 60_001);
      }
      expect(reserve(home, peer, String(i), now + day)).toBeUndefined();
    }
    expect(reserve(home, peer, 'overflow', now + day)).toBe('daily budget exhausted');
    expect(carrierState(home, peer).remaining).toBe(0);
  });

  it('borrows a carrier over pinned LAN, pulls the sealed reply, and names refusal and exhausted lender', async () => {
    const c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    try {
      const destination = isolate(a, c);
      connect(a, b);
      const thread = configureRoad(b);
      configureRoad(c);
      const [borrower] = peers(b.local.home);
      vi.stubEnv('OPENRAPPTER_HOME', b.local.home);
      await lanCli('carriers', 'lend', 'A', 'on');
      expect(peers(b.local.home)[0].lend).toBe(true);
      await lanCli('carriers', 'lend', 'A', 'off');
      vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
      put(a.local.home, 'config.json', JSON.stringify({ lan: { ...settings, port: a.local.port } }));
      vi.spyOn(bonjour, 'find').mockResolvedValue([]);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      await a.checkIn();
      expect(wideRoute(a.local.home, destination)).toBeUndefined();
      await lanCli('route', 'C');
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('B: lending refused'));
      updatePeer(b.local.home, borrower.id, { ...borrower, lend: true });
      await a.checkIn();
      expect(wideRoute(a.local.home, destination)?.label).toBe('wide road (imessage) via B');
      const ping = randomUUID();
      const marker = statePath(a.local.home, ping);
      put(a.local.home, `lan/carriers/${ping}`, c.local.id);
      queueWide(a.local.home, destination, { payload: { ping } }, Date.now() + 60_000);
      await a.checkIn();
      const line = readFileSync(thread, 'utf8').trim();
      const e = inspectEnvelope(line)!;
      expect(e.to).toBe(c.local.id);
      expect(unseal({ ...b.local, id: c.local.id }, borrower, e, 0)).toBeUndefined();
      await c.checkIn();
      await b.checkIn();
      await a.checkIn();
      expect(Number(readFileSync(marker))).toBeGreaterThan(0);
      const lender = peers(a.local.home).find(p => p.id === b.local.id)!;
      const request = async () => call(a.local, lender, 'peer.carry', {
        id: randomUUID(), send: 'imessage', line: seal(a.local, destination, 10, Date.now() + 60_000, '{}'),
      }, lender.token_we_use);
      const budget = carrierState(b.local.home, borrower);
      budget.data.times = Array(200).fill(Date.now());
      budget.write();
      expect((await request()).result).toEqual({ status: 'daily budget exhausted' });
      await a.checkIn();
      await lanCli('route', 'C');
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('B: daily budget exhausted'));
      updatePeer(b.local.home, borrower.id, borrower);
      expect((await request()).result).toEqual({ status: 'refused' });
    } finally { await c.stop(); }
  }, 15_000);

  it('derives capabilities and per-subnet names without exposing handles, commands or addresses', async () => {
    configureRoad(b, 0, { notify: 'secret-notifier' });
    const { home } = b.local;
    put(home, 'config.json', JSON.stringify({ ...config(home).data,
      homeostasis: { abilities: ['render', 'carrier:fake'], specialties: ['studio'] } }));
    mkdirSync(join(b.local.home, '.brainstem/src/rapp_brainstem/agents'), { recursive: true });
    const n = { family: 'IPv4' as const, internal: false, netmask: '255.255.255.0', mac: '', cidr: null };
    const interfaces = { nic: [{ ...n, address: '192.168.1.3' }, { ...n, address: '192.168.1.4' }] };
    const values = localAbilities(b.local.home, interfaces);
    const tools = ['ffmpeg', 'blender', 'git', 'nvidia-smi', 'gpu'];
    expect(values.filter(v => !tools.includes(v) && !v.startsWith('net:'))).toEqual([
      process.platform, process.arch, 'node', 'render', 'studio', 'carrier:imessage', 'notify',
      `os:${process.platform}`, 'runtime:node', 'runtime:python', 'tool-calls',
    ].sort());
    expect(values.filter(v => v.startsWith('net:'))).toEqual([expect.stringMatching(/^net:[a-f0-9]{12}$/)]);
    const own = holdings(home);
    expect(own.abilities).toContain('carrier:imessage');
    expect(own.facts.abilities).toEqual(own.abilities);
    await tend({ gateway: true, rhythm: 'pulse' }, home);
    const pulse = vitals(home)!;
    expect(pulse.abilities).toEqual(own.abilities);
    expect(bestMember([pulse], ['carrier:imessage', 'render', 'studio'])).toBe(pulse);
    connect(a, b);
    const hello = await helloDetails(a.local, peers(a.local.home)[0]);
    expect(hello.advert?.abilities).toEqual(pulse.abilities);
  });

  it('hands off over pull when only the lender can initiate LAN connections', async () => {
    const c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    try {
      const destination = isolate(a, c);
      connect(a, b, true);
      const thread = configureRoad(b);
      configureRoad(c);
      const [borrower] = peers(b.local.home);
      updatePeer(b.local.home, borrower.id, { ...borrower, lend: true });
      await b.checkIn();
      const ping = randomUUID();
      put(a.local.home, `lan/carriers/${ping}`, c.local.id);
      queueWide(a.local.home, destination, { payload: { ping } }, Date.now() + 60_000);
      await a.checkIn();
      expect(readFileSync(thread, 'utf8')).toBe('');
      await b.checkIn();
      await c.checkIn();
      await b.checkIn();
      expect(Number(readFileSync(statePath(a.local.home, ping)))).toBeGreaterThan(0);
    } finally { await c.stop(); }
  });

  it('offers stable certificate pins and applies a negotiated channel only after normal owner approval', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    const nic = { family: 'IPv4' as const, internal: false, address: host, netmask: '255.0.0.0', mac: '', cidr: null };
    const offers = channels(b.local, { nic: [nic, { ...nic, address: '10.0.0.2' }] });
    expect(offers).toHaveLength(2);
    const offer = offers.find(o => o.locator.includes(host))!;
    const again = await localPeer(b.local.home, { ...settings, port: b.local.port });
    expect(channels(again, { nic: [nic] })).toEqual([offer]);
    expect(offer.fingerprint).toBe(hash(new X509Certificate(b.local.tls.cert).raw));
    const fingerprint = 'ab'.repeat(32);
    expect((await acceptChannel(a.local, { ...offer, fingerprint, id: Buffer.from(fingerprint, 'hex').toString('base64url') })).code).toBe(4);
    expect(await listOpen()).toEqual([]);
    expect((await acceptChannel(a.local, offer, true)).code).toBe(4);
    expect(await listOpen()).toEqual([]);
    expect((await acceptChannel(a.local, { ...offer, locator: `lan://${host}:1` })).code).toBe(5);
    await expect(acceptChannel(a.local, { ...offer, locator: `${offer.locator}?key=bad` })).rejects.toThrow();
    const denied = acceptChannel(a.local, offer);
    await answer((await joinCards()).find(c => c.opts.length === 2)!.id, 2, 'cli');
    expect((await denied).code).toBe(3);
    expect((await acceptChannel(a.local, offer)).code).toBe(3);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + day + 1);
    const joining = acceptChannel(a.local, offer);
    await answer((await joinCards()).find(c => c.opts.length === 2)!.id, 1, 'cli');
    expect((await joining).code).toBe(0);
    vi.mocked(Date.now).mockRestore();
    const [peer] = peers(a.local.home);
    updatePeer(a.local.home, peer.id, { ...peer, port: 1 });
    configureRoad(a);
    put(root, 'thread', JSON.stringify({ channel: offer }) + '\n');
    await a.checkIn();
    expect(peers(a.local.home)[0].port).toBe(b.local.port);
    put(root, 'offers', `${JSON.stringify(offer)}\n${JSON.stringify(offer)}\n`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await watchChannels(a.local, `cat "${root}/offers"`);
    await watchChannels(a.local, `cat "${root}/offers"`);
    expect(log).toHaveBeenCalledTimes(1);
    expect(readdirSync(join(a.local.home, 'lan/channels'))).toHaveLength(1);
  }, 15_000);

  it('finds a pull-only checkout through B once, returning metadata and one late card', async () => {
    const c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    try {
      const home = a.local.home;
      vi.stubEnv('OPENRAPPTER_HOME', home);
      put(home, 'config.json', '{"lan":{"enabled":true,"name":"A"}}');
      connect(a, b);
      connect(b, c, true);
      const dir = join(c.local.home, 'projects/clouds');
      initRepo(dir, 'team');
      const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
      const head = git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit-tree', git('write-tree'), '-m', 'private');
      git('update-ref', 'HEAD', head);
      put(dir, 'unpublished.txt', 'secret data');
      addRepo(c.local.home, dir);
      addVisit('Enable LAN', { machine: 'MacBook' });
      const first = await packFind({ words: 'TEAM weather', kind: 'repo', notify: true });
      expect(first.hits).toEqual([]);
      expect(first.unreached[0]).toMatch(/MacBook.*known, no route.*visit .*Enable LAN/);
      expect(first.unreached[1]).toContain('Waiting for C via B, usually checks in every 30 s');
      const peer = peers(b.local.home).find(p => p.id === c.local.id)!;
      const [ask] = findOffers(b.local.home, peer);
      expect(ask.op).toBe('ask');
      await c.checkIn();
      const cli = new Command();
      registerPackCommand(cli);
      const print = vi.spyOn(console, 'log').mockImplementation(() => {});
      await cli.parseAsync(['pack', 'find', '--answers', first.id], { from: 'user' });
      const output = print.mock.calls.flat().join('\n');
      expect(output).toContain('repo:weather on C via B');
      expect(output).toContain(`projects/clouds · example.org/team/weather · ${git('branch', '--show-current')} · HEAD ${head} · 1 dirty · use there only`);
      expect(output).not.toContain('Waiting for C');
      expect(output).toContain('MacBook');
      put(dir, 'another.txt', 'not part of the original reply');
      const replay = await call(b.local, { ...peer, port: c.local.port }, 'peer.find', ask, peer.token_we_use);
      expect(JSON.stringify(replay.result)).not.toMatch(/secret data|private|unpublished|commits|branches|bytes|files|\/projects\//);
      expect(replay.result).toMatchObject({ answers: [{ hits: [{ repo: { dirty: 1 } }] }] });
      await c.checkIn();
      expect((await packFind({ answers: first.id })).hits).toHaveLength(1);
      expect((await listOpen(home)).filter(card => card.source === 'pack')).toHaveLength(1);
      expect(findOffers(b.local.home, peer)).toEqual([]);
    } finally { await c.stop(); }
  }, 20_000);

  it('turns a visit into a route at first check-in and names members with useful abilities', async () => {
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    put(a.local.home, 'config.json', '{"lan":{"enabled":true,"name":"A"}}');
    put(a.local.home, 'agents/link.js', 'description: "net:B carrier:hatch runtime:node"');
    addVisit('Join the pack', { machine: 'B' });
    const first = await packFind({ words: 'forecast' });
    expect(first.unreached[0]).toMatch(/B: known, no route.*Join the pack.*A \(net:B, carrier:hatch, runtime:node\)/);
    connect(a, b, true);
    put(b.local.home, 'agents/forecast.js', 'const privateText = "never returned"');
    await b.checkIn();
    const late = await packFind({ answers: first.id });
    expect(late.unreached).toEqual([]);
    expect(late.hits).toEqual([expect.stringContaining('agent:forecast.js on B')]);
  });

  it('brings a late reply back through the asker’s pull and waits for it without a second search', async () => {
    const c = (await startLan(join(root, 'c'), { ...settings, name: 'C' }, run, fake, host))!;
    try {
      vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
      put(a.local.home, 'config.json', '{"lan":{"enabled":true,"name":"A"}}');
      connect(b, a, true);
      connect(b, c, true);
      put(c.local.home, 'agents/clouds.js', 'description: "rain radar"');
      const first = packFind({ words: 'rain radar', wait: 5, notify: true });
      const child = peers(b.local.home).find(p => p.id === c.local.id)!;
      await vi.waitFor(() => expect(findOffers(b.local.home, child)).toHaveLength(1));
      await c.checkIn();
      const asker = peers(b.local.home).find(p => p.id === a.local.id)!;
      expect(findOffers(b.local.home, asker).some(m => m.op === 'answer' && m.answer.hits.length)).toBe(true);
      await a.checkIn();
      const result = await first;
      expect(result.hits).toEqual([expect.stringContaining('agent:clouds.js on C via B')]);
      expect(result.waiting).toBe(0);
      expect(findOffers(b.local.home, asker)).toEqual([]);
      expect((await listOpen()).some(card => card.source === 'pack')).toBe(false);
    } finally { await c.stop(); }
  }, 10_000);

  it('stops at three hops and names the unreachable fourth member', async () => {
    const extra = await Promise.all(['C', 'D', 'E'].map(async name =>
      (await startLan(join(root, name), { ...settings, name }, run, fake, host))!));
    try {
      const [c, d, e] = extra;
      vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
      put(a.local.home, 'config.json', '{"lan":{"enabled":true,"name":"A"}}');
      connect(a, b);
      connect(b, c);
      connect(c, d);
      connect(d, e);
      for (const server of [d, e]) put(server.local.home, 'agents/demo.js', 'description: "blue sky"');
      const result = await packFind({ words: 'blue sky' });
      expect(result.hits).toHaveLength(1);
      expect(result.hits[0]).toContain('on D via B via C');
      expect(result.unreached).toEqual([expect.stringMatching(/E: known, no route within 3 hops/)]);
      expect(existsSync(join(e.local.home, 'lan/find'))).toBe(false);
    } finally { await Promise.all(extra.map(server => server.stop())); }
  });

  it('collects an offline answer on outbound retry and keeps kind and description filtering local', async () => {
    const peer = await firewalled();
    put(a.local.home, 'agents/sky.js', 'description: "clear sky"');
    put(b.local.home, 'skills/rain/SKILL.md', 'description: "clear sky"');
    const first = await packFind({ words: 'clear sky', kind: 'skill' });
    expect(first.hits).toEqual([]);
    expect(first.unreached.join()).toContain('Waiting for B');
    b = (await startLan(b.local.home, { ...settings, name: 'B', port: peer.port }, run, fake, host))!;
    await vi.waitFor(async () => {
      const late = await packFind({ answers: first.id });
      expect(late.unreached).toEqual([]);
      expect(late.hits).toEqual([expect.stringContaining('skill:rain on B')]);
    }, { timeout: 5000 });
    expect((await listOpen()).some(card => card.source === 'pack')).toBe(false);
  });

  it('exchanges paged changes on one paired route, replays cleanly and rejects a forged author', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const rows = Array.from({ length: 260 }, (_, n) =>
      ({ kind: 'agent' as const, name: `a${n}.js`, copies: 1, sha256: hash(String(n)) }));
    append(a.local.home, changes(a.local.id, [], rows, Date.now()));
    append(b.local.home, changes(b.local.id, [], rows.slice(1), Date.now()));
    await exchangeDeltas(a.local, peer);
    await exchangeDeltas(a.local, peer);
    expect(history(a.local.home)).toHaveLength(519);
    expect(merge(history(a.local.home))).toEqual(merge(history(b.local.home)));
    const [first] = history(a.local.home);
    await expect(call(a.local, peer, 'peer.holdings', {
      since: 0, stream: { since: 0, deltas: [{ ...first, member: peer.id }], more: false },
    }, peer.token_we_use)).rejects.toThrow();
    expect(history(b.local.home)).toHaveLength(519);
  });

  it('runs sense and digest on paired machines without asking, folding or changing a selection', async () => {
    vi.spyOn(presence, 'idleSeconds').mockResolvedValue(300);
    await pair(a.local, target(), await show());
    const dream = vi.spyOn(DreamAgent.prototype, 'perform');
    for (const { local } of [a, b]) {
      put(local.home, 'config.json', JSON.stringify({
        lan: { enabled: true, name: local.name, port: local.port }, homeostasis: { minFreeGB: 0.001 },
      }));
      put(local.home, `agents/${local.name}.js`, local.name);
    }
    const before = (await listOpen()).map(c => c.id);
    for (const { local } of [a, b]) {
      await tend({ gateway: true, rhythm: 'pulse' }, local.home);
      await tend({ gateway: true, rhythm: 'sense' }, local.home);
    }
    const result = await tend({ gateway: true, rhythm: 'digest' }, a.local.home);
    expect(result.ran).toEqual(['digest']);
    expect(result.members.map(m => m.name)).toEqual(['A', 'B']);
    expect(merge(history(a.local.home))).toEqual(merge(history(b.local.home)));
    expect(dream.mock.calls).toEqual([[{ action: 'audit', dry_run: true }]]);
    expect((await listOpen()).map(c => c.id)).toEqual(before);
    expect(readdirSync(join(a.local.home, 'agents'))).toEqual(['A.js']);
    expect(config(a.local.home).data.absorb).toBeUndefined();
  });

  it('names the paired machine that cannot be reached, and says nothing once it answers', async () => {
    vi.spyOn(presence, 'idleSeconds').mockResolvedValue(300);
    await pair(a.local, target(), await show());
    put(a.local.home, 'config.json', JSON.stringify({ lan: { enabled: true, name: 'A', port: a.local.port }, homeostasis: { minFreeGB: 0.001 } }));
    const file = join(a.local.home, 'peers.json'), good = readFileSync(file, 'utf8');
    const waits = () => JSON.parse(readFileSync(join(a.local.home, 'homeostasis', 'state.json'), 'utf8')).waiting.heal?.map((w: { text: string }) => w.text);
    writeFileSync(file, JSON.stringify(JSON.parse(good).map((p: object) => ({ ...p, host: '127.0.0.1', port: 1 }))));
    const day = Date.now() + 86_400_000, clock = vi.spyOn(Date, 'now').mockImplementation(() => day);
    await tend({ gateway: true, rhythm: 'heal' }, a.local.home);
    expect(waits()).toContainEqual('B cannot be reached. Is it on, and in the same network?');
    clock.mockRestore();
    writeFileSync(file, good);
    await tend({ gateway: true, rhythm: 'heal' }, a.local.home);
    expect(waits()?.join() ?? '').not.toContain('reached');
    put(a.local.home, 'config.json', JSON.stringify({ lan: { enabled: false, name: 'A' }, homeostasis: { minFreeGB: 0.001 } }));
    await tend({ gateway: true, rhythm: 'heal' }, a.local.home);
    expect(waits()).toContainEqual(expect.stringContaining('The network part is off here'));
    writeFileSync(file, '{ damaged');
    await expect(tend({ gateway: true, rhythm: 'heal' }, a.local.home)).resolves.toMatchObject({ ran: ['heal'] });
  });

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
    await cli.parseAsync(['pack', '--all'], { from: 'user' });
    const output = log.mock.calls.flat().join('\n');
    for (const label of ['Paddocks', 'Gates', 'B: Checks in by itself', 'Ranger visits', 'Radio', 'Hatchery', '--join', '-Join']) {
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
    await saveConfig({ needs: { notify: quietNotifier } }, join(b.local.home, 'config.json'));
    const cli = new Command();
    registerNeedsCommand(cli);
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const relay = (...args: string[]) => cli.parseAsync(['needs', 'relay', ...args], { from: 'user' });
    await relay('B');
    return { relay, log };
  }

  it('checks in both ways for thirty minutes with an open card and a multi-batch fold', async () => {
    vi.stubEnv('HOME', root);
    await relayHomes();
    const home = a.local.home;
    for (let i = 0; i < 32; i++) put(b.local.home, `agents/item${i}.py`, `print(${i})`);
    await create('Keep open', ['OK'], { ttl: 3600 });
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const requests = vi.spyOn(ClientRequest.prototype, 'end');
    const replies = vi.spyOn(ServerResponse.prototype, 'writeHead');
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // A busy machine can hold the whole test up for a second, and a member then rightly says it stalled.
    const unexpected = () => warnings.mock.calls.map(([text]) => String(text)).filter(text => !text.startsWith('LAN gateway stalled'));
    async function tick(member: typeof a) {
      requests.mockClear();
      replies.mockClear();
      await member.checkIn();
      expect(replies.mock.calls.map(([status]) => status)).toEqual(requests.mock.calls.map(() => 200));
      const counts: Record<string, number> = {};
      for (const [body] of requests.mock.calls) {
        const { method } = JSON.parse(String(body));
        counts[method] = (counts[method] ?? 0) + 1;
      }
      return counts;
    }
    for (let i = 0; i <= 60; i++) {
      const left = await tick(a);
      if (i === 0) await answer(scanned(home, peers(home)[0])!.card!, 1, 'cli', home);
      const right = await tick(b);
      if (i === 0) {
        expect(left).toEqual({ 'peer.pull': 1, 'peer.holdings': 1, 'peer.card': 1 });
        expect(right).toEqual({ 'peer.pull': 1, 'peer.delivery': 1 });
      } else {
        expect(left).toEqual(i === 1 ? { 'peer.pull': 1, 'peer.fetch': 24 } : { 'peer.pull': 1 });
        expect(right).toEqual({ 'peer.pull': 1 });
      }
      now += interval;
    }
    expect(readdirSync(join(home, 'agents'))).toHaveLength(32);
    expect(await listOpen(b.local.home)).toMatchObject([{ title: 'A: Keep open' }]);
    expect(unexpected()).toEqual([]);
  }, 240_000); // Sixty real check-ins each way: 47 s on a quiet Windows machine, over 60 s on a busy one.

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

  it('keeps a relayed join answerable for hours, and explains a later lapse once on the phone', async () => {
    await relayHomes();
    const caller = await localPeer(join(root, 'new'), { ...settings, port: 18791 });
    const send = () => call(caller, { host, port: a.local.port }, 'peer.join',
      { id: caller.id, name: 'New', port: caller.port, token: freshToken() });
    await send();
    await a.checkIn();
    const [copy] = await listOpen(b.local.home);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600_000);
    await send();
    await a.checkIn();
    expect(await listOpen(b.local.home)).toEqual([copy]);
    clock.mockReturnValue(Date.now() + day);
    await a.checkIn();
    for (let i = 0; i < 2; i++) await expect(answer(copy.id, 1, 'phone', b.local.home)).rejects.toThrow('closed');
    expect((await listOpen(b.local.home)).map(c => c.id)).toEqual([`lapsed-${copy.id}`]);
    expect(peers(a.local.home)).toHaveLength(1);
  });

  it('forwards new file cards and phone answers on change without waiting for the next pull', async () => {
    await relayHomes();
    const original: Card = {
      v: 1, id: 'external', title: 'External', opts: [{ label: 'OK' }], created: Date.now() / 1000,
    };
    writeFileSync(join(await needsDir(), 'external.json'), JSON.stringify(original));
    const requests = vi.spyOn(ClientRequest.prototype, 'end');
    for (let i = 0; i < 35; i++) a.cardsChanged([original]);
    await vi.waitFor(async () => expect(await listOpen(b.local.home)).toHaveLength(1));
    expect(requests).toHaveBeenCalledTimes(1);
    await a.checkIn();
    expect(requests.mock.calls.map(([body]) => JSON.parse(String(body)).method)).toEqual(['peer.card', 'peer.pull']);
    const [copy] = await listOpen(b.local.home);
    await answer(copy.id, 1, 'sms', b.local.home);
    b.cardsChanged([]);
    await vi.waitFor(async () => expect(await readAnswer(original.id)).toMatchObject({ by: 'sms via B' }));
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', quietNotifier);
    await create('Local', ['OK']);
    vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', undefined);
    await a.checkIn();
    expect(await listOpen(b.local.home)).toEqual([]);
  });

  it('does not resend confirmed questions on each tick of sustained file changes', async () => {
    await relayHomes();
    const cards = await Promise.all(['One', 'Two', 'Three'].map(title => create(title, ['OK'])));
    await a.checkIn();
    expect(await listOpen(b.local.home)).toHaveLength(3);
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const requests = vi.spyOn(ClientRequest.prototype, 'end');
    for (let tick = 0; tick < 3; tick++) {
      for (let elapsed = 0; elapsed < interval; elapsed += 2000) {
        now += 2000;
        a.cardsChanged(cards);
      }
      await a.checkIn();
    }
    expect(requests.mock.calls.map(([body]) => JSON.parse(String(body)).method))
      .toEqual(['peer.pull', 'peer.pull', 'peer.pull']);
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
    if (posixModes) expect(statSync(join(a.local.home, 'lan', 'outbox', peer.id, `${item.id}.queued`)).mode & 0o777).toBe(0o600);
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

  it('says at once that an answer is too large when the member was never reached directly', async () => {
    run.mockResolvedValueOnce('x'.repeat(70_000));
    const peer = await firewalled();
    const waiting = remoteTask('B', 'big'); // Not marked as direct: calling back a member that only checks in would never end.
    await vi.waitFor(() => expect(outbox(a.local.home, peer)).toHaveLength(1));
    b = (await startLan(b.local.home, { ...settings, name: 'B' }, run, fake, host))!;
    await decide(1);
    await expect(waiting).resolves.toBe(tooLarge);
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
    // A queued task's card waits until a quarter of an hour before the task lapses (an hour by default), not five minutes.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_701_000);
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

  it.each([
    ['with the longest TTL', 'Answer: keep me'],
    ['when it is too large for a check-in', `Answer: keep me ${'x'.repeat(70_000)}`],
  ])('keeps the reply to a direct task readable when the waiting command never gets it, %s', async (_, whole) => {
    run.mockResolvedValueOnce(whole);
    await pair(a.local, target(), await show());
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const [peer] = peers(a.local.home);
    // Hold B's direct reply back: the sender runs nothing more, as if its command had been stopped.
    const end = ServerResponse.prototype.end;
    let release: (() => void) | undefined;
    vi.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      const send = () => Reflect.apply(end, this, args) as ServerResponse;
      if (release || !String(args[0]).includes('Answer: keep me')) return send();
      release = send;
      return this;
    });
    const waiting = remoteTask('B', 'keep me', { ttl: 86_400 });
    await decide(1);
    await vi.waitFor(() => expect(release).toBeDefined());
    const id = /outbox read (\S+)/.exec(said.mock.calls.flat().join('\n'))?.[1] ?? '';
    const read = async () => {
      const cli = new Command();
      registerLanCommand(cli);
      log.mockClear();
      await cli.parseAsync(['lan', 'outbox', 'read', id], { from: 'user' });
      return log.mock.calls.flat().join('\n');
    };
    expect(await read()).toBe('No answer yet.');
    // Not offered at once: a check-in must not claim the task ahead of the direct request.
    expect(outbox(a.local.home, peer, true)).toEqual([]);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + interval);
    if (whole.length > 65_000) {
      // B can't be called back just now: the answer stays pending instead of becoming an error.
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const there = visible.get(b.local.id)!;
      visible.set(b.local.id, { ...there, port: 1 });
      await b.checkIn();
      expect(await read()).toBe('No answer yet.');
      visible.set(b.local.id, there);
    }
    await b.checkIn();
    expect(await read()).toBe(whole);
    expect(run).toHaveBeenCalledTimes(1);
    release!();
    expect(await waiting).toBe(whole);
    expect(outbox(a.local.home, peer, true)).toEqual([]);
  });

  it('keeps an answer a check-in brought when the connection breaks after that, and still fetches a large one whole', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const item = newClaim(3600);
    noteDirect(a.local.home, peer, item, 'big');
    // The acknowledgement was lost, so the member says "too large" again: the saved answer stays, and it is not asked again.
    expect(directTask(a.local.home, peer, item.id)).toBe('big');
    expect(complete(a.local.home, peer, { id: item.id, answer: 'whole' })).toBe(true);
    expect(directTask(a.local.home, peer, item.id)).toBeUndefined();
    const sender = peers(b.local.home)[0];
    expect((await call(b.local, sender, 'peer.result', { id: item.id, answer: tooLarge }, sender.token_we_use)).result).toEqual({ ok: true });
    expect(savedAnswer(a.local.home, item.id)).toBe('whole');
    // Queued after a broken connection: offered at once, and still known to have been direct.
    const again = newClaim(3600);
    enqueue(a.local.home, peer, newTicket(again), 'big', true);
    expect(outbox(a.local.home, peer, true).map(t => t.id)).toEqual([again.id]);
    expect(directTask(a.local.home, peer, again.id)).toBe('big');
    // One that was only ever queued keeps the plain limit.
    const plain = newClaim(3600);
    enqueue(a.local.home, peer, newTicket(plain), 'big');
    outbox(a.local.home, peer, true);
    expect(directTask(a.local.home, peer, plain.id)).toBeUndefined();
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
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + interval);
    expect(outbox(a.local.home, peer, true)).toEqual([]);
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
      if (posixModes) expect(statSync(join(local.home, 'peers.json')).mode & 0o777).toBe(0o600);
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

  it('limits strangers and wrong tokens without spending a paired budget on the same address', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const c = await localPeer(join(root, 'c'), { ...settings, name: 'C' });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    for (let i = 0; i < 30; i++) await call(c, target(), 'peer.joinInfo', {});
    await expect(call(c, peer, 'peer.hello', {}, peer.token_we_use)).rejects.toMatchObject({ status: 429, retryAfter: '2' });
    await expect(call(a.local, target(), 'peer.joinInfo', {})).rejects.toMatchObject({ status: 429 });
    expect(lastSeenAt(a.local.home, peer)).toBeNull();
    await expect(call(a.local, peer, 'peer.hello', {}, freshToken())).rejects.toMatchObject({ status: 429 });
    await expect(helloDetails(a.local, peer)).resolves.toMatchObject({ name: 'B' });
    for (let i = 0; i < 16; i++) await expect(call(c, peer, 'peer.holdings', {}, peer.token_we_use))
      .rejects.toMatchObject({ status: 403 });
    await expect(call(c, peer, 'peer.holdings', {}, peer.token_we_use)).rejects.toMatchObject({ status: 429, retryAfter: '2' });
    await expect(call(a.local, peer, 'peer.holdings', {}, peer.token_we_use)).resolves.toHaveProperty('result.items');
  });

  it('keeps a pinned busy sighting through a missed probe, but only for the normal freshness window', async () => {
    await pair(a.local, target(), await show());
    const [peer] = peers(a.local.home);
    const now = Date.now() + 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    for (let i = 0; i < 30; i++) await call(a.local, target(), 'peer.joinInfo', {});
    await expect(call(a.local, peer, 'peer.joinInfo', {})).rejects.toMatchObject({ status: 429 });
    await b.stop();
    clock.mockReturnValue(now + interval);
    expect(await peerStatus(a.local, peer)).toMatchObject({ status: 'busy', lastSeen: now });
    clock.mockReturnValue(now + 3 * interval);
    expect(await peerStatus(a.local, peer)).toMatchObject({ status: 'offline', lastSeen: now });
  });

  it('tells a paired member what is open here, closes what it fixed, and tells nobody else', async () => {
    const { note, findings } = await import('../findings/index.js');
    const { gatherFindings, packFindings } = await import('../findings/pack.js');
    const item = note(b.local.home, 'stall', 'check-in', 'It stalled', 1000)!;
    await expect(call(a.local, target(), 'peer.findings', {})).rejects.toThrow('403');
    await pair(a.local, target(), await show());
    await gatherFindings(a.local.home, a.local);
    expect(packFindings(a.local.home)).toMatchObject([{ id: item.id, count: 1, from: ['B'] }]);
    await gatherFindings(a.local.home, a.local, [{ id: item.id, pr: 12, at: 2000 }]);
    expect(packFindings(a.local.home)).toEqual([]);
    expect(findings(b.local.home, true)[0].closed?.why).toMatch(/^fixed in #12, says /);
    const [peer] = peers(a.local.home);
    await expect(call(a.local, peer, 'peer.findings', { fixed: 'all' }, peer.token_we_use)).rejects.toThrow('403');
  });

  it('gives a transfer longer to answer than an ordinary call, and still gives up on it', async () => {
    const limit = vi.spyOn(AbortSignal, 'timeout');
    for (const [method, ms] of [['peer.fetch', 20_000], ['peer.holdings', 20_000], ['peer.pull', 5000], ['peer.hello', 5000]] as const) {
      limit.mockClear();
      await call(a.local, target(), method, {}).catch(() => {}); // Not paired: the answer does not matter here.
      expect(limit).toHaveBeenCalledWith(ms);
    }
  });

  it('has let go of its local connections when a stop ends, so it can start again at once', async () => {
    const idle = createConnection(socketPath(b.local.home)).resume();
    idle.on('error', () => {});
    await once(idle, 'connect');
    await new Promise(done => setTimeout(done, 100)); // Until the member has taken the connection too.
    const closed = once(idle, 'close').then(() => true);
    await b.stop();
    // On Windows an open connection keeps the pipe's name in use.
    expect(await Promise.race([closed, new Promise(done => setTimeout(done, 300, false))])).toBe(true);
    b = (await startLan(b.local.home, { ...settings, name: 'B' }, run, fake, host))!;
    expect(await call(a.local, target(), 'peer.joinInfo', {})).toBeTruthy();
  });

  it('answers hello, pull and joinInfo at once while a slow inventory scan runs, and says when a member is slow', async () => {
    await pair(a.local, target(), await show());
    const home = b.local.home;
    const [peer] = peers(a.local.home);
    put(home, 'skills/first/SKILL.md', 'description: first');
    let scans = 0;
    let running = 0;
    let most = 0;
    // Stands in for git across many checkouts. It ends when the test says so: a request that waited for it would never be answered,
    // on a quick machine and on a busy one.
    let go = () => {};
    let slow = Promise.resolve();
    const pause = () => { slow = new Promise(done => { go = done; }); };
    pause();
    const stop = serveHoldings(home, async dir => {
      most = Math.max(most, ++running);
      await slow;
      scans++;
      running--;
      return collect(dir);
    })!;
    try {
      // Before the first scan ends: an answer, holdings unknown, never a wait.
      expect((await helloDetails(a.local, peer, undefined)).digest).toBeUndefined();
      expect(quickHoldings(home, a.local.id)).toBeUndefined();
      expect(scanStatus(home)).toMatchObject({ ready: false });
      expect(running).toBe(1);
      go();
      const first = (await freshHoldings(home, a.local.id)).digest;
      expect(scans).toBe(1);
      expect((await helloDetails(a.local, peer, undefined)).digest).toBe(first);

      // A change is not seen by a request; an invalidation rescans in the background, one scan at a time.
      put(home, 'skills/second/SKILL.md', 'description: second');
      expect((await helloDetails(a.local, peer, undefined)).digest).toBe(first);
      pause();
      invalidate(home);
      invalidate(home);
      await vi.waitFor(() => expect(running).toBe(1), { timeout: 5000 });
      for (let round = 0; round < 3; round++) {
        expect((await helloDetails(a.local, peer, undefined)).digest).toBe(first);
        await call(a.local, peer, 'peer.pull', { name: 'A', digest: first }, peer.token_we_use);
        await call(a.local, peer, 'peer.joinInfo', {}, peer.token_we_use);
      }
      expect({ scans, running }).toEqual({ scans: 1, running: 1 });
      go();
      const next = (await freshHoldings(home, a.local.id)).digest;
      expect(next).not.toBe(first);
      expect((await helloDetails(a.local, peer, undefined)).digest).toBe(next);
      expect(most).toBe(1);
      expect(scanStatus(home)).toMatchObject({ ready: true });
    } finally {
      go();
      stop();
    }
    // Stopped serving: scans are inline again.
    expect(quickHoldings(home, a.local.id)?.digest).toBe(holdings(home, a.local.id).digest);

    // Connected and identified, then no reply in time: slow, not offline.
    const real = ServerResponse.prototype.end;
    const hold = vi.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (this: ServerResponse) { return this; });
    const late = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const control = new AbortController();
      setTimeout(() => control.abort(), 300);
      return control.signal;
    });
    expect(await peerStatus(a.local, peer)).toMatchObject({ status: 'slow' });
    late.mockRestore();
    hold.mockRestore();
    expect(ServerResponse.prototype.end).toBe(real);
  }, 20_000);

  it('reports pinned throttling as busy once per minute, without claiming a pull or blocking another pairing', async () => {
    const home = a.local.home;
    await relayHomes();
    const [peer] = peers(home);
    const c = await localPeer(join(root, 'c'), { ...settings, port: 18791, name: 'C' });
    await pair(c, target(), await show());
    let now = Date.now() + 180_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const news = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ask = () => call(a.local, peer, 'peer.joinInfo', {}, peer.token_we_use);
    for (let i = 0; i < 640; i++) await ask();
    await expect(ask()).rejects.toMatchObject({ status: 429, retryAfter: '1' });
    await expect(helloDetails(c, peers(c.home)[0])).resolves.toMatchObject({ name: 'B' });
    await a.checkIn();
    await a.checkIn();
    const requests = vi.spyOn(ClientRequest.prototype, 'end');
    a.cardsChanged([await create('Wait for next tick', ['OK'])]);
    expect((await tend({ gateway: true, rhythm: 'pulse' }, home)).members[0].pairings).toEqual(['B']);
    expect(lastSeenAt(home, peer)).toBe(now);
    expect(lastPull(home, peer)).toBeNull();
    expect(await peerStatus(a.local, peer)).toMatchObject({ status: 'busy', lastSeen: now });
    expect((await packChecks(home, fake)).find(c => c.name === 'Pack: B')?.message).toBe('refused: busy');
    expect(requests.mock.calls.map(([body]) => JSON.parse(String(body)).method))
      .toEqual(['peer.hello', 'peer.hello', 'peer.joinInfo']);
    expect(news.mock.calls.flat().filter(line => String(line).includes('LAN peer B busy'))).toHaveLength(1);
    // A warning would become a finding here, for what is no fault of this machine. That it was slow itself is one it may give.
    expect(warnings.mock.calls.flat().filter(line => !/^LAN gateway stalled \d+ ms/.test(String(line)))).toEqual([]);
    now += interval;
    await a.checkIn();
    expect(await listOpen(b.local.home)).toMatchObject([{ title: 'A: Wait for next tick' }]);
    expect(lastPull(b.local.home, peers(b.local.home).find(p => p.id === a.local.id)!)).toBe(now);
    updatePeer(b.local.home, a.local.id);
    await a.checkIn();
    expect(warnings).toHaveBeenLastCalledWith(expect.stringContaining('HTTP 403 (not allowed:'));
    expect((await packChecks(home, fake)).find(c => c.name === 'Pack: B')?.message).toBe('refused: not paired');
  }, 30_000);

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

  it('rejects a remote task still waiting for a second approval after Allow', async () => {
    connect(a, b);
    vi.stubEnv('OPENRAPPTER_HOME', a.local.home);
    await saveConfig({ lan: { ...settings, port: a.local.port } }, join(a.local.home, 'config.json'));
    vi.spyOn(bonjour, 'find').mockResolvedValue([]);
    run.mockResolvedValueOnce(blocked('pending'));
    const result = remoteTask('B', 'create');
    await decide(1);
    await expect(result).rejects.toThrow(/waiting for a second approval/i);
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

  it('says of a check-in that one of our own programs broke off that it failed here, once, and goes on', async () => {
    await pair(a.local, target(), await show());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const requests = vi.spyOn(ClientRequest.prototype, 'end').mockImplementation(function (this: ClientRequest) {
      return this.destroy(Object.assign(new Error('late'), { code: 'ETIMEDOUT', syscall: 'spawnSync git' }));
    });
    await a.checkIn();
    await a.checkIn();
    requests.mockRestore();
    const said = warn.mock.calls.flat().filter(line => String(line).startsWith('LAN check-in') || String(line).includes('did not answer'));
    expect(said).toEqual(['LAN check-in with B did not finish: git failed on this machine (ETIMEDOUT); retrying each check-in.']);
  }, 30_000);

  it('tells of a machine that sleeps without complaining, so that nobody is sent to mend this one', async () => {
    await pair(a.local, target(), await show());
    await b.stop();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await a.checkIn();
    await a.checkIn();
    expect(log.mock.calls.flat().filter(line => String(line).includes('LAN peer B did not answer'))).toHaveLength(1);
    expect(warn.mock.calls.flat()).toEqual([]);
  }, 30_000);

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

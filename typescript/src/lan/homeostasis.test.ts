import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DreamAgent } from '../agents/DreamAgent.js';
import * as visits from '../visits/index.js';
import * as following from '../update/follow.js';
import * as building from '../builder/watch.js';
import { create } from '../needs/index.js';
import { withGatewayLease } from '../cli/lease.js';
import { bestMember } from './abilities.js';
import { says } from '../update/says.js';
import { duringTask } from './activity.js';
import { scan, wanted } from './absorb.js';
import { collapseEvidence } from './collapse.js';
import { audit, digestHive, proposals } from './digest.js';
import { checkpoint, log, restore } from './fold.js';
import { dig, eligible, harvest, harvestList, job } from './harvest.js';
import { freshHoldings, hash, holdingFacts, holdings, quickHoldings, serveHoldings } from './holdings.js';
import { floor } from './inventory-cache.js';
import { availableMemory } from '../infra/memory.js';
import { ladder, restState, tend, watchHomeostasis } from './homeostasis.js';
import { runCommand, runIsolated, sandbox, scratch } from './judge-runner.js';
import { append, changes, history, merge } from './ledger.js';
import { resting } from './pack.js';
import { day, exclusive, folder, vitals } from './rest-store.js';
import { tidy } from './upkeep.js';

let home: string;
const a = 'a'.repeat(43), b = 'b'.repeat(43);
const item = { kind: 'agent' as const, name: 'rain.js', sha256: hash('rain'), copies: 2 };
const other = { ...item, sha256: hash('other') };
const now = Date.UTC(2026, 11, 21);
const configure = (opts: object) => writeFileSync(join(home, 'config.json'),
  JSON.stringify({ callsign: 'A', homeostasis: { minFreeGB: 0.001, ...opts } }));
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'rest-'));
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
  vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', '');
  vi.spyOn(visits, 'idleSeconds').mockResolvedValue(600);
  configure({});
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 8000 });
});

it('runs due gateway rhythms only while idle and stops with the gateway', async () => {
  vi.useFakeTimers();
  const stop = watchHomeostasis(home);
  await duringTask(() => vi.advanceTimersByTimeAsync(60_000));
  expect(existsSync(folder(home))).toBe(false);
  await vi.advanceTimersByTimeAsync(60_000);
  // A first pass takes over eight seconds on a busy Windows runner, also when all is well.
  await vi.waitFor(() => expect(vitals(home)?.gateway).toBe(true), 30_000);
  const time = vitals(home)?.time;
  stop();
  await vi.advanceTimersByTimeAsync(day);
  expect(vitals(home)?.time).toBe(time);
}, 60_000);

it('keeps up the light steps when memory is short, and leaves out the heavy ones', async () => {
  configure({ minFreeGB: 1e9 });
  vi.useFakeTimers();
  const stop = watchHomeostasis(home);
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(() => expect(vitals(home)?.reason).toBe('short of memory'), 10_000);
  stop();
  const { last, waiting } = JSON.parse(readFileSync(join(folder(home), 'state.json'), 'utf8'));
  expect(Object.keys(last)).toEqual(['pulse']);
  for (const heavy of ['tidy', 'sense', 'digest', 'harvest', 'build']) expect(waiting).not.toHaveProperty(heavy);
});

it('goes on with the light steps beside a task that does not end, takes no build then, and tells the pack', async () => {
  const follow = vi.spyOn(following, 'follow').mockResolvedValue([]);
  writeFileSync(join(home, 'config.json'), JSON.stringify({ callsign: 'A', homeostasis: { minFreeGB: 0.001 }, update: { mode: 'auto' } }));
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  let end = () => {};
  const task = duringTask(() => new Promise<void>(done => { end = done; }));
  const stop = watchHomeostasis(home);
  try {
    await vi.advanceTimersByTimeAsync(59 * 60_000);
    expect(vitals(home)).toBeUndefined(); // Somebody may be waiting for it: nothing gets in its way.
    expect(says(home).waits).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await vi.waitFor(() => expect(vitals(home)?.gateway).toBe(true), 30_000);
    expect(says(home).waits).toContain('A task has been running here since');
    expect(follow).not.toHaveBeenCalled(); // The restart would cut it off.
  } finally { stop(); end(); await task; }
  expect(says(home).waits).toBeUndefined(); // At once, not when nobody is at the machine next.
  vi.useRealTimers();
  await tend({ gateway: true });
  expect(follow).toHaveBeenCalledOnce();
}, 60_000);

it('takes a build with less free memory than the other steps need, by a limit of its own', async () => {
  const follow = vi.spyOn(following, 'follow').mockResolvedValue([]);
  const spare = async (update: object) => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ callsign: 'A', homeostasis: { minFreeGB: 1e9 }, update }));
    follow.mockClear();
    expect((await tend({ gateway: true })).members[0].reason).toBe('short of memory');
    expect(follow).toHaveBeenCalledOnce();
    return follow.mock.calls[0][3];
  };
  expect(await spare({ minFreeGB: 0.001 })).toBe(true);
  expect(await spare({ minFreeGB: 1e9 })).toBe(false);
});

it('lets the builder see a task that began while it looked for something to do', async () => {
  const tendAll = vi.spyOn(building, 'tendAll').mockResolvedValue([]);
  await tend({ gateway: true });
  const ready = tendAll.mock.calls[0][5]!;
  expect(ready()).toBe(true);
  await duringTask(async () => expect(ready()).toBe(false));
});

it('saves nothing an older build cannot read while the builder is off', async () => {
  mkdirSync(folder(home), { recursive: true });
  writeFileSync(join(folder(home), 'state.json'), JSON.stringify({ waiting: { build: [] } }));
  vi.spyOn(visits, 'idleSeconds').mockResolvedValue(600);
  await tend({ gateway: true });
  expect(readFileSync(join(folder(home), 'state.json'), 'utf8')).not.toContain('"build"');
});

it('never scans inline while serving: a failed first scan means not ready, and is tried again soon', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let scans = 0;
  const stop = serveHoldings(home, async () => {
    if (!scans++) { vi.setSystemTime(Date.now() + 120_000); throw new Error('spawnSync git ETIMEDOUT'); }
    return { items: [], hidden: [], facts: holdingFacts(home), paths: [] };
  })!;
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(quickHoldings(home)).toBeUndefined();
    expect(() => holdings(home)).toThrow('has not finished');
    const { ran } = await tend({ gateway: true }); // The pass goes on without the steps that need the list.
    expect(ran).toContain('pulse');
    expect(ran).not.toContain('sense');
    await vi.advanceTimersByTimeAsync(floor); // Not five times the two minutes the failed one took.
    expect(scans).toBe(2);
    expect((await freshHoldings(home)).items).toEqual([]);
  } finally { stop(); }
  expect(holdings(home).items.length).toBeGreaterThan(0); // Outside a gateway it scans when asked, as before.
});

it('counts cached files as available on a Mac, not what programs use, and falls back to free without an answer', async () => {
  const quarter = Math.floor(totalmem() / 4 / 16384);
  expect(await availableMemory('darwin', () => `16384\n${quarter}\n${quarter}\n${quarter}\n`)).toBeGreaterThanOrEqual(3 * quarter * 16384);
  for (const odd of [() => '', () => '16384\n1\n1', () => `16384\n${9 * quarter}\n1\n1`, () => 'unknown oid', () => { throw new Error('no sysctl'); }]) {
    expect(await availableMemory('darwin', odd)).toBeLessThan(totalmem());
  }
  if (process.platform === 'darwin') {
    let answered = false;
    setImmediate(() => { answered = true; });
    expect(await availableMemory()).toBeGreaterThan(freemem() * 0.5);
    expect(answered).toBe(true); // The gateway goes on while the system is asked.
  }
  expect(await availableMemory('linux', () => `16384\n${quarter}\n${quarter}\n${quarter}`)).toBeLessThan(totalmem());
});

it('goes on after a rollback from a build that saved a resting step this one does not have', () => {
  mkdirSync(folder(home), { recursive: true });
  writeFileSync(join(folder(home), 'state.json'), JSON.stringify({ last: { pulse: 5, future: 7 },
    waiting: { future: [], tidy: [{ text: 'look', since: 1 }] }, projects: ['kept'] }));
  expect(restState(home)).toMatchObject({ last: { pulse: 5 }, waiting: { tidy: [{ text: 'look', since: 1 }] }, projects: ['kept'] });
  expect(JSON.stringify(restState(home))).not.toContain('future');
  // A known step holding nonsense is still an error, as before.
  writeFileSync(join(folder(home), 'state.json'), JSON.stringify({ last: { pulse: 'soon' } }));
  expect(() => restState(home)).toThrow();
  rmSync(join(folder(home), 'state.json'));
  expect(restState(home)).toMatchObject({ last: {}, waiting: {} });
});

it('orders owner steps by age then length', () => {
  writeFileSync(join(home, 'visits.json'), JSON.stringify(['later', 'longer', 'a'].map((what, n) =>
    ({ id: String(n), what, added: n ? 1 : 2, machine: 'A' }))));
  expect(resting(home, [], s => s).waiting.map(w => w.text)).toEqual(['A: a', 'A: longer', 'A: later']);
});

it('merges by key independent of arrival order and flags both contradictory records', () => {
  const first = changes(a, [], [item, other], now);
  const second = changes(b, [], [item], now);
  const rows = [...first, ...second];
  expect(merge([...rows, ...second])).toEqual(merge([...rows].reverse()));
  expect(collapseEvidence(merge(rows).view).get('agent:rain.js')?.get(item.sha256)).toBe(4);
  const conflict = { ...first[0], copies: 5 };
  const merged = merge([conflict, ...rows, conflict]);
  expect(merged.contradictions).toHaveLength(2);
  expect(merged.ledger).toHaveLength(4);
  expect(merged).toEqual(merge([...rows, conflict]));
});

it('keeps changed and gone history while projecting current versions and copies', () => {
  const first = changes(a, [], [item], now);
  const next = changes(a, first, [other], now);
  expect(next.map(d => d.change)).toEqual(['changed']);
  const past = [...first, ...next];
  expect(merge(past).view).toEqual(next);
  const gone = changes(a, past, [], now);
  expect(gone[0]).toMatchObject({ change: 'gone', copies: 0 });
  expect(merge([...gone, ...past])).toMatchObject({ view: [], ledger: [...past, ...gone] });
});

it('does not raise a card, install, select or write outside homeostasis; repeats leave all mtimes intact', async () => {
  mkdirSync(join(home, 'agents'));
  writeFileSync(join(home, 'agents', 'rain.js'), 'rain');
  const snapshot = () => readdirSync(home, { recursive: true, encoding: 'utf8' }).sort()
    .filter(f => statSync(join(home, f)).isFile()).map(f => [f.replaceAll('\\', '/'), statSync(join(home, f)).mtimeMs]);
  const before = snapshot();
  await tend({ gateway: true, dryRun: true });
  expect(snapshot()).toEqual(before);
  const first = await tend({ gateway: true });
  expect(first.ran).toContain('sense');
  expect(first.ran).not.toContain('digest');
  const after = snapshot();
  expect(after.filter(([f]) => !String(f).startsWith('homeostasis/'))).toEqual(before);
  await tend({ gateway: true });
  expect(snapshot()).toEqual(after);
  expect(history(home).find(d => d.name === item.name)?.change).toBe('new');
  expect(vitals(home)?.level).toBe('safe');
  expect(resting(home, [], s => s).waiting.map(w => w.text)).not.toContainEqual(expect.stringMatching(/pair|reached/i)); // One computer alone lacks nothing.
});

it('keeps ask and automatic folds out of a tending pass', async () => {
  const peer = { id: b, name: 'B', host: 'localhost', port: 1234, paired_at: new Date(now).toISOString(),
    token_for_them_to_use: hash('issued'), token_we_use: hash('used') };
  writeFileSync(join(home, 'peers.json'), JSON.stringify([peer]));
  const remote = join(home, 'there');
  mkdirSync(join(remote, 'agents'), { recursive: true });
  writeFileSync(join(remote, 'agents', item.name), 'rain');
  await exclusive(home, async () => {
    expect((await scan(home, peer, holdings(remote))).missing).toContain('agent:rain.js');
    expect(wanted(home, peer)).toEqual([]);
  });
  expect(resting(home, [], s => s).waiting[0].text).toContain('rain.js');
  expect(readdirSync(home).sort()).toEqual(['config.json', 'homeostasis', 'peers.json', 'there']);
});

it('enforces both disable switches', async () => {
  configure({ enabled: false });
  expect(await tend()).toMatchObject({ disabled: true });
  configure({});
  vi.stubEnv('OPENRAPPTER_NO_HOMEOSTASIS', '1');
  expect(await tend()).toMatchObject({ disabled: true });
  expect(existsSync(folder(home))).toBe(false);
});

it('drops immediately on activity or low memory, and tidies rather than harvesting on low disk', async () => {
  configure({ minDiskGB: 1e9 });
  const result = await tend({ gateway: true });
  expect(result.ran).toContain('tidy');
  expect(result.ran).not.toContain('harvest');
  expect(result.members[0].reason).toBe('short of disk');
  configure({ minFreeGB: 1e9 });
  expect((await tend({ gateway: true })).members[0].reason).toBe('short of memory');
  configure({});
  await duringTask(async () => expect((await tend({ gateway: true })).members[0].reason).toBe('owner active'));
  expect(ladder({ gateway: true, memory: true, disk: true, active: false, paired: false,
    listed: true, digested: true, safe: true }).level).toBe('safe');
});

it('shelves verified bytes before rotating, skipping linked files and open cards', async () => {
  configure({ logBytes: 2 });
  await create('expired', ['no'], { id: 'old', ttl: -1 });
  await create('open', ['yes'], { id: 'open' });
  writeFileSync(join(home, 'gateway.log'), 'large');
  mkdirSync(join(home, 'scratch'));
  const scratch = join(home, 'scratch', 'old');
  writeFileSync(scratch, 'notes');
  utimesSync(scratch, 1, 1);
  writeFileSync(join(home, 'scratch', 'journal.json'), '{}');
  utimesSync(join(home, 'scratch', 'journal.json'), 1, 1);
  // A file link needs a privilege on Windows; a folder junction needs none and is reported as a link the same way.
  if (process.platform === 'win32') symlinkSync(folder(home), join(home, 'scratch', 'link'), 'junction');
  else symlinkSync(join(home, 'config.json'), join(home, 'scratch', 'link'));
  expect(await tidy(home, Date.now(), false)).toEqual(['needs/old.json', 'gateway.log', 'scratch/journal.json', 'scratch/old']);
  expect(readFileSync(join(folder(home), 'shelf', hash('large'), 'gateway.log'), 'utf8')).toBe('large');
  expect(statSync(join(home, 'gateway.log')).size).toBe(0);
  expect(existsSync(join(home, 'needs', 'open.json'))).toBe(true);
  expect(existsSync(join(home, 'scratch', 'link'))).toBe(true);
  writeFileSync(scratch, 'notes');
  utimesSync(scratch, 1, 1);
  writeFileSync(join(folder(home), 'shelf', hash('notes'), 'scratch_old'), 'damaged');
  await expect(tidy(home, Date.now(), false)).rejects.toThrow('verification');
  expect(readFileSync(scratch, 'utf8')).toBe('notes');
});

it('pins Dream to audit, never dream or prune, and never includes memory excerpts', async () => {
  const data = JSON.stringify({ a: { message: 'private text', timestamp: '2000-01-01', importance: 1 } });
  writeFileSync(join(home, 'memory.json'), data);
  const spy = vi.spyOn(DreamAgent.prototype, 'perform');
  expect(await audit(home)).toMatchObject({ stale_pruned: 1 });
  expect(spy.mock.calls).toEqual([[{ action: 'audit', dry_run: true }]]);
  expect(readFileSync(join(home, 'memory.json'), 'utf8')).toBe(data);
});

it('reports a memory file it cannot read, and finishes the digest', async () => {
  await tend({ gateway: true, rhythm: 'pulse' });
  writeFileSync(join(home, 'memory.json'), '{"a": {"message": "priv');
  const report = await digestHive(home, [vitals(home)!], now);
  expect(report.symptoms).toContainEqual(expect.stringContaining('memory.json cannot be read'));
  expect(report.audit).toEqual({});
  expect(readFileSync(join(folder(home), 'digest.json'), 'utf8')).not.toContain('priv');
  expect(readFileSync(join(home, 'memory.json'), 'utf8')).toBe('{"a": {"message": "priv');
});

it('only shelves restored checkpoints past the cutoff and respects a gateway lease', async () => {
  const old = checkpoint(home, undefined, []);
  restore(home, old.id);
  const active = checkpoint(home, undefined, []);
  expect(await tidy(home, Date.now(), false)).toEqual([]);
  expect(await tidy(home, Date.now() + 31 * day, false)).toEqual([`absorb/checkpoints/${old.id}/journal.json`]);
  expect(log(home).map(j => j.id)).toEqual([active.id]);
  const touch = vi.fn();
  await withGatewayLease(async () => expect(await withGatewayLease(touch)).toBe(false));
  expect(touch).not.toHaveBeenCalled();
  expect(await withGatewayLease(touch)).toBe(true);
});

it('only notifies once per changed UTC day and reports prolonged symptoms', async () => {
  // A Node script: macOS and Linux run it through its first line, Windows hands it to Node (needs/launch.ts).
  const notifier = join(home, 'notify.mjs');
  writeFileSync(notifier, `#!${process.execPath}
import { appendFileSync } from 'node:fs';
appendFileSync(process.env.OPENRAPPTER_DIGEST + '.sent', process.argv[2] + '\\n');
`, { mode: 0o700 });
  vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', notifier);
  configure({ notice: true });
  await tend({ gateway: true, rhythm: 'pulse' });
  const self = { ...vitals(home)!, belowSince: now - day };
  const report = await digestHive(home, [self], now);
  expect(report.symptoms).toContain('A below Belonging for a day');
  const sent = join(folder(home), 'digest.json.sent');
  expect(existsSync(sent)).toBe(false);
  append(home, changes(self.id, [], [item], now));
  await digestHive(home, [self], now);
  append(home, changes(self.id, history(home), [other], now + 1));
  await digestHive(home, [self], now + 1);
  await digestHive(home, [self], now + day);
  expect(readFileSync(sent, 'utf8')).toBe('digest\n');
  expect(existsSync(join(home, 'needs'))).toBe(false);
});

it('validates proposals against the view and never proposes copying a specialty', async () => {
  await tend({ gateway: true, rhythm: 'pulse' });
  const self = vitals(home)!;
  const peer = { ...self, id: b, name: 'B', specialties: [item.name] };
  const view = changes(b, [], [item], now);
  append(home, view);
  const p = { action: 'assimilate', member: b, target: self.id, name: item.name, kind: item.kind, sha256: item.sha256 };
  expect(() => proposals({ proposals: [p] }, view, [self, peer])).toThrow();
  expect((await digestHive(home, [self, peer], now)).proposals).toEqual([]);
  peer.specialties = [];
  expect(proposals({ proposals: [p] }, view, [self, peer])).toHaveLength(1);
  expect(() => proposals({ proposals: [{ ...p, command: 'run' }] }, view, [self, peer])).toThrow();
  expect(() => proposals({ proposals: [{ ...p, sha256: hash('missing') }] }, view, [self, peer])).toThrow();
});

it('restricts classes and paid work and prefers the specialist', () => {
  const j = job.parse({ class: 'local', name: 'render', needs: ['blender'], minutes: 2, command: 'blender' });
  for (const kind of ['publish', 'delete', 'other-owner', 'card']) expect(eligible(job.parse({ ...j, class: kind }), true)).toBe(false);
  expect(eligible({ ...j, paid: true }, false)).toBe(false);
  expect(eligible({ ...j, modelSignIn: true }, false)).toBe(false);
  expect(eligible({ ...j, source: 'accepted', paid: true }, true)).toBe(false);
  expect(eligible({ ...j, paid: true }, true)).toBe(true);
  expect(bestMember([{ id: a, specialties: [], abilities: j.needs }, { id: b, specialties: j.needs, abilities: j.needs }], j.needs).id).toBe(b);
});

async function sandboxFixtures() {
  // As in collapse.test.ts, a nested OS sandbox may be forbidden in CI.
  try { await scratch(dir => runIsolated(dir, [process.execPath, '-v'], 0)); }
  catch (error) {
    if (!(error instanceof Error) || !/sandbox_apply: Operation not permitted|bwrap.*(?:ENOENT|not permitted|namespace)|no supported OS sandbox/i.test(error.message)) throw error;
    vi.spyOn(sandbox, 'launch').mockImplementation((dir, [node, ...args]) => {
      if (node !== process.execPath) throw Error('Node fixtures only');
      const flag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';
      return [node, flag, `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`, ...args];
    });
  }
}

it('keeps work in the draft directory, stops on return and leaves the job resumable', async () => {
  await sandboxFixtures();
  await tend({ gateway: true, rhythm: 'pulse' });
  const self = vitals(home)!;
  const backlog = folder(home, 'backlog');
  mkdirSync(backlog);
  const write = (command: string) => writeFileSync(join(backlog, 'a.json'), JSON.stringify({
    name: 'away', class: 'local', needs: ['node'], minutes: 1, command,
  }));
  write(`node -e "setTimeout(()=>{},30000)"`);
  let checks = 0;
  expect(await harvest(home, self, [self], () => ++checks === 1, false)).toMatchObject({ paused: 'away' });
  expect(harvestList(home)).toEqual([]);
  write(`node -e "require('fs').writeFileSync('draft','ok');require('fs').writeFileSync('${home}/escape','bad')"`);
  await harvest(home, self, [self], () => true, false);
  expect(existsSync(join(home, 'escape'))).toBe(false);
  expect(readFileSync(join(folder(home), 'harvest/away/work/draft'), 'utf8')).toBe('ok');
  // macOS refuses the outside write (non-zero exit); Linux bwrap lets it land in a throwaway filesystem (exit 0).
  // Either way nothing reached the real disk, which the first assertion proves.
  expect(harvestList(home)[0].name).toBe('away');
});

it('asks one idle question at a time, and an answer after the program ended stops nothing', async () => {
  let asked = 0;
  let reply: (idle: boolean) => void = () => {};
  const kill = vi.spyOn(process, 'kill');
  const ran = await runCommand([process.execPath, '-e', 'setTimeout(()=>{},1800)'], '', 20_000, () => {
    asked++;
    return new Promise<boolean>(done => { reply = done; });
  });
  expect(ran.code).toBe(0);
  expect(asked).toBe(1);
  reply(false);
  await new Promise(done => setImmediate(done));
  expect(kill).not.toHaveBeenCalled();
});

it('reports loose authored files locally and only hashes in the hive', async () => {
  const root = join(home, 'projects');
  mkdirSync(join(root, 'loose'), { recursive: true });
  writeFileSync(join(root, 'loose', 'essay.md'), 'essay');
  writeFileSync(join(root, 'another.txt'), 'essay');
  configure({ roots: [root] });
  const report = await dig(home, a, new Set([hash('essay')]), false, () => true);
  expect(report.projects[0].status).toBe('not a repo');
  expect(report.files.map(f => f.known)).toEqual([true, true]);
  expect(history(home)).toMatchObject([{ kind: 'loose', copies: 2, sha256: hash('essay') }]);
  expect(JSON.stringify(history(home))).not.toContain('essay');
  expect(readFileSync(join(root, 'loose', 'essay.md'), 'utf8')).toBe('essay');
});

it('passes reports on stdin and rejects cold-store claims outside the report', async () => {
  await sandboxFixtures();
  const root = join(home, 'work');
  mkdirSync(root);
  writeFileSync(join(root, 'draft.txt'), 'draft');
  const tool = join(home, 'store.cjs');
  configure({ roots: [root], coldStore: `node "${tool}"` });
  writeFileSync(tool, `console.log(JSON.stringify({stored:['${hash('unlisted')}']}))`);
  await expect(dig(home, a, new Set(), false, () => true)).rejects.toThrow();
  expect(existsSync(join(folder(home), 'cold-store.json'))).toBe(false);
  writeFileSync(tool, `const {files}=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify({stored:[files[0].sha256]}))`);
  await dig(home, a, new Set(), false, () => true);
  expect(JSON.parse(readFileSync(join(folder(home), 'cold-store.json'), 'utf8'))).toEqual({ stored: [hash('draft')] });
});

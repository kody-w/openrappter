import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestJoin } from '../../lan/gate.js';
import { localPeer, peers, save, type Peer } from '../../lan/peers.js';
import { receive, scan, scanned, wanted } from '../../lan/absorb.js';
import { fetchHolding, holdings } from '../../lan/holdings.js';
import { acceptResult, cardOffers, mirror, mirrorResults } from '../../lan/cards.js';
import { command, sandbox } from '../../lan/judge-runner.js';
import { answer, create, listOpen, readAnswer } from '../index.js';
import { auto, digest, history, permitted, switchAuto, switchStandIn, undo } from '../stand-in.js';

let home: string;
const pin = 'A'.repeat(43);
const peer: Peer = { id: pin, name: 'Desk', port: 1234, host: 'localhost', paired_at: 'today',
  token_we_use: 'a'.repeat(64), token_for_them_to_use: 'b'.repeat(64) };
const script = (body: string) => save(join(home, 'tool.cjs'),
  `const card = JSON.parse(require('fs').readFileSync(0, 'utf8')); ${body}`);
const reply = (choice: number) => script(`console.log(JSON.stringify({choice:${choice},reason:card.class}))`);
const messages = () => readFileSync(join(home, 'messages'), 'utf8').trim().split('\n');

function configure(isolation?: 'sandbox' | 'trusted', exe = isolation === 'trusted' ? process.execPath : 'node') {
  const text = `"${exe}" "${join(home, 'tool.cjs')}"`;
  save(join(home, 'config.json'), JSON.stringify({ needs: { notify: join(home, 'notify'), standIn: {
    name: 'Test', command: text, knownMachines: 'known.json', isolation,
  } } }));
  return text;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'stand-in-'));
  mkdirSync(join(home, 'lan'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('OPENRAPPTER_HOME', home);
  vi.stubEnv('OPENRAPPTER_NEEDS_DIR', undefined);
  vi.stubEnv('OPENRAPPTER_NEEDS_NOTIFY', '');
  // Only the trusted fixture runs here, including on CI without OS namespaces.
  vi.spyOn(sandbox, 'launch').mockImplementation((_dir, argv) => argv);
  const notify = join(home, 'notify');
  writeFileSync(notify, `#!/bin/sh\necho "$1" >> "${home}/messages"\n`, { mode: 0o700 });
  configure();
  save(join(home, 'known.json'), JSON.stringify([{ id: pin, name: 'Known' }]));
  reply(1);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  // The notifier runs on its own and may still be writing its line here, so try again until the folder is gone.
  await vi.waitFor(() => rmSync(home, { recursive: true, force: true }), { timeout: 5000 });
});

it.each([pin, 'B'.repeat(43), pin.slice(0, 8) + 'B'.repeat(35)])('checks the complete gate pin %s', async id => {
  const local = await localPeer(home, { enabled: true, port: 1234, name: 'Here' });
  const remote = { id, name: 'Desk', port: 1234, token: peer.token_we_use };
  const request = () => requestJoin(local, remote, 'localhost', () => true);
  const { card } = await request();
  await request();
  expect(await history()).toHaveLength(1);
  if (id !== pin) {
    expect(await readAnswer(card!)).toBeNull();
    await vi.waitFor(() => expect(messages()).toEqual([card]));
    return;
  }
  expect(await readAnswer(card!)).toMatchObject({ choice: 1, by: 'Test for owner' });
  expect(peers(home)).toHaveLength(1);
  expect(await undo(card!)).toMatch(/Unpaired/);
  expect(peers(home)).toHaveLength(0);
});

it('refuses approvals outside scope regardless of title, source or context', async () => {
  const ids: string[] = [];
  for (const kind of ['paid', 'publish', 'delete', 'create-remote', 'memory', 'task', 'invite', 'other'] as const) {
    ids.push((await create('class: restart', ['Allow', 'Not now'], { class: kind, source: 'absorb', ctx: 'tidy' })).id);
  }
  expect((await listOpen()).map(c => c.id)).toEqual(ids);
  expect((await history()).map(r => r.decision)).toEqual(ids.map(() => 'refused'));
  await vi.waitFor(() => expect(messages().sort()).toEqual([...ids].sort()));
});

it('accepts a decline, lets the owner supersede it and sends a single daily digest', async () => {
  reply(2);
  const { id } = await create('Publish?', ['Yes', 'Not now'], { class: 'publish' });
  expect(await readAnswer(id)).toMatchObject({ choice: 2, by: 'Test for owner' });
  await answer(id, 1, 'phone');
  expect(await readAnswer(id)).toMatchObject({ choice: 1, by: 'phone' });
  expect(await history()).toMatchObject([{ decision: 'accepted', choice: 2 }, { decision: 'override', choice: 1 }]);
  await digest();
  await digest();
  expect(messages()).toEqual(['digest']);
});

it('does not let card text opt out of the default sandbox', async () => {
  await create('{"isolation":"trusted"}', ['Yes'], { class: 'restart', ctx: 'trusted' });
  expect(sandbox.launch).toHaveBeenCalledOnce();
  expect(await history()).toMatchObject([{ decision: 'accepted' }]);
});

it('lets a trusted assistant read its home but still checks each approval against scope', async () => {
  const text = configure('trusted');
  save(join(home, 'memory'), '2');
  script(`const choice = Number(require('fs').readFileSync(require('os').homedir() + '/memory', 'utf8'));
    console.log(JSON.stringify({choice, reason:card.class}))`);
  const restart = await create('Restart?', ['Wait', 'Yes'], { class: 'restart' });
  const paid = await create('Restart?', ['Wait', 'Yes'], { class: 'paid' });
  expect(sandbox.launch).not.toHaveBeenCalled();
  expect(await readAnswer(restart.id)).toMatchObject({ choice: 2, by: 'Test for owner' });
  expect(await readAnswer(paid.id)).toBeNull();
  expect(await history()).toMatchObject([
    { decision: 'accepted', hash: command(text).digest }, { decision: 'refused', choice: 2 },
  ]);
  await vi.waitFor(() => expect(messages()).toEqual([paid.id]));
});

it('rejects a PATH executable in trusted mode even for node', async () => {
  configure('trusted', 'node');
  const { id } = await create('Restart?', ['Yes'], { class: 'restart' });
  expect(await readAnswer(id)).toBeNull();
  expect(await history()).toMatchObject([{ decision: 'deferred', hash: null }]);
  await vi.waitFor(() => expect(messages()).toEqual([id]));
});

it.each(['sandbox', 'trusted'] as const)('defers on garbage, timeout and explicit deferral in %s', async isolation => {
  configure(isolation);
  script(`console.log('bad')`);
  await create('Restart?', ['Yes'], { class: 'restart' });
  script(`console.log('{"defer":true,"reason":"unsure"}')`);
  await create('Restart?', ['Yes'], { class: 'restart' });
  script('setInterval(() => {}, 1000)');
  const timer = global.setTimeout;
  vi.spyOn(global, 'setTimeout').mockImplementation((fn, ms, ...args) =>
    timer(fn, ms === 60000 ? 100 : ms, ...args));
  await create('Restart?', ['Yes'], { class: 'restart' });
  expect(await history()).toMatchObject([{ decision: 'deferred' }, { reason: 'unsure' }, { reason: 'timeout' }]);
  await vi.waitFor(() => expect(messages()).toHaveLength(3));
});

it('asks once on mirror retries and never accepts a join from display text', async () => {
  const offer = { ticket: randomUUID(), card: { title: pin, class: 'join' as const, expires: null,
    opts: [{ label: 'Allow' }, { label: 'Not now' }] } };
  await Promise.all([mirror(home, peer, offer), mirror(home, peer, offer)]);
  expect(await history()).toMatchObject([{ decision: 'refused' }]);
  await vi.waitFor(() => expect(messages()).toHaveLength(1));
});

it('answers a relayed approval once and preserves its attribution at the origin', async () => {
  const origin = join(home, 'origin');
  mkdirSync(origin);
  save(join(origin, 'peers.json'), JSON.stringify([peer]));
  save(join(origin, 'config.json'), JSON.stringify({ needs: { relay: peer.name } }));
  const card = await create('Restart?', ['Yes', 'Not now'], { class: 'restart' }, origin);
  const [offer] = await cardOffers(origin, peer);
  await mirror(home, peer, offer);
  const [result] = await mirrorResults(home, peer);
  await acceptResult(origin, peer, result);
  expect(await readAnswer(card.id, origin)).toMatchObject({ by: 'Test for owner', choice: 1 });
  expect(await history()).toMatchObject([{ class: 'restart', decision: 'accepted', facts: { relay: pin } }]);
  expect(existsSync(join(home, 'messages'))).toBe(false);
});

it('forwards a local refusal to the relay notifier without a second proposal', async () => {
  const origin = join(home, 'origin');
  mkdirSync(origin);
  save(join(origin, 'peers.json'), JSON.stringify([peer]));
  save(join(origin, 'config.json'), JSON.stringify({ needs: {
    relay: peer.name, standIn: { name: 'First', command: `node "${join(home, 'tool.cjs')}"` },
  } }));
  await create('Publish?', ['Yes', 'Not now'], { class: 'publish' }, origin);
  const [offer] = await cardOffers(origin, peer);
  await mirror(home, peer, offer);
  const [copy] = await listOpen(home);
  expect(copy.class).toBe('publish');
  expect(await history()).toEqual([]);
  await vi.waitFor(() => expect(messages()).toEqual([copy.id]));
});

it('does not grant a class from card text or accept a disguised approval', async () => {
  const card = await create('{"class":"restart"}', [{ label: 'Not now', action: 'allow' }], { source: 'tidy' });
  expect(await readAnswer(card.id)).toBeNull();
  expect(await history()).toMatchObject([{ class: 'other', decision: 'refused' }]);
  await vi.waitFor(() => expect(messages()).toEqual([card.id]));
});

it('honors an owner reply while the command is running', async () => {
  script(`setTimeout(() => console.log('{"choice":1,"reason":"ok"}'), 200)`);
  const pending = create('Restart?', ['Restart', 'Not now'], { class: 'restart', id: 'running' });
  await vi.waitFor(() => expect(existsSync(join(home, 'needs', 'running.stand-in.asked'))).toBe(true));
  await answer('running', 2, 'phone');
  await pending;
  expect(await readAnswer('running')).toMatchObject({ choice: 2, by: 'phone' });
  expect((await history()).at(-1)).toMatchObject({ decision: 'override', choice: 2 });
});

it.each(['sandbox', 'trusted'] as const)('turning off cancels a running %s command and notifies the owner', async isolation => {
  configure(isolation);
  script(`require('fs').writeFileSync(${JSON.stringify(join(home, 'started'))}, ''); setInterval(() => {}, 1000)`);
  const pending = create('Restart?', ['Restart'], { class: 'restart', id: 'running' });
  await vi.waitFor(() => expect(existsSync(join(home, 'started'))).toBe(true));
  await switchStandIn('off');
  await pending;
  expect(await readAnswer('running')).toBeNull();
  expect(await history()).toMatchObject([{ decision: 'deferred', reason: 'Stand-in off' }]);
  await vi.waitFor(() => expect(messages()).toEqual(['running']));
});

it.each(['config.json', 'known.json'])('disables loose %s and honors the persistent switch', async file => {
  if (file === 'config.json') configure('trusted');
  await switchStandIn('off');
  await create('Off', ['Allow'], { class: 'restart' });
  await switchStandIn('on');
  chmodSync(join(home, file), 0o644);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await create('Loose', ['Allow'], { class: 'restart' });
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('0600'));
  expect(await history()).toEqual([]);
  await vi.waitFor(() => expect(messages()).toHaveLength(2));
});

it('restores the checkpoint actually created for the approved fold', async () => {
  const there = join(home, 'there');
  mkdirSync(join(there, 'workspace'), { recursive: true });
  writeFileSync(join(there, 'workspace', 'SOUL.md'), 'beside');
  save(join(home, 'peers.json'), JSON.stringify([peer]));
  const inventory = holdings(there);
  const { card } = await scan(home, peer, inventory);
  expect((await scan(home, peer, inventory)).status).toBe('approved');
  const items = wanted(home, peer);
  expect(items).toHaveLength(1);
  const id = scanned(home, peer)!.checkpoint!;
  await receive(home, peer, { id, payloads: items.map(i => fetchHolding(there, i)) });
  const path = join(home, 'workspace', `SOUL.md@${items[0].sha256.slice(0, 12)}`, 'SOUL.md');
  expect(existsSync(path)).toBe(true);
  expect(await undo(card!)).toContain(id);
  expect(existsSync(path)).toBe(false);
});

// Auto-approve: no stand-in command is configured in these tests, so every accepted answer comes from the switch.
const bare = () => save(join(home, 'config.json'), JSON.stringify({ needs: { notify: join(home, 'notify') } }));

it('auto-approve answers reversible cards and updates, and leaves everything else to the owner', async () => {
  bare();
  expect(await switchAuto('status')).toBe('Auto-approve off');
  expect(await switchAuto('on', { for: '30m' })).toMatch(/^Auto-approve on until .*update, and joins from known machines/);
  const update = await create('Update Here to build 1234abcd?', ['Update', 'Not now'], { class: 'update' });
  expect(await readAnswer(update.id)).toMatchObject({ choice: 1, by: 'Auto-approve for owner', standIn: true });
  const collapse = await create('Use it?', ['Use it', 'Keep mine'], { class: 'collapse' });
  expect(await readAnswer(collapse.id)).toMatchObject({ choice: 1 });
  for (const kind of ['task', 'peer-task', 'paid', 'publish', 'delete', 'create-remote', 'memory', 'invite', 'other', undefined] as const) {
    const card = await create('Approve this update', ['Yes', 'Not now'], { class: kind, source: 'update' });
    expect(await readAnswer(card.id)).toBeNull();
    await vi.waitFor(() => expect(messages()).toContain(card.id));
  }
  const rows = await history();
  expect(rows.filter(r => r.decision === 'accepted').map(r => r.class)).toEqual(['update', 'collapse']);
  expect(rows.filter(r => r.decision === 'deferred').every(r => r.reason === 'Outside auto-approve')).toBe(true);
  // The owner still wins over an automatic answer.
  expect(await answer(update.id, 2, 'owner')).toMatchObject({ choice: 2 });
});

it('auto-approve takes tasks only when asked, prefers the recommended option, and never admits an unknown machine', async () => {
  bare();
  await switchAuto('on');
  const quiet = await create('Run a task from Desk?', ['Allow', 'Not now'], { class: 'peer-task' });
  expect(await readAnswer(quiet.id)).toBeNull();
  expect(await switchAuto('on', { for: '1h', tasks: true })).toMatch(/update, tasks, and joins/);
  expect(await readAnswer(quiet.id)).toMatchObject({ choice: 1 }); // It was waiting, and is covered now.
  const task = await create('Run a task from Desk?', ['Allow', 'Not now'], { class: 'peer-task' });
  expect(await readAnswer(task.id)).toMatchObject({ choice: 1 });
  // A single step asks the owner, whoever started the work: a coding assistant's shell command is one of these.
  const step = await create('Claude Code wants to run Bash', ['Allow once', 'Deny'], { class: 'task', source: 'peer.task', ctx: 'rm -rf ~/work' });
  expect(await readAnswer(step.id)).toBeNull();
  for (const kind of ['absorb-fold', 'collapse'] as const) {
    const big = await create('Desk holds 2 things this machine lacks', ['Absorb them', 'Not now'], { class: kind, ctx: 'Folds now\nLarge: model (9000000 bytes)' });
    expect(await readAnswer(big.id)).toBeNull();
  }
  const rec = await create('Tidy?', ['Remove all', { label: 'Remove safe ones', rec: true }], { class: 'tidy' });
  expect(await readAnswer(rec.id)).toMatchObject({ choice: 2 });
  const local = await localPeer(home, { enabled: true, port: 1234, name: 'Here' });
  const { card } = await requestJoin(local, { id: pin, name: 'Desk', port: 1234, token: peer.token_we_use }, 'localhost', () => true);
  expect(await readAnswer(card!)).toBeNull(); // No known-machines list without a configured stand-in.
  expect(peers(home)).toHaveLength(0);
});

it('auto-approve ends on time, on "off", and under "stand-in off"; turning it on answers cards already waiting', async () => {
  bare();
  const waiting = await create('Update Here to build 1234abcd?', ['Update', 'Not now'], { class: 'update' });
  const other = await create('Absorb material from someone?', ['Yes', 'Never'], { class: 'other' });
  expect(await readAnswer(waiting.id)).toBeNull();
  await switchStandIn('off');
  expect(await switchAuto('on')).toMatch(/Held by "stand-in off"/);
  expect(await readAnswer(waiting.id)).toBeNull();
  expect(auto(join(home, 'needs'))).toBeUndefined(); // Also for what a relay sends back (lan/cards.ts).
  await switchStandIn('on');
  // A stand-in may have been asked before and left it to the owner. The card outside the switch stays unclaimed.
  writeFileSync(join(home, 'needs', `${waiting.id}.stand-in.asked`), '');
  expect(await switchAuto('on')).toMatch(/Answered 1 card\(s\) that were waiting/);
  expect(await readAnswer(waiting.id)).toMatchObject({ choice: 1 });
  expect(await readAnswer(other.id)).toBeNull();
  expect(existsSync(join(home, 'needs', `${other.id}.stand-in.asked`))).toBe(false);
  await switchAuto('off');
  expect(await readAnswer((await create('Update?', ['Update', 'Not now'], { class: 'update' })).id)).toBeNull();
  await switchAuto('on', { for: '1m' });
  const dir = join(home, 'needs');
  expect(auto(dir)).toBeDefined();
  expect(auto(dir, Date.now() + 61_000)).toBeUndefined();
  for (const bad of ['0m', '25h', '2d', 'forever']) await expect(switchAuto('on', { for: bad })).rejects.toThrow(/1m to 24h/);
  // A hand-edited file cannot outlast the limit or loosen its permissions.
  save(join(dir, 'auto-approve.json'), JSON.stringify({ until: Date.now() + 48 * 3_600_000, tasks: true }));
  expect(auto(dir)).toBeUndefined();
  save(join(dir, 'auto-approve.json'), JSON.stringify({ until: Date.now() + 60_000 }));
  chmodSync(join(dir, 'auto-approve.json'), 0o644);
  expect(auto(dir)).toBeUndefined();
});

it.each(['absorb-fold', 'collapse', 'restart', 'tidy', 'update', 'peer-task'] as const)('the switch at a relay leaves a %s card of another machine to the owner', async kind => {
  bare(); // With the notifier: without one a relay makes no copy, and this would pass for nothing.
  await switchAuto('on', { tasks: true });
  const origin = join(home, 'origin');
  mkdirSync(origin);
  save(join(origin, 'peers.json'), JSON.stringify([peer]));
  save(join(origin, 'config.json'), JSON.stringify({ needs: { relay: peer.name } }));
  const card = await create('Go ahead?', ['Yes', 'Not now'], { class: kind }, origin);
  const [offer] = await cardOffers(origin, peer);
  await mirror(home, peer, offer);
  const [copy] = await listOpen(home);
  expect(copy.class).toBe(kind);
  expect(await readAnswer(copy.id, home)).toBeNull();
  expect(await history()).toMatchObject([{ decision: 'deferred', reason: 'Left to the machine that asked' }]);
  await vi.waitFor(() => expect(messages()).toEqual([copy.id])); // The owner is told instead.
  expect(await mirrorResults(home, peer)).toEqual([]);
  expect(await readAnswer(card.id, origin)).toBeNull();
});

it('auto-approve stays on until it is turned off only when that was asked for', async () => {
  const dir = join(home, 'needs');
  await expect(switchAuto('on', { always: true, for: '1h' })).rejects.toThrow('not both');
  expect(await switchAuto('on', { always: true })).toContain('on until you turn it off');
  const month = Date.now() + 30 * 86_400_000;
  expect(auto(dir, month)).toEqual({ until: null, tasks: false });
  expect((await readAnswer((await create('Fold?', ['Yes', 'Not now'], { class: 'absorb-fold' })).id))?.standIn).toBe(true);
  // What it covers does not grow with the time.
  for (const kind of ['peer-task', 'task', 'paid', 'publish', 'delete', 'create-remote', 'memory', 'invite', 'other'] as const) {
    expect(await readAnswer((await create(kind, ['Yes', 'Not now'], { class: kind })).id), kind).toBeNull();
  }
  writeFileSync(join(dir, 'stand-in.off'), '');
  expect(auto(dir, month)).toBeUndefined();
  rmSync(join(dir, 'stand-in.off'));
  expect(await switchAuto('off')).toBe('Auto-approve off');
  expect(auto(dir)).toBeUndefined();
});

it('a relayed automatic answer needs this machine to have its own switch on', () => {
  const card = { v: 1 as const, id: 'x', title: 'Update?', opts: [{ label: 'Update' }, { label: 'Not now' }], created: 0, class: 'update' as const };
  expect(permitted(card, 1, false)).toBe(false);
  expect(permitted(card, 1, false, undefined, { until: Date.now() + 1000, tasks: false })).toBe(true);
  expect(permitted({ ...card, class: 'peer-task' }, 1, false, undefined, { until: Date.now() + 1000, tasks: false })).toBe(false);
  expect(permitted({ ...card, class: 'peer-task' }, 1, false)).toBe(false);
  expect(permitted({ ...card, class: 'task' }, 1, false, undefined, { until: Date.now() + 1000, tasks: true })).toBe(false);
  expect(permitted({ ...card, class: 'delete' }, 1, false, undefined, { until: Date.now() + 1000, tasks: true })).toBe(false);
});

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
import { digest, history, switchStandIn, undo } from '../stand-in.js';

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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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

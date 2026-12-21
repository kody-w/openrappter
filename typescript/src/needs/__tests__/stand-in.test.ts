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
import { digest, history, policy, reportEarlier, rules, switchStandIn, undo } from '../stand-in.js';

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
  rmSync(home, { recursive: true, force: true });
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

// With no stand-in named, a machine in a pack lets the pack answer by fixed rules.
const packOnly = (needs: object = {}) => {
  save(join(home, 'config.json'), JSON.stringify({ needs: { notify: join(home, 'notify'), ...needs } }));
  save(join(home, 'peers.json'), JSON.stringify([peer]));
};
const fold = ['Absorb them', 'Just use them there', 'Not now'];

it('answers what a paired member offers, with no setup, and tells nobody', async () => {
  packOnly();
  expect(await switchStandIn('status')).toBe('Stand-in on: The pack (known-reversible, built in)');
  const absorbed = await create('Desk holds 2 things this machine lacks', fold, { class: 'absorb-fold' });
  const version = await create('rain: version ab12 scores higher', ['Use it', 'Keep mine', 'Show why'], { class: 'collapse' });
  for (const card of [absorbed, version]) {
    expect(await readAnswer(card.id)).toMatchObject({ choice: 1, by: 'The pack for owner', standIn: true });
  }
  expect(await history()).toMatchObject([
    { card: absorbed.id, class: 'absorb-fold', decision: 'accepted', choice: 1, hash: 'built-in', reason: 'From a paired member; can be undone' },
    { card: version.id, class: 'collapse', decision: 'accepted', choice: 1, hash: 'built-in' },
  ]);
  expect(await listOpen()).toEqual([]);
  expect(existsSync(join(home, 'messages'))).toBe(false);
  // The owner still wins afterwards.
  await answer(absorbed.id, 3, 'imessage');
  expect(await readAnswer(absorbed.id)).toMatchObject({ choice: 3, by: 'imessage' });
  expect((await history()).at(-1)).toMatchObject({ decision: 'override', choice: 3 });
});

it.each(['other', 'task', 'memory', 'paid', 'publish', 'delete', 'create-remote', 'invite', 'restart', 'tidy'] as const)(
  'leaves a %s card to the owner', async kind => {
    packOnly();
    const card = await create('Do it?', ['Absorb them', 'Not now'], { class: kind });
    expect(await readAnswer(card.id)).toBeNull();
    expect(await history()).toMatchObject([{ decision: 'deferred', choice: null, reason: 'The owner decides this kind of card' }]);
    await vi.waitFor(() => expect(messages()).toEqual([card.id]));
  });

it('leaves an unfamiliar card and an unknown joiner to the owner', async () => {
  packOnly();
  const odd = await create('Desk holds 1 thing', ['Not now', 'Absorb them'], { class: 'absorb-fold' });
  const join_ = await create('Stranger wants to join the pack', ['Allow', 'Not now'], { class: 'join' });
  expect(await history()).toMatchObject([
    { card: odd.id, decision: 'deferred', reason: 'Unfamiliar card' },
    { card: join_.id, decision: 'deferred', reason: 'No pack member knows this machine' },
  ]);
  expect(await listOpen()).toHaveLength(2);
  const card = { ...odd, opts: [{ label: 'Allow' }, { label: 'Not now' }] };
  expect(rules(card, 'join', { joiner: pin, known: true, vouchedBy: ['Desk'] })).toEqual({ choice: 1, reason: 'Already paired with Desk' });
  expect(rules(card, 'join', { joiner: pin, known: false, vouchedBy: [] }).choice).toBeUndefined();
});

it('stays out of it without a pack, and when the owner says off in any of three ways', async () => {
  save(join(home, 'config.json'), JSON.stringify({ needs: { notify: join(home, 'notify') } }));
  expect(await switchStandIn('status')).toBe('Stand-in off (this machine has no pack yet)');
  const alone = await create('Desk holds 1 thing', fold, { class: 'absorb-fold' });
  packOnly({ standIn: false });
  expect(await switchStandIn('status')).toBe('Stand-in off');
  const refused = await create('Desk holds 1 thing', fold, { class: 'absorb-fold' });
  packOnly();
  vi.stubEnv('OPENRAPPTER_STAND_IN', 'off');
  expect(await switchStandIn('status')).toBe('Stand-in off');
  const env = await create('Desk holds 1 thing', fold, { class: 'absorb-fold' });
  vi.stubEnv('OPENRAPPTER_STAND_IN', '');
  expect(await switchStandIn('off')).toBe('Stand-in off');
  const file = await create('Desk holds 1 thing', fold, { class: 'absorb-fold' });
  expect(await history()).toEqual([]);
  expect((await listOpen()).map(c => c.id)).toEqual([alone.id, refused.id, env.id, file.id]);
  await vi.waitFor(() => expect(messages()).toHaveLength(4));
  expect(await switchStandIn('on')).toBe('Stand-in on: The pack (known-reversible, built in)');
  expect(policy(home, join(home, 'needs'))).toMatchObject({ name: 'The pack', builtin: true, known: [] });
});

it('lets a relay\'s named stand-in answer what the pack left, unless the owner turned the stand-in off at the origin', async () => {
  const origin = join(home, 'origin');
  mkdirSync(origin);
  save(join(origin, 'peers.json'), JSON.stringify([peer]));
  save(join(origin, 'config.json'), JSON.stringify({ needs: { relay: peer.name } }));
  const card = await create('Restart?', ['Yes', 'Not now'], { class: 'restart' }, origin);
  expect(card.standInAsked).toBeUndefined();
  const [offer] = await cardOffers(origin, peer);
  expect(offer.card?.standInAsked).toBe(false);
  save(join(origin, 'config.json'), JSON.stringify({ needs: { relay: peer.name, standIn: false } }));
  const [held] = await cardOffers(origin, peer);
  expect(held.card?.standInAsked).toBe(true);
  expect(await acceptResult(origin, peer, { ticket: held.ticket, reply: { choice: 1, by: 'Test for owner', standIn: true } })).toBe(false);
  expect(await readAnswer(card.id, origin)).toBeNull();
});

it('reports an earlier day of pack answers once, by the notifier or as one relayed notice card', async () => {
  packOnly();
  const card = await create('Desk holds 2 things this machine lacks', fold, { class: 'absorb-fold' });
  const tomorrow = new Date(Date.now() + 86_400_000);
  const day = new Date().toISOString().slice(0, 10);
  expect(await reportEarlier()).toEqual([]); // Today is not over.
  expect(await reportEarlier(tomorrow)).toEqual([day]);
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(messages()).toEqual(['digest']);
  expect(readFileSync(join(home, 'needs', `stand-in-${day}.txt`), 'utf8')).toBe(
    `Stand-in ${day}\nabsorb-fold accepted #1\nDesk holds 2 things this machine lac\nAbsorb them\n`);

  // No notifier here: the report rides the approval relay as one card, and is not itself reported.
  rmSync(join(home, 'needs', `stand-in-${day}.txt`));
  save(join(home, 'config.json'), JSON.stringify({ needs: { relay: peer.name } }));
  expect(await reportEarlier(tomorrow)).toEqual([day]);
  const [notice] = await listOpen();
  expect(notice).toMatchObject({ id: `stand-in-report-${day}`, title: `Stand-in answered 1 card for you on ${day}`,
    opts: [{ label: 'Got it' }], class: 'other' });
  expect(notice.gateway).toBeUndefined();
  expect(notice.ctx).toContain('absorb-fold accepted #1');
  expect(await cardOffers(home, peer)).toMatchObject([{ card: { title: notice.title } }]);
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(await readAnswer(card.id)).toMatchObject({ choice: 1 });

  // Days where the pack only passed cards on need no report; with no route at all it keeps trying later.
  rmSync(join(home, 'needs', `stand-in-${day}.txt`));
  save(join(home, 'config.json'), JSON.stringify({}));
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(existsSync(join(home, 'needs', `stand-in-${day}.txt`))).toBe(false);
});

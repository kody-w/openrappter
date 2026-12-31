import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tablePython } from '../../cli/table.js';
import { watchNeeds } from '../../gateway/methods/needs-methods.js';
import { heedRefusals, requestJoin } from '../../lan/gate.js';
import { localPeer, peers, remember, save, turnedAway, type Peer } from '../../lan/peers.js';
import { receive, scan, scanned, undo as takeBack, wanted } from '../../lan/absorb.js';
import { log } from '../../lan/fold.js';
import { fetchHolding, holdings } from '../../lan/holdings.js';
import { acceptResult, cardOffers, mirror, mirrorResults } from '../../lan/cards.js';
import { command, sandbox } from '../../lan/judge-runner.js';
import { answer, create, listOpen, readAnswer } from '../index.js';
import { auto, digest, history, ownerSaidYes, permitted, policy, reportEarlier, rules, switchAuto, switchStandIn, undo } from '../stand-in.js';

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

// With no stand-in named, a machine in a pack lets the pack answer by fixed rules.
// `admitted` is a member whose join card the owner answered here; without it the peer is one only this machine knows.
const packOnly = async (needs: object = {}, admitted = true) => {
  save(join(home, 'config.json'), JSON.stringify({ needs: { notify: join(home, 'notify'), ...needs } }));
  save(join(home, 'peers.json'), JSON.stringify([]));
  const id = `join-${randomUUID()}`;
  if (admitted) {
    await create('Desk wants to join the pack', ['Allow', 'Not now'], { id, class: 'join' });
    await answer(id, 1, 'imessage');
    await vi.waitFor(() => expect(messages()).toContain(id)); // The detached notifier has finished with it.
  }
  save(join(home, 'peers.json'), JSON.stringify([{ ...peer, joinCard: admitted ? id : undefined }]));
  rmSync(join(home, 'messages'), { force: true });
};
const fold = ['Absorb them', 'Just use them there', 'Not now'];
const holds = 'Desk holds 2 things this machine lacks';

it('answers what an admitted member offers, with no setup, and tells nobody', async () => {
  await packOnly();
  expect(await switchStandIn('status')).toBe('Stand-in on: The pack (known-reversible, built in)');
  const absorbed = await create(holds, fold, { class: 'absorb-fold', ctx: 'Run peer code here?\n2 brainstem agents' });
  const version = await create('rain: version ab12 scores higher', ['Use it', 'Keep mine', 'Show why'], { class: 'collapse' });
  for (const card of [absorbed, version]) {
    expect(await readAnswer(card.id)).toMatchObject({ choice: 1, by: 'The pack for owner', standIn: true });
  }
  expect(await history()).toMatchObject([
    { card: absorbed.id, class: 'absorb-fold', decision: 'accepted', choice: 1, hash: 'built-in',
      reason: 'Known to the owner; can be undone', facts: { from: pin, known: true, vouchedBy: ['the owner'] } },
    { card: version.id, class: 'collapse', decision: 'accepted', choice: 1, hash: 'built-in' },
  ]);
  expect(await listOpen()).toEqual([]);
  expect(existsSync(join(home, 'messages'))).toBe(false);
  // The owner still wins afterwards.
  await answer(absorbed.id, 3, 'imessage');
  expect(await readAnswer(absorbed.id)).toMatchObject({ choice: 3, by: 'imessage' });
  expect((await history()).at(-1)).toMatchObject({ decision: 'override', choice: 3 });
});

it('never trusts a lone member the owner did not admit here, such as the one a fresh install just joined', async () => {
  await packOnly({}, false);
  const absorbed = await create(holds, fold, { class: 'absorb-fold' });
  const version = await create('rain: version ab12 scores higher', ['Use it', 'Keep mine', 'Show why'], { class: 'collapse' });
  const unnamed = await create('Somebody holds 2 things this machine lacks', fold, { class: 'absorb-fold' });
  expect(await history()).toMatchObject([
    { card: absorbed.id, decision: 'deferred', choice: null, reason: 'From a member only this machine knows', facts: { from: pin, known: false } },
    { card: version.id, decision: 'deferred', reason: 'From a member only this machine knows' },
    { card: unnamed.id, decision: 'deferred', reason: 'From a member only this machine knows', facts: { known: false } },
  ]);
  await vi.waitFor(() => expect(messages().sort()).toEqual([absorbed.id, version.id, unnamed.id].sort()));
});

it('takes no member for another whose name its own begins with', async () => {
  await packOnly();
  const [desk] = peers(home);
  const evil = { ...peer, id: 'B'.repeat(43), name: `${holds}. Evil` };
  save(join(home, 'peers.json'), JSON.stringify([desk, evil]));
  await create(`${evil.name} holds 1 thing this machine lacks`, fold, { class: 'absorb-fold' });
  expect((await history()).at(-1)).toMatchObject({ decision: 'deferred', facts: { from: evil.id, known: false } });
  await create('Desk holds 1 thing this machine lacks', fold, { class: 'absorb-fold' });
  expect((await history()).at(-1)).toMatchObject({ decision: 'accepted', facts: { from: desk.id } });
  // A version can come from any of them, so one that nobody knows is enough to ask.
  await create('rain: version ab12 scores higher', ['Use it', 'Keep mine', 'Show why'], { class: 'collapse' });
  expect((await history()).at(-1)).toMatchObject({ class: 'collapse', decision: 'deferred', reason: 'From a member only this machine knows' });
  await vi.waitFor(() => expect(messages()).toHaveLength(2));
});

it('cannot tell two members with one name apart, so the owner decides', async () => {
  await packOnly();
  const [desk] = peers(home);
  for (const both of [[desk, { ...peer, id: 'B'.repeat(43) }], [{ ...peer, id: 'B'.repeat(43) }, desk]]) {
    save(join(home, 'peers.json'), JSON.stringify(both));
    await create(holds, fold, { class: 'absorb-fold' });
    expect((await history()).at(-1)).toMatchObject({ decision: 'deferred', facts: { known: false } });
  }
  await vi.waitFor(() => expect(messages()).toHaveLength(2));
});

it('asks the owner about a first version, which has none to go back to', async () => {
  await packOnly();
  const card = await create('rain: version ab12 scores 9. Use it?', ['Use it', 'Keep mine', 'Show why'],
    { class: 'collapse', ctx: 'Margin 3\nab12: score 9\nFirst version: there is none to go back to' });
  expect(await history()).toMatchObject([{ decision: 'deferred', reason: 'Cannot be undone: the first version' }]);
  await vi.waitFor(() => expect(messages()).toEqual([card.id]));
});

it('a yes of the pack that the owner turns into a no unpairs the machine, and never counts as the owner\'s yes', async () => {
  await packOnly();
  const id = `join-${randomUUID()}`;
  await create('Desk wants to join the pack', ['Allow', 'Not now'], { id, class: 'join' });
  await answer(id, 1, 'The pack for owner', home, true);
  save(join(home, 'peers.json'), JSON.stringify([{ ...peer, joinCard: id }]));
  expect(await ownerSaidYes(home, id)).toBe(false);
  await answer(id, 2, 'imessage');
  expect(peers(home)).toEqual([]);
  expect(turnedAway(home)).toEqual([pin]);
  expect(await ownerSaidYes(home, id)).toBe(false);
  rmSync(join(home, 'needs', `${id}.answer.json`)); // Tidied away: the log still knows.
  expect(await ownerSaidYes(home, id)).toBe(false);
  await vi.waitFor(() => expect(messages()).toContain(id));
});

it('does not take in again by itself what the owner took back, also with auto-approve on', async () => {
  await packOnly();
  const there = join(home, 'there'), [desk] = peers(home);
  mkdirSync(join(there, 'workspace'), { recursive: true });
  writeFileSync(join(there, 'workspace', 'SOUL.md'), 'beside');
  const { card } = await scan(home, desk, holdings(there));
  expect((await scan(home, desk, holdings(there))).status).toBe('approved');
  const items = wanted(home, desk);
  await receive(home, desk, { id: scanned(home, desk)!.checkpoint!, payloads: items.map(i => fetchHolding(there, i)) });
  await undo(card!);
  rmSync(join(home, 'absorb', 'checkpoints'), { recursive: true }); // As Tidy does after a month.
  writeFileSync(join(there, 'workspace', 'SOUL.md'), 'beside, changed a little');
  const again = await scan(home, desk, holdings(there));
  expect((await scan(home, desk, holdings(there))).status).toBe('waiting for an answer');
  expect(wanted(home, desk)).toEqual([]);
  expect((await history()).at(-1)).toMatchObject({ card: again.card, decision: 'deferred', reason: 'You took this back before' });
  await switchAuto('on');
  expect(await readAnswer(again.card!)).toBeNull();
  await vi.waitFor(() => expect(messages()).toContain(again.card));
});

describe('the list of what the owner took back', () => {
  const list = () => join(home, 'absorb', 'taken-back.json');
  const there = () => join(home, 'there');
  const offer = (text: string, name = 'SOUL.md') => {
    mkdirSync(join(there(), 'workspace'), { recursive: true });
    writeFileSync(join(there(), 'workspace', name), text);
    return scan(home, peers(home)[0], holdings(there()));
  };
  const takeIn = async (text: string, name?: string) => {
    await offer(text, name);
    const [desk] = peers(home);
    expect((await scan(home, desk, holdings(there()))).status).toBe('approved'); // The pack said yes.
    const items = wanted(home, desk), id = scanned(home, desk)!.checkpoint!;
    return { id, bring: (payloads = items.map(i => fetchHolding(there(), i))) => receive(home, desk, { id, payloads }) };
  };

  it.each([['broken', 'not JSON'], ['"SOUL.md"', 'not a list'], ['["SOUL.md"]', 'a list of something else'], [undefined, 'not a file']])('leaves every card to the owner while it is %s (%s), and undo still works', async (text, _how) => {
    await packOnly();
    const { id, bring } = await takeIn('one');
    await bring();
    if (text === undefined) mkdirSync(list()); else save(list(), text);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const card = (await offer('one, and more')).card!;
    const second = (await offer('two', 'USER.md')).card!;
    expect(second).not.toBe(card);
    expect((await history()).slice(-2)).toMatchObject([card, second].map(c =>
      ({ card: c, decision: 'deferred', reason: 'The list of what you took back cannot be read' })));
    expect(warn.mock.calls.filter(([m]) => String(m).includes(list()))).toHaveLength(1);
    await switchAuto('on');
    expect((await listOpen()).map(c => c.id)).toContain(second);
    warn.mockClear();
    const path = join(home, log(home).find(j => j.id === id)!.files[0].path);
    expect(existsSync(path)).toBe(true);
    expect(takeBack(home, id)).toBe(id);
    expect(existsSync(path)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(list()));
    if (text !== undefined) expect(readFileSync(list(), 'utf8')).toBe(text);
    await vi.waitFor(() => expect(messages()).toEqual(expect.arrayContaining([card, second])));
  });

  it.each([[true, 'The list of what you took back cannot be read'], [false, 'You took this back before']])('does not ask a stand-in the owner named either (damaged: %s)', async (damaged, reason) => {
    await packOnly();
    const { id, bring } = await takeIn('one');
    await bring();
    takeBack(home, id);
    rmSync(join(home, 'absorb', 'checkpoints'), { recursive: true }); // As Tidy does after a month: only the list knows.
    if (damaged) save(list(), 'broken');
    configure(); // From here on their own stand-in answers, and it says yes to all.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { card } = await offer('one, and more');
    expect((await history()).at(-1)).toMatchObject({ card, by: 'Test for owner', decision: 'deferred', reason });
    expect(await readAnswer(card!)).toBeNull();
    await vi.waitFor(() => expect(messages()).toContain(card));
  });

  it('does not count a fold that only failed to install, also not after another undo', async () => {
    await packOnly();
    const failed = await takeIn('one');
    await expect(failed.bring([{ bytes: 'YQ==' }])).rejects.toThrow('hash');
    rmSync(join(there(), 'workspace'), { recursive: true });
    const other = await takeIn('two', 'USER.md');
    await other.bring();
    takeBack(home, other.id);
    const noted = JSON.parse(readFileSync(list(), 'utf8'));
    expect(noted).toContain('workspace-doc:USER.md');
    expect(noted).not.toContain('workspace-doc:SOUL.md');
  });
});

it('does not answer once it is switched off while it was asking the other members', async () => {
  await packOnly();
  const vouch = await import('../../lan/vouch.js');
  vi.spyOn(vouch, 'trusted').mockImplementationOnce(async () => { await switchStandIn('off'); return ['the owner']; });
  const card = await create(holds, fold, { class: 'absorb-fold' });
  expect(await readAnswer(card.id)).toBeNull();
  expect(await history()).toMatchObject([{ decision: 'deferred', reason: 'Stand-in off or policy changed' }]);
  await vi.waitFor(() => expect(messages()).toEqual([card.id]));
});

it('leaves large items and unsaved work to the owner, as absorb does even when it folds by itself', async () => {
  await packOnly();
  const large = await create(holds, fold, { class: 'absorb-fold', ctx: 'Run peer code here?\nLarge: big_agent.py (9000000 bytes)' });
  const work = await create('Desk: take in unsaved work for openrappter?', fold, { class: 'absorb-fold' });
  const version = await create('rain: version ab12 scores higher', ['Use it', 'Keep mine', 'Show why'],
    { class: 'collapse', ctx: 'Margin 3\nab12: score 9\nLarge: rain' });
  expect(await history()).toMatchObject([
    { card: large.id, decision: 'deferred', reason: 'Large item: the owner decides' },
    { card: work.id, decision: 'deferred', reason: 'Unsaved work: the owner decides' },
    { card: version.id, decision: 'deferred', reason: 'Large item: the owner decides' },
  ]);
  expect(await listOpen()).toHaveLength(3);
});

it.each(['other', 'task', 'memory', 'paid', 'publish', 'delete', 'create-remote', 'invite', 'restart', 'tidy'] as const)(
  'leaves a %s card to the owner', async kind => {
    await packOnly();
    const card = await create('Do it?', ['Absorb them', 'Not now'], { class: kind });
    expect(await readAnswer(card.id)).toBeNull();
    expect(await history()).toMatchObject([{ decision: 'deferred', choice: null, reason: 'The owner decides this kind of card' }]);
    await vi.waitFor(() => expect(messages()).toEqual([card.id]));
  });

it('leaves an unfamiliar card and an unknown joiner to the owner', async () => {
  await packOnly();
  const odd = await create(holds, ['Not now', 'Absorb them'], { class: 'absorb-fold' });
  const join_ = await create('Stranger wants to join the pack', ['Allow', 'Not now'], { class: 'join' });
  expect(await history()).toMatchObject([
    { card: odd.id, decision: 'deferred', reason: 'Unfamiliar card' },
    { card: join_.id, decision: 'deferred', reason: 'No pack member knows this machine' },
  ]);
  expect(await listOpen()).toHaveLength(2);
  const card = { ...odd, opts: [{ label: 'Allow' }, { label: 'Not now' }] };
  expect(rules(card, 'join', { joiner: pin, known: true, vouchedBy: ['Desk'] })).toEqual({ choice: 1, reason: 'Already paired with Desk' });
  expect(rules(card, 'join', { joiner: pin, known: false, vouchedBy: [] }).choice).toBeUndefined();
  await vi.waitFor(() => expect(messages().sort()).toEqual([odd.id, join_.id].sort())); // The owner is told of both.
});

it('stays out of it without a pack, and when the owner says off in any of three ways', async () => {
  save(join(home, 'config.json'), JSON.stringify({ needs: { notify: join(home, 'notify') } }));
  expect(await switchStandIn('status')).toBe('Stand-in off (this machine has no pack yet)');
  // The owner is told of each; the notifier runs by itself and must be done before the folder goes.
  const told = (...ids: string[]) => vi.waitFor(() => { for (const id of ids) expect(messages()).toContain(id); });
  const alone = await create(holds, fold, { class: 'absorb-fold' });
  await told(alone.id);
  await packOnly({ standIn: false });
  expect(await switchStandIn('status')).toBe('Stand-in off');
  const refused = await create(holds, fold, { class: 'absorb-fold' });
  await told(refused.id);
  await packOnly();
  vi.stubEnv('OPENRAPPTER_STAND_IN', 'off');
  expect(await switchStandIn('status')).toBe('Stand-in off');
  const env = await create(holds, fold, { class: 'absorb-fold' });
  vi.stubEnv('OPENRAPPTER_STAND_IN', '');
  expect(await switchStandIn('off')).toBe('Stand-in off');
  const file = await create(holds, fold, { class: 'absorb-fold' });
  expect((await history()).filter(row => row.class === 'absorb-fold')).toEqual([]);
  expect((await listOpen()).map(c => c.id)).toEqual([alone.id, refused.id, env.id, file.id]);
  expect(await switchStandIn('on')).toBe('Stand-in on: The pack (known-reversible, built in)');
  expect(policy(home, join(home, 'needs'))).toMatchObject({ name: 'The pack', builtin: true, known: [] });
  await told(env.id, file.id);
});

it('OPENRAPPTER_STAND_IN=off holds auto-approve too', async () => {
  await packOnly();
  await switchAuto('on');
  expect(auto(join(home, 'needs'))).toBeDefined();
  vi.stubEnv('OPENRAPPTER_STAND_IN', 'off');
  expect(auto(join(home, 'needs'))).toBeUndefined();
  expect(await switchAuto('status')).toContain('Held by');
  const card = await create('Restart?', ['Yes', 'Not now'], { class: 'restart' });
  expect(await readAnswer(card.id)).toBeNull();
  await vi.waitFor(() => expect(messages()).toContain(card.id));
});

it('leaves a mirrored card alone also when it is found later', async () => {
  await packOnly();
  const card = await create('rain: version ab12 scores higher', ['Use it', 'Keep mine', 'Show why'], { class: 'collapse', source: 'relay:Desk' });
  expect(await readAnswer(card.id)).toBeNull();
  expect((await history()).filter(r => r.decision === 'accepted')).toEqual([]);
  await vi.waitFor(() => expect(messages()).toContain(card.id));
});

it('answers only its own machine\'s cards: a mirrored card is the origin\'s to decide', async () => {
  await packOnly();
  const offer = { ticket: randomUUID(), card: { title: holds, class: 'absorb-fold' as const, expires: null,
    opts: fold.map(label => ({ label })) } };
  await mirror(home, peer, offer);
  expect((await history()).at(-1)).toMatchObject({ class: 'absorb-fold', decision: 'deferred', choice: null,
    reason: 'Left to the machine that asked', facts: { relay: pin } });
  expect(await mirrorResults(home, peer)).toEqual([]);
  await vi.waitFor(() => expect(messages()).toHaveLength(1));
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

it('reports an earlier day of pack answers once, lists only what the pack answered, and retries a failed send', async () => {
  await packOnly();
  const card = await create(holds, fold, { class: 'absorb-fold' });
  for (let i = 0; i < 9; i++) await create(`Notice ${i}`, ['Got it'], { class: 'other' });
  await vi.waitFor(() => expect(messages()).toHaveLength(9));
  rmSync(join(home, 'messages'));
  const tomorrow = new Date(Date.now() + 86_400_000);
  const day = new Date().toISOString().slice(0, 10);
  const file = join(home, 'needs', `stand-in-pack-${day}.txt`);
  expect(await reportEarlier()).toEqual([]); // Today is not over.

  // A notifier that fails leaves the day unreported, so the next pass sends it.
  const notify = readFileSync(join(home, 'notify'), 'utf8');
  writeFileSync(join(home, 'notify'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(existsSync(file)).toBe(false);
  writeFileSync(join(home, 'notify'), notify, { mode: 0o700 });

  // Asking for today's full digest by hand does not use up the report.
  expect(await digest()).toBe('Stand-in digest sent');
  expect(await reportEarlier(tomorrow)).toEqual([day]);
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(messages()).toEqual(['digest', 'digest']);
  expect(readFileSync(file, 'utf8')).toBe(
    `The pack answered 1 card for you on ${day}\nDesk holds 2 things this machine lac\nAbsorb them\n${card.id}\n` +
    'Undo one: raptr needs stand-in undo <card>\n');

  // No notifier here: the report rides the approval relay as one open-ended card that holds no restart.
  rmSync(file);
  save(join(home, 'config.json'), JSON.stringify({ needs: { relay: peer.name } }));
  const stale = await create('The pack answered 3 cards for you on 2026-01-01', ['Got it'], { id: 'stand-in-report-2026-01-01' });
  expect(await reportEarlier(tomorrow)).toEqual([day]);
  const notice = (await listOpen()).find(c => c.id === `stand-in-report-${day}`)!;
  expect(notice).toMatchObject({ title: `The pack answered 1 card for you on ${day}`, opts: [{ label: 'Got it' }],
    class: 'other', expires: null });
  expect(notice.gateway).toBeUndefined();
  expect(notice.ctx).toContain('Absorb them');
  expect((await listOpen()).some(c => c.id === stale.id)).toBe(false);
  expect((await cardOffers(home, peer)).some(o => o.card?.title === notice.title)).toBe(true);
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(await readAnswer(card.id)).toMatchObject({ choice: 1 });

  // With no route at all it keeps trying later; the decisions stay in the log.
  rmSync(file);
  save(join(home, 'config.json'), JSON.stringify({}));
  expect(await reportEarlier(tomorrow)).toEqual([]);
  expect(existsSync(file)).toBe(false);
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

describe('a no to a join that Python writes', () => {
  const [exe, ...pre] = tablePython(); // python3, or the py launcher on Windows.
  const python = (id: string, choice: number) => promisify(execFile)(exe,
    [...pre, '-c', 'import sys; from openrappter.needs import answer; answer(sys.argv[1], int(sys.argv[2]), "cli")', id, String(choice)],
    { env: { ...process.env, PYTHONPATH: fileURLToPath(new URL('../../../../python', import.meta.url)) } });
  /** A machine the pack let in, by its own yes. */
  const letIn = async () => {
    await packOnly();
    const id = `join-${randomUUID()}`;
    await create('Desk wants to join the pack', ['Allow', 'Not now'], { id, class: 'join' });
    await answer(id, 1, 'The pack for owner', home, true);
    save(join(home, 'peers.json'), JSON.stringify([{ ...peer, joinCard: id }]));
    await vi.waitFor(() => expect(messages()).toContain(id));
    return id;
  };
  let stop: (() => void) | undefined;
  const gateway = async () => { stop = await watchNeeds(() => {}); };
  afterEach(() => { stop?.(); stop = undefined; });

  it('unpairs while the gateway runs, and the pack does not let that machine in again', async () => {
    const id = await letIn();
    await gateway();
    expect(peers(home)).toHaveLength(1); // The pack's yes stands until the owner says otherwise.
    await python(id, 2);
    await vi.waitFor(() => expect(peers(home)).toEqual([]), { timeout: 8000 });
    expect(turnedAway(home)).toEqual([pin]);
    // Nor does auto-approve: its new request waits for the owner.
    await switchAuto('on');
    const local = await localPeer(home, { enabled: true, port: 1234, name: 'Here' });
    const { card } = await requestJoin(local, { id: pin, name: 'Desk', port: 1234, token: peer.token_we_use }, 'localhost', () => true);
    expect(await readAnswer(card!)).toBeNull();
    expect(peers(home)).toEqual([]);
    await vi.waitFor(() => expect(messages()).toContain(card));
  }, 20_000);

  it('unpairs when the gateway next starts, and pairing by hand afterwards lasts', async () => {
    const id = await letIn();
    await python(id, 2);
    expect(peers(home)).toHaveLength(1);
    await gateway();
    expect(peers(home)).toEqual([]);
    stop!();
    const local = await localPeer(home, { enabled: true, port: 1234, name: 'Here' });
    remember(local, { id: pin, name: 'Desk', port: 1234, token: peer.token_we_use }, 'localhost', peer.token_for_them_to_use);
    await gateway();
    expect(peers(home)).toHaveLength(1);
    expect(turnedAway(home)).toEqual([]);
  }, 20_000);

  it('unpairs nobody for a yes, a no before any yes, or a no to another card', async () => {
    const id = await letIn();
    await python(id, 1);
    const fresh = `join-${randomUUID()}`;
    await create('Lamp wants to join the pack', ['Allow', 'Not now'], { id: fresh, class: 'join' });
    await python(fresh, 2);
    const other = await create('Spend money?', ['Yes', 'No'], { class: 'paid' });
    await python(other.id, 2);
    await gateway();
    expect(peers(home)).toHaveLength(1);
    expect(turnedAway(home)).toEqual([]);
    await vi.waitFor(() => expect(messages()).toEqual(expect.arrayContaining([fresh, other.id])));
  }, 20_000);

  it('goes on past an answer or a pairing list it cannot read, and says so once', async () => {
    const id = await letIn();
    await python(id, 2);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = `join-${randomUUID()}`;
    mkdirSync(join(home, 'needs', `${bad}.answer.json`)); // Reading it fails.
    save(join(home, 'peers.json'), JSON.stringify([{ ...peer, id: 'B'.repeat(43), joinCard: bad }, { ...peer, joinCard: id }]));
    await heedRefusals(home);
    await heedRefusals(home);
    expect(peers(home).map(p => p.joinCard)).toEqual([bad]);
    expect(warn).toHaveBeenCalledTimes(1);
    save(join(home, 'peers.json'), 'broken');
    await gateway(); // Starts all the same.
    expect(warn).toHaveBeenCalledTimes(2);
  }, 20_000);
});

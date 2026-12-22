import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as store from '../lan/peers.js';
import { findingId, findings, note, settle } from './index.js';
import { findingsRequest, gatherFindings, packFindings, replyFindings, without, workList } from './pack.js';

let home: string;
const attic = { id: 'a'.repeat(43), name: 'Attic', host: '192.0.2.1', port: 1, token_we_use: 't' } as store.Peer;
const cellar = { ...attic, id: 'c'.repeat(43), name: 'Cellar' } as store.Peer;
const local = { id: 'm' } as store.LocalPeer;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'pack-findings-'));
  vi.spyOn(store, 'peers').mockReturnValue([attic, cellar]);
});
afterEach(() => { vi.restoreAllMocks(); rmSync(home, { recursive: true, force: true }); });
const open = () => replyFindings(home, attic, findingsRequest.parse({}));

it('gives what is open, without this member\'s own names, and keeps back a subject that names them', () => {
  note(home, 'stall', 'check-in', `slow in ${homedir()}/x on ${hostname()}`);
  note(home, 'note', `odd file in ${homedir()}`, 'x');
  note(home, 'note', 'done', 'x');
  settle(home, 'note', 'done');
  const [item, ...rest] = open();
  expect(rest).toEqual([]);
  expect(item).toMatchObject({ kind: 'stall', subject: 'check-in', count: 1 });
  expect(item.detail).toBe('slow in ~/x on this machine');
  expect(item).not.toHaveProperty('builds');
});

it('takes names out in any case and any length, other members\' too, and never past the limit', () => {
  const names: [string, string][] = [['/Us' + 'ers/kim', '~'], ['Kitchen-Box.local', 'this machine'], ['Kitchen-Box', 'this machine'], ['kim', 'user']];
  expect(without('login failed for KIM on kitchen-box, in /Us' + 'ers/kim/x', names)).toBe('login failed for user on this machine, in ~/x');
  expect(without('in ~/.x/projects/-Us' + 'ers-kim-app/y', [['-Us' + 'ers-kim', '~'], ...names])).toBe('in ~/.x/projects/~-app/y');
  expect(without('kimono and kitchen-boxes', names)).toBe('kimono and kitchen-boxes');
  expect(without('kim '.repeat(300), names)).toHaveLength(600);
  note(home, 'note', 'long', `${hostname()} `.repeat(200)); // One long one does not stop the others.
  note(home, 'update', 'build abc', 'this machine can no longer reach cellar at 192.0.2.1; RAPPTER-1 answers');
  note(home, 'note', 'Cellar is slow', 'x');
  expect(open().map(i => i.subject).sort()).toEqual(['build abc', 'long']);
  expect(open().find(i => i.kind === 'update')?.detail).toBe('this machine can no longer reach another member at its address; RAPPTER-1 answers');
});

it('closes what a member says it fixed, unless it was seen again since', () => {
  const fixed = note(home, 'stall', 'check-in', 'x', 1000)!, back = note(home, 'note', 'other', 'x', 5000)!;
  const left = replyFindings(home, attic, findingsRequest.parse({ fixed: [{ id: fixed.id, pr: 7, at: 2000 }, { id: back.id, pr: 8, at: 2000 }, { id: 'f'.repeat(12), pr: 9, at: 2000 }] }));
  expect(left.map(i => i.id)).toEqual([back.id]);
  expect(findings(home, true).find(i => i.id === fixed.id)?.closed?.why).toBe('fixed in #7, says Attic');
  expect(findingsRequest.safeParse({ fixed: [{ id: '../x', pr: 1, at: 1 }] }).success).toBe(false);
});

it('joins one fault two members saw, and forgets what an unpaired or silent member said', async () => {
  note(home, 'stall', 'check-in', 'here', 3000);
  const said = (subject: string, count: number, last: number) => ({ v: 1, id: findingId('stall', subject), kind: 'stall', subject, detail: 'there', first: 1, last, count });
  const asked: unknown[] = [];
  const ask = vi.fn(async (_l: unknown, peer: { id: string }, method: string, params: object) => {
    asked.push([method, params]);
    if (peer.id === cellar.id) throw new Error('403'); // An older build does not know the question.
    // An id that does not belong to its subject could claim another fault's branch.
    return { id: peer.id, result: [said('check-in', 4, 9000), said('fold', 9_000_000, 2000), { ...said('forged', 1, 1), id: findingId('stall', 'fold') }] };
  });
  const fixed = [{ id: 'b'.repeat(12), pr: 3, at: 5 }];
  await gatherFindings(home, local, fixed, ask as never);
  expect(asked).toEqual([['peer.findings', { fixed }], ['peer.findings', { fixed }]]);
  expect(packFindings(home).map(i => [i.subject, i.count, i.last, i.from])).toEqual([['check-in', 5, 9000, ['here', 'Attic']], ['fold', 100, 2000, ['Attic']]]);
  // By itself a builder sees its own counts and times, whatever others say of the same fault.
  expect(workList(home, 'here').map(i => [i.subject, i.count, i.last, i.from])).toEqual([['check-in', 1, 3000, ['here']]]);
  expect(workList(home, 'pack')).toHaveLength(2);
  expect(findings(home)).toHaveLength(1); // Another member's faults are not written into this one's own list.
  ask.mockRejectedValue(new Error('gone'));
  await gatherFindings(home, local, [], ask as never);
  expect(packFindings(home)).toHaveLength(2); // What it said last still counts, for a day.
  expect(packFindings(home, Date.now() + 2 * 86_400_000)).toHaveLength(1);
  vi.mocked(store.peers).mockReturnValue([cellar]);
  expect(packFindings(home)).toHaveLength(1);
  mkdirSync(join(home, 'findings/pack'), { recursive: true });
  writeFileSync(join(home, 'findings/pack', `${cellar.id}.json`), '{');
  expect(packFindings(home)).toHaveLength(1);
});

it('leaves out a kind of finding it does not know, and keeps the rest', async () => {
  const item = (kind: string) => ({ v: 1, id: findingId(kind, 'x'), kind, subject: 'x', detail: 'd', first: 1, last: 1, count: 1 });
  await gatherFindings(home, local, [], (async () => ({ result: [item('from-the-future'), item('stall')] })) as never);
  expect(packFindings(home).map(f => f.kind)).toEqual(['stall']);
});

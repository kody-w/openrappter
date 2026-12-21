import { expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config, learnName, peers, setCallsign, updatePeer, type Peer } from './peers.js';

const t = (c: string) => c.repeat(64);
const peer = (id: string, name: string): Peer => ({
  id: id.repeat(43), name, port: 18791, host: '10.0.0.2', paired_at: '2026-12-20T00:00:00.000Z',
  token_for_them_to_use: t('a'), token_we_use: t('b'),
});
function home(ourId: string) {
  const dir = mkdtempSync(join(tmpdir(), 'callsign-'));
  writeFileSync(join(dir, 'peer-id'), ourId.repeat(43));
  return dir;
}

it('never lets a peer take a name another paired peer uses (cards show names)', () => {
  const h = home('m');
  updatePeer(h, 'p'.repeat(43), peer('p', 'RAPPTER-2'));
  updatePeer(h, 'q'.repeat(43), peer('q', 'RAPPTER-3'));
  expect(learnName(h, peers(h)[1], 'RAPPTER-2')).toBe('RAPPTER-3');
  expect(peers(h).map(p => p.name)).toEqual(['RAPPTER-2', 'RAPPTER-3']);
});

it('on a clash of automatic call signs only the larger id renumbers, after recording the peer name', () => {
  const big = home('z');
  updatePeer(big, 'a'.repeat(43), peer('a', 'DESKTOP-OLD'));
  setCallsign(big);                                     // RAPPTER-2, auto: the one paired machine holds a number
  expect(config(big).callsign).toBe('RAPPTER-2');
  expect(learnName(big, peers(big)[0], 'RAPPTER-2')).toBe('RAPPTER-2');
  expect(config(big).callsign).toBe('RAPPTER-3');       // gave way, skipping the peer's new number

  const small = home('a');
  updatePeer(small, 'z'.repeat(43), peer('z', 'OTHER'));
  setCallsign(small);
  expect(learnName(small, peers(small)[0], 'RAPPTER-2')).toBe('OTHER');   // we keep ours; the peer will renumber
  expect(config(small).callsign).toBe('RAPPTER-2');
});

it('a hand-set call sign never changes on a clash', () => {
  const h = home('z');
  updatePeer(h, 'a'.repeat(43), peer('a', 'X'));
  setCallsign(h, 'RAPPTER-1');
  expect(learnName(h, peers(h)[0], 'RAPPTER-1')).toBe('X');
  expect(config(h).callsign).toBe('RAPPTER-1');
});

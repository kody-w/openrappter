import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { logger } from '../logging/logger.js';
import { complaints, hearComplaints, saidBy } from './complaints.js';
import { findings } from './index.js';

let home: string, at: number, hear: ReturnType<typeof complaints>;
const minute = 60_000, hour = 60 * minute;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'complaints-')); at = 1e12; hear = complaints(home, () => at); });
afterEach(() => { vi.restoreAllMocks(); rmSync(home, { recursive: true, force: true }); });
const said = (text: string, times: number, every = 30 * minute, place?: string) => { for (let i = 0; i < times; i++) { hear(text, place); at += every; } };

it('writes down what comes back for an hour, once a day, and not what is said once or in one burst', () => {
  said('Visit not confirmed', 1);
  said('Port is taken', 50, 1000);
  expect(findings(home)).toEqual([]);
  said('Carrier task failed', 100, minute, 'lan/carriers');
  expect(findings(home)).toMatchObject([{ kind: 'complaint', subject: 'lan/carriers: Carrier task failed', count: 1 }]);
  said('Carrier task failed', 30, hour, 'lan/carriers');
  expect(findings(home)).toMatchObject([{ count: 2 }]);
});

it('counts on after a restart, still once a day', () => {
  said('Scan failed', 3); hear = complaints(home, () => at); said('Scan failed', 3);
  expect(findings(home)).toMatchObject([{ count: 1 }]);
  at += 20 * hour; said('Scan failed', 6, hour);
  expect(findings(home)).toMatchObject([{ count: 2 }]);
});

it('counts one fault as one, whichever member or carrier it was about', () => {
  writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { enabled: true, name: 'Cellar', carriers: ['usbstick', 'mailbag'].map(name => ({ name, send: 'x', read: 'x', to: 'x' })) } }));
  for (const name of ['usbstick', 'mailbag', 'usbstick', 'mailbag']) { hear(`Carrier ${name} read failed`); hear(`LAN check-in with RAPPTER-${name.length} failed`); at += 30 * minute; }
  expect(findings(home).map(f => f.subject).sort()).toEqual(['Carrier a carrier read failed', 'LAN check-in with another member failed']);
});

it('names no host and no folder, however it is written, and still tells two faults apart', () => {
  for (const text of ['getaddrinfo ENOTFOUND nas.smith.example', 'getaddrinfo ENOTFOUND attic.smith.example', 'getaddrinfo ENOTFOUND smith-nas', 'Cannot open /Volumes/Family Photos/Anna Smith/x.db', ['Cannot open C:', 'Users', 'Anna Smith', 'x.db'].join('\\'), 'Cannot open ~/Anna Smith']) said(text, 2, 40 * minute);
  expect(findings(home).map(f => f.subject).sort()).toEqual(['Cannot open …', 'getaddrinfo ENOTFOUND …']);
});

it('goes on listening when its settings cannot be read, and counts a long one once a day too', () => {
  writeFileSync(join(home, 'config.json'), '{');
  const long = 'word '.repeat(18) + 'tail';
  const place = 'gateway/methods/needs-methods';
  said(long, 3, 30 * minute, place); hear = complaints(home, () => at); said(long, 3, 30 * minute, place);
  expect(findings(home)).toMatchObject([{ count: 1 }]);
});

it('starts anew after two days of quiet, and hears what fails every night', () => {
  said('Nightly report failed', 3, 24 * hour);
  expect(findings(home)).toMatchObject([{ subject: 'Nightly report failed' }]);
  rmSync(join(home, 'findings'), { recursive: true });
  said('Scan failed', 2, 40 * minute); at += 49 * hour; said('Scan failed', 1);
  expect(findings(home)).toEqual([]);
});

it('counts one fault as one, whatever it names, and gives no name, path, address or token away', () => {
  const token = 'ghp_' + 'a1B2'.repeat(9);
  const words = (n: number) => `\x1b[33mFold from "Kim's Mac ${n}" failed at ${homedir()}/work/secret-${n}/x.json via https://kim:pw@host.example/p?key=${n} (${['kim', 'host.example'].join('@')}) id 4f3e${n} ${token}\x1b[0m\nsecond line`;
  for (let n = 0; n < 4; n++) { hear(words(n), 'lan/absorb'); at += 30 * minute; }
  const [item, ...more] = findings(home);
  expect(more).toEqual([]);
  for (const no of ['Kim', 'kim', 'secret', 'host.example', homedir(), token, '4f3e']) expect(item.subject).not.toContain(no);
  expect(item.subject).toMatch(/^lan\/absorb: Fold from … failed at …$/);
  for (const no of [homedir(), token, 'kim:pw', 'key=3']) expect(item.detail).not.toContain(no);
});

it('forgets the longest silent first and never grows without end', () => {
  const word = (i: number) => `odd ${[0, 5, 10].map(shift => 'abcdefghijklmnopqrstuvwxyz'[(i >> (shift / 2.5)) & 15].repeat(3)).join('')} broke`;
  said('The old one broke', 2, 40 * minute); said('The kept one broke', 2, 1);
  const others = new Set(Array.from({ length: 300 }, (_, i) => word(i)));
  expect(others.size).toBeGreaterThan(210);
  let n = 0;
  for (const text of others) { hear(text); if (++n % 50 === 0) hear('The kept one broke'); } // Heard now and then, so it stays.
  at += hour; hear('The old one broke'); hear('The kept one broke');
  expect(findings(home).map(f => f.subject)).toEqual(['The kept one broke']);
});

it('knows which file of ours said it, on every system', () => {
  const own = process.platform === 'win32' ? 'file:///C:/x/dist/' : 'file:///opt/x/dist/', path = fileURLToPath(own);
  expect(saidBy(`Error\n    at listen (${own}findings/complaints.js:60:9)\n    at warn (${own}lan/absorb.js:9:1)`, own)).toBe('lan/absorb');
  expect(saidBy(`Error\n    at x (${path}${['lan', 'gate.js'].join(sep)}:1:1)`, own)).toBe('lan/gate');
  expect(saidBy(`Error\n    at x (${path}${['logging', 'logger.js'].join(sep)}:1:1)\n    at y (node:internal/x:1:1)`, own)).toBeUndefined();
});

it('listens to the console and the log, which still say what they said', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const clock = vi.spyOn(Date, 'now');
  hearComplaints(home);
  const nasty = { get broken() { throw new Error('no'); } };
  for (let i = 0; i < 3; i++) {
    clock.mockReturnValue(1e12 + i * 40 * minute);
    console.warn('Pairing data is odd:', new Error('bad shape'));
    console.error('Could not save', nasty);
    logger.child('channel').warn('transport failed', { code: 'denied' });
    logger.info('all is well');
  }
  expect(warn).toHaveBeenCalledTimes(3); expect(error).toHaveBeenCalledTimes(3);
  const all = findings(home).map(f => f.subject);
  expect(all).toHaveLength(3);
  for (const one of [/Could not save/, /^channel: transport failed/, /Pairing data is odd: bad shape/]) expect(all).toContainEqual(expect.stringMatching(one));
});

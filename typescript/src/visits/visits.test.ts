import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addVisit, finishVisit, idleSeconds, listVisits } from './index.js';
import { watchPresence } from './presence.js';
import { answer, listOpen } from '../needs/index.js';

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'visits-'));
  process.env.OPENRAPPTER_HOME = root;
  process.env.OPENRAPPTER_NEEDS_DIR = join(root, 'needs');
});
afterEach(() => { delete process.env.OPENRAPPTER_HOME; delete process.env.OPENRAPPTER_NEEDS_DIR; vi.useRealTimers(); });

it('queues hands-on steps per machine, once each, and closes them', () => {
  const a = addVisit('Allow python3.11 in the firewall', { machine: 'macbook', why: 'Hatch inbound' });
  expect(addVisit('Allow python3.11 in the firewall', { machine: 'macbook' }).id).toBe(a.id);
  addVisit('Set the gateway to start at sign-in', { machine: 'pc' });
  expect(listVisits({ machine: 'macbook' }).map(v => v.what)).toEqual(['Allow python3.11 in the firewall']);
  expect(finishVisit(a.id)?.done).toBeTypeOf('number');
  expect(listVisits({ machine: 'macbook' })).toEqual([]);
  expect(listVisits({ all: true })).toHaveLength(2);
});

it('raises one card when someone returns to a machine with visits, and none while away or with nothing queued', async () => {
  let idle = 4000;
  addVisit('Click Allow', { machine: 'mini' });
  addVisit('Plug in the drive', { machine: 'mini' });
  const stop = watchPresence({ every: 3_600_000, idle: () => idle, machine: 'mini' });
  await stop.tick();
  expect(await listOpen()).toHaveLength(0);       // away
  idle = 5;
  await stop.tick();
  const cards = await listOpen();
  expect(cards).toHaveLength(1);
  expect(cards[0].title).toMatch(/You're at mini: 2 things/);
  expect(cards[0].ctx).toMatch(/1\. Click Allow\n2\. Plug in the drive/);
  await stop.tick();                              // still here: no repeat
  expect(await listOpen()).toHaveLength(1);
  stop();
});

it('hears the answer after the gateway started anew, asks once, and holds up no update', async () => {
  const visit = addVisit('Click Allow', { machine: 'mini' });
  const watch = () => watchPresence({ every: 3_600_000, idle: () => 5, machine: 'mini' });
  const before = watch(); await before.tick(); before();
  const [card] = await listOpen();
  expect(card.gateway).toBeUndefined(); // Only a card that needs this very gateway keeps an update waiting.
  const after = watch();
  await after.tick();
  expect(await listOpen()).toHaveLength(1); // The same one, no second.
  addVisit('Plug in the drive', { machine: 'mini' }); // Not on the card, so not done by its answer.
  await answer(card.id, 1, 'owner');
  await after.tick();
  expect(finishVisit(visit.id)).toBeNull();
  expect(listVisits({ machine: 'mini' }).map(v => v.what)).toEqual(['Plug in the drive']);
  after();
});

it('keeps the visits on "Later", and gets over a note it cannot read', async () => {
  addVisit('Click Allow', { machine: 'mini' });
  const watch = watchPresence({ every: 3_600_000, idle: () => 5, machine: 'mini' });
  writeFileSync(join(process.env.OPENRAPPTER_HOME!, 'visits-card.json'), '{');
  await watch.tick();
  await answer((await listOpen())[0].id, 2, 'owner');
  await watch.tick();
  expect(listVisits({ machine: 'mini' })).toHaveLength(1);
  watch();
});

it.skipIf(process.platform === 'win32')('keeps the gateway answering while a slow machine is asked for its last input', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'ioreg-'));
  writeFileSync(join(bin, 'ioreg'), '#!/bin/sh\nsleep 1\necho \'"HIDIdleTime" = 5000000000\'\n', { mode: 0o700 });
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  let beats = 0;
  const beat = setInterval(() => { beats++; }, 50);
  try {
    expect(await idleSeconds()).toBe(5);
    expect(beats).toBeGreaterThan(3);
  } finally {
    clearInterval(beat);
    Object.defineProperty(process, 'platform', platform);
    vi.unstubAllEnvs();
  }
});

it.runIf(process.platform === 'win32')('knows on Windows how long nobody was there, and asks once in five minutes', async () => {
  const first = await idleSeconds();
  expect(first).toBeGreaterThanOrEqual(0);
  const begun = Date.now();
  expect(await idleSeconds()).toBeGreaterThanOrEqual(first!);
  expect(Date.now() - begun).toBeLessThan(100);
}, 60_000);

it.skipIf(process.platform === 'win32')('asks Windows seldom, and takes nobody for gone or back in between', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'powershell-')), said = join(bin, 'said'), asked = join(bin, 'asked');
  writeFileSync(join(bin, 'powershell.exe'), `#!/bin/sh\necho x >> ${asked}\ncat ${said}\n`, { mode: 0o700 });
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  const at = (minutes: number) => vi.setSystemTime(new Date('2027-01-01').getTime() + minutes * 60_000);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    at(0); writeFileSync(said, '3\r\n'); expect(await idleSeconds()).toBe(3);
    at(4); writeFileSync(said, '400\r\n'); expect(await idleSeconds()).toBe(3);
    at(5); expect(await idleSeconds()).toBe(400);
    at(5.5); expect(await idleSeconds()).toBe(430);
    at(6); writeFileSync(said, '2\r\n'); expect(await idleSeconds()).toBe(2); // Only a short pause.
    at(11); writeFileSync(said, '1000\r\n'); expect(await idleSeconds()).toBe(1000);
    at(14); expect(await idleSeconds()).toBe(1180);
    at(16); writeFileSync(said, ''); expect(await idleSeconds()).toBeNull();
    expect(readFileSync(asked, 'utf8').split('x')).toHaveLength(6);
  } finally {
    vi.useRealTimers();
    Object.defineProperty(process, 'platform', platform);
    vi.unstubAllEnvs();
  }
});

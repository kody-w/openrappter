import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { expect, it } from 'vitest';
import type { PackStatus } from '../../lan/pack-types.js';
import { brief, registerPackCommand } from '../pack.js';

const now = Date.UTC(2026, 0, 2), one: PackStatus = { local: { name: 'RAPPTER-1', os: 'darwin', version: '1', lan: false, autostart: true, holds: {} as never }, peers: [], visits: [], unavailable: [], openCards: 0,
  hatchery: { macOS: 'curl …', 'Windows (PowerShell)': 'irm …', Linux: 'curl …' } };

it('shows who is there and what waits, in words that need no glossary', () => {
  const peer = { fingerprint: 'abcd-efgh', os: 'win32', version: '1' };
  const text = brief({ ...one, openCards: 1, visits: [{ machine: 'B', what: 'x', waiting: false }, { machine: 'B', what: 'y', waiting: false }], gate: [{ name: 'C', fingerprint: 'x', firstSeen: now - 3 * 3600_000 }],
    peers: [{ ...peer, name: 'B', status: 'inbound', lastSeen: now }, { ...peer, name: 'LONGER-NAME', os: 'darwin', status: 'offline', lastSeen: now - 5 * 3600_000 }] }, now).join('\n');
  expect(text).toContain('B            Windows  answers');
  expect(text).toContain('LONGER-NAME  Mac      not reachable, seen 5 h ago');
  expect(text).toContain('1 question waits for your answer'); expect(text).toContain('2 steps need somebody'); expect(text).toContain('C wants to join, at the gate for 3h 0m');
  expect(text).not.toMatch(/Paddock|Hatchery|Ranger|Radio|abcd-efgh|curl/);
});
it('tells somebody with one computer how to add another', () => {
  const text = brief(one, now).join('\n');
  expect(text).toContain('curl …'); expect(text).toContain('irm …'); expect(text).toContain('raptr lan on');
});
it('takes every line of the guide as it is typed there', () => {
  const lines = readFileSync(new URL('../../../../docs/homeostasis.md', import.meta.url), 'utf8').match(/^raptr pack .+$/gm)!;
  expect(lines.length).toBeGreaterThan(4);
  for (const typed of [...lines, 'raptr pack waiting --json', 'raptr pack harvest --json']) {
    const program = new Command().enablePositionalOptions(), ran: unknown[] = []; // As in index.ts: a command reads only what stands behind it.
    registerPackCommand(program);
    const sub = program.commands[0].commands.find(c => c.name() === typed.split(' ')[2])!;
    sub.exitOverride().configureOutput({ writeErr: () => {} }).action((opts: unknown) => { ran.push(opts); });
    program.parse(typed.split(' ').slice(1), { from: 'user' });
    expect(ran[0], typed).toMatchObject(typed.includes('--json') ? { json: true } : {});
  }
});

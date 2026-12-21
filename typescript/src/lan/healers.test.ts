import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { heal, healers } from './healers.js';
import { isolateNodeFixtures } from './sandbox-fixture.js';

let home: string;
const g = '0d95b0f2-0ff4-448a-9265-33ffb316f6f4';
beforeEach(() => {
  isolateNodeFixtures();
  home = realpathSync(mkdtempSync(join(tmpdir(), 'healers-')));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

function pack(name: string, index: object) {
  mkdirSync(join(home, 'synapse', 'packs'), { recursive: true });
  writeFileSync(join(home, 'synapse', 'packs', `${name}.json`), JSON.stringify(index));
}

it('runs a pack healer in the sandbox: it mends its own room, cannot write elsewhere, and its issues wait in Heal', async () => {
  const room = join(home, 'synapse', 'homes', g);
  const tools = join(home, 'tools');
  mkdirSync(room, { recursive: true });
  mkdirSync(tools);
  const script = join(tools, 'heal.mjs');
  writeFileSync(script, `import { readFileSync, writeFileSync } from 'node:fs';
const input = JSON.parse(readFileSync(0, 'utf8'));
writeFileSync(input.rooms.one + '/mended.txt', 'ok');
// Linux's bwrap may let this land on the sandbox's own throwaway root; what counts is that it never reaches the disk.
try { writeFileSync(${JSON.stringify(join(home, 'outside.txt'))}, 'no'); } catch {}
process.stdout.write(JSON.stringify({ issues: ['one still sore'], did: ['mended one'] }));`);
  pack('herd', { pack: 'herd', rooms: { one: g }, tend: { command: [process.execPath, script], reads: [tools] } });
  expect(healers(home).map(h => h.pack)).toEqual(['herd']);
  const r = await heal(home);
  expect(r.issues).toEqual(['herd: one still sore']);
  expect(r.did).toEqual(['herd: mended one']);
  expect(readFileSync(join(room, 'mended.txt'), 'utf8')).toBe('ok');
  expect(existsSync(join(home, 'outside.txt'))).toBe(false);
});

it('never runs a malformed index or a command that is not an absolute path', async () => {
  pack('bad', { pack: 'bad', rooms: {}, tend: { command: ['sh', '-c', 'touch x'] } });
  pack('worse', { pack: 'Worse!', rooms: {}, tend: { command: ['/bin/sh'] } });
  pack('plain', { pack: 'plain', rooms: { one: g } });
  expect(healers(home)).toEqual([]);
  expect(await heal(home)).toEqual({ issues: [], did: [] });
});

it('a healer that fails or answers badly is an issue, never a crash', async () => {
  const tools = join(home, 'tools');
  mkdirSync(tools);
  writeFileSync(join(tools, 'bad.mjs'), `process.stdout.write('not json')`);
  pack('noisy', { pack: 'noisy', rooms: {}, tend: { command: [process.execPath, join(tools, 'bad.mjs')], reads: [tools] } });
  expect((await heal(home)).issues).toEqual(['noisy: its healer could not run']);
});

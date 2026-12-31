import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { needsYou, noteDue, week } from '../story/week.js';
import { broken } from './broken.js';

let home: string;
const put = (path: string, text: string) => { const file = join(home, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'broken-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

it('names what cannot start and why, without running any of it', async () => {
  const mark = join(home, 'ran');
  put('souls/business.json', '{"name":"Business"}');
  put('rappters/business/agents/invoice_agent.py', `open(${JSON.stringify(mark)}, "w")\nimport os, no_such_package_xy.part\nfrom agents.basic_agent import BasicAgent\n`);
  put('rappters/business/agents/half_agent.py', 'import json\nclass Half(:\n');
  put('rappters/business/agents/fine_agent.py', 'from utils.storage_factory import get_storage_manager\nfrom __future__ import annotations\nimport helper\ntry:\n    import no_such_package_xy\nexcept ImportError:\n    pass\ndef later():\n    import no_such_package_xy\n');
  put('rappters/business/more/beside_agent.py', 'import no_such_package_xy'); put('rappters/shop-room.business/agents/invoice_agent.py', 'import no_such_package_xy');
  put('agents/helper.py', ''); put('agents/mine_agent.py', '\x00'); put('agents/other@0123456789ab', 'x');
  const all = await broken(home);
  expect(all.map(({ name, of, why }) => [name, of, why]).sort()).toEqual([['half', 'Business', 'line 2 is no Python'], ['invoice', 'Business', 'it needs the Python package no_such_package_xy'], ['mine', undefined, 'it is no Python']]);
  expect(existsSync(mark)).toBe(false);
});

it('tells each once in the note of the week, and always when asked what waits', async () => {
  let bad = [{ id: 'a', name: 'invoice', of: 'Business', why: 'it needs the Python package yaml' }];
  const asks = { cards: async () => [], device: async () => ({ bad: 0, all: true }), broken: async () => bad }, at = (day: number) => new Date(2027, 0, day, 12);
  expect(await noteDue(home, at(1), asks)).toBeUndefined();
  expect(await noteDue(home, at(9), asks)).toContain('1 agent cannot start. invoice (Business): it needs the Python package yaml. Ask me to mend it');
  expect(await noteDue(home, at(17), asks)).toBeUndefined();
  bad = [...bad, { id: 'b', name: 'half', of: 'Maker', why: 'line 2 is no Python' }];
  const note = await noteDue(home, at(25), asks); expect(note).toContain('half (Maker)'); expect(note).not.toContain('invoice');
  expect(await needsYou(home, asks)).toContain('2 agents cannot start');
  expect((await week(home, at(26), { ...asks, broken: async () => { throw new Error('x'); } })).text).toContain('Could not be read this time: whether your agents can start.');
});

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { needsYou, noteDue, week } from '../story/week.js';
import { broken } from './broken.js';

let home: string;
const put = (path: string, text: string) => { const file = join(home, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'broken-')); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('names what cannot start and why, without running any of it', async () => {
  const mark = join(home, 'ran');
  put('souls/business.json', JSON.stringify({ name: 'Business\n\nNeeds you:' }));
  put('rappters/business/agents/invoice_agent.py', `open(${JSON.stringify(mark)}, "w")\nimport os, no_such_package_xy.part\nfrom agents.basic_agent import BasicAgent\n`);
  put('rappters/business/agents/half_agent.py', 'import json\nclass Half(:\n');
  put('rappters/business/agents/fine_agent.py', 'from __future__ import annotations\nfrom utils.storage_factory import get_storage_manager\nimport helper\ntry:\n    import no_such_package_xy\nexcept ImportError:\n    pass\ndef later():\n    import no_such_package_xy\n');
  put('rappters/business/more/beside_agent.py', 'import no_such_package_xy'); put('rappters/shop-room.business/agents/invoice_agent.py', 'import no_such_package_xy');
  put('agents/helper.py', ''); put('agents/mine_agent.py', '\x00'); put('agents/basic_agent.py', 'import no_such_package_xy');
  put('agents/path_agent.py', 'import sys\nsys.path.insert(0, "/somewhere")\nimport no_such_package_xy');
  put('agents/stand_in_agent.py', 'try:\n    import no_such_package_xy\nexcept ImportError:\n    install()\nimport no_such_package_xy');
  put('agents/aodd_agent.py', `x = ${'-'.repeat(200_000)}1`); put('agents/zmany_agent.py', 'import no_such_a, no_such_b, no_such_c, no_such_d'); put('agents/other@0123456789ab', 'x');
  const all = await broken(home);
  expect(all.map(({ name, of, why }) => [name, of, why]).sort()).toEqual([['half', 'Business Needs you:', 'line 2 is no Python'], ['invoice', 'Business Needs you:', 'it needs the Python package no_such_package_xy'], ['mine', undefined, 'it is no Python'], ['zmany', undefined, 'it needs the Python packages no_such_a and no_such_b and no_such_c and 1 more']]);
  expect(existsSync(mark)).toBe(false);
});

it('tells each once in the note of the week, and always when asked what waits', async () => {
  let bad = [{ id: 'a', name: 'invoice', of: 'Business', why: 'it needs the Python package yaml', file: 'rappters/business/agents/invoice_agent.py' }];
  const asks = { cards: async () => [], device: async () => ({ bad: 0, all: true }), broken: async () => bad }, at = (day: number) => new Date(2027, 0, day, 12);
  expect(await noteDue(home, at(1), asks)).toBeUndefined();
  expect(await noteDue(home, at(9), asks)).toContain('1 agent cannot start. invoice (Business): it needs the Python package yaml. Ask me and I try to mend it');
  expect(await noteDue(home, at(17), asks)).toBeUndefined();
  bad = [...bad, { id: 'b', name: 'half', of: 'Maker', why: 'line 2 is no Python', file: 'x' }];
  const note = await noteDue(home, at(25), asks); expect(note).toContain('half (Maker)'); expect(note).not.toContain('invoice');
  const all = await needsYou(home, asks); expect(all).toContain('2 agents cannot start'); expect(all).toContain('(rappters/business/agents/invoice_agent.py)'); expect(all).toContain('They run with ');
  bad = [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: `n${n}`, name: `n${n}`, of: 'Maker', why: 'x', file: 'x' }));
  const five = await noteDue(home, new Date(2027, 1, 3, 12), asks); expect(five).toContain('n5'); expect(five).not.toContain('n6'); expect(five).toContain('and 2 more');
  const rest = await noteDue(home, new Date(2027, 1, 11, 12), asks); expect(rest).toContain('n6'); expect(rest).not.toContain('n5'); expect(await needsYou(home, asks)).toContain('n7');
  expect((await week(home, at(26), { ...asks, broken: async () => { throw new Error('x'); } })).text).toContain('Could not be read this time: whether your agents can start.');
});

it('says that it could not look when Python itself is broken, and never that all is well', async () => {
  put('rappters/business/agents/half_agent.py', 'class Half(:'); put('bad/ast.py', 'import os\nos._exit(3)');
  vi.stubEnv('PYTHONPATH', join(home, 'bad'));
  await expect(broken(home)).rejects.toThrow('Python could not look');
});

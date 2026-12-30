import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tablePython, tableRunner, runTable } from '../table.js';

describe('table organ', () => {
  it('ships its runner, souls and default config', () => {
    expect(existsSync(tableRunner)).toBe(true);
    const dir = join(tableRunner, '..');
    const def = JSON.parse(readFileSync(join(dir, 'table.default.json'), 'utf8'));
    expect(def.brainstems.map((b: { name: string }) => b.name)).toEqual(
      expect.arrayContaining(['business', 'personal', 'astra', 'astra-2']));
    for (const b of def.brainstems) expect(existsSync(join(dir, b.soul))).toBe(true);
  });

  it('creates its config in the OpenRappter home on first use, never elsewhere', () => {
    const home = mkdtempSync(join(tmpdir(), 'table-'));
    const [python, ...pre] = tablePython(); // python3, or the py launcher on Windows.
    const r = spawnSync(python, [...pre, tableRunner, 'status'], {
      env: { ...process.env, OPENRAPPTER_HOME: home }, encoding: 'utf8', timeout: 20_000 });
    expect(existsSync(join(home, 'table.json'))).toBe(true);
    expect(r.stdout + r.stderr).toMatch(/business/);
  });

  it('turns voice mode on for one brainstem and hands it to the kernel as its own switch', () => {
    const home = mkdtempSync(join(tmpdir(), 'table-')), [python, ...pre] = tablePython();
    const run = (...args: string[]) => spawnSync(python, [...pre, tableRunner, ...args], { env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_TABLE: '' }, encoding: 'utf8', timeout: 20_000 });
    expect(run('voice', 'business', 'on').stdout).toContain('business: voice mode on');
    const { brainstems } = JSON.parse(readFileSync(join(home, 'table.json'), 'utf8')) as { brainstems: { name: string; voice?: boolean }[] };
    expect(brainstems.filter(b => b.voice !== undefined).map(b => [b.name, b.voice])).toEqual([['business', true]]);
    expect(run('voice', 'business', 'loud').status).toBe(2);
    expect(run('senses', 'business', 'emoji,nose').stderr).toContain('no sense named nose');
    expect(run('senses', 'business', 'emoji,tldr').status).toBe(0);
    // What the kernel is given and what comes back, without starting one.
    const probe = spawnSync(python, [...pre, '-c', `import sys, json; sys.path.insert(0, sys.argv[1]); import table as t
c = t.cfg(); c["homes"] = t.Path(sys.argv[2]); b = t.find(c, "business"); t.home(c, b).mkdir(parents=True)
print(json.dumps([t.soul(c, b).read_text(encoding="utf-8"), t.apart(b, "Yes." + t.after_voice(b, "Yep.|||EMOJI|||ok|||TLDR||||||TLDR|||Yes.|||EMOJI|||no"))]))`, join(tableRunner, '..'), join(home, 'homes')],
    { env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_TABLE: '', PYTHONDONTWRITEBYTECODE: '1' }, encoding: 'utf8', timeout: 20_000 });
    const [soul, answer] = JSON.parse(probe.stdout) as string[];
    expect(soul).toContain('|||EMOJI|||'); expect(soul).toContain('|||TLDR|||');
    expect(answer).toBe('Yes.\n\n[emoji] ok\n\n[tldr] Yes.');
  });

  it('says so when the organ is missing', () => {
    expect(runTable(['status'], '/nonexistent/table.py')).toBe(127);
  });
});

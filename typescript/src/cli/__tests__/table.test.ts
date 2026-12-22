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

  it('says so when the organ is missing', () => {
    expect(runTable(['status'], '/nonexistent/table.py')).toBe(127);
  });
});

import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeFinding, findings, fromDoctor, note, settle } from './index.js';

describe('findings', () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'findings-')); });
  afterEach(() => { rmSync(home, { recursive: true, force: true }); });

  it('keeps one item per fault, counts repeats, and opens it again when it comes back', () => {
    const first = note(home, 'stall', 'check-in', 'stalled 15964 ms', 1000)!;
    expect(note(home, 'stall', 'check-in', 'stalled 3968 ms', 2000)).toMatchObject({ id: first.id, count: 2, first: 1000, last: 2000, detail: 'stalled 3968 ms' });
    note(home, 'update', 'cf18c8a2', 'put back');
    expect(readdirSync(join(home, 'findings'))).toHaveLength(2);
    expect(settle(home, 'stall', 'check-in', 'no stall for a day')?.closed?.why).toBe('no stall for a day');
    expect(settle(home, 'stall', 'check-in')).toBeUndefined();
    expect(findings(home).map(f => f.kind)).toEqual(['update']);
    expect(findings(home, true)).toHaveLength(2);
    expect(note(home, 'stall', 'check-in', 'again')).toMatchObject({ count: 3, closed: undefined });
    expect(findings(home)).toHaveLength(2);
  });

  it('turns doctor results into findings and closes them when the check passes', () => {
    fromDoctor(home, [{ name: 'Pack listener', status: 'fail', message: 'nothing listens on 18791' },
      { name: 'Disk Space', status: 'warn', message: 'low' }, { name: 'Node.js Version', status: 'pass', message: 'ok' }]);
    expect(findings(home).map(f => f.subject)).toEqual(['Pack listener']);
    fromDoctor(home, [{ name: 'Pack listener', status: 'pass', message: 'Listening' }]);
    expect(findings(home)).toEqual([]);
    expect(findings(home, true)[0].closed?.why).toBe('doctor no longer reports it failing');
    fromDoctor(home, [{ name: 'Pack listener', status: 'fail', message: 'again' }]);
    fromDoctor(home, []); // The check is no longer run (LAN turned off): nothing is left open for ever.
    expect(findings(home)).toEqual([]);
  });

  it('closes by a short id, clips long text, and never throws at its caller', () => {
    const item = note(home, 'note', 'x'.repeat(500), `a\n  b ${'y'.repeat(2000)}`)!;
    expect(item.subject).toHaveLength(120);
    expect(item.detail.startsWith('a b y')).toBe(true);
    expect(item.detail).toHaveLength(600);
    if (process.platform !== 'win32') expect(statSync(join(home, 'findings', `${item.id}.json`)).mode & 0o077).toBe(0);
    expect(closeFinding(home, item.id.slice(0, 5))?.closed?.why).toBe('closed by hand');
    expect(closeFinding(home, 'zzzz')).toBeUndefined();
    // A short id names the open one even when a closed one shares the prefix; a broken folder reads as empty.
    const open = note(home, 'note', 'another', 'x')!;
    expect(closeFinding(home, '')?.id).toBe(open.id);
    expect(note(join(home, 'findings', `${item.id}.json`), 'note', 'a', 'b')).toBeUndefined(); // A home that cannot hold a folder.
    expect(findings(join(home, 'findings', `${item.id}.json`))).toEqual([]);
  });
});

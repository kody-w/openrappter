import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDiskSpace } from '../doctor.js';

describe('the disk space check of doctor', () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'doctor-disk-')); });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const free = (gb: number) => () => ({ bavail: gb * 1024 ** 2, bsize: 1024 });

  it('gets an answer from the real disk on every system, also before the home folder is there', () => {
    for (const path of [home, join(home, 'not-made-yet')]) expect(checkDiskSpace(path).message).toMatch(/\d\.\d GB available$/);
  });

  it('asks about the disk the home folder is on', () => {
    const asked: string[] = [];
    checkDiskSpace(home, path => { asked.push(path); return free(5)(); });
    expect(asked).toEqual([home]);
  });

  it.each([[5, 'pass', '5.0 GB available'], [1.5, 'warn', '1.5 GB available'], [0.3, 'fail', 'Only 0.3 GB available']])('with %s GB free it says %s', (gb, status, message) => {
    expect(checkDiskSpace(home, free(gb))).toMatchObject({ status, message });
  });

  it('says so when the system does not answer', () => {
    expect(checkDiskSpace(home, () => { throw new Error('no'); })).toMatchObject({ status: 'warn', message: 'Could not check disk space' });
  });
});

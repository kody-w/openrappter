import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, it } from 'vitest';
import { startOf } from '../connect.js';

it.skipIf(process.platform === 'win32')('starts by the name of Node that stays, and never by one that is gone after this terminal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-')), fleeting = join(dir, 'fnm_multishells', '12_3', 'bin'), stays = join(dir, 'bin');
  try {
    for (const one of [fleeting, stays]) mkdirSync(one, { recursive: true });
    for (const one of [fleeting, stays]) symlinkSync(process.execPath, join(one, 'node'));
    expect(startOf(['bin', '.', fleeting, stays].join(delimiter)).command).toBe(join(stays, 'node'));
    expect(startOf(fleeting).command).toBe(process.execPath);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

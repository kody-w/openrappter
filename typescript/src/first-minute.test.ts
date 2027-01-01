import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkTool } from './cli/doctor.js';
import { appEnv, withoutAppleWindow } from './env.js';

afterEach(() => { vi.unstubAllEnvs(); });
describe('the first minute on a new computer', () => {
  it('names the place of the developer tools only on a Mac that has none, and never over somebody\'s own', () => {
    const on = (there: string[], env: NodeJS.ProcessEnv = {}, platform = 'darwin') => { withoutAppleWindow(env, path => there.includes(path as string), platform); return env.DEVELOPER_DIR; };
    expect(on([])).toBe('/Library/Developer/CommandLineTools');
    for (const has of ['/Library/Developer/CommandLineTools', '/var/db/xcode_select_link', '/Applications/Xcode.app']) expect(on([has])).toBeUndefined();
    expect(on([], { DEVELOPER_DIR: '/mine' })).toBe('/mine');
    expect(on([], {}, 'linux')).toBeUndefined();
    expect(appEnv({ DEVELOPER_DIR: on([]), A: 'b' })).toEqual({ A: 'b' }); expect(appEnv({ DEVELOPER_DIR: '/mine' })).toEqual({ DEVELOPER_DIR: '/mine' });
  });
  it.skipIf(process.platform !== 'darwin')('git then says no by itself, without a window', async () => {
    const { spawnSync } = await import('node:child_process');
    const { status, stderr } = spawnSync('/usr/bin/git', ['--version'], { env: { DEVELOPER_DIR: '/Library/Developer/NotThere' }, encoding: 'utf8' });
    expect([status, stderr]).toEqual([1, expect.stringContaining('missing DEVELOPER_DIR')]);
  });
  it.skipIf(process.platform === 'win32')('the compiler that ComputerUse calls keeps the name, so that it stays quiet too', async () => {
    const { ComputerUseAgent } = await import('./agents/ComputerUseAgent.js');
    vi.stubEnv('DEVELOPER_DIR', '/Library/Developer/CommandLineTools');
    const hands = new ComputerUseAgent() as unknown as { runFile(file: string, args: string[]): Promise<{ stdout: string }> };
    expect((await hands.runFile('/bin/sh', ['-c', 'echo "$DEVELOPER_DIR"'])).stdout.trim()).toBe('/Library/Developer/CommandLineTools');
  });
  it('the doctor calls nothing found that is not there, and finds what lies beside this Node', () => {
    expect(checkTool('ffmpeg', 'no-such-ffmpeg -version', 'FFmpeg')).toMatchObject({ status: 'warn', message: 'ffmpeg not found' });
    const dir = mkdtempSync(join(tmpdir(), 'beside-')), real = process.execPath;
    try {
      writeFileSync(join(dir, 'its-own'), '#!/bin/sh\nprintf "10.9.2\\r\\nmore\\r\\n"\n', { mode: 0o755 }); writeFileSync(join(dir, 'its-own.cmd'), '@echo 10.9.2\r\n');
      process.execPath = join(dir, 'node');
      expect(checkTool('npm', 'its-own --version', 'npm')).toMatchObject({ status: 'pass', message: '10.9.2' });
    } finally { process.execPath = real; rmSync(dir, { recursive: true, force: true }); }
  });
});

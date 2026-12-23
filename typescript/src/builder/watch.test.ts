import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerBuilderCommand } from '../cli/builder.js';
import { closeFinding, note } from '../findings/index.js';
import { buildState } from './state.js';
import { ownPath, tendBuilder } from './watch.js';

describe('the builder that starts by itself', () => {
  let home: string, id: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'watch-'));
    vi.stubEnv('OPENRAPPTER_HOME', home);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { name: 'A', enabled: false }, builder: { mode: 'pr', repo: 'nobody/none' } }));
    id = note(home, 'note', 'a fault', 'It is made up')!.id;
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const command = async (word: string) => {
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation(text => { said.push(String(text)); });
    const program = new Command();
    registerBuilderCommand(program);
    await program.parseAsync(['builder', word], { from: 'user' });
    return said.join('\n');
  };

  it('looks where people have their programs, after the folders of the system', () => {
    const system = ['/usr/bin', '/bin'].join(delimiter), dirs = ownPath(system, '/somewhere/ada').split(delimiter);
    expect(dirs.slice(0, 2)).toEqual(['/usr/bin', '/bin']);
    expect(dirs).toContain(join('/somewhere/ada', '.local/bin'));
    expect(dirs).toContain(dirname(process.execPath)); // npm lies there.
    expect(new Set(ownPath(ownPath(system)).split(delimiter)).size).toBe(ownPath(ownPath(system)).split(delimiter).length);
    expect(ownPath(system).split(delimiter)).toContain(join(homedir(), '.local/bin'));
  });

  it('says what would hold it back, as it is at this moment', async () => {
    const set = (homeostasis: object) => writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { name: 'A', enabled: false }, builder: { mode: 'pr', repo: 'nobody/none' }, homeostasis }));
    expect(await command('status')).toContain('once nobody has used this machine for a minute');
    set({ minFreeGB: 1e6 });
    expect(await command('status')).toMatch(/Now it would not: this machine is short of memory \([\d.]+ GB to spare\)/);
    set({ minFreeGB: 0.001, minDiskGB: 1e9 });
    expect(await command('status')).toContain('short of disk');
    set({ enabled: false });
    expect(await command('status')).toContain('resting is switched off');
    // What the last look wrote down is not asked, so it cannot mislead, nor stop the command when it is damaged.
    set({ minFreeGB: 0.001, minDiskGB: 0.001 });
    mkdirSync(join(home, 'homeostasis'));
    writeFileSync(join(home, 'homeostasis', 'vitals.json'), '{"level":"alive","reas');
    expect(await command('status')).not.toContain('would not');
    closeFinding(home, id);
    expect(await command('status')).not.toContain('nobody has used');
  });

  it.skipIf(process.platform === 'win32')('says where the owner looks that it cannot start, how often and why, until it can', async () => {
    vi.stubEnv('PATH', home); // Nothing there, as for a service.
    await command('tick');
    expect(await command('status')).not.toContain('could not start'); // Once can be a moment without the network.
    await command('tick');
    expect(buildState(home).stuck).toMatchObject({ times: 2 });
    const said = await command('status');
    expect(said).toContain('It could not start by itself 2 time(s)');
    expect(said).toContain('no coding assistant found');
    expect(tendBuilder(home, () => {}, Date.now(), true)[0]).toContain('cannot start by itself');
    // It says so only while there is something to do.
    closeFinding(home, id);
    expect(tendBuilder(home, () => {}, Date.now(), true)).toEqual([]);
    expect(await command('status')).not.toContain('could not start');
    id = note(home, 'note', 'another fault', 'It is made up too')!.id;
    expect(await command('status')).toContain('could not start');
    // Once it can go about its work, that is over.
    closeFinding(home, id);
    await command('tick');
    expect(buildState(home).stuck?.why).toContain('gh is not where it looks'); // It cannot see main without it.
    writeFileSync(join(home, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
    await command('tick');
    expect(buildState(home).stuck).toBeUndefined();
  }, 30_000);
});

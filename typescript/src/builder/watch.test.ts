import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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
    expect(new Set(ownPath(ownPath(system)).split(delimiter)).size).toBe(ownPath(ownPath(system)).split(delimiter).length);
    expect(ownPath(system).split(delimiter)).toContain(join(homedir(), '.local/bin'));
  });

  it.skipIf(process.platform === 'win32')('says where the owner looks that it cannot start, how often and why, until it can', async () => {
    vi.stubEnv('PATH', home); // Nothing there, as for a service.
    await command('tick'); await command('tick');
    expect(buildState(home).stuck).toMatchObject({ times: 2 });
    const said = await command('status');
    expect(said).toContain('It could not start by itself 2 time(s)');
    expect(said).toContain('no coding assistant found');
    expect(tendBuilder(home, () => {}, Date.now(), true)[0]).toContain('cannot start by itself');
    // Once it can go about its work, that is over.
    closeFinding(home, id);
    await command('tick');
    expect(buildState(home).stuck).toBeUndefined();
  }, 30_000);
});

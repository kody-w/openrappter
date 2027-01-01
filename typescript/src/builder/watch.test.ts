import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerBuilderCommand } from '../cli/builder.js';
import { checkBuilder } from '../cli/doctor.js';
import { closeFinding, note } from '../findings/index.js';
import { steps, upNext } from './growth.js';
import { buildSettings, buildState, storeState } from './state.js';
import { ownPath, tendAll, tendBuilder } from './watch.js';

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

  describe('with only steps of growth to take', () => {
    let installed: string;
    const names = ['a', 'b', 'c'];
    const commit = () => { for (const args of [['add', '.'], ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'steps']]) execFileSync('git', ['-C', installed, ...args]); };
    beforeEach(() => {
      closeFinding(home, id);
      writeFileSync(join(home, 'config.json'), JSON.stringify({ lan: { name: 'A', enabled: false }, builder: { mode: 'pr', repo: 'nobody/none', grow: true } }));
      installed = join(home, 'installed');
      mkdirSync(join(installed, 'growth'), { recursive: true });
      for (const name of names) writeFileSync(join(installed, 'growth', `${name}.md`), `# Step ${name}\n\n## Why\nw\n\n## Done when\nd\n\n## Leave alone\nl\n`);
      execFileSync('git', ['-C', installed, 'init', '-q']);
      commit();
    });

    it('lets the gateway go on answering while it reads them', async () => {
      // Counts how often the event loop comes round, not how long it takes: that says the same on a busy machine.
      let turns = 0, over = false;
      const turn = () => { turns++; if (!over) setImmediate(turn); };
      setImmediate(turn);
      const start = vi.fn();
      await tendBuilder(home, start, Date.now(), true, () => installed);
      over = true;
      expect(start).toHaveBeenCalledTimes(1);
      expect(turns).toBeGreaterThan(names.length); // At least once for each git.
    });

    it('does not start beside a task that began while it read them, and does at the next pass', async () => {
      let free = true;
      const start = vi.fn(), now = Date.now();
      const pass = () => tendAll(home, start, now, true, () => installed, () => free);
      const looking = pass();
      free = false;
      await looking;
      expect(start).not.toHaveBeenCalled();
      free = true;
      await pass(); // It was no try, so there is no half hour to wait.
      expect(start).toHaveBeenCalledTimes(1);
    });

    it('takes a fault that was noted while it read them', async () => {
      const looking = upNext(home, buildSettings(home), buildState(home), installed);
      const fault = note(home, 'note', 'a fault meanwhile', 'It is made up')!;
      expect((await looking)?.id).toBe(fault.id);
    });

    it('takes no second step when one was opened while it read them', async () => {
      const [first] = await steps(installed);
      if (!('job' in first)) throw new Error(first.wrong);
      const looking = upNext(home, buildSettings(home), buildState(home), installed);
      const s = buildState(home);
      s.attempts[first.job.id] = { subject: first.job.subject, at: Date.now(), tries: 1, outcome: 'opened', pr: 7, approved: true, files: [], based: 0, why: '', step: first.job };
      storeState(home, s);
      expect(await looking).toBeUndefined();
    });

    it('leaves out only the one that is far too long', async () => {
      writeFileSync(join(installed, 'growth', 'b.md'), Buffer.alloc(65 * 1024 ** 2, 'x'));
      commit();
      expect(await steps(installed)).toMatchObject([{ job: { subject: 'Step a' } }, { file: 'growth/b.md', wrong: expect.stringContaining('it is longer than') }, { job: { subject: 'Step c' } }]);
    }, 60_000);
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
    expect((await tendBuilder(home, () => {}, Date.now(), true))[0]).toContain('cannot start by itself');
    // It says so only while there is something to do.
    closeFinding(home, id);
    expect(await tendBuilder(home, () => {}, Date.now(), true)).toEqual([]);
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

  describe.skipIf(process.platform === 'win32')('when gh does not answer', () => {
    /** A real program: what counts is what gh writes, not the command that Node puts into the error beside it. */
    const gh = (says: string) => { writeFileSync(join(home, 'gh'), `#!/bin/sh\ncat >&2 <<'END'\n${says}\nEND\nexit 1\n`); chmodSync(join(home, 'gh'), 0o755); };
    beforeEach(() => {
      vi.stubEnv('PATH', `${home}:/usr/bin:/bin`);
      for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) vi.stubEnv(name, undefined);
      closeFinding(home, id); // Nothing to build: only the look at what is open meets gh.
      const s = buildState(home);
      s.attempts[id] = { at: Date.now(), tries: 1, outcome: 'opened', subject: 'a fault', why: '', pr: 7, head: 'a'.repeat(40), approved: true, files: [], based: 0 };
      storeState(home, s);
    });

    it.each([
      ['refused', 'HTTP 401: Bad credentials (https://api.github.com/graphql)\nTry authenticating with:  gh auth login'],
      ['not there', 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.'],
    ])('says in the builder and in doctor that its sign-in is %s, until it is back', async (_how, says) => {
      gh(says);
      expect(await command('tick')).toContain('#7: could not look (gh is not signed in to GitHub');
      expect(await checkBuilder(home)).toBeUndefined(); // Once can be a moment.
      await command('tick');
      expect(await command('status')).toMatch(/could not start by itself 2 time\(s\).*gh is not signed in to GitHub/);
      expect((await tendBuilder(home, () => {}, Date.now(), true))[0]).toContain('gh is not signed in to GitHub');
      expect(await checkBuilder(home)).toMatchObject({ name: 'Builder', status: 'warn', message: expect.stringContaining('gh is not signed in to GitHub') });
      gh('HTTP 502: Bad gateway');
      await command('tick');
      expect(await checkBuilder(home)).toBeUndefined();
    }, 30_000);

    it('waits ten seconds in all for gh, also when it cannot say which sign-in it keeps, and claims nothing then', async () => {
      gh('HTTP 401: Bad credentials (https://api.github.com/graphql)');
      await command('tick');
      await command('tick');
      vi.stubEnv('GITHUB_TOKEN', 'for copilot only');
      writeFileSync(join(home, 'gh'), `#!/bin/sh\n[ "$1" = auth ] && exec sleep 40\necho 'HTTP 401: Bad credentials' >&2\nexit 1\n`);
      const began = Date.now();
      expect(await checkBuilder(home)).toBeUndefined();
      expect(Date.now() - began).toBeLessThan(20_000);
    }, 60_000);

    it.each(['what is open', 'the next build'])('does not go on saying it once gh is signed in again, also without another try: %s', async what => {
      if (what === 'the next build') {
        storeState(home, { ...buildState(home), attempts: {} });
        note(home, 'note', 'another fault', 'It is made up too');
        writeFileSync(join(home, 'claude'), '#!/bin/sh\nexit 1\n');
        chmodSync(join(home, 'claude'), 0o755);
      }
      gh('HTTP 401: Bad credentials (https://api.github.com/graphql)');
      await command('tick');
      await command('tick');
      expect(await command('status')).toContain('gh is not signed in');
      expect(await checkBuilder(home)).toMatchObject({ status: 'warn' });
      gh('error connecting to api.github.com'); // Not known now: what the tries met stands, and doctor claims nothing.
      expect(await command('status')).toContain('gh is not signed in');
      expect(await checkBuilder(home)).toBeUndefined();
      writeFileSync(join(home, 'gh'), '#!/bin/sh\necho ok\n');
      expect(buildState(home).stuck).toMatchObject({ times: 2 });
      expect(await command('status')).not.toContain('gh is not signed in');
      expect(await checkBuilder(home)).toBeUndefined();
    }, 30_000);

    it.each(['HTTP 403: API rate limit exceeded for user ID 1. (https://api.github.com/graphql)',
      'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com'])('does not call this a lost sign-in: %s', async says => {
      gh(says);
      await command('tick');
      expect(await command('tick')).toContain('#7: could not look (');
      expect(await command('status')).not.toContain('not signed in');
      expect(await checkBuilder(home)).toBeUndefined();
    }, 30_000);
  });
});

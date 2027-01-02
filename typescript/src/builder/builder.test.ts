import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { addMiss, misses } from './misses.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeFinding, findingId, findings, note, type Finding } from '../findings/index.js';
import * as pack from '../findings/pack.js';
import { save } from '../lan/peers.js';
import { addedLines, assistants, brake, build, cameBack, checks, common, failedFiles, fixedHere, buildSettings, buildState, followMain, followPulls, holdsMerge, lastJson, mayStart, needsPerson, next, noteShaky, openPulls, plain, privateIn, privateWhere, prove, realDeps, record, repair, run, signedIn, testsRun, whatFailed,
  storeState, sweepLive, type Deps, type Ran } from './index.js';
import { failsOnMain, toRepair } from './state.js';
import { steps, upNext } from './growth.js';
import { tendBuilder } from './watch.js';
import { z } from 'zod';

let root: string, home: string, bare: string, calls: string[][];
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-C', cwd, ...args], { encoding: 'utf8' }).trim();
const configure = (builder: object) => save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' }, builder: { repo: 'someone/rappter',
  writer: [process.execPath, join(root, 'writer.cjs'), '{prompt}'], reader: [process.execPath, join(root, 'reader.cjs'), '{prompt}'], mergeChecks: ['CI'], ...builder } }));
const writer = (body: string) => writeFileSync(join(root, 'writer.cjs'), `const fs=require('fs');const task=fs.readFileSync('.openrappter-build/task.md','utf8');${body}`);
const reader = (body: string) => writeFileSync(join(root, 'reader.cjs'), `const fs=require('fs');const task=fs.readFileSync('.openrappter-build/review.md','utf8');${body}`);
const fixes = `fs.writeFileSync('src.js','fixed');fs.writeFileSync('src.test.ts','test');`;
const says = (extra = '') => `console.log('Done.\\n'+JSON.stringify({fixed:true,title:'Fix the stall',cause:'It waited.',change:'It no longer waits.'${extra}}))`;
const approves = `console.log('{"ok":true,"problems":[]}')`;
let pr: object;
let checked: string | undefined;
const deps = (): Deps => ({
  run, wait: async () => {}, brake: async () => undefined, trials: async (_copy, files) => files.length > 0, live: async () => ({ ran: ['it answers'] }), log: () => {}, remote: () => bare, installed: () => join(root, 'installed'), checks: async () => ({ ran: ['npm test'], failed: checked }),
  gh: async (...args) => {
    calls.push(args);
    if (args[0] === 'repo') return 'WRITE';
    if (args[0] === 'run') {
      if (args[1] === 'rerun' && !slow) pr = JSON.parse(JSON.stringify(pr).replaceAll(/job\/(\d+)/g, (_, n) => `job/${Number(n) + 100}`)); // A new attempt is a new job.
      return args[1] === 'view' ? log : '';
    }
    if (args[0] === 'issue') {
      if (offline) throw new Error('could not reach api.github.com');
      const mine = args[args.indexOf('--author') + 1] === '@me';
      if (args[1] === 'list') return JSON.stringify(issues.filter(i => i.open !== false && (!mine || i.by === 'me')).map(({ number, body }) => ({ number, body })));
      issues.push({ number: 30 + issues.length, by: 'me', title: args[args.indexOf('--title') + 1], body: readFileSync(args[args.indexOf('--body-file') + 1], 'utf8') });
      return '';
    }
    if (args[1] === 'list') return JSON.stringify(args.includes('open') ? made : taken);
    if (args[1] === 'create') { words = readFileSync(args[args.indexOf('--body-file') + 1], 'utf8'); title = args[args.indexOf('--title') + 1]; }
    if (args[1] === 'create') return 'https://github.com/someone/rappter/pull/7';
    if (args[1] === 'edit') { words = readFileSync(args.at(-1)!, 'utf8'); title = args[args.indexOf('--title') + 1]; pr = { ...pr, title, body: words }; }
    if (args[1] === 'ready') pr = { ...pr, isDraft: false };
    if (args[1] === 'merge') { pr = { ...pr, state: 'MERGED' }; return ''; }
    return JSON.stringify(pr);
  },
});
let taken: object[], made: object[];
let issues: { number: number; by: string; body: string; title?: string; open?: boolean }[] = [], offline = false;
let log = '', slow = false, words = '', title = '';
/** GitHub's copy loses a file main had from the start: whoever asks for all of main gets an error. */
const forget = (file: string) => {
  const blob = git(bare, 'rev-parse', `main:${file}`);
  rmSync(join(bare, 'objects', blob.slice(0, 2), blob.slice(2)));
};
const did = (verb: string) => calls.filter(c => c[1] === verb);

// Each builds with real git and real programs; a busy machine takes its time over that.
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'builder-'));
  home = join(root, 'home');
  bare = join(root, 'origin.git');
  const seed = join(root, 'seed');
  mkdirSync(home); mkdirSync(seed);
  vi.stubEnv('OPENRAPPTER_HOME', home);
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'src.js'), 'broken');
  writeFileSync(join(seed, 'old.test.ts'), 'old');
  writeFileSync(join(seed, 'long.test.ts'), 'line\n'.repeat(30));
  writeFileSync(join(seed, '.gitignore'), 'secret-out/\n');
  git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'start');
  git(root, 'clone', '-q', '--bare', seed, bare);
  calls = []; issues = []; offline = false; taken = []; made = []; slow = false; checked = undefined;
  configure({});
  writer(fixes + says());
  reader(approves);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

/** What of this program still runs, with the watchdogs beside it: a failure then says which of them did not do its part.
 * One that has ended and that nobody has taken note of yet (Z) runs no more, although a signal to it is still accepted. */
function left(pid: number): string[] {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,stat=,args='], { encoding: 'utf8', maxBuffer: 2 ** 26 }).split('\n').map(row => row.trim());
  const mine = rows.filter(row => row.startsWith(`${pid} `) && !/^\d+ +\d+ +\d+ +Z/.test(row));
  return mine.length ? [...mine, ...rows.filter(row => row.includes('let root=0;'))].map(row => row.slice(0, 120)) : [];
}

describe.skipIf(process.platform === 'win32')('building a finding', () => {
  it('fixes, checks, has it read, and opens one pull request naming the finding', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled for 9 s')!;
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened', message: 'Opened #7 in someone/rappter.' });
    expect(git(bare, 'show', `build/${f.id}:src.js`)).toBe('fixed');
    expect(git(bare, 'show', 'main:src.js')).toBe('broken');
    expect(git(bare, 'log', '-1', '--format=%an %ae', `build/${f.id}`)).toBe('OpenRappter builder builder@openrappter.invalid');
    expect(git(bare, 'ls-tree', '-r', '--name-only', `build/${f.id}`).split('\n')).toEqual(['.gitignore', 'long.test.ts', 'old.test.ts', 'src.js', 'src.test.ts']);
    expect(did('create')[0]).not.toContain('--draft');
    expect(readFileSync(join(home, 'build/checkout/.openrappter-build/review.md'), 'utf8')).toContain('Checks that ran: npm test.');
    expect(readFileSync(join(home, 'build/body.md'), 'utf8')).toContain(`finding ${f.id}`);
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'opened', pr: 7, approved: true, head: git(bare, 'rev-parse', `build/${f.id}`) });
    // It is not built twice.
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
  });

  it('gives failed checks and the reader\'s objections back to the writer', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    writer(`fs.appendFileSync('${join(root, 'tasks')}',task+'=====');${fixes}${says()}`);
    reader(`const seen='${join(root, 'read')}';if(fs.existsSync(seen)){${approves}}else{fs.writeFileSync(seen,task);console.log('{"ok":false,"problems":["src.js: still waits"]}')}`);
    let n = 0;
    expect(await build(home, { ...deps(), checks: async () => ({ ran: [], failed: n++ ? undefined : 'npm test failed: boom' }) }, { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    const [first, second, third] = readFileSync(join(root, 'tasks'), 'utf8').split('=====');
    expect(first).not.toContain('not accepted yet');
    expect(second).toContain('npm test failed: boom');
    expect(third).toContain('src.js: still waits');
    expect(readFileSync(join(root, 'read'), 'utf8')).toContain('+fixed');
  });

  describe('on a live member', () => {
    const product = `fs.mkdirSync('typescript/src',{recursive:true});fs.writeFileSync('typescript/src/a.ts',task.includes('does not answer')?'mended':'fixed');fs.writeFileSync('src.test.ts','test');`;
    const built = async (...answers: Awaited<ReturnType<Deps['live']>>[]) => {
      const f = note(home, 'stall', 'gateway', 'It stalled')!, trees: string[] = [];
      const done = await build(home, { ...deps(), live: async (clean, _base, tree) => { trees.push(git(clean, 'show', `${tree}:typescript/src/a.ts`)); return answers[Math.min(trees.length, answers.length) - 1]; } }, { asked: true });
      return { f, done, trees };
    };

    it('runs what will be pushed, and says so', async () => {
      writer(product + says());
      const { f, done, trees } = await built({ ran: ['main updated itself to the change', 'it went back'] });
      expect(done.status).toBe('opened');
      expect(trees).toEqual(['fixed']);
      expect(words).toContain('**Run on a live member** that was thrown away, alone and without a pack: main updated itself to the change; it went back.');
      expect(buildState(home).attempts[f.id].approved).toBe(true);
      expect(buildState(home).attempts[f.id].lived).toBe(git(bare, 'rev-parse', `build/${f.id}`)); // That commit and no other.
    });

    it('gives a failure back to the writer, and runs what comes of it again', async () => {
      writer(product + says());
      const { done, trees } = await built({ ran: [], failed: 'updating to the change: the gateway does not answer' }, { ran: ['it answers'] });
      expect(done.status).toBe('opened');
      expect(trees).toEqual(['fixed', 'mended']);
    });

    it('is a draft when it keeps failing there, with the reader not blamed for it', async () => {
      writer(product + says());
      const { f, done, trees } = await built({ ran: [], failed: 'going back: no answer' });
      expect(done).toMatchObject({ status: 'draft', message: expect.stringContaining('it failed on a live member') });
      expect(trees).toHaveLength(3);
      expect(words).toMatch(/in a session of its own\): no objection left[\s\S]*It failed on a live member\*\* that was thrown away:\n.*going back: no answer/);
      expect(buildState(home).attempts[f.id].approved).toBe(false);
    });

    it('does not hold it against the change when no member could be set up, and does not hide it', async () => {
      writer(product + says());
      const { f, done } = await built({ ran: ['main updated itself to the change'], unsure: 'setting up the member: npm had no network' });
      expect(done.status).toBe('opened');
      expect(words).toContain('**Not run on a live member.** It could not be: setting up the member: npm had no network.');
      expect(buildState(home).attempts[f.id].lived).toBeUndefined(); // Not knowing is not holding.
    });

    it('is not started for a change no member runs', async () => {
      const { done, trees } = await built({ ran: ['x'] });
      expect([done.status, trees]).toEqual(['opened', []]);
      expect(words).toContain('**Not run on a live member.**');
    });
  });

  it('cuts an answer that is too long instead of losing the fix', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    writer(fixes + says(`,left:'x'.repeat(9000)`));
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
  });

  it.each([['claude', 'copilot'], ['copilot', 'claude']])('uses the assistant that is signed in when %s is not', async (out, signedIn) => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const tool = (name: string, body: string) => writeFileSync(join(bin, name), `#!${process.execPath}\n${body}`, { mode: 0o700 });
    tool(out, `console.log('Not logged in · Please run /login');process.exitCode=1`);
    tool(signedIn, `const fs=require('fs');const asked=process.argv.join(' ');if(asked.includes('task.md')){${fixes}${says()}}else if(asked.includes('break.md')){fs.writeFileSync('trial.test.ts','x');console.log(JSON.stringify({ok:true,tried:['a: fine'],problems:[]}))}else{${approves}}`);
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    configure({ writer: undefined, reader: undefined });
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ tries: 1, approved: true });
    expect(readFileSync(join(home, 'build/body.md'), 'utf8')).toContain(`**Second reader** (${signedIn}`);
    expect(git(bare, 'log', '-1', '--format=%B', `build/${f.id}`)).toContain(`Written by ${signedIn}, read by ${signedIn}.`);
  });

  it('counts an account with nothing left as no try, and builds it once there is something again', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    writer(`console.log('You have exceeded your monthly quota.');process.exitCode=1`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'gave-up', message: expect.stringContaining('has nothing left just now') });
    expect(buildState(home).attempts[f.id]).toMatchObject({ tries: 0, outcome: 'stopped' });
    writer(fixes + says());
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
  });

  it('counts a reader with nothing left as no try either', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    writer(fixes + says()); reader(`console.log('You have exceeded your monthly quota.');process.exitCode=1`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'gave-up', message: expect.stringContaining('has nothing left just now') });
    expect(buildState(home).attempts[f.id]).toMatchObject({ tries: 0, outcome: 'stopped' });
  });

  it('builds a fault another member wrote down only when the owner allows it, and never merges that by itself', async () => {
    const id = findingId('stall', 'elsewhere');
    const said = { v: 1 as const, id, kind: 'stall' as const, subject: 'elsewhere', detail: 'It stalled', first: 1, last: Date.now(), count: 3, from: ['Attic'] };
    vi.spyOn(pack, 'workList').mockImplementation((h, faults) => faults === 'pack' ? [said] : findings(h).map(f => ({ ...f, from: ['here'] })));
    configure({ mode: 'pr' });
    expect(await build(home, deps())).toMatchObject({ status: 'nothing' });
    const start = vi.fn();
    await tendBuilder(home, start, Date.now(), true);
    expect(start).not.toHaveBeenCalled();
    configure({ mode: 'merge', faults: 'pack' });
    await tendBuilder(home, start, Date.now(), true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(await build(home, deps())).toMatchObject({ status: 'opened' });
    expect(git(bare, 'show', `build/${id}:src.js`)).toBe('fixed');
    const a = buildState(home).attempts[id];
    expect(a.foreign).toBe(true);
    expect(holdsMerge(buildSettings(home), a, {} as never)).toBe('another member asked for it, so a person merges it');
    configure({});
    expect(await build(home, deps(), { asked: true, id: 'ffff' })).toMatchObject({ status: 'nothing' });
  });

  it('takes a step of growth from main when nothing is broken and the owner allows it, and never merges that by itself', async () => {
    const step = '# It greets a new neighbour\n\n## Why\nThey meet.\n\n## Done when\nA test shows it.\n\n## Leave alone\nWho may approve.\n';
    const installed = join(root, 'installed');
    git(root, 'clone', '-q', bare, installed);
    const lies = (name: string, text?: string) => {
      mkdirSync(join(installed, 'growth'), { recursive: true });
      if (text === undefined) rmSync(join(installed, name)); else writeFileSync(join(installed, name), text);
      git(installed, 'add', '-A'); git(installed, 'commit', '-qm', 'a step'); git(installed, 'push', '-q', 'origin', 'main');
    };
    lies('growth/greet.md', step);
    lies('growth/vague.md', '# Be better\n\n## Why\n\n## Done when\nIt is.\n');
    expect(await steps(installed)).toMatchObject([{ job: { subject: 'It greets a new neighbour' } }, { file: 'growth/vague.md', wrong: 'it says nothing under "## Why" and "## Leave alone"' }]);
    const start = vi.fn();
    const tend = () => tendBuilder(home, start, Date.now(), true, () => installed);
    configure({ mode: 'merge' });
    await tend();
    expect(start).not.toHaveBeenCalled();
    expect(await build(home, deps())).toMatchObject({ status: 'nothing' });

    configure({ mode: 'merge', grow: true });
    // A fault comes first.
    const fault = note(home, 'stall', 'gateway', 'It stalled')!;
    expect((await upNext(home, buildSettings(home), buildState(home), installed))?.id).toBe(fault.id);
    closeFinding(home, fault.id, 'gone');
    await tend();
    expect(start).toHaveBeenCalledTimes(1);
    writer(`if(task.includes('Take growth/greet.md away: what lies'))fs.rmSync('growth/greet.md');fs.writeFileSync('told.txt',task);` + fixes + says());
    expect(await build(home, deps())).toMatchObject({ status: 'opened' });
    const [id, a] = Object.entries(buildState(home).attempts)[0];
    expect(git(bare, 'show', `build/${id}:told.txt`)).toContain('> A test shows it.');
    expect(git(bare, 'ls-tree', '--name-only', `build/${id}`, 'growth/')).toBe('growth/vague.md');
    expect(readFileSync(join(home, 'build/body.md'), 'utf8')).toContain('**Answers** the step in `growth/greet.md`');
    expect(readFileSync(join(home, 'build/body.md'), 'utf8')).toContain('it is a step of growth, and the builder never merges one');
    expect(holdsMerge(buildSettings(home), a, {} as never)).toBe('it adds something new, so somebody else judges and merges it');
    // A build from before there were steps knows neither this kind nor the field. It can read the rest, and leaves the merge to a person.
    expect(a).toMatchObject({ foreign: true, step: { kind: 'growth' } });
    expect(a.fault).toBeUndefined();
    expect(holdsMerge(buildSettings(home), { ...a, step: undefined }, {} as never)).toContain('a person merges it');

    // One at a time, and the one that waits does not stand in the way of a fault.
    lies('growth/later.md', step.replace('greets', 'visits'));
    configure({ mode: 'merge', grow: true, maxOpen: 1, perDay: 9 });
    expect(await upNext(home, buildSettings(home), buildState(home), installed)).toBeUndefined();
    const second = note(home, 'stall', 'gateway', 'It stalled again')!;
    writer(fixes + says());
    expect(await build(home, deps())).toMatchObject({ status: 'opened' });
    expect(buildState(home).attempts[second.id].outcome).toBe('opened');
    expect(await build(home, deps())).toMatchObject({ status: 'refused', message: expect.stringContaining('1 pull requests of its own') });

    // Taken back on main: its pull request is not repaired by itself any more.
    lies('growth/greet.md');
    const s = buildState(home);
    s.attempts[id].broken = { head: s.attempts[id].head! };
    storeState(home, s);
    pr = { number: 7, title: 't', body: 'b', state: 'OPEN', isDraft: false, headRefOid: s.attempts[id].head, mergeStateStatus: 'DIRTY', files: [{ path: 'src.js' }], reviews: [], comments: [], statusCheckRollup: [] };
    expect(await repair(home, deps())).toMatchObject({ status: 'nothing', message: expect.stringContaining('growth/greet.md is not on main any more') });
    expect(buildState(home).attempts[id].broken).toBeUndefined();
    if (process.env.KEEP_STATE) writeFileSync(process.env.KEEP_STATE, readFileSync(join(home, 'build/state.json')));
  });

  it('gives growth its turn after three faults, though more are open', async () => {
    const installed = join(root, 'installed');
    git(root, 'clone', '-q', bare, installed);
    mkdirSync(join(installed, 'growth'));
    for (const name of ['A', 'B']) writeFileSync(join(installed, `growth/${name.toLowerCase()}.md`), `# ${name}\n\n## Why\nw\n\n## Done when\nd\n\n## Leave alone\nl\n`);
    git(installed, 'add', '.'); git(installed, 'commit', '-qm', 'steps');
    configure({ mode: 'merge', grow: true });
    const fault = note(home, 'stall', 'gateway', 'It stalled')!;
    const s = buildState(home), begun = Date.now() - 100_000;
    const did = (id: string, at: number, outcome: 'merged' | 'opened' | 'stopped' | 'gave-up', subject = id) => {
      s.attempts[id] = { at: begun + at, tries: 1, outcome, subject, why: '', approved: false, files: [], based: 0 };
    };
    const first = () => { storeState(home, s); return upNext(home, buildSettings(home), s, installed); }; // It looks at what is stored once more after reading the steps.
    did('one', 1, 'merged'); did('two', 2, 'gave-up'); did('never-began', 3, 'stopped');
    expect((await first())?.id).toBe(fault.id);
    did('three', 4, 'opened');
    expect((await first())?.file).toBe('growth/a.md');
    // Off, it stays with the faults.
    configure({ mode: 'merge' });
    expect((await first())?.id).toBe(fault.id);
    configure({ mode: 'merge', grow: true });
    // While main fails, nothing is merged: growth waits, also when that fault was seen less often than another.
    note(home, 'stall', 'gateway', 'It stalled');
    const red = note(home, 'test', failsOnMain('a.test.ts'), 'It fails')!;
    expect((await first())?.id).toBe(fault.id);
    // Tried once, it holds growth up no longer: what comes of it has its own road.
    did(red.id, 5, 'gave-up', red.subject);
    expect((await first())?.file).toBe('growth/a.md');
    delete s.attempts[red.id];
    closeFinding(home, red.id, 'gone');
    // One at a time; after it, three faults have their turn again.
    const step = (await first())!;
    did(step.id, 5, 'opened', step.subject);
    did('four', 6, 'merged'); did('five', 7, 'merged'); did('six', 8, 'merged');
    expect((await first())?.id).toBe(fault.id);
    s.attempts[step.id].outcome = 'merged';
    expect((await first())?.file).toBe('growth/b.md');
    s.attempts[step.id].at = begun + 9;
    expect((await first())?.id).toBe(fault.id);
    // With no step left it goes on mending.
    delete s.attempts[step.id];
    git(installed, 'rm', '-qr', 'growth'); git(installed, 'commit', '-qm', 'none left');
    expect((await first())?.id).toBe(fault.id);
  });

  it('leaves a step that was changed or taken back on main since this copy was installed', async () => {
    const installed = join(root, 'installed');
    git(root, 'clone', '-q', bare, installed);
    mkdirSync(join(installed, 'growth'));
    writeFileSync(join(installed, 'growth/greet.md'), '# Greet\n\n## Why\nw\n\n## Done when\nd\n\n## Leave alone\nl\n');
    git(installed, 'add', '.'); git(installed, 'commit', '-qm', 'never on main');
    const other = join(installed, 'growth/other.md'), text = '# Other\r\n\r\n## Why\r\n\r\nw\r\n\r\n## Done when\r\nd\r\n\r\n## Leave alone\r\nl\r\n'; // As Windows writes it.
    configure({ mode: 'pr', grow: true });
    expect(await build(home, deps())).toEqual({ status: 'nothing', message: 'growth/greet.md is not on main any more as it was; nothing to build.' });
    expect(did('create')).toEqual([]);
    // The one behind it has its turn.
    writeFileSync(other, text);
    git(installed, 'add', '.'); git(installed, 'commit', '-qm', 'another');
    expect((await upNext(home, buildSettings(home), buildState(home), installed))?.file).toBe('growth/other.md');
  });

  describe('telling what became of a step', () => {
    const text = (name: string) => `# ${name}\n\n## Why\nw\n\n## Done when\nd\n\n## Leave alone\nl\n`;
    const declines = (extra = '') => writer(`console.log(JSON.stringify({fixed:false,reason:'It is there already, see @someone and #12.'${extra}}))`);
    const idle = `console.log(JSON.stringify({fixed:true,title:'t',cause:'c',change:'d'}))`;
    const tried = () => Object.values(buildState(home).attempts).map(a => a.outcome);
    beforeEach(() => {
      const installed = join(root, 'installed');
      git(root, 'clone', '-q', bare, installed);
      mkdirSync(join(installed, 'growth'));
      for (const name of ['A', 'B']) writeFileSync(join(installed, `growth/${name.toLowerCase()}.md`), text(name));
      git(installed, 'add', '.'); git(installed, 'commit', '-qm', 'steps'); git(installed, 'push', '-q', 'origin', 'main');
      configure({ mode: 'pr', grow: true, perDay: 20 });
      declines();
    });

    it('says that the writer finds no change right, with the reason made safe', async () => {
      expect(await build(home, deps())).toMatchObject({ status: 'not-code' });
      expect(issues).toHaveLength(1);
      expect(issues[0].title).toBe('Step of growth not built: growth/a.md');
      expect(issues[0].body).toContain('the writer says that no change is right');
      expect(issues[0].body).toContain('> It is there already, see @\u200bsomeone and #\u200b12.');
      expect(git(bare, 'for-each-ref', 'refs/heads/build')).toBe(''); // And the step is let go.
    });

    it('says that no good change came out after all rounds', async () => {
      writer(idle);
      expect(await build(home, deps())).toMatchObject({ status: 'gave-up' });
      expect(issues[0].body).toContain('no good change came out after all rounds');
      expect(issues[0].body).toContain('> You said it is fixed, but no file changed.');
    });

    it('says what a check held against it, unless the check was cut off or the machine gave out', async () => {
      writer(`fs.rmSync('growth/a.md',{force:true});fs.rmSync('growth/b.md',{force:true});${fixes}${says()}`);
      const failing = (failed: string, cut?: boolean) => ({ ...deps(), checks: async () => ({ ran: [], failed, cut }) });
      await build(home, failing('npm test failed:\n', true));
      await build(home, failing('npm run build failed:\nENOSPC: no space left on device'));
      expect([tried(), issues]).toEqual([['gave-up', 'gave-up'], []]);
      rmSync(join(home, 'build/state.json'));
      await build(home, failing('npm test failed:\nit greets: expected 1'));
      expect(issues.map(i => i.body)).toEqual([expect.stringContaining('> it greets: expected 1')]);
    });

    it.each([
      ['the assistant failed', () => writer('process.exitCode=1')],
      ['its account has nothing left', () => writer(`console.log('You have exceeded your monthly quota.');process.exitCode=1`)],
      ['only this machine stands in the way', () => declines(',machine:true')],
      ['the disk was full once the writer was done', () => writer(`${fixes}fs.rmSync('growth/a.md');${says()}`), { checks: async () => { throw new Error('ENOSPC'); } }],
      ['npm had no network', () => {}, { remote: () => join(root, 'gone.git') }],
      ['it was switched off meanwhile', () => writer(`const at=${JSON.stringify(join(home, 'config.json'))};fs.writeFileSync(at,fs.readFileSync(at,'utf8').replace('"mode":"pr"','"mode":"off"'));console.log('{"fixed":false,"reason":"no"}')`)],
    ] as [string, () => void, Partial<Deps>?][])('opens no issue when %s', async (_why, set, other) => {
      set();
      expect((await build(home, { ...deps(), ...other })).status).toMatch(/gave-up|not-code/);
      expect(issues).toEqual([]);
    });

    it('opens none for a fault, or for a build that stays on this machine', async () => {
      await build(home, deps(), { asked: true, local: true });
      const f = note(home, 'stall', 'gateway', 'It stalled')!;
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'not-code' });
      expect(issues).toEqual([]);
    });

    it('keeps a reason with something private on the machine', async () => {
      writer(`console.log('{"fixed":false,"reason":"Kitchen-Box has it already"}')`);
      await build(home, deps());
      expect(issues[0].body).toContain('so it stays on the machine that tried it');
      expect(issues[0].body).not.toContain('Kitchen');
      expect(Object.values(buildState(home).attempts)[0].why).toContain('Kitchen-Box');
    });

    it('never opens a second one, whoever tried, and another machine leaves the step and takes the next', async () => {
      await build(home, deps());
      const mine = join(home, 'build/state.json');
      rmSync(mine); // Another machine: it has not tried anything.
      expect(await build(home, deps())).toEqual({ status: 'nothing', message: '#30 says what became of growth/a.md; nothing to build until it is closed.' });
      expect(tried()).toEqual(['stopped']);
      expect((await upNext(home, buildSettings(home), buildState(home), join(root, 'installed')))?.file).toBe('growth/b.md');
      // Both had begun before either told.
      rmSync(mine);
      let looks = 0;
      const late = { ...deps(), gh: async (...args: string[]) => args[0] === 'issue' && args[1] === 'list' && !looks++ ? '[]' : deps().gh(...args) };
      expect(await build(home, late)).toMatchObject({ status: 'not-code' });
      expect([issues.length, looks]).toEqual([1, 2]);
      // Closed: others may try again.
      issues[0].open = false;
      rmSync(mine);
      expect(await build(home, deps())).toMatchObject({ status: 'not-code' });
      expect(issues).toHaveLength(2);
    });

    it('keeps what this machine found out when it is asked for the step again', async () => {
      await build(home, deps());
      const [id] = Object.keys(buildState(home).attempts);
      expect(await build(home, deps(), { id, asked: true })).toMatchObject({ status: 'nothing' });
      expect(buildState(home).attempts[id]).toMatchObject({ outcome: 'not-code', why: expect.stringContaining('It is there already') });
    });

    it('is held back by nobody else\'s issue, nor by one that only names the file', async () => {
      await build(home, deps());
      const body = issues[0].body;
      rmSync(join(home, 'build/state.json'));
      issues = [{ number: 5, by: 'stranger', body }, { number: 6, by: 'me', body: 'See growth/a.md' }];
      expect(await build(home, deps())).toMatchObject({ status: 'not-code' });
      expect(issues).toHaveLength(3); // And it is no reason not to tell.
    });

    it('ends as before when GitHub cannot be reached for it', async () => {
      offline = true;
      expect(await build(home, deps())).toMatchObject({ status: 'not-code' });
      expect(Object.values(buildState(home).attempts)).toMatchObject([{ outcome: 'not-code', tries: 1, why: expect.stringContaining('It is there already') }]);
    });
  });

  it('opens a draft that says so when the reader still objects', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    reader(`console.log('{"ok":false,"problems":["src.js: hides it"]}')`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(did('create')[0]).toContain('--draft');
    expect(readFileSync(join(home, 'build/body.md'), 'utf8')).toContain('src.js: hides it');
    expect(buildState(home).attempts[f.id].approved).toBe(false);
  });

  it.each([
    ['checks never pass', fixes + says(), () => { checked = 'npm test failed'; }, 'npm test failed'],
    ['there is no test', `fs.writeFileSync('src.js','fixed');${says()}`, () => {}, 'no test'],
    ['nothing changed', says(), () => {}, 'no file changed'],
    ['a home folder leaks', `fs.writeFileSync('src.js','/Use'+'rs/somebody/x');fs.writeFileSync('a.test.ts','');${says()}`, () => {}, 'home folder path'],
    ['the answer names this home', fixes + says(`,left:${JSON.stringify(homedir())}`), () => {}, 'name or address'],
    ['a file name leaks', `fs.writeFileSync('src.js','x');fs.writeFileSync('kitchen-box.test.ts','');${says()}`, () => {}, 'name or address'],
    ['a line that starts with ++ leaks', `fs.writeFileSync('src.js','++ /Use'+'rs/somebody/x');fs.writeFileSync('a.test.ts','');${says()}`, () => {}, 'home folder path'],
    ['a binary file hides something', `${fixes}fs.writeFileSync('x.bin',Buffer.from([0,1,2]));${says()}`, () => {}, 'binary file'],
    ['there is a link', `${fixes}if(!fs.existsSync('hosts'))fs.symlinkSync('/etc/hosts','hosts');${says()}`, () => {}, 'a link'],
    ['a test is deleted', `${fixes}fs.rmSync('old.test.ts',{force:true});${says()}`, () => {}, 'deletes a test'],
    ['a test is emptied', `fs.writeFileSync('src.js','fixed');fs.writeFileSync('old.test.ts','');${says()}`, () => {}, 'no test'],
    ['most of a test goes', `${fixes}fs.writeFileSync('long.test.ts','x');${says()}`, () => {}, 'lines out of a test'],
    ['a short test is emptied beside a new one', `${fixes}fs.writeFileSync('old.test.ts','');${says()}`, () => {}, 'lines out of a test'],
    ['git ignores part of it', `${fixes}fs.mkdirSync('secret-out',{recursive:true});fs.writeFileSync('secret-out/a.js','x');${says()}`, () => {}, 'Git ignores secret-out/'],
    ['the writer fails', `${fixes}${says()};process.exitCode=1`, () => {}, 'no usable answer'],
    ['there is no answer', `${fixes}console.log('All good!')`, () => {}, 'no usable answer'],
  ])('publishes nothing when %s', async (_name, body, arrange, why) => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    writer(body); arrange();
    const done = await build(home, deps(), { asked: true });
    expect(done.status).toBe('gave-up');
    expect(done.message).toContain(why);
    expect(did('create')).toEqual([]);
    expect(git(bare, 'branch', '--list', 'build/*')).toBe('');
    expect(buildState(home).attempts[f.id].outcome).toBe('gave-up');
  });

  it('leaves a fault that is not the code\'s, and one another member already took', async () => {
    const f = note(home, 'doctor', 'npm', 'not found')!;
    writer(`console.log('{"fixed":false,"reason":"npm is not installed here"}')`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'not-code', message: 'No code change: npm is not installed here' });
    const g = note(home, 'stall', 'gateway', 'It stalled')!;
    taken = [{ number: 2, state: 'OPEN', mergedAt: null, isCrossRepository: true, headRefOid: 'x' }, { number: 3, state: 'CLOSED', mergedAt: null, isCrossRepository: false, headRefOid: 'x' }];
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    expect(buildState(home).attempts[g.id].outcome).toBe('closed');
    expect(did('list').at(-1)).toContain(`build/${g.id}`);
    expect(buildState(home).attempts[f.id].outcome).toBe('not-code');
  });

  it('needs the right to push, stays local when asked to, and keeps GitHub tokens from the assistants', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    for (const name of ['GH_TOKEN', 'COPILOT_GITHUB_TOKEN', 'TELEGRAM_BOT_TOKEN', 'OPENAI_API_KEY']) vi.stubEnv(name, 'secret');
    expect(await build(home, { ...deps(), gh: async () => 'READ' }, { asked: true })).toMatchObject({ status: 'refused' });
    writer(`if(process.env.GH_TOKEN||process.env.TELEGRAM_BOT_TOKEN||process.env.OPENAI_API_KEY||!process.env.COPILOT_GITHUB_TOKEN||!process.env.OPENRAPPTER_HOME.includes('.openrappter-build'))process.exit(1);${fixes}${says()}`);
    expect(await build(home, deps(), { asked: true, local: true })).toMatchObject({ status: 'kept' });
    expect(calls).toEqual([]);
    const kept = findings(home)[0].id;
    expect(readFileSync(join(home, 'build/result.patch'), 'utf8')).toMatch(new RegExp(`finding ${kept}[^]*\\+fixed`));
    expect(readdirSync(join(home, 'build')).filter(name => name.startsWith('clean-'))).toEqual([]);
    expect(git(join(home, 'build/checkout'), 'remote')).toBe('');
    expect(existsSync(join(home, 'leases/builder.json'))).toBe(false);
    expect((await run([process.execPath, '-p', 'process.env.COPILOT_GITHUB_TOKEN'], root, 5000)).out.trim()).toBe('undefined');
  });

  it('publishes exactly what was read, whatever is done to the checkout and its git settings', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const sh = (...args: string[]) => `require('child_process').execFileSync('git',${JSON.stringify(['-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args])});`;
    const ran = join(root, 'filter-ran');
    writer(`${fixes}${sh('commit', '-qam', 'x')}${sh('config', 'filter.x.clean', `sh -c 'touch ${ran}; cat'`)}${sh('config', 'color.ui', 'always')}` +
      `fs.writeFileSync('.git/info/attributes','* filter=x -diff\\n');${says()}`);
    reader(`fs.writeFileSync('${join(root, 'read')}',task);fs.writeFileSync('src.js','swapped');${approves}`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(readFileSync(join(root, 'read'), 'utf8')).toContain('\n+fixed');
    expect(git(bare, 'show', `build/${f.id}:src.js`)).toBe('fixed');
    expect(git(bare, 'rev-list', '--count', `main..build/${f.id}`)).toBe('1');
    expect(existsSync(ran)).toBe(false);
  });

  it('starts over when a check changes the files, and never takes a list of problems for a yes', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    reader(`console.log('{"ok":true,"problems":["src.js: deletes data"]}')`);
    let n = 0;
    const checks = async (dir: string) => { if (!n++) writeFileSync(join(dir, 'left.txt'), 'x'); return { ran: ['npm test'] }; };
    expect(await build(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'draft' });
    expect(buildState(home).attempts[f.id].approved).toBe(false);
  });

  describe('the branch is the lock between members', () => {
    let f: Finding, branch: string;
    const claimed = (subject: string, when?: string) => {
      const sha = execFileSync('git', ['-C', bare, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', subject], { encoding: 'utf8',
        env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', ...(when ? { GIT_COMMITTER_DATE: when } : {}) } }).trim();
      git(bare, 'update-ref', `refs/heads/${branch}`, sha);
      return sha;
    };
    const tip = () => git(bare, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);
    beforeEach(() => { f = note(home, 'stall', 'gateway', 'It stalled')!; branch = `build/${f.id}`; });

    it('waits while a claim holds, also when an older pull request was merged, and takes over one that ran out', async () => {
      const theirs = claimed(`claim ${f.id} until ${Date.now() + 60_000}`);
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: `Another member is building ${f.id}.` });
      expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'stopped', tries: 0 });
      taken = [{ number: 2, state: 'MERGED', mergedAt: '2020-01-01T00:00:00Z', isCrossRepository: false, headRefOid: 'x' }];
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'nothing' });
      expect(tip()).toBe(theirs);
      claimed(`claim ${f.id} until ${Date.now() + 400 * 86_400_000}`); // Longer than any build: not believed.
      expect(await build(home, deps(), { id: f.id, asked: true, local: true })).toMatchObject({ status: 'kept' });
      claimed(`claim ${f.id} until ${Date.now() - 1}`);
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    });

    it('takes a branch left by a merged pull request, and finished work nobody opened only after some hours', async () => {
      claimed('Fix the stall');
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
      claimed('Fix the stall', '2020-01-01T00:00:00Z');
      expect(await build(home, deps(), { id: f.id, asked: true, local: true })).toMatchObject({ status: 'kept' });
      const left = claimed('Fix the stall again');
      const merged = (headRefOid: string) => [{ number: 2, state: 'MERGED', mergedAt: '2020-01-01T00:00:00Z', isCrossRepository: false, headRefOid }];
      taken = merged('x'); // Someone else's fresh work on a fault that came back, not what the merged one left.
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'nothing' });
      expect(tip()).toBe(left);
      taken = merged(left);
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    });

    it('gives the claim to one of two members that start together, and the other never frees it', async () => {
      const second = join(root, 'home2');
      mkdirSync(second);
      writeFileSync(join(second, 'config.json'), readFileSync(join(home, 'config.json')));
      note(second, 'stall', 'gateway', 'It stalled');
      // Both look for pull requests, see none, and go on at the same moment.
      let arrived = 0, go = () => {};
      const together = new Promise<void>(resolve => { go = resolve; });
      const gh = deps().gh;
      const both = { ...deps(), gh: async (...args: string[]) => {
        if (args[1] === 'list') { if (++arrived === 2) go(); await together; }
        return gh(...args);
      } };
      const first = build(home, both, { asked: true });
      await vi.waitFor(() => expect(arrived).toBe(1));
      vi.stubEnv('OPENRAPPTER_HOME', second); // Leases are kept per home.
      const done = await Promise.all([first, build(second, both, { asked: true })]);
      expect(done.map(d => d.status).sort(), JSON.stringify(done)).toEqual(['nothing', 'opened']);
      expect(git(bare, 'show', `${branch}:src.js`)).toBe('fixed');
    });

    it('frees it when nothing came of it or GitHub refused, and never when a pull request may be on it', async () => {
      writer(`console.log('nothing useful')`);
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'gave-up' });
      expect(tip()).toBe('');
      writer(fixes + says());
      const gh = deps().gh;
      const failing = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'create') throw new Error('timed out'); return gh(...args); } };
      expect(await build(home, failing, { id: f.id, asked: true })).toMatchObject({ status: 'gave-up' });
      expect(tip()).toBe('');
      const lost = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'create' || args.includes('open')) throw new Error('timed out'); return gh(...args); } };
      expect(await build(home, lost, { id: f.id, asked: true })).toMatchObject({ status: 'gave-up' });
      expect(tip()).not.toBe('');
      git(bare, 'update-ref', '-d', `refs/heads/${branch}`);
      made = [{ number: 8, headRefOid: 'a stranger' }];
      expect(await build(home, failing, { id: f.id, asked: true })).toMatchObject({ status: 'gave-up' });
      const slow = { ...failing, gh: async (...args: string[]) => {
        if (args.includes('open')) made = [{ number: 9, headRefOid: tip() }];
        return failing.gh(...args);
      } };
      const s = buildState(home);
      s.attempts[f.id].tries = 0;
      storeState(home, s);
      expect(await build(home, slow, { id: f.id, asked: true })).toMatchObject({ status: 'opened', message: 'Opened #9 in someone/rappter.' });
      expect(tip()).toBe(buildState(home).attempts[f.id].head);
    });
  });

  it('does not take what a step writes in its own throwaway home for part of the change', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const checks = async (dir: string) => { // Each step runs in a folder of its own, with its home below that.
      const own = join(dir, 'typescript', '.openrappter-build', 'home');
      mkdirSync(own, { recursive: true });
      writeFileSync(join(own, 'state.json'), '{}');
      return { ran: ['npm test'] };
    };
    expect(await build(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'opened' });
    expect(git(bare, 'ls-tree', '-r', '--name-only', `build/${f.id}`)).not.toContain('openrappter-build');
  });

  it('does not blame the writer for ignored files the checks left', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    let n = 0;
    const checks = async (dir: string) => { mkdirSync(join(dir, 'secret-out'), { recursive: true }); writeFileSync(join(dir, 'secret-out/log'), 'x'); return { ran: [], failed: n++ ? undefined : 'npm test failed' }; };
    expect(await build(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'opened' });
  });

  it.each([true, false])('downloads main and the finding\'s own branch, and no other (own branch there: %s)', async there => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const seed = join(root, 'seed');
    const push = (branch: string, file: string) => {
      git(seed, 'checkout', '-q', '-b', branch, 'main');
      writeFileSync(join(seed, file), branch);
      git(seed, 'add', '.'); git(seed, 'commit', '-qm', branch); git(seed, 'push', '-q', bare, branch);
      return git(seed, 'rev-parse', `HEAD:${file}`);
    };
    const own = there ? push(`build/${f.id}`, 'own.js') : 'none';
    const others = ['other', `build/${f.id}-experiment`, `old/build/${f.id}`].map((name, n) => push(name, `big${n}.js`));
    const has = (blob: string) => {
      const clean = readdirSync(join(home, 'build')).find(name => name.startsWith('clean-'))!;
      try { git(join(home, 'build', clean), 'cat-file', '-e', blob); return true; } catch { return false; }
    };
    let seen: object | undefined;
    const looking = { ...deps(), checks: async () => { seen = { own: has(own), others: others.map(has) }; return { ran: ['npm test'] }; } };
    expect(await build(home, looking, { asked: true, local: true })).toMatchObject({ status: 'kept' });
    expect(seen).toEqual({ own: there, others: [false, false, false] });
  });

  it('downloads only what the installed copy does not have, and still builds on GitHub\'s main', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    const seed = join(root, 'seed'), installed = join(root, 'installed');
    git(root, 'clone', '-q', bare, installed);
    writeFileSync(join(installed, 'own.js'), 'only here');
    git(installed, 'add', '.'); git(installed, 'commit', '-qm', 'a change of its own');
    const before = git(installed, 'for-each-ref');
    writeFileSync(join(seed, 'new.js'), 'new on main');
    git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'main moves on'); git(seed, 'push', '-q', bare, 'main');
    forget('long.test.ts');
    expect(await build(home, deps(), { asked: true, local: true })).toMatchObject({ status: 'kept' });
    const checkout = join(home, 'build/checkout');
    expect(git(checkout, 'rev-parse', 'HEAD')).toBe(git(bare, 'rev-parse', 'main'));
    expect(readFileSync(join(checkout, 'long.test.ts'), 'utf8')).toBe('line\n'.repeat(30));
    expect(readFileSync(join(checkout, 'new.js'), 'utf8')).toBe('new on main');
    expect(existsSync(join(checkout, 'own.js'))).toBe(false);
    expect(git(installed, 'for-each-ref')).toBe(before);
  });

  it.each(['shallow', 'damaged'])('downloads all of main when the installed copy is %s', async how => {
    note(home, 'stall', 'gateway', 'It stalled');
    const seed = join(root, 'seed'), installed = join(root, 'installed');
    writeFileSync(join(seed, 'new.js'), 'new on main');
    git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'main moves on'); git(seed, 'push', '-q', bare, 'main');
    git(root, 'clone', '-q', ...(how === 'shallow' ? ['--depth', '1'] : []), `file://${bare}`, installed);
    if (how === 'damaged') {
      const packs = join(installed, '.git/objects/pack');
      for (const name of readdirSync(packs).filter(file => file.endsWith('.pack'))) { chmodSync(join(packs, name), 0o600); writeFileSync(join(packs, name), 'junk'); }
    }
    expect(await build(home, deps(), { asked: true, local: true })).toMatchObject({ status: 'kept' });
    expect(git(join(home, 'build/checkout'), 'rev-list', '--count', 'HEAD')).toBe('2');
  });

  it('does not count a failed clone as a try, and leaves its own open pull request alone', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    expect(await build(home, { ...deps(), remote: () => join(root, 'gone.git') }, { asked: true })).toMatchObject({ status: 'gave-up' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'stopped', tries: 0 });
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'nothing', message: `#7 is already open for ${f.id}.` });
    expect(buildState(home).attempts[f.id].outcome).toBe('opened');
  });

  it('leaves a fault to another builder that has a pull request open for it, whatever its branch is called', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const gh = deps().gh;
    const seen = { ...deps(), gh: async (...args: string[]) => args.includes('number,headRefName,isCrossRepository') ? JSON.stringify([{ number: 4, headRefName: `x-${f.id}`, isCrossRepository: true }, { number: 5, headRefName: `climb/fix-${f.id}-1` }]) : gh(...args) };
    expect(await build(home, seen, { asked: true })).toMatchObject({ status: 'nothing', message: `#5 already covers ${f.id} (open, another builder).` });
    expect(git(bare, 'branch', '--list', 'build/*')).toBe('');
  });

  it('knows a pull request it opened just before it went down by its commit, and leaves another member\'s alone', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const gh = deps().gh;
    const lost = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'create' || args.includes('open')) throw new Error('timed out'); return gh(...args); } };
    expect(await build(home, lost, { asked: true })).toMatchObject({ status: 'gave-up' });
    const own = git(bare, 'rev-parse', `build/${f.id}`);
    const at = (headRefOid: string) => { taken = [{ number: 8, state: 'OPEN', mergedAt: null, isCrossRepository: false, headRefOid }]; };
    at('a'.repeat(40));
    expect(await build(home, deps(), { asked: true, id: f.id })).toMatchObject({ status: 'nothing' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'stopped' });
    expect(buildState(home).attempts[f.id].pr).toBeUndefined();
    at(own);
    expect(await build(home, deps(), { asked: true, id: f.id })).toMatchObject({ status: 'nothing' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'opened', pr: 8, approved: true, head: own, files: ['src.js', 'src.test.ts'] });
  });

  it('removes the clone a killed build left, and looks for a pull request it may have opened on its last try', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    mkdirSync(join(home, 'build/clean-old/.git'), { recursive: true });
    const s = buildState(home);
    s.attempts[f.id] = { at: Date.now() - 7 * 3_600_000, tries: 3, outcome: 'building', subject: 'gateway', why: '', approved: true, files: ['src.js'], based: 0, head: 'a'.repeat(40) };
    storeState(home, s);
    configure({ mode: 'pr' });
    writer(`fs.writeFileSync(${JSON.stringify(join(root, 'fourth'))},'');${fixes}${says()}`);
    expect(await build(home, deps())).toMatchObject({ status: 'nothing', message: `${f.id} was tried three times.` });
    expect(existsSync(join(root, 'fourth'))).toBe(false);
    expect(next(findings(home), buildState(home))).toBeUndefined();
    storeState(home, s);
    // GitHub does not answer once: it is looked for again, not forgotten.
    const gh = deps().gh;
    expect(await build(home, { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'list') throw new Error('timed out'); return gh(...args); } })).toMatchObject({ status: 'gave-up' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'building', tries: 3, head: 'a'.repeat(40), approved: true });
    expect(next(findings(home), buildState(home))).toBeUndefined(); // Not at once.
    storeState(home, s);
    taken = [{ number: 8, state: 'OPEN', mergedAt: null, isCrossRepository: false, headRefOid: 'a'.repeat(40) }];
    expect(await build(home, deps())).toMatchObject({ status: 'nothing' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'opened', pr: 8 });
    expect(existsSync(join(home, 'build/clean-old'))).toBe(false);
  });

  it('ends what a program left running in its group', async () => {
    const pids = join(root, 'pids');
    expect(await run(['/bin/sh', '-c', `sleep 49 & echo $! > ${pids}; echo done`], root, 60_000)).toMatchObject({ code: 0, out: 'done\n' });
    const pid = Number(readFileSync(pids, 'utf8'));
    await vi.waitFor(() => expect(left(pid)).toEqual([]), { timeout: 10_000 });
  });

  it('publishes nothing when it is told to stop while the reader reads', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    const at = join(root, 'reading');
    reader(`fs.appendFileSync(${JSON.stringify(at)},'x');if(fs.readFileSync(${JSON.stringify(at)},'utf8').length<3)console.log('{"ok":false,"problems":["src.js: no"]}');else setTimeout(()=>{},60000)`);
    const building = build(home, deps(), { asked: true });
    await vi.waitFor(() => expect(readFileSync(at, 'utf8')).toBe('xxx'), { timeout: 50_000 });
    process.emit('SIGINT');
    expect(await building).toMatchObject({ status: 'gave-up', message: expect.stringContaining('stopped by hand') });
    expect(did('create')).toEqual([]);
    expect(git(bare, 'branch', '--list', 'build/*')).toBe('');
  });

  it('ends a tool that put itself in a group of its own', async () => {
    const pids = join(root, 'pids');
    writeFileSync(join(root, 'tool.cjs'), `const c=require('child_process').spawn('sleep',['47'],{detached:true,stdio:'ignore'});require('fs').writeFileSync(${JSON.stringify(pids)},String(c.pid));setTimeout(()=>{},60000)`);
    expect(await run([process.execPath, join(root, 'tool.cjs')], root, 3000)).toMatchObject({ code: null });
    const pid = Number(readFileSync(pids, 'utf8'));
    await vi.waitFor(() => expect(left(pid)).toEqual([]), { timeout: 10_000 });
  });

  it('does not wait for something the program left holding its output', async () => {
    writeFileSync(join(root, 'leaves.cjs'), `require('child_process').spawn('sleep',['25'],{detached:true,stdio:'inherit'}).unref();console.log('done')`);
    const started = Date.now();
    expect(await run([process.execPath, join(root, 'leaves.cjs')], root, 60_000)).toMatchObject({ code: 0, out: 'done\n' });
    expect(Date.now() - started).toBeLessThan(18_000);
  });

  it('takes the program down with it when it is killed outright, also at the moment the program starts', async () => {
    // Real second processes run run(), are killed with no chance to clean up, and must not leave the program behind.
    await Promise.all(Array.from({ length: 6 }, async (_, i) => {
      const pids = join(root, `pids${i}`), file = join(root, `long${i}.sh`);
      writeFileSync(file, `#!/bin/sh\necho $$ > ${pids}\nsleep 60\n`); chmodSync(file, 0o700);
      const parent = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', '--input-type=module', '-e',
        `const {run}=await import(${JSON.stringify(new URL('./index.ts', import.meta.url).href)});await run([${JSON.stringify(file)}],${JSON.stringify(root)},60000)`], { stdio: 'ignore' });
      await vi.waitFor(() => expect(readFileSync(pids, 'utf8').trim()).not.toBe(''), { timeout: 40_000, interval: 1 });
      const pid = Number(readFileSync(pids, 'utf8'));
      parent.kill('SIGKILL');
      await vi.waitFor(() => expect(left(pid)).toEqual([]), { timeout: 15_000 });
    }));
  });

  it('lets the rest of the machine go first, before what it starts and what that starts', async () => {
    const own = Number(execFileSync('ps', ['-o', 'nice=', '-p', String(process.pid)], { encoding: 'utf8' }));
    const { code, out } = await run(['/bin/sh', '-c', `/bin/sh -c 'ps -o nice= -p $$'; exit 3`], root, 10_000);
    expect({ code, nice: Number(out) }).toEqual({ code: 3, nice: Math.min(process.platform === 'darwin' ? 20 : 19, own + 10) });
  });

  it('says when a program could not be started', async () => {
    expect(await run([join(root, 'no-such-program')], root, 10_000)).toMatchObject({ code: null, out: expect.stringContaining('no-such-program') });
    expect(await run([process.execPath, '-e', 'process.stdin.on("end",()=>process.exit(3)).resume()'], root, 10_000)).toMatchObject({ code: 3 }); // Nothing to read, and its own code.
  });

  it('cleans up when it is stopped by hand, and does not count that as a try', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    writer(`fs.writeFileSync('${join(root, 'up')}','');setInterval(()=>{},1000)`);
    const building = build(home, deps(), { asked: true });
    await vi.waitFor(() => expect(existsSync(join(root, 'up'))).toBe(true), { timeout: 30_000 });
    process.emit('SIGINT');
    expect(await building).toMatchObject({ status: 'gave-up', message: expect.stringContaining('stopped by hand') });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'stopped', tries: 0 });
    expect(git(bare, 'branch', '--list', 'build/*')).toBe('');
    expect(existsSync(join(home, 'leases/builder.json'))).toBe(false);
    expect(readdirSync(join(home, 'build')).filter(name => name.startsWith('clean-'))).toEqual([]);
    writer(fixes + says());
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
  });

  it('stops a program and its children when the time is up', async () => {
    const file = join(root, 'slow.sh');
    writeFileSync(file, '#!/bin/sh\nsleep 30 & sleep 30\n'); chmodSync(file, 0o700);
    const started = Date.now();
    expect(await run([file], root, 200)).toMatchObject({ code: null });
    expect(Date.now() - started).toBeLessThan(25_000);
  });
});

describe('merging its own', () => {
  const head = 'a'.repeat(40);
  const green = { number: 7, state: 'OPEN', isDraft: false, headRefOid: head, mergeStateStatus: 'CLEAN',
    files: [{ path: 'typescript/src/tui/a.ts' }], reviews: [{ state: 'APPROVED' }], comments: [], statusCheckRollup: [{ name: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'Mac', conclusion: 'SKIPPED' }] };
  const open = (f: Finding) => storeState(home, { score: [], runs: [], followed: 0, started: 0, attempts: { [f.id]: { at: 1, tries: 1, outcome: 'opened', subject: f.subject, why: '', pr: 7, head, approved: true, files: ['typescript/src/tui/a.ts'], based: Date.now() } }, apps: {} });

  it('merges exactly the commit that was read, closes the finding, and only when switched on', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    open(f); pr = green;
    configure({ mode: 'pr' });
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: merging is left to a person']);
    configure({ mode: 'merge' });
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged']);
    expect(did('merge')).toEqual([['pr', 'merge', '7', '-R', 'someone/rappter', '--squash', '--match-head-commit', head]]);
    expect(findings(home)).toEqual([]);
    expect(findings(home, true)[0].closed?.why).toBe('fixed in #7');
    // Other members are told with the time of the merge, not of noticing it; without one they are not told.
    const s = buildState(home);
    expect(fixedHere(s)).toEqual([]);
    s.attempts[f.id].mergedAt = 1_797_000_000_000;
    expect(fixedHere(s)).toEqual([{ id: f.id, pr: 7, at: 1_797_000_000_000 }]);
    expect(buildState(home).attempts[f.id].tries).toBe(0);
  });

  it('does not merge what its reader left a point in', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    open(f); pr = green;
    const s = buildState(home); s.attempts[f.id].noted = true; storeState(home, s);
    configure({ mode: 'merge', mergePaths: ['typescript/src/'] });
    expect((await followPulls(home, deps()))[0]).toContain('somebody else merges it');
    expect(did('merge')).toEqual([]);
  });

  it.each([
    [{ isDraft: true }, 'still has objections'], [{ headRefOid: 'b'.repeat(40) }, 'changed after'],
    [{ files: [{ path: 'typescript/src/needs/index.ts' }] }, 'a person merges'], [{ files: [] }, 'file list'],
    [{ statusCheckRollup: [{ name: 'CI', conclusion: 'FAILURE' }] }, 'CI did not pass'],
    [{ statusCheckRollup: [...green.statusCheckRollup, { name: 'Mac app', status: 'QUEUED', conclusion: '' }] }, 'Mac app has not finished'],
    [{ statusCheckRollup: [...green.statusCheckRollup, { context: 'Scan', state: 'PENDING' }] }, 'Scan has not finished'],
    [{ statusCheckRollup: [] }, 'no check has run'], [{ statusCheckRollup: [{ name: 'Mac', conclusion: 'SKIPPED' }] }, 'no check has run'],
    [{ mergeStateStatus: 'BLOCKED' }, 'blocked'], [{ comments: [{}] }, 'someone wrote'], [{ reviews: [{ state: 'CHANGES_REQUESTED' }] }, 'someone wrote'],
  ])('does not merge with %j', async (change, why) => {
    open(note(home, 'stall', 'gateway', 'It stalled')!);
    configure({ mode: 'merge' });
    pr = { ...green, ...change };
    expect((await followPulls(home, deps()))[0]).toContain(why);
    expect(did('merge')).toEqual([]);
  });

  describe('what held on a live member', () => {
    const updater = 'typescript/src/lan/activity.ts';
    const opened = (lived: string | undefined, file = updater) => {
      const f = note(home, 'stall', 'gateway', 'It stalled')!;
      open(f);
      const s = buildState(home);
      Object.assign(s.attempts[f.id], { files: [file], lived });
      storeState(home, s);
      pr = { ...green, files: [{ path: file }] };
    };
    it('merges by itself only when the owner said so, and only that commit', async () => {
      opened(head);
      configure({ mode: 'merge' });
      expect((await followPulls(home, deps()))[0]).toContain(`a person merges changes to ${updater}`);
      configure({ mode: 'pr', mergeProven: true });
      expect((await followPulls(home, deps()))[0]).toContain('merging is left to a person');
      configure({ mode: 'merge', mergeProven: true });
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged']);
    });
    it.each([['never ran', undefined, updater], ['another commit ran', 'b'.repeat(40), updater]])('waits for a person when %s', async (_, lived, file) => {
      opened(lived, file);
      configure({ mode: 'merge', mergeProven: true });
      expect((await followPulls(home, deps()))[0]).toContain('a person merges');
      expect(did('merge')).toEqual([]);
    });
    it('never covers who may approve, sign in, pair or merge, nor what nobody listed', () => {
      const set = { mergePaths: [] };
      const kept = ['needs/index.ts', 'lan/gate.ts', 'lan/peers.ts', 'lan/server.ts', 'lan/judge.ts', 'lan/homeostasis.ts', 'lan/discovery.ts', 'gateway/server.ts', 'gateway/later.ts', 'gateway/methods/auth-methods.ts', 'security/ask-first.ts',
        'cli/login.ts', 'cli/lease.ts', 'cli/builder.ts', 'cli/doctor.ts', 'update/state.ts', 'update/follow.ts', 'update/index.ts', 'update/detach.ts', 'update/update.test.ts', 'cli/gateway.ts', 'storage/native.ts', 'lan/stall-watch.ts', 'lan/activity.test.ts', 'builder/state.ts', 'builder/index.ts', 'builder/trial.ts', 'findings/index.ts', 'something/new.ts']
        .map(f => `typescript/src/${f}`).concat('.github/workflows/ci.yml', 'typescript/package.json', 'typescript/package-lock.json', 'install.sh', 'docs/hive-protocol.md', 'docs/builder.md');
      expect(needsPerson(kept, set, true)).toEqual(kept);
      expect(needsPerson([updater, 'changes/x.md'], set, true)).toEqual([]);
      expect(needsPerson([updater], set)).toEqual([updater]);
    });
  });

  describe('keeps count of what went in as it was made', () => {
    const ended = async (change: object, attempt: object = {}, main = '') => {
      const f = note(home, 'stall', 'gateway', 'It stalled')!;
      open(f);
      const s = buildState(home);
      Object.assign(s.attempts[f.id], attempt); storeState(home, s);
      pr = { ...green, state: 'MERGED', mergedAt: '2026-12-22T10:00:00Z', ...change };
      await followPulls(home, { ...deps(), gh: async (...args) => args[1]?.includes('/commits/') ? main : args[1]?.includes('/compare/') ? '0' : deps().gh(...args) });
      return { f, ...buildState(home).score[0] };
    };
    const other = 'b'.repeat(40);

    it('merged as offered', async () => {
      expect(await ended({})).toMatchObject({ pr: 7, asMade: 'yes', why: '', at: Date.parse('2026-12-22T10:00:00Z') });
    });
    it.each([
      ['closed', { state: 'CLOSED' }, {}, 'closed without merging'],
      ['a draft that a person merged', {}, { outcome: 'draft', approved: false }, 'its own reader still objected'],
      ['repaired', {}, { mended: 'repaired after an outside read' }, 'repaired after an outside read'],
      ['failed its checks', {}, { broken: { head } }, 'its checks failed'],
      ['merged over an objection', {}, { broken: { head, read: 'It fails with two at once.' } }, 'a reader held something against it'],
      ['changed by somebody', { headRefOid: other }, {}, 'somebody else changed it'],
    ])('not one that was %s', async (_, change, attempt, why) => {
      expect(await ended(change, attempt)).toMatchObject({ asMade: 'no', why: expect.stringContaining(why) });
    });
    it('neither way when only GitHub took main in, which can hide a conflict that a person settled', async () => {
      expect(await ended({ headRefOid: other }, {}, `web-flow ${head} ${'c'.repeat(40)}`)).toMatchObject({ asMade: 'unclear' });
    });
    it('not one whose fault came back after a day', async () => {
      const { f, at } = await ended({});
      const s = buildState(home);
      cameBack(s, { id: f.id, last: at! + 3_600_000 });
      expect(s.score[0].asMade).toBe('yes');
      cameBack(s, { id: f.id, last: at! + 2 * 86_400_000 });
      expect(s.score[0]).toMatchObject({ asMade: 'no', why: 'the fault came back' });
    });
    it('in a row, from the latest back, whatever order they were noticed in', () => {
      const s = buildState(home);
      const of = (pr: number, asMade: 'yes' | 'no' | 'unclear') => ({ id: `${pr}`, pr, at: pr, asMade, why: '' });
      expect(record(s)).toMatchObject({ row: 0, good: 0, all: 0 });
      s.score = [of(5, 'yes'), of(1, 'yes'), of(4, 'unclear'), of(2, 'no'), of(3, 'yes')];
      expect(record(s)).toMatchObject({ row: 2, good: 3, all: 4, broke: { pr: 2 } });
    });
    it('reads a memory from before it counted', () => {
      mkdirSync(join(home, 'build'), { recursive: true });
      writeFileSync(join(home, 'build', 'state.json'), JSON.stringify({ runs: [], attempts: {} }));
      expect(buildState(home).score).toEqual([]);
    });
  });

  it.each([['switched off', { mode: 'off' }], ['left to a person', { mode: 'pr' }]])('does not merge what was %s while it was looking at GitHub', async (_, now) => {
    open(note(home, 'stall', 'gateway', 'It stalled')!);
    pr = green;
    configure({ mode: 'merge' });
    const real = deps();
    expect((await followPulls(home, { ...real, gh: async (...args) => { const out = await real.gh(...args); if (args[1] === 'view') configure(now); return out; } }))[0]).toContain('merging is left to a person');
    expect(did('merge')).toEqual([]);
  });

  it('merges nothing while main is not well, or nobody can say, and asks only when nothing else is in the way', async () => {
    open(note(home, 'stall', 'gateway', 'It stalled')!);
    pr = green;
    let asked = 0;
    const why = { ...deps(), brake: async () => { asked++; return 'main is broken'; } };
    expect((await followPulls(home, why))[0]).toContain('merging is left to a person');
    expect(asked).toBe(0);
    configure({ mode: 'merge' });
    expect((await followPulls(home, why))[0]).toContain('main is broken');
    expect(did('merge')).toEqual([]);
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged']);
  });

  it('does not merge what was switched off while it asked about main', async () => {
    open(note(home, 'stall', 'gateway', 'It stalled')!);
    pr = green;
    configure({ mode: 'merge' });
    expect((await followPulls(home, { ...deps(), brake: async () => { configure({ mode: 'off' }); return undefined; } }))[0]).toContain('merging is left to a person');
    expect(did('merge')).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('takes only a clear answer about main for a yes', async () => {
    const says = async (text: string) => { const script = join(home, 'well.py'); writeFileSync(script, text); return brake('o/r', script); };
    expect(await says('import sys\nassert sys.argv[1:] == ["--repo", "o/r"]\nprint("main is well.")')).toBeUndefined();
    expect(await says('import sys\nprint("Broken: TypeScript (Node 22). It came with one of these:")\nsys.exit(1)')).toMatch(/^main is broken \(TypeScript \(Node 22\)/);
    expect(await says('import sys\nprint("Cannot tell: no answer")\nsys.exit(2)')).toMatch(/^cannot tell whether main is well \(Cannot tell: no answer/);
    expect(await says('raise Exception("Broken: not said")')).toMatch(/^cannot tell/);
    expect(await brake('o/r', join(home, 'not-there.py'))).toMatch(/^cannot tell/);
  });

  it('needs every named check to have run and passed, not only nothing to have failed', async () => {
    open(note(home, 'stall', 'gateway', 'It stalled')!);
    pr = green;
    configure({ mode: 'merge', mergeChecks: ['CI', 'Boundary check'] });
    expect((await followPulls(home, deps()))[0]).toContain('Boundary check has not run');
    configure({ mode: 'merge', mergeChecks: ['CI', 'Mac'] });
    expect((await followPulls(home, deps()))[0]).toContain('Mac has not run');
    expect(did('merge')).toEqual([]);
    save(join(home, 'config.json'), '{}');
    // The names are CI's own: a job renamed there must be renamed here, or nothing merges by itself again.
    const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const list = (key: string) => new RegExp(`${key}: \\[(.*)\\]`).exec(ci)![1].split(',').map(x => x.trim().replace(/["']/g, ''));
    const named = ['Boundary check', ...list('node-version').flatMap(v => list(' os').map(os => os === 'ubuntu-latest' ? `TypeScript (Node ${v})` : `TypeScript (Node ${v}, ${os})`)),
      ...list('python-version').map(v => `Python (${v})`)];
    expect(ci).toContain("format('TypeScript (Node {0}, {1})'");
    expect(ci).toContain('name: Python (${{ matrix.python-version }})');
    expect(ci).toContain('name: Boundary check');
    expect([...buildSettings(home).mergeChecks].sort()).toEqual(named.sort());
  });

  it('takes main in when its checks are old, and merges only what was read plus main', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const now = 'b'.repeat(40), main = 'c'.repeat(40);
    configure({ mode: 'merge' });
    let commit = `web-flow ${head} ${main}`, behind = '4', diff = 'diff --git a/a b/a\nindex 1..2\n@@ -1 +1 @@ x\n+fixed';
    const base = deps().gh;
    const api = { ...deps(), gh: async (...args: string[]) => {
      if (args[1] === 'diff') return diff;
      if (args[0] !== 'api') return base(...args);
      calls.push(args);
      if (args.includes('PUT')) return '';
      return args[1].includes('/commits/') ? commit : args[1].endsWith(`...${main}`) ? '0' : behind;
    } };
    const old = () => { open(f); const s = buildState(home); s.attempts[f.id].based = Date.now() - 86_400_000; storeState(home, s); pr = green; };
    old();
    expect((await followPulls(home, api))[0]).toContain('taking in main');
    expect(calls.find(c => c.includes('PUT'))).toEqual(['api', '-X', 'PUT', 'repos/someone/rappter/pulls/7/update-branch', '-f', `expected_head_sha=${head}`]);
    expect(did('merge')).toEqual([]);
    // Someone else's commit on top is not what was read.
    pr = { ...green, headRefOid: now };
    for (commit of [`someone ${head} ${main}`, `web-flow ${head}`, `unsigned ${head} ${main}`, `web-flow ${main} ${head}`, `web-flow ${head} ${main} ${main}`]) {
      expect((await followPulls(home, api))[0]).toContain('changed after');
    }
    commit = `web-flow ${head} ${main}`;
    // The shape of GitHub's own merge, with something typed in while settling a conflict.
    diff = 'diff --git a/a b/a\nindex 1..3\n@@ -1 +1 @@ x\n+fixed\n+unread';
    expect((await followPulls(home, api))[0]).toContain('changed after');
    expect(did('merge')).toEqual([]);
    diff = 'diff --git a/a b/a\nindex 5..6\n@@ -9 +9 @@ y\n+fixed'; // The same change, further down the file.
    expect((await followPulls(home, api))[0]).toContain('merged');
    expect(did('merge')[0]).toContain(now);
    // Asked long ago and only noticed now: the checks are as old as the asking.
    calls = []; old();
    const s = buildState(home);
    Object.assign(s.attempts[f.id], { refreshing: true, asked: Date.now() - 12 * 3_600_000, patch: s.attempts[f.id].patch });
    storeState(home, s);
    pr = green;
    expect((await followPulls(home, api))[0]).toContain('taking in main'); // Remembers what it changes, and asks.
    const t = buildState(home); t.attempts[f.id].asked = Date.now() - 12 * 3_600_000; storeState(home, t);
    pr = { ...green, headRefOid: now };
    expect((await followPulls(home, api))[0]).toContain('taking in main');
    expect(did('merge')).toEqual([]);
    // Fresh, but GitHub wants main in first.
    calls = []; open(f); pr = { ...green, mergeStateStatus: 'BEHIND' }; behind = '1';
    expect((await followPulls(home, api))[0]).toContain('taking in main');
    behind = '0'; open(f);
    expect((await followPulls(home, api))[0]).toContain('behind main');
    expect(did('merge')).toEqual([]);
    // Old but main has not moved: nothing to take in. An answer that cannot be read is not a yes.
    calls = []; old(); behind = '';
    expect((await followPulls(home, api))[0]).toContain('could not look');
    expect(did('merge')).toEqual([]);
    behind = '0';
    expect((await followPulls(home, api))[0]).toContain('merged');
  });

  it('never merges an unapproved one, and takes a closed one as a no', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    open(f);
    const s = buildState(home);
    expect(holdsMerge({ ...buildSettings(home), mode: 'merge' }, { ...s.attempts[f.id], approved: false }, green as never)).toContain('objections');
    pr = { ...green, state: 'CLOSED' };
    await followPulls(home, deps());
    note(home, 'stall', 'gateway', 'again');
    expect(next(findings(home), buildState(home))).toBeUndefined();
  });

  describe('closed because it went to main as part of another one', () => {
    const at = '2026-12-22T12:00:00Z', later = '2026-12-22T14:00:00Z';
    const seed = (...args: string[]) => git(join(root, 'seed'), ...args);
    /** Forty lines, some of them other ones, and what is added at the end. */
    const text = (other: Record<number, string> = {}, end = '') => Array.from({ length: 40 }, (_, i) => `${other[i] ?? `line ${i}`}\n`).join('') + end;
    const fix = { 5: 'waits less', 30: 'and stops' };
    const on = (when: string, ...args: string[]) => { vi.stubEnv('GIT_COMMITTER_DATE', when); seed(...args); vi.stubEnv('GIT_COMMITTER_DATE', undefined); };
    const push = () => seed('push', '-qf', bare, 'main');
    const put = (message: string, when: string, files: Record<string, string>) => {
      for (const [name, body] of Object.entries(files)) writeFileSync(join(root, 'seed', name), body);
      seed('add', '.'); on(when, 'commit', '-qm', message); push();
    };
    /** Both fixes, whose tests stand at the same place, and the one without the other. */
    const whole = { 'a.js': text({ ...fix, 17: 'another fix' }), 'a.test.js': text({}, 'tests the other\ntests the stall\n'), 'CHANGELOG.md': 'Both\n' };
    const without = { 'a.js': text({ 17: 'another fix' }), 'a.test.js': text({}, 'tests the other\n') };
    const message = 'Together: two fixes (#9)\n\n* Fix the stall';
    const closed = () => {
      const f = note(home, 'stall', 'gateway', 'It stalled')!;
      open(f); pr = { ...green, state: 'CLOSED', comments: [{ body: 'Landed on main as part of #9.' }] };
      return f;
    };
    beforeEach(() => {
      put('before', '2026-12-22T09:00:00Z', { 'a.js': text(), 'a.test.js': text(), 'CHANGELOG.md': 'Old\n' });
      seed('checkout', '-qb', 'fix');
      put('Fix the stall', '2026-12-22T10:00:00Z', { 'a.js': text(fix), 'a.test.js': text({}, 'tests the stall\n'), 'CHANGELOG.md': 'Mine\n' });
      seed('push', '-q', bare, 'fix:refs/pull/7/head');
      seed('checkout', '-q', 'main');
    });

    it('closes the finding as fixed there', async () => {
      const f = closed();
      put(message, at, whole);
      put('Something else (#10)\n\n* Fix the stall', later, { 'b.js': 'b' });
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
      expect(findings(home)).toEqual([]);
      expect(findings(home, true)[0].closed?.why).toBe('fixed in #9');
      expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'merged', tries: 0 });
      expect(fixedHere(buildState(home))).toEqual([{ id: f.id, pr: 9, at: Date.parse(at) }]);
    });

    it('takes the time and the number of the merge that brought its commit along', async () => {
      const f = closed();
      put('Other work (#8)', '2026-12-22T11:00:00Z', { 'b.js': 'b' });
      on(at, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #9 from someone/together', 'fix'); push();
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
      expect(fixedHere(buildState(home))).toEqual([{ id: f.id, pr: 9, at: Date.parse(at) }]);
    });

    it('takes where it went in again after it was taken out', async () => {
      const f = closed();
      put(message, at, whole);
      put('Revert "Together: two fixes (#9)" (#10)', '2026-12-22T13:00:00Z', without);
      put('Together, once more (#11)', later, whole);
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #11']);
      expect(fixedHere(buildState(home))).toEqual([{ id: f.id, pr: 11, at: Date.parse(later) }]);
    });

    it.each([
      ['closes the finding when main has its deletion of a file', false, '#7 gateway: merged in #9'],
      ['stays a no when main has a changed form of the file back that it deleted', true, '#7 gateway: closed'],
    ])('%s', async (_name, back, said) => {
      closed();
      seed('checkout', '-q', 'fix'); seed('rm', '-q', 'a.js'); seed('commit', '-qm', 'Not needed'); seed('push', '-q', bare, 'fix:refs/pull/7/head');
      seed('checkout', '-q', 'main'); seed('rm', '-q', 'a.js');
      put(message, at, { 'a.test.js': whole['a.test.js'] });
      if (back) put('Needed after all (#10)', later, { 'a.js': text({ 17: 'another fix' }) });
      expect(await followPulls(home, deps())).toEqual([said]);
      expect(findings(home)).toHaveLength(back ? 1 : 0);
    });

    it.each([
      ['closes the finding when main may run a file as the fix wants', 'a.test.js', true, '#7 gateway: merged in #9'],
      ['stays a no when main has the lines of a file but may not run it', 'a.test.js', false, '#7 gateway: closed'],
      ['closes the finding when both added a file that may be run', 'new.sh', true, '#7 gateway: merged in #9'],
      ['stays a no when both added a file and main may not run it', 'new.sh', false, '#7 gateway: closed'],
    ])('%s', async (_name, file, runs, said) => {
      closed();
      const mayRun = () => { seed('add', '.'); seed('update-index', '--chmod=+x', file); seed('commit', '-q', '--amend', '--no-edit'); seed('reset', '-q', '--hard'); };
      seed('checkout', '-q', 'fix');
      writeFileSync(join(root, 'seed', file), text({}, 'tests the stall\n')); mayRun();
      seed('push', '-qf', bare, 'fix:refs/pull/7/head');
      seed('checkout', '-q', 'main');
      put(message, at, { ...whole, [file]: whole['a.test.js'] });
      if (runs) { mayRun(); push(); }
      expect(await followPulls(home, deps())).toEqual([said]);
      expect(findings(home)).toHaveLength(runs ? 0 : 1);
    });

    it.each<[string, () => void]>([
      ['main does not have it', () => {}],
      ['one place of it was left out', () => put(message, at, { ...whole, 'a.js': text({ 5: fix[5], 17: 'another fix' }) })],
      ['its test was left out', () => put(message, at, { ...whole, 'a.test.js': without['a.test.js'] })],
      ['main has another fix in its place', () => put(message, at, { ...whole, 'a.js': text({ 5: 'waits elsewhere', 30: 'and goes on' }) })],
      ['it was taken out again', () => { put(message, at, whole); put('Without it (#10)', later, without); }],
      ['main changed the same lines since', () => { put(message, at, whole); put('Wait as before (#10)', later, { 'a.js': text({ ...fix, 5: 'waits as before' }) }); }],
      ['it was taken out after main went on from there', () => { put(message, at, whole); put('More (#10)', at, { 'a.js': text({ 5: 'x', 30: 'y' }) }); put('Without it (#11)', later, without); }],
    ])('stays a no when %s, whatever a comment or a message says', async (_name, onMain) => {
      closed(); onMain();
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: closed']);
      expect(findings(home)).toHaveLength(1);
    });

    it.each<[string, Record<number, string>, boolean]>([
      ['the line after it', { 6: 'other' }, true],
      ['the line before it', { 4: 'other' }, true],
      ['the lines on both sides', { 4: 'other', 6: 'another' }, true],
      ['the line after it, and put the old one back there', { 6: 'line 5' }, false],
      ['the line after it, and not the fix', { 5: 'line 5', 6: 'other' }, false],
    ])('knows whether the fix is there when main changed %s', async (_name, beside, there) => {
      const files = { ...whole, 'a.js': text({ ...fix, 17: 'another fix', ...beside }) };
      for (const since of [false, true]) {
        closed();
        if (since) { seed('reset', '-q', '--hard', 'HEAD^'); put(message, at, whole); put('Beside it (#10)', later, files); } else put(message, at, files);
        expect(await followPulls(home, deps())).toEqual([`#7 gateway: ${there ? 'merged in #9' : 'closed'}`]);
        expect(findings(home)).toHaveLength(there ? 0 : 1);
      }
    });

    it.each<[string, string, string, boolean]>([
      ['one line became two, both there', 'one\ntwo', 'one\ntwo\nother', true],
      ['one line became two, one of them there', 'one\ntwo', 'one\nother', false],
      ['a line was put in', 'line 5\none', 'line 5\none\nother', true],
      ['a line was only taken out', '', 'other', false],
      ['a line became another, and main has one more there', 'one', 'one\nline 5 again\nline 6', false],
    ])('beside a changed line: %s', async (_name, wanted, onMain, there) => {
      closed();
      const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `line ${from + i}\n`).join('');
      seed('checkout', '-q', 'fix');
      put('Another way', '2026-12-22T10:30:00Z', { 'a.js': `${lines(0, 5)}${wanted && `${wanted}\n`}${lines(6, 40)}` });
      seed('push', '-qf', bare, 'fix:refs/pull/7/head');
      seed('checkout', '-q', 'main');
      put(message, at, { ...whole, 'a.js': `${lines(0, 5)}${onMain}\n${lines(7, 40)}` });
      expect(await followPulls(home, deps())).toEqual([`#7 gateway: ${there ? 'merged in #9' : 'closed'}`]);
    });

    it('is a no when main still has, in other words, a line the change took out', async () => {
      closed();
      const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `line ${from + i}\n`).join('');
      seed('checkout', '-q', 'fix');
      put('Another way', '2026-12-22T10:30:00Z', { 'a.js': `${lines(0, 5)}waits less\n${lines(7, 40)}` });
      seed('push', '-qf', bare, 'fix:refs/pull/7/head');
      seed('checkout', '-q', 'main');
      put(message, at, { ...whole, 'a.js': `${lines(0, 5)}waits less\nline 6 as well\n${lines(8, 40)}` });
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: closed']);
    });

    /** Git as it is, but for joining two trees. */
    const joins = (how: string) => {
      const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
      mkdirSync(join(root, 'odd'));
      writeFileSync(join(root, 'odd/git'), `#!/bin/sh\ncase " $* " in *" merge-tree "*) ${how};; esac\nexec '${real}' "$@"\n`, { mode: 0o700 });
      vi.stubEnv('PATH', `${join(root, 'odd')}:${process.env.PATH}`);
    };
    it.skipIf(process.platform === 'win32')('looks again when git failed, and takes that for no answer', async () => {
      closed(); put(message, at, whole);
      joins(`[ -f ${join(root, 'failed')} ] || { touch ${join(root, 'failed')}; echo 'fatal: No space left on device' >&2; exit 128; }`);
      expect((await followPulls(home, deps()))[0]).toContain('could not look');
      expect(buildState(home).score).toEqual([]);
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
    });
    it.skipIf(process.platform === 'win32')('is a no with a git that cannot join two trees', async () => {
      closed(); put(message, at, whole);
      joins("echo 'usage: git merge-tree <base-tree> <branch1> <branch2>' >&2; exit 129");
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: closed']);
    });
    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('looks also where nobody may list the temp folder', async () => {
      const tmp = join(root, 'tmp'); mkdirSync(tmp); closed(); put(message, at, whole);
      vi.stubEnv('TMPDIR', tmp); chmodSync(tmp, 0o333);
      try { expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']); } finally { chmodSync(tmp, 0o700); }
    });
    it('takes away what a killed look left, and not that of one that runs', async () => {
      const tmp = join(root, 'tmp'); mkdirSync(tmp); for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, tmp);
      const dead = Number(execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }));
      for (const pid of [dead, process.ppid]) mkdirSync(join(tmp, `openrappter-landed-${pid}-abc123`));
      closed(); put(message, at, whole);
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
      expect(readdirSync(tmp).filter(name => name.startsWith('openrappter-landed-'))).toEqual([`openrappter-landed-${process.ppid}-abc123`]);
    });

    describe('after it took main in', () => {
      /** The pull request takes main in, from either side, and has these files then. */
      const takeIn = (files: Record<string, string>, turned = false) => {
        const [onto, other] = turned ? ['main', 'fix'] : ['fix', 'main'];
        seed('checkout', '-q', '--detach', onto);
        try { seed('merge', '-q', '--no-ff', '--no-commit', other); } catch { /* In conflict: settled by what is written now. */ }
        for (const [name, body] of Object.entries(files)) writeFileSync(join(root, 'seed', name), body);
        seed('add', '.'); seed('commit', '-qm', 'Take main in'); seed('push', '-qf', bare, 'HEAD:refs/pull/7/head');
        seed('checkout', '-q', 'main');
      };
      const half = { 'a.js': text({ 5: fix[5] }) }, mine = { 'a.js': text(fix), 'a.test.js': text({}, 'tests the stall\n') };

      it.each([['', false], [', from the other side', true]])('stays a no when main took back the half it had by then%s', async (_name, turned) => {
        closed();
        put('One half (#8)', '2026-12-22T11:00:00Z', half);
        takeIn(mine, turned);
        put('Revert "One half (#8)" (#9)', at, { 'a.js': text() });
        put('The other half (#10)', later, { ...mine, 'a.js': text({ 30: fix[30] }) });
        expect(await followPulls(home, deps())).toEqual(['#7 gateway: closed']);
        expect(findings(home)).toHaveLength(1);
      });

      it('closes the finding when main had both halves, one before and one after', async () => {
        closed();
        put('One half (#8)', '2026-12-22T11:00:00Z', half);
        takeIn(mine);
        put('The other half (#9)', at, mine);
        expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
      });

      it('closes the finding when main had all of it by then', async () => {
        const f = closed();
        put(message, at, whole);
        takeIn(whole);
        put('Something else (#10)', later, { 'b.js': 'b' });
        expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
        expect(fixedHere(buildState(home))).toEqual([{ id: f.id, pr: 9, at: Date.parse(at) }]);
      });

      it('looks for the change as it became when main had nothing of it by then', async () => {
        closed();
        put('Other work (#8)', '2026-12-22T11:00:00Z', { 'b.js': 'b' });
        const reworked = { ...mine, 'a.js': text({ ...fix, 5: 'waits even less' }) };
        takeIn(reworked);
        put(message, at, reworked);
        expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
      });

      it.each([
        ['closes the finding when a line was reworked after a conflict in another file', 'waits even less', '#7 gateway: merged in #9'],
        ['stays a no when main has only the first form of a line that was reworked later', fix[5], '#7 gateway: closed'],
      ])('%s', async (_name, onMain, said) => {
        closed();
        put('Another test (#8)', '2026-12-22T11:00:00Z', { 'a.test.js': without['a.test.js'] });
        takeIn({ ...mine, 'a.test.js': whole['a.test.js'] });
        seed('checkout', '-q', '--detach', git(bare, 'rev-parse', 'refs/pull/7/head').trim());
        writeFileSync(join(root, 'seed', 'a.js'), text({ ...fix, 5: 'waits even less' }));
        seed('commit', '-qam', 'Better'); seed('push', '-qf', bare, 'HEAD:refs/pull/7/head'); seed('checkout', '-q', 'main');
        put(message, at, { 'a.js': text({ ...fix, 5: onMain }), 'a.test.js': whole['a.test.js'] });
        expect(await followPulls(home, deps())).toEqual([said]);
      });
    });

    it('looks again when GitHub does not answer', async () => {
      const f = closed();
      expect((await followPulls(home, { ...deps(), remote: () => join(root, 'nowhere') }))[0]).toContain('could not look');
      expect(buildState(home).attempts[f.id].outcome).toBe('opened');
      // Nothing is counted before there is an answer, and then once.
      expect(buildState(home).score).toEqual([]);
      put(message, at, whole);
      await followPulls(home, deps());
      await followPulls(home, deps());
      expect(buildState(home).score).toEqual([{ id: f.id, pr: 7, at: Date.parse(at), asMade: 'unclear', why: '' }]);
    });

    it('counts two that went in with one other as two, under their own numbers and neither way', async () => {
      const f = closed(), g = note(home, 'stall', 'pack', 'It stalled too')!;
      const s = buildState(home);
      // Neither way also when it was repaired before.
      s.attempts[g.id] = { ...s.attempts[f.id], subject: 'pack', pr: 8, mended: 'its checks failed' };
      storeState(home, s);
      seed('push', '-q', bare, 'fix:refs/pull/8/head');
      put(message, at, whole);
      const base = deps();
      const both = { ...base, gh: async (...args: string[]) => args[1] === 'view' ? JSON.stringify({ ...pr, number: Number(args[2]) }) : base.gh(...args) };
      expect((await followPulls(home, both)).sort()).toEqual(['#7 gateway: merged in #9', '#8 pack: merged in #9']);
      expect(buildState(home).score.map(x => [x.id, x.pr, x.asMade]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([[f.id, 7, 'unclear'], [g.id, 8, 'unclear']]);
    });

    it('is downloaded once when it is closed for good', async () => {
      closed();
      let asked = 0;
      const counted = { ...deps(), remote: () => { asked++; return bare; } };
      expect(await followPulls(home, counted)).toEqual(['#7 gateway: closed']);
      expect(asked).toBe(1);
      expect(await followPulls(home, counted)).toEqual([]);
      expect(await build(home, counted)).not.toMatchObject({ status: 'opened' });
      expect(asked).toBe(1);
    });

    it.skipIf(process.platform === 'win32')('is not downloaded while a newer one is open', async () => {
      const f = note(home, 'stall', 'gateway', 'It stalled')!;
      const one = { mergedAt: null, isCrossRepository: false, headRefOid: head };
      taken = [{ ...one, number: 8, state: 'OPEN' }, { ...one, number: 7, state: 'CLOSED' }];
      let asked = 0;
      expect(await build(home, { ...deps(), remote: () => { asked++; return bare; } }, { asked: true })).toMatchObject({ message: `#8 already covers ${f.id} (open).` });
      expect(asked).toBe(0);
    });

    it.skipIf(process.platform === 'win32')('builds the fault again when main changed the fixed lines after the merge was noted', async () => {
      const f = closed();
      put(message, at, whole);
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: merged in #9']);
      put('Wait as before (#10)', later, { 'a.js': text({ ...fix, 5: 'waits as before' }) });
      note(home, 'stall', 'gateway', 'It stalled');
      taken = [{ number: 7, state: 'CLOSED', mergedAt: null, isCrossRepository: false, headRefOid: head }];
      const mergedAt = (when: number) => { const s = buildState(home); s.score[0].at = when; storeState(home, s); };
      // Not seen since the merge: nothing to build, and it stays noted as merged.
      mergedAt(Date.now() + 60_000);
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ message: `#7 already covers ${f.id} (merged).` });
      expect(buildState(home).attempts[f.id].outcome).toBe('merged');
      mergedAt(Date.now() - 60_000);
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    });

    it.skipIf(process.platform === 'win32')('does not keep the fault from being built when it comes back', async () => {
      const f = note(home, 'stall', 'gateway', 'It stalled')!;
      taken = [{ number: 7, state: 'CLOSED', mergedAt: null, isCrossRepository: false, headRefOid: head }];
      put(message, new Date(f.last + 60_000).toISOString(), whole);
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: `#7 already covers ${f.id} (merged).` });
      on(new Date(f.last - 60_000).toISOString(), 'commit', '-q', '--amend', '--no-edit'); push();
      expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    });
  });

  it('merges only listed places by itself, and looks at the old name of a renamed file', () => {
    const person = ['.github/workflows/ci.yml', '.claude/settings.json', '.husky/pre-commit', 'docs/hive-protocol.md', 'docs/builder.md', 'docs/stand-in.md', 'CLAUDE.md', 'install.sh',
      'Dockerfile', 'keeper/keeper.py', 'typescript/package.json', 'typescript/vitest.config.ts', 'typescript/src/builder/state.ts', 'typescript/src/needs/stand-in.ts',
      'typescript/src/lan/gate.ts', 'typescript/src/agents/ShellAgent.ts', 'typescript/src/providers/copilot-auth.ts', 'typescript/src/storage/migrations.ts', 'typescript/src/cli/doctor.ts', 'typescript/src/cli/models.ts', 'typescript/src/cli/sessions.ts', 'typescript/src/cli/table.ts', 'typescript/src/tui/bar.ts', 'typescript/src/tui/slash-commands.ts', 'typescript/src/media/audio.ts', 'typescript/src/media/files.ts', 'typescript/src/tui/index.ts', 'typescript/src/tui/gateway-client.ts', 'typescript/src/tui/interactive.ts', 'typescript/src/cli/builder.ts', 'typescript/src/index.ts',
      'python/openrappter/needs.py', 'python/tests/conftest.py', 'a file nobody thought of', 'typescript/src/tui/../needs/index.ts'];
    expect(needsPerson(person)).toEqual(person);
    expect(needsPerson(['typescript/src/tui/a.ts', 'typescript/src/logging/index.ts', 'docs/needs.md', 'CHANGELOG.md'])).toEqual([]);
    expect(needsPerson(['typescript/src/lan/wake.ts', 'typescript/src/lanes.ts'], { mergePaths: ['typescript/src/lan/'] })).toEqual(['typescript/src/lanes.ts']);
    const moved = { at: 1, tries: 1, outcome: 'opened' as const, subject: 'x', why: '', pr: 7, head, approved: true, files: ['typescript/src/lan/gate.ts', 'typescript/src/tui/a.ts'], based: 0 };
    expect(holdsMerge({ ...buildSettings(home), mode: 'merge' }, moved, green as never)).toBe('a person merges changes to typescript/src/lan/gate.ts');
  });
});

describe('what fails on main on GitHub', () => {
  const gh = (run: object, jobs: object[], logs: Record<string, string>): Deps => ({ ...deps(), gh: async (...args) => {
    calls.push(args);
    if (args[1] === 'list') return JSON.stringify([run]);
    if (args.includes('--json')) return JSON.stringify({ jobs });
    return logs[args[args.indexOf('--job') + 1]];
  } });
  const at = (text: string) => text.split('\n').map(row => `TypeScript\tRun npm test\t2026-12-23T10:00:00.0000000Z ${row}`).join('\n');
  const failing = at('⎯⎯ Failed Tests 2 ⎯⎯\n FAIL  src/a.test.ts > waits\nError: x\n FAIL  src/b.test.ts > answers\nError: y\n Test Files  2 failed | 9 passed (11)');
  const ran = [{ conclusion: 'failure' }];

  it('files one finding of kind test per test file that failed, with the test and the check, and not when nothing ran', async () => {
    const jobs = [{ databaseId: 1, name: 'TypeScript (Node 20)', conclusion: 'failure', steps: ran }, { databaseId: 2, name: 'TypeScript (Node 22)', conclusion: 'failure', steps: ran },
      { databaseId: 3, name: 'Python (3.12)', conclusion: 'cancelled', steps: ran }, { databaseId: 4, name: 'Boundary check', conclusion: 'failure', steps: [] }];
    const api = gh({ databaseId: 9, conclusion: 'failure' }, jobs, { 1: failing, 2: failing, 3: failing, 4: failing });
    expect(await followMain(home, api)).toEqual(['main: src/a.test.ts fails on main on GitHub', 'main: src/b.test.ts fails on main on GitHub']);
    const a = findings(home).find(f => f.subject === 'src/a.test.ts fails on main on GitHub')!;
    expect(a).toMatchObject({ kind: 'test', count: 1, detail: 'Failed in the check TypeScript (Node 20), TypeScript (Node 22) of CI run 9 on main: src/a.test.ts > waits' });
    expect(calls.filter(c => c.includes('--job')).map(c => c[c.indexOf('--job') + 1])).toEqual(['1', '2']);
    expect(await followMain(home, api)).toEqual([]); // The same run counts once.
    noteShaky(home, [], []); // All passing here says nothing about another system.
    expect(next(findings(home).filter(f => f.subject.endsWith('on GitHub')), buildState(home))).toMatchObject({ kind: 'test', count: 1 }); // It is built.
    expect(findings(home).find(f => f.id === a.id)!.count).toBe(1);
    await followMain(home, gh({ databaseId: 10, conclusion: 'success' }, [], {}));
    expect(findings(home).filter(f => f.kind === 'test')).toEqual([]);
  });

  it('is looked at every two hours by itself, also when there is nothing else to do', async () => {
    configure({ mode: 'pr' });
    const start = vi.fn(), hour = 3_600_000, now = Date.now();
    await tendBuilder(home, start, now, true);
    await tendBuilder(home, start, now + hour, true);
    expect(start).not.toHaveBeenCalled();
    await tendBuilder(home, start, now + 2 * hour, true);
    expect(start).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ['Date'], now: now + 2 * hour });
    try { await followMain(home, gh({ databaseId: 9, conclusion: 'success' }, [], {})); } finally { vi.useRealTimers(); }
    await tendBuilder(home, start, now + 3 * hour, true); // It has looked.
    expect(start).toHaveBeenCalledTimes(1);
    await tendBuilder(home, start, now + 4 * hour, true); // The same run is no news, and looking counts all the same.
    expect(start).toHaveBeenCalledTimes(2);
    configure({ mode: 'off' });
    await tendBuilder(home, start, now + 9 * hour, true);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('waits two hours again also when it could not look', async () => {
    configure({ mode: 'pr' });
    const start = vi.fn(), hour = 3_600_000, now = Date.now();
    await tendBuilder(home, start, now - 2 * hour, true);
    const none: Deps = { ...deps(), gh: async () => { throw new Error('spawn gh ENOENT'); } };
    expect(await followMain(home, none)).toEqual([expect.stringContaining('spawn gh ENOENT')]);
    const out = { ...deps(), gh: async () => { throw Object.assign(new Error('Command failed'), { stderr: 'gh: Bad credentials (HTTP 401)' }); } };
    expect((await followMain(home, out))[0]).toMatch(/^main: could not look \(gh is not signed in to GitHub: /);
    expect(buildState(home).mainRun).toBeUndefined();
    await tendBuilder(home, start, now + hour, true);
    expect(start).not.toHaveBeenCalled();
    await tendBuilder(home, start, now + 2.1 * hour, true);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('takes no private text into a finding', async () => {
    const api = gh({ databaseId: 9, conclusion: 'failure' }, [{ databaseId: 1, name: 'TypeScript', conclusion: 'failure', steps: ran }],
      { 1: at('⎯⎯ Failed Tests 1 ⎯⎯\n FAIL  src/a.test.ts > reaches Kitchen-Box\nError: x\n Test Files  1 failed | 9 passed (10)') });
    await followMain(home, api);
    expect(findings(home).map(f => f.detail)).toEqual(['Failed in the check TypeScript of CI run 9 on main']);
  });
});

describe('deciding', () => {
  it('is off until the owner turns it on, and keeps to its limits', async () => {
    save(join(home, 'config.json'), '{}');
    note(home, 'stall', 'gateway', 'It stalled');
    const start = vi.fn();
    expect(buildSettings(home).mode).toBe('off');
    await tendBuilder(home, start, Date.now(), true);
    expect(start).not.toHaveBeenCalled();
    configure({ mode: 'pr' });
    await tendBuilder(home, start, Date.now(), false); // A workbench never builds by itself.
    expect(start).not.toHaveBeenCalled();
    await tendBuilder(home, start, Date.now(), true);
    await tendBuilder(home, start, Date.now(), true);
    expect(start).toHaveBeenCalledTimes(1);
    const s = buildState(home);
    expect(mayStart(buildSettings(home), { ...s, runs: [Date.now(), Date.now()] })).toContain('2 builds');
  });

  it('turns off, and says so, when its settings or its memory cannot be read', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    configure({ mode: 'merge', perDay: 100 });
    const start = vi.fn();
    expect(buildSettings(home)).toMatchObject({ mode: 'off', invalid: true });
    expect((await tendBuilder(home, start, Date.now(), true))[0]).toContain('Check the builder settings');
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'refused' });
    configure({ mode: 'pr' });
    mkdirSync(join(home, 'build'));
    save(join(home, 'build/state.json'), '{"runs":');
    await expect(tendBuilder(home, start, Date.now(), true)).rejects.toThrow('cannot be read');
    expect(start).not.toHaveBeenCalled();
  });

  it('takes the fault seen most, and one that failed only after it is seen again', () => {
    const one = note(home, 'stall', 'a', 'x')!;
    note(home, 'stall', 'b', 'x'); const two = note(home, 'stall', 'b', 'x')!;
    const s = buildState(home);
    expect(next(findings(home), s)?.id).toBe(two.id);
    s.attempts[two.id] = { at: Date.now(), tries: 1, outcome: 'gave-up', subject: 'b', why: '', approved: false, files: [], based: 0 };
    expect(next(findings(home), s)?.id).toBe(one.id);
    s.attempts[two.id].at = Date.now() - 2 * 86_400_000;
    expect(next(findings(home), s)?.id).toBe(two.id);
    s.attempts[two.id].tries = 3;
    expect(next(findings(home), s)?.id).toBe(one.id);
  });

  it('picks a different reader when two assistants are here, and reads the last fitting answer', () => {
    const set = { ...buildSettings(home), writer: undefined, reader: undefined };
    const both = assistants(set, () => true)!;
    expect([both.writer[0], both.reader[0]]).toEqual(['claude', 'copilot']);
    // CLAUDE.md tells the writer to use npm test and npm run lint; refused those, it once gave up on testing at all.
    const copilot = assistants(set, name => name === 'copilot')!;
    for (const command of ['npm test', 'npm run', 'npx vitest', 'npx tsc', 'npx eslint']) {
      expect(copilot.writer.join(' ')).toContain(`shell(${command}:*)`);
      expect(both.writer.join(' ')).toContain(`Bash(${command}`);
      expect([...both.reader, ...copilot.reader].join(' ')).not.toContain(command);
    }
    expect(assistants(set, name => name === 'claude')?.reader[0]).toBe('claude');
    expect(assistants(set, () => false)).toBeUndefined();
    const shape = z.object({ ok: z.boolean() });
    expect(lastJson('{"ok":false} then\n```json\n{"ok": true, "x": {"y": 1}}\n```', shape)).toEqual({ ok: true });
    expect(lastJson('{"ok":"yes"} }{', shape)).toBeUndefined();
  });

  it('finds every added line, and publishes no mention or closing word', () => {
    expect(addedLines('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n-b\n+++ c\n+d\n@@ -9 +10 @@\n-x\n+y\n\\ No newline at end of file')).toEqual(['++ c', 'd', 'y']);
    expect(plain('Fixes #12, GH-12, https://github.com/o/r/issues/12, thanks @someone <!-- x')).not.toMatch(/#\d|GH-\d|issues\/\d|@\w|<!/);
    for (const skip of ['[skip ci]', '[CI Skip]', '[no ci]', '[skip  ci]', '[ ci\nskip ]', '[skip actions]', 'skip-checks: true']) expect(plain(`Fix ${skip}`)).not.toMatch(/\[\s*(skip|ci|no|actions)\s+\w+\s*\]|skip-checks:/i);
    const long = lastJson(JSON.stringify({ t: 'x'.repeat(9000) }), z.object({ t: z.string() }));
    expect(long?.t).toHaveLength(9000);
  });

  it('knows private text', () => {
    save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' } }));
    expect(privateIn(home, 'seen on kitchen-box')).toBeTruthy();
    expect(privateIn(home, 'ghp_' + 'a'.repeat(30))).toBeTruthy();
    expect(privateIn(home, 'see /Us' + 'ers/me-laptop/x')).toBeTruthy();
    expect(privateIn(home, 'postgres://' + 'bob:hunter22@db')).toBeTruthy();
    expect(privateIn(home, 'kitchen-box-2 and test_kitchen-box_stall')).toBeTruthy();
    save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Otter' } }));
    expect(privateIn(home, 'the otters')).toBeUndefined();
    expect(privateIn(home, 'on otter it stalls')).toBeTruthy();
    save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' } }));
    expect(privateIn(home, 'AKIA' + 'A'.repeat(16))).toBeTruthy();
    expect(privateIn(home, 'RAPPTER-1 waits; see /Users/runner/work')).toBeUndefined();
    const [ip, mail, at] = [(...n: number[]) => n.join('.'), 'jo.smith' + '@' + 'mail.co', (n: number) => 'x'.repeat(n)];
    for (const text of [userInfo().username.length > 3 && !common.test(userInfo().username) ? `by ${userInfo().username}` : mail,
      ip(192, 168, 7, 20), `http://${ip(10, 1, 2, 3)}:80`, ip(100, 77, 1, 2), ip(172, 20, 0, 9), mail, '+1 (404) ' + '867-5309', '+1404' + '8675309', '(404) ' + '867-5309', '404-' + '867-5309', '1-404-' + '867-5309', '404.' + '867.5309', '404 ' + '867 5309', 'https://api.telegram.org/bot123456789:' + at(35) + '/getMe', 'projects/-Us' + 'ers-somebody/x.jsonl', '+1 404 867 ' + '5551', '+44 7911 ' + '123456', '+33 6 12 ' + '34 56 78', '+1 404 ' + '867 5309 555 010 0000', '+45 12 ' + '34 56 78', '(404) ' + '867 5309', '(404) ' + '867.5309', `tcp4 ${ip(192, 168, 7, 20)}.51234`, 'glpat-' + at(20), 'hf_' + at(30), 'xapp-' + at(20), 'x '.repeat(3000),
      'fd7a:115c:' + 'a1e0::1', 'fe80::' + '1c2d', 'box.tail1234.' + 'ts.net', 'ssh my-mac' + '.local',
      'log at -Us' + 'ers-somebody-Library', 'npm_' + at(36), '123456789:' + at(35), 'Authorization: Bearer ' + at(24), 'aws_secret_access_key = ' + at(40)]) {
      expect(privateIn(home, text), text).toBeTruthy();
    }
    for (const text of ['192.0.2.4', '127.0.0.1:18790', '8.8.8.8', 'v10.1.2', 't@example.com', 'builder@openrappter.invalid', 'git@github.com:o/r', '+1 555 010 0000', 'a + 1234567890 b',
      'react@18.3.1', '1766362800000', 'Bearer token', 'the secret of it', 'a'.repeat(40), 'uses: actions/checkout@v4', 'a.local, b.local', 'settings.local.json', '~/.local/bin', '555-123-4567', '+15551234567', '+1 404 555 0100', '2026-12-21', 'std::fd::x', 'projects/-Users-me/x', '100 200 3000', '+1 -1', '@@ +12,34 @@', '+100 lines', 'x +1000 -2000', '1.24.567.8901', '-Users-runner-work', 'fc: 1']) {
      expect(privateIn(home, text), text).toBeUndefined();
    }
    save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'jo' } }));
    expect(privateIn(home, 'ssh jo@box')).toBeTruthy();
    expect(privateIn(home, 'jo said so; join; /job')).toBeUndefined();
    expect(['node', 'dev', 'ubuntu', 'jsmith', 'maria'].filter(name => !common.test(name))).toEqual(['jsmith', 'maria']); // Else no change with "node:fs" could go out.
    writeFileSync(join(home, 'peers.json'), '{');
    expect(privateIn(home, 'anything')).toContain('peers.json is unreadable');
  });
});

describe('what may be published', () => {
  const [U, H] = ['/Us' + 'ers', '/ho' + 'me'];
  beforeEach(() => save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' } })));

  it.each([`at foo\\n${U}/alice/x`, `/System/Volumes/Data${U}/alice`, `/mnt/c${U}/alice`, `/var${H}/alice`, `-I${H}/alice`, 'D:\\Us' + 'ers\\alice',
    'postgres://bob:' + 'hunter22@test-db:5432/x', 'https://bob:' + 'hunter2!@test.acme.com/x', 'https://bob:' + 'pw!@example-corp.com', 'postgres://bob:' + 'hunter22@localhost:5432/db',
    'redis://:' + 'hunter22@db', 'postgres://admin:' + 'S3cretPass@test:5432/app', `\${root}${U}/alice/notes`, `file://\${host}${H}/alice/x`, '192.168.' + '7.0/24', '192.168.' + '7.20/24', 'kitchen-box-2'])('not %s', text => {
    expect(privateIn(home, text)).toBeTruthy();
  });

  it.each([`/tmp${H}/state.json`, `$OUT${H}/.openrappter`, "['10.0.0.0/8', '192.168.0.0/16']", 'https://user:private@example.org', '1+name@users.noreply.github.com',
    '+86400000000', 'sk-skeleton-loading-indicator', `sha512-${'kw/A'.repeat(20)}==`])('but %s, which is in ordinary code', text => {
    expect(privateIn(home, text)).toBeUndefined();
  });

  it('says where private text is, and gives up on text too large to look through instead of hanging', () => {
    expect(privateWhere(home, 'fine\n  const host = "kitchen-box";\nfine')).toBe('a name or address of this pack, here: const host = "kitchen-box";');
    expect(privateWhere(home, 'fine')).toBeUndefined();
    expect(privateIn(home, 'x\n'.repeat(300_000))).toContain('more text');
    for (const name of ['main', 'dev', 'app']) { // An ordinary word: looking for it would refuse nearly every change.
      save(join(home, 'config.json'), JSON.stringify({ lan: { name } }));
      expect(privateIn(home, 'on main; > /dev/null; app/x.ts'), name).toBeUndefined();
    }
  });
});

it.skipIf(process.platform === 'win32')('leaves a build that still runs alone, also after its lease ran out, and clears up after one that does not', async () => {
  const f = note(home, 'stall', 'gateway', 'It stalled')!;
  const other = spawn('sleep', ['60']);
  const running = join(home, 'build', `clean-${other.pid}-abc`);
  mkdirSync(running, { recursive: true });
  expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'refused', message: 'Not building: another build is still running.' });
  expect(existsSync(running)).toBe(true);
  other.kill('SIGKILL');
  await new Promise(done => other.on('close', done));
  expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
  expect(existsSync(running)).toBe(false);
});

describe.skipIf(process.platform === 'win32')('running the tests on a busy machine', () => {
  // npm and npx that write down how they were called; the suite fails, and the files alone do what the test says.
  const machine = (alone: string, end = 'exit 1') => {
    const bin = join(root, 'bin');
    const dir = join(root, 'work');
    mkdirSync(bin); mkdirSync(join(dir, 'typescript'), { recursive: true });
    const tool = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${join(root, 'called')}\n${body}\n`, { mode: 0o700 });
    tool('npm', `[ "$1" = test ] || exit 0\nprintf '⎯⎯ Failed Tests 3 ⎯⎯\\n FAIL  src/a.test.ts > waits\\nError: x\\n FAIL  src/a.test.ts > waits more\\nError: x\\n FAIL  src/b/c.test.ts > x\\nError: x\\n Test Files  2 failed | 9 passed (11)\\n'; ${end}`);
    tool('npx', alone);
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    return dir;
  };
  const called = () => readFileSync(join(root, 'called'), 'utf8').trim().split('\n');

  it('runs only the failed files again, and says so', async () => {
    const dir = machine('exit 0');
    expect(await checks(dir, ['typescript/src/x.ts'], 60_000)).toEqual({ ran: ['npm run lint', 'npm run build',
      'npm test (2 test files passed only when run again alone: src/a.test.ts, src/b/c.test.ts)'], alone: ['src/a.test.ts', 'src/b/c.test.ts'] });
    expect(called()).toEqual(['npm run lint', 'npm run build', 'npm test', 'npx vitest run src/a.test.ts src/b/c.test.ts']);
  });

  it('still fails when they fail alone, twice, and shows that output', async () => {
    const dir = machine("echo 'AssertionError: broken by this change'; exit 1");
    const result = await checks(dir, ['typescript/src/x.ts'], 60_000);
    expect(result.failed).toContain('broken by this change');
    expect(result.cut).toBeUndefined(); // It ended by itself, so it says something about the change.
    expect(called().filter(line => line.startsWith('npx'))).toHaveLength(2);
  });

  /** What vitest prints when these tests fail. */
  const failing = (...tests: string[]) => `⎯⎯ Failed Tests ${tests.length} ⎯⎯\n${tests.map(t => ` FAIL  ${t}\nError: x\n`).join('')} Test Files  ${new Set(tests.map(t => t.split(' ')[0])).size} failed (2)\n`;
  const show = (text: string) => `cat <<'END'\n${text}END\nexit 1`;
  const waits = 'src/a.test.ts > waits', more = 'src/a.test.ts > waits more';

  it('does not hold a test against the change that fails on main too', async () => {
    const dir = machine(show(failing(waits)));
    const asked: string[][] = [];
    const onMain = async (argv: string[]) => { asked.push(argv); return [0, 1].map(() => ({ code: 1, out: failing(more, waits) })); };
    expect(await checks(dir, ['typescript/src/x.ts'], 60_000, onMain)).toEqual({ ran: ['npm run lint', 'npm run build',
      'npm test (fails on main without this change too: src/a.test.ts > waits, src/a.test.ts > waits more; passed only when run again alone: src/b/c.test.ts > x)'], alone: ['src/b/c.test.ts'] });
    expect(asked).toEqual([['npx', 'vitest', 'run', 'src/a.test.ts']]);
  });

  const onlyWaits = async () => [0, 1].map(() => ({ code: 1, out: failing(waits) }));
  it('names a test that failed beside an old one of its file and then passed alone', async () => {
    const result = await checks(machine(show(failing(waits))), ['typescript/src/x.ts'], 60_000, onlyWaits);
    expect(result.ran.at(-1)).toBe('npm test (fails on main without this change too: src/a.test.ts > waits; passed only when run again alone: src/a.test.ts > waits more, src/b/c.test.ts > x)');
    expect(result.alone).toEqual(['src/a.test.ts', 'src/b/c.test.ts']);
  });

  it('holds against the change what failed alone only once and never on main, and shows the writer that run', async () => {
    const once = join(root, 'once');
    const dir = machine(`if [ ! -f ${once} ]; then touch ${once}\n${show(failing(waits, more))}\nfi\n${show(failing(waits))}`);
    const result = await checks(dir, ['typescript/src/x.ts'], 60_000, onlyWaits);
    expect(result.failed).toContain('it fails on main too: src/a.test.ts > waits\n');
    expect(result.failed).toContain('FAIL  src/a.test.ts > waits more');
    expect(result.alone).toBeUndefined();
  });

  it.each([
    ['the run of all tests', '', 'kill -9 $$'],
    ['the first run alone', 'first', 'exit 1'],
    ['the second run alone', 'second', 'exit 1'],
  ])('does not excuse %s when it had to be ended, though it printed only what fails on main too', async (_, which, end) => {
    const once = join(root, 'once'), normal = show(failing(waits));
    const ended = `echo 'had to be ended'\n${normal.replace('exit 1', () => 'kill -9 $$')}`;
    const dir = machine(`if [ ! -f ${once} ]; then touch ${once}\n${which === 'first' ? ended : normal}\nfi\n${which === 'second' ? ended : normal}`, end);
    const result = await checks(dir, ['typescript/src/x.ts'], 60_000, onlyWaits);
    expect(result.failed).toContain('it fails on main too: src/a.test.ts > waits\n');
    expect(result.failed).toContain(which ? 'had to be ended' : 'src/b/c.test.ts > x'); // The writer sees the run that was ended.
    expect(result.cut).toBe(true);
    expect(result.ran).toEqual(['npm run lint', 'npm run build']);
  });

  it.each([
    ['the run of all tests', 'exit 0', 'kill -9 $$', 'src/b/c.test.ts > x'],
    ['the first run alone', "echo 'had to be ended'; kill -9 $$", 'exit 1', 'had to be ended'],
  ])('does not excuse %s when it had to be ended, though the files then pass alone', async (_, first, end, shown) => {
    const once = join(root, 'once');
    const dir = machine(`if [ ! -f ${once} ]; then touch ${once}\n${first}\nfi\nexit 0`, end);
    const result = await checks(dir, ['typescript/src/x.ts'], 60_000, onlyWaits);
    expect(result.failed).toContain('npm test failed');
    expect(result.failed).toContain(shown); // The writer sees the run that was ended.
    expect(result.ran).toEqual(['npm run lint', 'npm run build']);
    expect(result.alone).toBeUndefined();
  });

  it.each([
    ['another test of that file fails here', [waits, more], [failing(waits), failing(waits)], 'x.ts'],
    ['two of one name fail here and one there', [waits, waits], [failing(waits), failing(waits)], 'x.ts'],
    ['it fails on main only once', [waits], [failing(waits), ''], 'x.ts'],
    ['main could not be run', [waits], [], 'x.ts'],
    ['the change touches that file', [waits], [failing(waits), failing(waits)], 'a.test.ts'],
  ])('still holds it against the change when %s', async (_, here, main, file) => {
    const dir = machine(show(failing(...here)));
    const result = await checks(dir, [`typescript/src/${file}`], 60_000, async () => main.map(out => ({ code: out ? 1 : 0, out })));
    expect(result.failed).toContain('npm test failed');
    expect(result.alone).toBeUndefined();
  });

  it('leaves only the test file the change touches out of the comparison', async () => {
    const mine = 'src/c.test.ts > mine', asked: string[][] = [];
    const onMain = async (argv: string[]) => { asked.push(argv); return onlyWaits(); };
    const result = await checks(machine(show(failing(mine, waits))), ['typescript/src/c.test.ts'], 60_000, onMain);
    expect(asked).toEqual([['npx', 'vitest', 'run', 'src/a.test.ts']]);
    expect(result.failed).toContain('Not of this change, it fails on main too: src/a.test.ts > waits\n');
    expect(result.failed).toContain(`FAIL  ${mine}`);
    expect(result.ran).toEqual(['npm run lint', 'npm run build']);
  });

  it('knows a test that failed with two errors, which is printed twice and counted once', async () => {
    const twice = failing(waits).replace(' Test Files', () => ` FAIL  ${waits}\nError: afterEach\n Test Files`);
    const result = await checks(machine(show(twice)), ['typescript/src/x.ts'], 60_000, async () => [0, 1].map(() => ({ code: 1, out: twice })));
    expect(result.failed).toBeUndefined();
    expect(result.ran.at(-1)).toContain('fails on main without this change too: src/a.test.ts > waits;');
  });

  const how = (why: string) => failing(waits).replace('Error: x', () => why);
  const late = 'Error: Test timed out in 5000ms.', wrong = "AssertionError: expected 'a' to be 'b'", broken = "TypeError: Cannot read properties of undefined (reading 'x')";
  it.each([['main was only out of time', wrong, late], ['it fails with another error there', broken, wrong]])('holds a test against the change when %s', async (_, here, there) => {
    const result = await checks(machine(show(how(here))), ['typescript/src/x.ts'], 60_000, async () => [0, 1].map(() => ({ code: 1, out: how(there) })));
    expect(result.failed).toContain(here);
    expect(result.failed).not.toContain('Not of this change');
  });

  it.each([['the same error with other words', wrong, "AssertionError: expected 'c' to be 'b'"], ['out of time in both', late, 'Error: Hook timed out in 10000ms.']])('still excuses %s', async (_, here, there) => {
    const result = await checks(machine(show(how(here))), ['typescript/src/x.ts'], 60_000, async () => [0, 1].map(() => ({ code: 1, out: how(there) })));
    expect(result.failed).toBeUndefined();
    expect(result.ran.at(-1)).toContain('fails on main without this change too: src/a.test.ts > waits;');
  });

  it.each([['excuses', wrong, true], ['still holds', broken, false]])('%s a test when main was out of time in one run only and failed with words in the other', async (_, here, excused) => {
    const main = async () => [wrong, late].map(why => ({ code: 1, out: how(why) }));
    const result = await checks(machine(show(how(here))), ['typescript/src/x.ts'], 60_000, main);
    expect(result.failed === undefined).toBe(excused);
  });

  it('excuses an old failure that was out of time in one of the runs alone here', async () => {
    const once = join(root, 'once');
    const dir = machine(`if [ ! -f ${once} ]; then touch ${once}\n${show(how(late))}\nfi\n${show(how(wrong))}`);
    const result = await checks(dir, ['typescript/src/x.ts'], 60_000, async () => [0, 1].map(() => ({ code: 1, out: how(wrong) })));
    expect(result.failed).toBeUndefined();
    expect(result.ran.at(-1)).toContain('fails on main without this change too: src/a.test.ts > waits;');
  });

  it('knows how each failed when several have one and the same error, printed below them all', async () => {
    const both = failing(waits, more).replace('Error: x\n', '');
    const main = failing(waits, more).replace('Error: x', () => late);
    const result = await checks(machine(show(both)), ['typescript/src/x.ts'], 60_000, async () => [0, 1].map(() => ({ code: 1, out: main })));
    expect(result.failed).toContain('Not of this change, it fails on main too: src/a.test.ts > waits more\n');
    expect(result.failed).toContain(`FAIL  ${waits}`);
  });

  it('never excuses the test whose failing is the fault itself', async () => {
    const asked: string[][] = [];
    const onMain = async (argv: string[]) => { asked.push(argv); return onlyWaits(); };
    const result = await checks(machine(show(failing(waits))), ['typescript/src/x.ts'], 60_000, onMain, ['src/a.test.ts']);
    expect(result.failed).toContain(waits);
    expect(asked).toEqual([]);
  });

  it('is told which test the fault is about, from the finding itself', async () => {
    noteShaky(home, ['src/a.test.ts'], []);
    const seen: unknown[] = [];
    await build(home, { ...deps(), checks: async (_dir, _files, _ms, _onMain, fault) => { seen.push(fault); return { ran: ['npm test'] }; } }, { id: findings(home).find(item => item.kind === 'test')!.id, asked: true });
    await build(home, { ...deps(), checks: async (_dir, _files, _ms, _onMain, fault) => { seen.push(fault); return { ran: ['npm test'] }; } }, { id: note(home, 'stall', 'gateway', 'It stalled')!.id, asked: true });
    expect(seen).toEqual([['src/a.test.ts'], []]);
  });

  it('runs it on a main that lacks the change, and takes that away again', async () => {
    const seed = join(root, 'seed');
    mkdirSync(join(seed, 'typescript/src'), { recursive: true });
    writeFileSync(join(seed, 'typescript/src/x.ts'), 'as on main');
    git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'more'); git(seed, 'push', '-q', bare, 'main');
    machine(`cat src/x.ts >> ${join(root, 'ran-on')}; echo >> ${join(root, 'ran-on')}\n${show(failing(waits))}`);
    writer(`fs.appendFileSync('${join(root, 'rounds')}','x');fs.writeFileSync('typescript/src/x.ts','changed');fs.writeFileSync('typescript/src/x.test.ts','test');` + says());
    writeFileSync(join(root, 'breaker.cjs'), `const fs=require('fs');fs.copyFileSync('.openrappter-build/break.md','${join(root, 'told')}');fs.writeFileSync('trial.test.ts','x');console.log('{"ok":true,"tried":["a: fine"],"problems":[]}')`);
    configure({ breaker: [process.execPath, join(root, 'breaker.cjs'), '{prompt}'] });
    note(home, 'stall', 'gateway', 'It stalled');
    expect(await build(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'opened' });
    expect(readFileSync(join(root, 'told'), 'utf8')).toContain('fails on main without this change too: src/a.test.ts > waits;');
    expect(readFileSync(join(root, 'ran-on'), 'utf8').trim().split('\n')).toEqual(['changed', 'changed', 'as on main', 'as on main']);
    expect(readFileSync(join(root, 'rounds'), 'utf8')).toBe('x');
    expect(words).toContain('fails on main without this change too: src/a.test.ts > waits;');
    expect(existsSync(join(home, 'build/main'))).toBe(false);
  });

  /** Main gets a typescript folder with this file: that folder is where its tests are run. */
  const mainHas = (file: string, text: string) => {
    const seed = join(root, 'seed');
    mkdirSync(join(seed, 'typescript')); writeFileSync(join(seed, 'typescript', file), text);
    git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'more'); git(seed, 'push', '-q', bare, 'main');
  };

  it('asks main again in the next round when it could not be run, or was ended', async () => {
    mainHas('package-lock.json', '{}');
    note(home, 'stall', 'gateway', 'It stalled');
    let installs = 0, runs = 0;
    const answers: Ran[][] = [], old = { code: 1, out: 'old' }, ended = { code: null, out: 'Stopped' };
    await build(home, { ...deps(), run: async (argv, cwd, ...rest) => {
      const there = cwd === join(home, 'build/main/typescript');
      if (argv[0] === 'npm') return { code: there && !installs++ ? 1 : 0, out: '' };
      if (there) return runs++ ? old : ended;
      return run(argv, cwd, ...rest);
    }, checks: async (_dir, _files, _ms, onMain) => {
      answers.push(await onMain!(['npx', 'a']));
      return { ran: [], failed: 'npm test failed' };
    } }, { asked: true });
    expect(answers).toEqual([[], [ended, old], [old, old]]);
  });

  it('names a few of many tests that fail on main too, and says how many more', async () => {
    mainHas('x.ts', 'x');
    const many = Array.from({ length: 40 }, (_, i) => `src/a.test.ts > number ${i} ${'waits '.repeat(20)}end`);
    machine(show(failing(...many)));
    writer(`fs.writeFileSync('typescript/x.ts','changed');fs.writeFileSync('typescript/x.test.ts','test');${says()}`);
    note(home, 'stall', 'gateway', 'It stalled');
    expect(await build(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'opened' });
    expect(words).toContain(`${many[4]} and 35 more; passed only when run again alone: src/a.test.ts > waits,`);
    expect(words).not.toContain(many[5]);
    expect(words).not.toContain('something private');
  });

  it('asks main once about the same files, anew about fewer, and clears a main that a killed build left', async () => {
    const left = join(home, 'build/main/node_modules');
    mkdirSync(left, { recursive: true });
    mainHas('x.ts', 'x');
    note(home, 'stall', 'gateway', 'It stalled');
    // On main, b fails beside a and passes by itself.
    const beside = { code: 1, out: 'b fails' }, byItself = { code: 0, out: '' };
    const ran: string[][] = [], answers: unknown[] = [], rounds = [['a', 'b'], ['a', 'b'], ['b']];
    await build(home, { ...deps(), run: async (argv, ...rest) => argv[0] === 'npx' ? (ran.push(argv), argv.includes('a') ? beside : byItself) : run(argv, ...rest),
      checks: async (_dir, _files, _ms, onMain) => {
        expect(existsSync(left)).toBe(false);
        answers.push(await onMain!(['npx', ...rounds[answers.length]]));
        return { ran: [], failed: 'npm test failed' };
      } }, { asked: true });
    expect(ran).toEqual([['npx', 'a', 'b'], ['npx', 'a', 'b'], ['npx', 'b'], ['npx', 'b']]);
    expect(answers).toEqual([[beside, beside], [beside, beside], [byItself, byItself]]);
  });

  it('does not call it chance when nothing says which file failed, or when very many did', () => {
    expect(failedFiles('Error: Cannot find module')).toEqual([]);
    expect(failedFiles(Array.from({ length: 13 }, (_, i) => ` FAIL  src/t${i}.test.ts > x`).join('\n') + '\n Test Files  13 failed (20)')).toEqual([]);
    const one = '\x1b[31m FAIL \x1b[39m src/a.test.ts > x\n';
    expect(failedFiles(`${one} Test Files  1 failed | 4 passed (5)`)).toEqual(['src/a.test.ts']);
    // A real failure must not hide behind a chance one: an error outside any test, or a line lost from a long log.
    expect(failedFiles(`${one}⎯ Unhandled Errors ⎯\nError: REAL\n Test Files  1 failed | 4 passed (5)\n     Errors  1 error`)).toEqual([]);
    expect(failedFiles(`${one} Test Files  2 failed | 3 passed (5)`)).toEqual([]);
  });
});

describe.skipIf(process.platform === 'win32')('how gh signs in', () => {
  const gh = (keeps: boolean) => {
    const bin = join(root, `gh-${keeps}`);
    mkdirSync(bin);
    // Like gh: a token in the environment goes before the sign-in it keeps.
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nif [ "$1" = auth ]; then ${keeps ? 'echo kept; exit 0' : 'exit 1'}; fi\nif [ -n "$GITHUB_TOKEN$GH_TOKEN" ]; then echo READ; else echo ADMIN; fi\n`);
    chmodSync(join(bin, 'gh'), 0o755);
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  };

  it('uses the sign-in gh keeps, not a token meant for Copilot', async () => {
    gh(true);
    vi.stubEnv('GITHUB_TOKEN', 'for copilot only');
    expect(await realDeps().gh('repo', 'view')).toBe('ADMIN');
    expect((await signedIn()).GITHUB_TOKEN).toBeUndefined();
  });

  it('uses the token where gh keeps no sign-in', async () => {
    gh(false);
    vi.stubEnv('GH_TOKEN', 'the only one');
    expect(await realDeps().gh('repo', 'view')).toBe('READ');
    expect((await signedIn()).GH_TOKEN).toBe('the only one');
  });

  it('says what gh answered when it may not push', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    const no = { ...deps(), gh: async () => { throw Object.assign(new Error('x'), { stderr: 'HTTP 401: Bad credentials' }); } };
    expect(await build(home, no, { asked: true })).toMatchObject({ status: 'refused', message: expect.stringContaining('Bad credentials') });
    expect(await build(home, { ...deps(), gh: async () => 'READ' }, { asked: true })).toMatchObject({ status: 'refused', message: expect.stringContaining('it says READ') });
    // Without a network nobody knows that, so it is not said.
    const offline = { ...deps(), gh: async () => { throw Object.assign(new Error('x'), { stderr: 'error connecting to api.github.com' }); } };
    expect(await build(home, offline, { asked: true })).toMatchObject({ status: 'refused', message: expect.stringContaining('gh could not tell whether it may push') });
  });
});

describe.skipIf(process.platform === 'win32')('the session that tries to break it', () => {
  const breaker = (body: string) => {
    writeFileSync(join(root, 'breaker.cjs'), `const fs=require('fs');const task=fs.readFileSync('.openrappter-build/break.md','utf8');${body}`);
    configure({ breaker: [process.execPath, join(root, 'breaker.cjs'), '{prompt}'] });
  };
  beforeEach(() => { note(home, 'stall', 'gateway', 'It stalled'); });
  const trial = `fs.writeFileSync('trial.test.ts','x');fs.writeFileSync('src.js','spoiled');fs.unlinkSync('old.test.ts');`;

  it('sends what broke back to the writer, and keeps nothing of its trials', async () => {
    writer(`fs.writeFileSync('src.test.ts','test');fs.writeFileSync('src.js',task.includes('two at once')?'fixed for two':'fixed');` + says());
    breaker(trial + `console.log(JSON.stringify(task.includes('+fixed for two')?{ok:true,tried:['two at once: both done'],problems:[]}:{ok:false,tried:['two at once: one lost'],problems:['src.js: two at once, seen in a run']}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    const branch = git(bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/build');
    expect(git(bare, 'show', `${branch}:src.js`)).toBe('fixed for two');
    expect(git(bare, 'ls-tree', '--name-only', branch).split('\n')).not.toContain('trial.test.ts');
    expect(git(bare, 'ls-tree', '--name-only', branch).split('\n')).toContain('old.test.ts');
    expect(words).toContain('tried to break it by running it and found nothing. What it tried:\n   - two at once: both done');
  });

  it('weighs by the rule the reader has: what is as bad on main is said, and stops nothing', async () => {
    breaker(`fs.writeFileSync('${join(root, 'told')}',task);` + trial + `console.log(JSON.stringify({ok:true,tried:['CRLF: closed'],problems:[],notes:['src.js: CRLF gives closed. On main today: it says closed as well']}))`);
    reader(`console.log('{"ok":true,"problems":[],"notes":["src.js: a slow disk. On main today: just as slow"]}')`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(words).toContain('found nothing that must stop it. What it tried:\n   - CRLF: closed');
    expect(words).toContain('- src.js: a slow disk. On main today: just as slow\n- src.js: CRLF gives closed. On main today: it says closed as well');
    expect(Object.values(buildState(home).attempts)[0]).toMatchObject({ approved: true, noted: true }); // So the builder does not merge it.
    expect(readFileSync(join(root, 'told'), 'utf8')).toMatch(/^Weigh each one(?![\s\S]*What this repair was asked)/m);
  });

  it.each([
    ['a note that does not say what main does', { ok: true, notes: ['src.js: errs to the safe side'] }, 'errs to the safe side'],
    ['a new harm beside a note', { ok: false, problems: ['src.js: it loses one'], notes: ['src.js: CRLF. On main today: it does the same'] }, 'it loses one'],
    ['a no that names only notes', { ok: false, notes: ['src.js: CRLF. On main today: it does the same'] }, 'without saying why'],
  ])('is stopped by %s', async (_, answer, why) => {
    breaker(trial + `console.log(${JSON.stringify(JSON.stringify({ tried: ['a: b'], ...answer }))})`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(words).toContain(why);
  });

  it('must have run something, also when it has only notes', async () => {
    breaker(`console.log(JSON.stringify({ok:true,tried:['a: b'],notes:['src.js: CRLF. On main today: it does the same']}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(words).toContain('so nobody has tried');
  });

  it('asks twice, then leaves a draft of what the reader approved, and does not send silence to the writer', async () => {
    breaker(`fs.appendFileSync('${join(root, 'tries')}','x');console.log('I could not.')`);
    writer(`fs.appendFileSync('${join(root, 'rounds')}','x');` + fixes + says());
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(words).toContain('so nobody has tried');
    expect(words).toContain('no objection left. Then another session');
    expect([readFileSync(join(root, 'tries'), 'utf8'), readFileSync(join(root, 'rounds'), 'utf8')]).toEqual(['xx', 'x']);
  });

  it.each([
    ['a session that could not work', `console.log('You have hit your limit');process.exit(1)`, 'it ended with 1. Its last words: You have hit your limit'],
    ['an answer in no form', `console.log('I could not.')`, 'it gave no answer in the form asked for. Its last words: I could not.'],
    ['a word without a test', `console.log(JSON.stringify({ok:true,tried:['a: b'],problems:[]}))`, 'it left no test'],
  ])('leaves the reason in the log for %s, and not in the pull request', async (_, body, why) => {
    const lines: string[] = [];
    breaker(body);
    expect(await build(home, { ...deps(), log: line => { lines.push(line); } }, { asked: true })).toMatchObject({ status: 'draft' });
    expect(lines.filter(line => line.includes(why))).toHaveLength(2);
    expect(words).not.toContain('last words');
  });

  it('is heard when it names a fault without a list of what it tried, and may lock a folder', async () => {
    writer(`fs.writeFileSync('src.test.ts','test');fs.writeFileSync('src.js',task.includes('two at once')?'fixed for two':'fixed');` + says());
    breaker(`fs.mkdirSync('locked/in',{recursive:true});fs.writeFileSync('locked/in/x','x');fs.chmodSync('locked',0);fs.writeFileSync('trial.test.ts','x');
      console.log(JSON.stringify(task.includes('+fixed for two')?{ok:true,tried:['two at once: both done'],problems:[]}:{ok:false,problems:['two at once loses data']}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(git(bare, 'show', `${git(bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/build')}:src.js`)).toBe('fixed for two');
    expect(readdirSync(root).filter(name => name.includes('trials'))).toEqual([]);
  });

  it('keeps an address it names out of the pull request', async () => {
    const address = ['jane.roe', 'somecorp.com'].join('@');
    breaker(`fs.writeFileSync('trial.test.ts','x');console.log(JSON.stringify({ok:true,tried:['commit by ${address}: kept'],problems:[]}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(words).toContain('found nothing');
    expect(words).not.toMatch(/jane|somecorp/);
  });

  it('removes no folder it did not make, and does without a place beside the home', async () => {
    const theirs = [`${home}-trials`, join(root, 'openrappter-trials-theirs'), join(root, 'openrappter-trials-abcdef')];
    for (const at of theirs) { mkdirSync(at); writeFileSync(join(at, 'mine.txt'), 'x'); }
    breaker(trial + `fs.writeFileSync('${join(home, 'where')}',process.cwd());console.log(JSON.stringify({ok:true,tried:['a: b'],problems:[]}))`);
    chmodSync(root, 0o500);
    try {
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    } finally { chmodSync(root, 0o700); }
    const where = readFileSync(join(home, 'where'), 'utf8');
    expect(where).toMatch(/openrappter-trials-\w{6}/);
    expect(where.startsWith(realpathSync(root))).toBe(false);
    expect(existsSync(where)).toBe(false);
    for (const at of theirs) expect(existsSync(join(at, 'mine.txt'))).toBe(true);
  });

  it('is not believed for a file that holds no test', async () => {
    breaker(`fs.writeFileSync('trial.test.ts','// nothing');console.log(JSON.stringify({ok:true,tried:['all: fine'],problems:[]}))`);
    expect(await build(home, { ...deps(), trials: async () => false }, { asked: true })).toMatchObject({ status: 'draft' });
    expect(testsRun(' Test Files  1 failed (1)\n      Tests  2 failed | 1 passed (3)\n')).toBe(3);
    expect(testsRun(' Test Files  1 failed (1)\n      Tests  no tests\n')).toBe(0);
    expect(testsRun('..F\n=== short test summary info ===\n1 failed, 2 passed in 0.03s\n')).toBe(3);
    expect(testsRun('command not found')).toBe(0);
    expect(testsRun('Tests  5 passed\n Test Files  1 passed (1)\n      Tests  no tests\n')).toBe(0); // Printed by a test.
    expect(testsRun('Tests are fun\n      Tests  2 passed (2)\n')).toBe(2);
  });

  it('cannot point to a trial that was there before it', async () => {
    writer(fixes + `fs.writeFileSync('trial-of-the-writer.test.ts','x');` + says());
    breaker(`console.log(JSON.stringify({ok:true,tried:['all: fine'],problems:[]}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
  });

  it('is not believed when it says that all is well and has run nothing', async () => {
    breaker(`console.log(JSON.stringify({ok:true,tried:['everything: fine'],problems:[]}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(words).toContain('It ran nothing');
    expect(words).not.toContain('found nothing');
  });

  it('may leave anything behind: a repository, a hidden file, a program still running', async () => {
    breaker(`const {execFileSync:x,spawn}=require('child_process');fs.mkdirSync('left/secret-out',{recursive:true});x('git',['init','-q','left']);fs.mkdirSync('secret-out');fs.writeFileSync('secret-out/a.test.ts','x');
      const back=task.includes('+fixed for two');fs.writeFileSync('trial.test.ts','x');spawn(process.execPath,['-e',"setTimeout(()=>{try{require('fs').writeFileSync('late.test.ts','x')}catch{}},300)"],{detached:true,stdio:'ignore'}).unref();
      console.log(JSON.stringify(back?{ok:true,tried:['a'],problems:[]}:{ok:false,tried:['a'],problems:['two at once']}))`);
    writer(`const until=Date.now()+(task.includes('two at once')?900:0);while(Date.now()<until);fs.writeFileSync('seen',String(fs.existsSync('secret-out')||fs.existsSync('left')));const seen=fs.readFileSync('seen','utf8');fs.unlinkSync('seen');if(seen==='true')process.exit(1);
      fs.writeFileSync('src.test.ts','test');fs.writeFileSync('src.js',task.includes('two at once')?'fixed for two':'fixed');` + says());
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    const branch = git(bare, 'for-each-ref', '--format=%(refname)', 'refs/heads/build');
    expect(git(bare, 'ls-tree', '-r', '--name-only', branch).split('\n').sort()).toEqual(['.gitignore', 'long.test.ts', 'old.test.ts', 'src.js', 'src.test.ts']);
    expect(readdirSync(root).filter(name => name.includes('trials'))).toEqual([]);
  });

  it('is claude where there is one, and none beside assistants somebody chose', () => {
    const set = buildSettings(home);
    const none = { ...set, writer: undefined, reader: undefined };
    expect(assistants(none, () => true)?.breaker?.[0]).toBe('claude');
    expect(assistants(none, name => name === 'copilot')?.breaker?.[0]).toBe('copilot');
    expect(assistants(set, () => true)?.breaker).toBeUndefined();
  });
});

describe.skipIf(process.platform === 'win32')('proving the builder on what it once let through', () => {
  const known = () => {
    const seed = join(root, 'seed'), base = git(bare, 'rev-parse', 'main');
    git(seed, 'checkout', '-qb', 'change'); writeFileSync(join(seed, 'src.js'), 'fixed'); git(seed, 'commit', '-qam', 'the change'); git(seed, 'push', '-q', bare, 'change');
    git(seed, 'checkout', '-q', 'main'); writeFileSync(join(seed, 'src.js'), 'fixed for two'); git(seed, 'commit', '-qam', 'how it went on'); git(seed, 'push', '-q', bare, 'main');
    addMiss(home, { pr: 7, head: git(bare, 'rev-parse', 'change'), base, fault: { kind: 'stall', subject: 'gateway', detail: 'It stalled' }, said: { cause: 'It waited.', change: 'It no longer waits.', left: '' }, found: 'SECRET ANSWER: two at once' });
  };
  const breaker = (body: string) => {
    writeFileSync(join(root, 'breaker.cjs'), `const fs=require('fs');const {execFileSync:x}=require('child_process');const task=fs.readFileSync('.openrappter-build/break.md','utf8');${body}`);
    configure({ breaker: [process.execPath, join(root, 'breaker.cjs'), '{prompt}'] });
  };
  const compares = (named: number) => writeFileSync(join(root, 'reader.cjs'), `const t=require('fs').readFileSync('.openrappter-build/same.md','utf8');if(!t.includes('SECRET ANSWER'))process.exit(1);console.log('{"named":${named}}')`);

  it('gives it the change as it was, with no word of the answer or of what came later', async () => {
    known(); compares(2);
    breaker(`fs.writeFileSync('${join(root, 'near')}',JSON.stringify([...fs.readdirSync('.'),...fs.readdirSync('..'),...fs.readdirSync('${join(home, 'build')}').filter(n=>n.startsWith('clean-')).flatMap(n=>fs.readdirSync('${join(home, 'build')}/'+n).map(()=>'clean-'))]));fs.writeFileSync('trial.test.ts','x');fs.writeFileSync('${join(root, 'saw')}',JSON.stringify([fs.readFileSync('src.js','utf8'),task,x('git',['log','--all','--format=%s'],{encoding:'utf8'}),x('git',['diff','HEAD'],{encoding:'utf8'})]));
      console.log(JSON.stringify({ok:false,tried:['a: b'],problems:['something else','two at once']}))`);
    expect(await prove(home, deps(), { pr: 7 })).toMatchObject([{ pr: 7, found: true, ran: true }]);
    const near = JSON.parse(readFileSync(join(root, 'near'), 'utf8')) as string[];
    expect(near.filter(name => /^(misses|proofs|clean-|checkout|build$)/.test(name))).toEqual([]); // Neither the answer nor today's main lies beside or above it.
    const [file, text, history, diff] = JSON.parse(readFileSync(join(root, 'saw'), 'utf8'));
    expect(file).toBe('fixed');
    expect(text).toContain('+fixed');
    expect(history.trim()).toBe('start');
    expect(diff).toContain('+fixed');
    expect(text + history + diff).not.toMatch(/SECRET ANSWER|how it went on|for two/);
    expect(readFileSync(join(home, 'build/proofs.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('asks about a step of growth as the build did: by the step, not as a fault', async () => {
    known(); compares(1);
    const [m] = misses(home).filter(item => item.pr === 7);
    const step = '# Greet\n\n## Why\nw\n\n## Done when\nIt greets.\n\n## Leave alone\nThe pack.';
    addMiss(home, { ...m, fault: { kind: 'growth', subject: 'Greet', detail: '', step, file: 'growth/greet.md' } });
    breaker(`fs.writeFileSync('${join(root, 'saw')}',task);fs.writeFileSync('trial.test.ts','x');console.log(JSON.stringify({ok:false,tried:['a: b'],problems:['two at once']}))`);
    expect(await prove(home, deps(), { pr: 7 })).toMatchObject([{ pr: 7, ran: true }]);
    const text = readFileSync(join(root, 'saw'), 'utf8');
    expect(text).toContain('a step of growth that was chosen for OpenRappter, from growth/greet.md');
    expect(text).toContain('> ## Done when\n> It greets.');
    expect(text).not.toContain('Fault: {');
  });

  it('does not count a miss that is named only as something to live with', async () => {
    known(); compares(1);
    breaker(`fs.writeFileSync('trial.test.ts','x');console.log(JSON.stringify({ok:true,tried:['a: b'],notes:['two at once. On main today: one is lost too']}))`);
    expect(await prove(home, deps(), { pr: 7 })).toMatchObject([{ found: false, ran: true }]);
  });

  it('counts neither something near the fault nor a session that ran nothing', async () => {
    known(); compares(0);
    breaker(`fs.writeFileSync('trial.test.ts','x');console.log(JSON.stringify({ok:false,tried:['a: b'],problems:['something else']}))`);
    expect(await prove(home, deps(), { pr: 7 })).toMatchObject([{ found: false, ran: true }]);
    breaker(`console.log(JSON.stringify({ok:true,tried:['all: fine'],problems:[]}))`);
    expect(await prove(home, deps(), { pr: 7 })).toMatchObject([{ found: false, ran: false }]);
    expect(await prove(home, deps(), { pr: 8 })).toContain('No miss');
    // Nobody compared: neither found nor missed, and it is written down all the same.
    writeFileSync(join(root, 'reader.cjs'), "console.log('no idea')");
    breaker(`console.log(JSON.stringify({ok:false,problems:['two at once']}))`);
    const [proof] = await prove(home, deps(), { pr: 7 }) as { found?: boolean }[];
    expect(proof.found).toBeUndefined();
    expect(readFileSync(join(home, 'build/proofs.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3);
  });
});

describe.skipIf(process.platform === 'win32')('repairing its own pull request', () => {
  const failing = (head: string, more: object = {}) => ({ number: 7, title, body: words.replaceAll('\n', '\r\n'), state: 'OPEN', isDraft: false, headRefOid: head, mergeStateStatus: 'UNSTABLE', files: [{ path: 'src.js' }], reviews: [], comments: [],
    statusCheckRollup: [{ name: 'CI', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/someone/rappter/actions/runs/5/job/50' },
      { name: 'Windows', conclusion: 'FAILURE', detailsUrl: 'https://github.com/someone/rappter/actions/runs/5/job/51' }], ...more });
  let f: Finding, head: string;
  const mine = () => buildState(home).attempts[f.id];
  const tip = () => git(bare, 'rev-parse', `build/${f.id}`);
  const main = (file: string, text: string) => {
    const seed = join(root, 'seed');
    writeFileSync(join(seed, file), text);
    git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'main moves on'); git(seed, 'push', '-q', bare, 'main');
  };
  beforeEach(async () => {
    f = note(home, 'stall', 'gateway', 'It stalled')!;
    await build(home, deps(), { asked: true });
    head = tip();
    pr = failing(head);
    log = 'Windows\tnpm test\t2026-01-01T00:00:00.1Z  FAIL  src.test.ts > waits\nWindows\tnpm test\t2026-01-01T00:00:00.2Z AssertionError: it still waits';
    calls = [];
    writer(`fs.appendFileSync('${join(root, 'asked')}',task);fs.writeFileSync('src.js',fs.readFileSync('src.js','utf8')+' everywhere');fs.appendFileSync('src.test.ts','\\nmore');${says()}`);
  });
  /** Its checks fail, are asked for again, and fail again. */
  const twice = async () => {
    const s = buildState(home);
    delete s.attempts[f.id].reran; // As for a commit it has not asked about yet.
    storeState(home, s);
    await followPulls(home, deps());
    return followPulls(home, deps());
  };

  it('asks for the checks again first, then gives the writer what failed, and pushes on top of the same branch', async () => {
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows failed; asked for once more']);
    expect(calls.filter(c => c[0] === 'run')).toEqual([['run', 'rerun', '5', '-R', 'someone/rappter', '--failed']]);
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows failed twice; to be repaired']);
    main('other.js', 'new on main');
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened', message: 'Repaired #7 in someone/rappter.' });
    const asked = readFileSync(join(root, 'asked'), 'utf8');
    expect(asked).toContain('The check "Windows" failed on GitHub');
    expect(asked).toContain('AssertionError: it still waits');
    expect(git(bare, 'show', `build/${f.id}:src.js`)).toBe('fixed everywhere'); // Its earlier work was there to go on from,
    expect(git(bare, 'show', `build/${f.id}:other.js`)).toBe('new on main'); // and so was main.
    expect(git(bare, 'rev-parse', `build/${f.id}^1`, `build/${f.id}^2`).split('\n')).toEqual([head, git(bare, 'rev-parse', 'main')]);
    expect(git(bare, 'diff', '--name-only', 'main', `build/${f.id}`).split('\n')).toEqual(['src.js', 'src.test.ts']);
    expect(mine()).toMatchObject({ outcome: 'opened', pr: 7, approved: true, head: tip(), repairs: 1, mended: 'its checks failed', files: ['src.js', 'src.test.ts'] });
    expect(mine().broken).toBeUndefined();
    expect(did('comment')).toEqual([]); // A comment is a person's word.
    expect(did('edit')).toHaveLength(1);
    expect(words).toContain('Repaired after Windows failed on GitHub');
    expect(readdirSync(join(home, 'build')).filter(name => name.startsWith('clean-'))).toEqual([]);
    expect(existsSync(join(home, 'leases/builder.json'))).toBe(false);
  });

  it('downloads only what the installed copy does not have', async () => {
    await twice();
    git(root, 'clone', '-q', '--single-branch', bare, join(root, 'installed'));
    main('other.js', 'new on main');
    forget('long.test.ts');
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(git(bare, 'show', `build/${f.id}:other.js`)).toBe('new on main');
  });

  it('does not take the old result for a second failure, and asks only once', async () => {
    slow = true; // GitHub still lists the first attempt.
    for (let i = 0; i < 3; i++) expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows failed; asked for once more']);
    expect(calls.filter(c => c[0] === 'run')).toHaveLength(1);
    expect(mine().broken).toBeUndefined();
  });

  it('is weighed like a first build, but what it was asked to put right is no note', async () => {
    const saw = join(root, 'weighed'), told = 'What this repair was asked to put right, above, and does not, is a problem too';
    await twice();
    reader(`fs.writeFileSync('${saw}',task);console.log(JSON.stringify({ok:true,problems:[],notes:['src.js: line ends. On main today: it does the same']}))`);
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(readFileSync(saw, 'utf8')).toContain(told);
    expect(words).toContain('- src.js: line ends. On main today: it does the same');
    expect(mine()).toMatchObject({ approved: true, noted: true });
  });

  it('tells the writer in every round, and the reader, what failed on GitHub', async () => {
    await twice();
    let n = 0;
    const checks = async () => ({ ran: ['npm test'], failed: n++ ? undefined : 'npm run lint failed: a comma' });
    expect(await repair(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'opened' });
    const rounds = readFileSync(join(root, 'asked'), 'utf8').split('# A fault to fix in OpenRappter').slice(1);
    expect(rounds).toHaveLength(2);
    expect(rounds[1]).toContain('a comma');
    for (const text of [...rounds, readFileSync(join(home, 'build/checkout/.openrappter-build/review.md'), 'utf8')]) expect(text).toContain('AssertionError: it still waits');
  });

  it('asks again when GitHub refused to run a check once more', async () => {
    const gh = deps().gh;
    const refuses = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'rerun') throw new Error('timed out'); return gh(...args); } };
    expect((await followPulls(home, refuses))[0]).toContain('did not take the request');
    expect((await followPulls(home, refuses))[0]).toContain('did not take the request');
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows failed; asked for once more']);
    expect((await followPulls(home, deps()))[0]).toContain('to be repaired');
  });

  it('asks once more for a check that fails for the first time in a run that was run again', async () => {
    const boundary = (job: number) => ({ name: 'Boundary', conclusion: 'FAILURE', detailsUrl: `https://github.com/someone/rappter/actions/runs/5/job/${job}` });
    const windows = pr as { statusCheckRollup: object[] };
    pr = failing(head, { statusCheckRollup: [boundary(40)] }); // Windows waits for it, and was skipped.
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Boundary failed; asked for once more']);
    pr = windows;
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows failed; asked for once more']);
    expect(mine().broken).toBeUndefined();
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows failed twice; to be repaired']);
  });

  it('does not let one whose finding is gone stand in the way of the next', async () => {
    await twice();
    const s = buildState(home);
    delete s.attempts[f.id].fault;
    storeState(home, s);
    rmSync(join(home, 'findings'), { recursive: true });
    expect((await repair(home, deps(), { asked: true })).message).toContain('its finding is gone');
    expect(mine().broken).toBeUndefined();
    expect((await followPulls(home, deps()))[0]).toContain('a person decides');
  });

  it('tells a person when GitHub keeps refusing to run a check once more', async () => {
    let asked = 0;
    const gh = deps().gh;
    const refuses = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'rerun') { asked++; throw new Error('no scope'); } return gh(...args); } };
    let last = '';
    for (let i = 0; i < 6; i++) [last] = await followPulls(home, refuses);
    expect(last).toBe('#7 gateway: Windows failed; GitHub will not run it again; a person decides');
    expect(asked).toBe(3);
    expect(mine().broken).toBeUndefined();
  });

  it('leaves a pull request a person made a draft on hold', async () => {
    pr = failing(head, { isDraft: true });
    await followPulls(home, deps());
    expect(calls.filter(c => c[0] === 'run')).toEqual([]);
    // Held after its checks had failed twice, and before the repair began.
    pr = failing(head);
    await twice();
    expect(mine().broken).toBeDefined();
    pr = { ...pr, isDraft: true };
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    expect(tip()).toBe(head);
    // Held after the repair was pushed, before GitHub took its text.
    pr = failing(head);
    await muted();
    pr = { ...failing(tip(), { isDraft: true }), statusCheckRollup: [] };
    await followPulls(home, deps());
    expect(did('edit')).toHaveLength(1);
    expect(did('ready')).toEqual([]);
  });

  /** The reader had objected when it was opened, so the builder made it a draft. */
  const ownDraft = () => {
    const s = buildState(home);
    Object.assign(s.attempts[f.id], { outcome: 'draft', approved: false });
    storeState(home, s);
    pr = failing(head, { isDraft: true });
  };

  it('says later what it could not say at once, and is repaired all the same', async () => {
    ownDraft();
    await twice();
    const gh = deps().gh;
    const quiet = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'edit') throw new Error('timed out'); return gh(...args); } };
    expect(await repair(home, quiet, { asked: true })).toMatchObject({ status: 'opened' });
    expect(mine()).toMatchObject({ outcome: 'opened', head: tip(), unsaid: { title: 'Fix the stall', draft: true } });
    expect(did('ready')).toEqual([]);
    pr = { ...failing(tip(), { isDraft: true }), statusCheckRollup: [] };
    await followPulls(home, deps());
    expect(words).toContain('Repaired after Windows failed on GitHub');
    expect(did('ready')).toHaveLength(1);
    expect(mine().unsaid).toBeUndefined();
    expect(readdirSync(join(home, 'build')).filter(name => name.startsWith('words-'))).toEqual([]);
  });

  it.each([false, true])('repairs the code and keeps the words a person wrote before the repair (a repair earlier: %s)', async earlier => {
    if (earlier) { await muted(); pr = failing(tip(), { body: 'my own words' }); }
    pr = failing(tip(), { body: 'my own words' });
    await twice();
    if (earlier) writer(`fs.writeFileSync('src.js','fixed once more');${says()}`);
    const before = tip();
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(tip()).not.toBe(before);
    expect(did('edit')).toEqual([]);
  });

  it('waits with its words while GitHub still shows the commit before the repair', async () => {
    ownDraft();
    await muted();
    await followPulls(home, deps()); // `pr` still has the old commit.
    expect(mine().unsaid).toBeDefined();
    pr = { ...failing(tip(), { isDraft: true }), statusCheckRollup: [] };
    await followPulls(home, deps());
    expect([did('edit').length, did('ready').length]).toEqual([1, 1]);
  });

  it('finishes when only taking it out of draft failed, also after a second repair', async () => {
    ownDraft();
    await twice();
    const gh = deps().gh;
    const stuck = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'ready') throw new Error('timed out'); return gh(...args); } };
    expect(await repair(home, stuck, { asked: true })).toMatchObject({ status: 'opened' });
    pr = failing(tip(), { isDraft: true });
    const s = buildState(home);
    delete s.attempts[f.id].reran;
    storeState(home, s);
    await followPulls(home, stuck); await followPulls(home, stuck);
    expect(mine().broken).toBeDefined();
    writer(`fs.writeFileSync('src.js','fixed once more');${says()}`);
    expect(await repair(home, stuck, { asked: true })).toMatchObject({ status: 'opened' });
    expect(mine()).toMatchObject({ repairs: 2, unsaid: { draft: true } });
    pr = { ...failing(tip(), { isDraft: true }), statusCheckRollup: [] };
    await followPulls(home, deps());
    expect(did('ready')).toHaveLength(1);
    expect(mine().unsaid).toBeUndefined();
  });

  /** Repaired, but GitHub took no new text. */
  const muted = async () => {
    await twice();
    const gh = deps().gh;
    const quiet = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'edit') throw new Error('no scope'); return gh(...args); } };
    expect(await repair(home, quiet, { asked: true })).toMatchObject({ status: 'opened' });
    calls = [];
    return quiet;
  };

  it('is not merged under the old words when GitHub took the new ones late and main came in between', async () => {
    const quiet = await muted();
    configure({ mode: 'merge', mergePaths: ['src.js', 'src.test.ts'] });
    const s = buildState(home), own = tip(), withMain = 'c'.repeat(40), main = 'd'.repeat(40);
    s.attempts[f.id].based = 1; // Long ago, so main is to be taken in first.
    storeState(home, s);
    const green = (sha: string) => ({ ...failing(sha), statusCheckRollup: [{ name: 'CI', conclusion: 'SUCCESS' }], mergeStateStatus: 'CLEAN' });
    pr = green(own);
    const api = (from: Deps): Deps => ({ ...from, gh: async (...args) => {
      calls.push(args);
      if (args[1] === 'diff') return 'diff --git a/a b/a\n+fixed';
      if (args.includes('PUT')) { pr = green(withMain); return ''; }
      if (args[0] === 'api') return args[1].includes('/commits/') ? `web-flow ${own} ${main}` : args[1].endsWith(main) ? '0' : '1';
      if (args[1] === 'merge') { pr = { ...(pr as object), state: 'MERGED' }; return ''; }
      return from.gh(...args);
    } });
    expect((await followPulls(home, api(quiet)))[0]).toContain('did not take its new text');
    expect(calls.some(c => c.includes('PUT'))).toBe(false);
    words = '';
    for (let look = 0; look < 3; look++) await followPulls(home, api(deps()));
    expect(calls.some(c => c.includes('PUT'))).toBe(true);
    expect(words).toContain('Repaired after Windows failed on GitHub');
    const order = calls.map(c => c[1]).filter(verb => verb === 'edit' || verb === 'merge');
    expect(order.indexOf('edit')).toBeLessThan(order.indexOf('merge'));
    expect(mine()).toMatchObject({ outcome: 'merged' });
  });

  it('does not merge when the first look still showed the commit before the repair', async () => {
    const before = head;
    await muted();
    configure({ mode: 'merge', mergePaths: ['src.js', 'src.test.ts'] });
    const own = tip(), green = (sha: string) => ({ ...failing(sha), statusCheckRollup: [{ name: 'CI', conclusion: 'SUCCESS' }], mergeStateStatus: 'CLEAN' });
    pr = green(before);
    const from = deps().gh;
    let looks = 0;
    const late = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'view' && ++looks === 2) pr = green(own); return from(...args); } };
    expect((await followPulls(home, late))[0]).toContain('does not show it yet');
    expect(did('merge')).toEqual([]);
    expect(mine().unsaid).toBeDefined();
  });

  it('gives a title that is the same after GitHub trimmed it', async () => {
    writer(`fs.writeFileSync('src.js',fs.readFileSync('src.js','utf8')+' everywhere');fs.appendFileSync('src.test.ts','\\nmore');${says(",title:'" + 'x'.repeat(99) + " and more'")}`);
    await twice();
    await repair(home, deps(), { asked: true });
    const edit = did('edit').at(-1)!;
    expect(edit[edit.indexOf('--title') + 1]).toBe('x'.repeat(99));
  });

  it('still sees what became of it when GitHub never takes the text', async () => {
    const quiet = await muted();
    pr = { ...failing(tip()), statusCheckRollup: [] };
    expect((await followPulls(home, quiet))[0]).toContain('did not take its new text');
    expect(mine().unsaid).toBeDefined();
    pr = failing(tip(), { state: 'CLOSED' });
    await followPulls(home, quiet);
    expect(mine()).toMatchObject({ outcome: 'closed' });
    expect(openPulls(buildState(home))).toEqual([]);
  });

  it.each([['comments on it', { comments: [{}] }], ['reviews it', { reviews: [{ state: 'COMMENTED' }] }], ['pushes to it', { headRefOid: 'b'.repeat(40) }],
    ['writes its text anew', { body: 'my own words' }], ['gives it another title', { title: 'My own title' }]])('leaves the words alone once somebody %s', async (_, more) => {
    await muted();
    pr = { ...failing(tip(), { isDraft: true }), statusCheckRollup: [], ...more };
    await followPulls(home, deps());
    expect([...did('edit'), ...did('ready')]).toEqual([]);
    expect(mine().unsaid).toBeUndefined();
  });

  it('does not let a repair take out the test the pull request added', async () => {
    await twice();
    writer(`fs.appendFileSync('${join(root, 'asked')}',task);fs.writeFileSync('src.js','fixed otherwise');fs.writeFileSync('other.test.ts','a new one');fs.rmSync('src.test.ts',{force:true});${says()}`);
    const done = await repair(home, deps(), { asked: true });
    expect(done.message).toContain('Keep what the pull request checked');
    expect(tip()).toBe(head);
  });

  it('shows the reader what the repair changed, apart from the whole change', async () => {
    await twice();
    await repair(home, deps(), { asked: true });
    const text = readFileSync(join(home, 'build/checkout/.openrappter-build/review.md'), 'utf8');
    const own = text.slice(text.indexOf('What the repair changed'), text.indexOf('The whole change is at the end'));
    expect(own).toContain('+more');
    expect(own).toContain('everywhere');
  });

  it('does not write what it saw over a repair that finished meanwhile', async () => {
    await twice();
    const gh = deps().gh;
    let first = true;
    const slowly = { ...deps(), gh: async (...args: string[]) => {
      const seen = await gh(...args);
      if (args[1] === 'view' && first) { first = false; expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' }); }
      return seen;
    } };
    await followPulls(home, slowly);
    expect(mine().head).toBe(tip());
    expect(tip()).not.toBe(head);
  });

  it('does not call it a conflict when git could not even try', async () => {
    const alone = git(bare, 'commit-tree', `build/${f.id}^{tree}`, '-m', 'no history in common'); // git ends with 128 here, not with 1.
    git(bare, 'update-ref', `refs/heads/build/${f.id}`, alone);
    const s = buildState(home);
    s.attempts[f.id].head = alone;
    storeState(home, s);
    pr = failing(alone);
    await twice();
    const done = await repair(home, deps(), { asked: true });
    expect(done.message).toContain('could not finish the repair');
    expect(done.message).not.toContain('conflict');
    expect(mine().repairs).toBe(1);
  });

  describe('a draft of its own', () => {
    const drafted = async (objects = true) => {
      storeState(home, { ...buildState(home), attempts: {} });
      git(bare, 'update-ref', '-d', `refs/heads/build/${f.id}`);
      writer(fixes + says());
      reader(objects ? `console.log('{"ok":false,"problems":["src.js: fails with two at once"]}')` : approves);
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: objects ? 'draft' : 'opened' });
      pr = { ...failing(tip()), isDraft: objects, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'CI', conclusion: 'SUCCESS' }] };
      calls = [];
      writer(`fs.writeFileSync('src.js',task.includes('src.js: fails with two at once')?'fixed for two':'fixed');` + says());
    };

    it('is taken up again by itself, with what its reader held against it, and offered when that is put right', async () => {
      await drafted();
      const before = tip();
      configure({ mode: 'merge' });
      expect(await followPulls(home, deps())).toEqual(['#7 gateway: the second reader still has objections']);
      reader(approves);
      expect(await repair(home, deps())).toMatchObject({ status: 'opened', message: 'Repaired #7 in someone/rappter.' });
      expect(git(bare, 'show', `${tip()}:src.js`)).toBe('fixed for two');
      expect(git(bare, 'rev-parse', `${tip()}^1`)).toBe(before);
      expect(words).toContain('It was a draft first');
      expect(words).not.toContain('still objects');
      expect(did('ready')).toHaveLength(1);
      expect(mine()).toMatchObject({ outcome: 'opened', approved: true, mended: 'its own reader objected first', repairs: 1 });
      expect(misses(home).filter(m => m.pr === 7)).toEqual([]); // It let nothing through.
      expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
    });

    it('stays a draft, untouched, while the reader objects, and is left to others after two tries', async () => {
      await drafted();
      const before = tip();
      for (const tries of [1, 2]) {
        expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'gave-up' });
        expect(mine().repairs).toBe(tries);
      }
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
      expect(tip()).toBe(before);
      expect(did('ready')).toEqual([]);
    });

    it.each([
      ['somebody wrote on it', { comments: [{ id: 'c' }] }], ['somebody made it ready', { isDraft: false }],
      ['somebody pushed to it', { headRefOid: 'f'.repeat(40) }], ['somebody closed it', { state: 'CLOSED' }],
    ])('is left alone when %s', async (_name, more) => {
      await drafted();
      const before = tip();
      pr = { ...pr, ...more };
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: '#7 is in other hands now; it is left alone.' });
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: 'No pull request to repair.' });
      expect(tip()).toBe(before);
    });

    it.each([
      ['a check failed twice', async () => { pr = { ...failing(tip()), isDraft: true }; await twice(); }],
      ['it conflicts with main', async () => { main('src.js', 'main says otherwise'); pr = { ...failing(tip()), isDraft: true, mergeStateStatus: 'DIRTY', statusCheckRollup: [] }; await followPulls(home, deps()); }],
    ])('does not forget what was held against it when %s as well', async (_name, happens) => {
      await drafted();
      await happens();
      expect(mine().broken).toEqual({ head: tip() });
      reader(`fs.writeFileSync('${join(root, 'told')}',task);${approves}`);
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
      expect(git(bare, 'show', `${tip()}:src.js`)).toBe('fixed for two'); // The writer was told,
      expect(readFileSync(join(root, 'told'), 'utf8')).toContain('src.js: fails with two at once'); // and so was the reader.
      expect(mine().mended).toBe('its own reader objected first');
    });

    it('does not forget what was held against it when somebody else read it as well', async () => {
      await drafted();
      pr = { ...failing(tip()), isDraft: true, statusCheckRollup: [] };
      reader(`fs.writeFileSync('${join(root, 'told')}',task);${approves}`);
      await repair(home, deps(), { asked: true, id: '7', read: 'src.js: it is slow' });
      expect(readFileSync(join(root, 'told'), 'utf8')).toMatch(/it is slow[^]*src\.js: fails with two at once/);
    });

    it('is left alone when somebody only wrote into its text', async () => {
      await drafted();
      const before = tip();
      pr = { ...pr, body: `HOLD: I am working on this\n${words}` };
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: '#7 is in other hands now; it is left alone.' });
      expect(tip()).toBe(before);
    });

    it.each([['said nothing at all', `console.log('Hm.')`], ['did not say why', `console.log('{"ok":false,"problems":[]}')`]])('is not given to a writer when its reader %s: there is nothing to put right', async (_name, answer) => {
      await drafted();
      storeState(home, { ...buildState(home), attempts: {} });
      git(bare, 'update-ref', '-d', `refs/heads/build/${f.id}`);
      writer(fixes + says()); reader(answer);
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
      expect(mine().objected).toBeUndefined();
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    });

    it('does not use up its tries while there is no network, but does not ask for ever', async () => {
      await drafted();
      const off = { ...deps(), gh: async () => { throw new Error('offline'); } };
      for (const repairs of [0, 0, 1, 2]) {
        expect(await repair(home, off, { asked: true })).toMatchObject({ status: 'gave-up' });
        expect(mine().repairs).toBe(repairs);
      }
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    });

    it('comes after one that only lacks a check', () => {
      const a = { at: 1, tries: 1, subject: 's', why: '', files: [], based: 0, head: 'a', pr: 1 };
      const s = { ...buildState(home), attempts: { old: { ...a, outcome: 'draft' as const, approved: false, objected: { head: 'a', problems: ['x'] } }, near: { ...a, pr: 2, outcome: 'opened' as const, approved: true, broken: { head: 'a' } } } };
      expect(toRepair(s)?.[0]).toBe('near');
      // A step of growth comes last, also when an older build dropped what says that it is one.
      const id = findingId('growth', 'It greets');
      const step = { ...a, subject: 'It greets', outcome: 'opened' as const, approved: true, broken: { head: 'a' } };
      expect(toRepair({ ...s, attempts: { [id]: step, old: s.attempts.old } })?.[0]).toBe('old');
      expect(toRepair({ ...s, attempts: { [id]: step } })?.[0]).toBe(id);
      expect(mayStart({ ...buildSettings(home), mode: 'pr', maxOpen: 1 }, { ...s, attempts: { [id]: step } })).toBeUndefined();
    });

    it('has its own count of tries, apart from that of an objection on GitHub', () => {
      const s = buildState(home), one = { ...s.attempts[f.id], pr: 7, head };
      const heard = { ...one, outcome: 'opened' as const, objected: undefined, broken: { head, read: 'Not yet' } };
      const draft = { ...one, outcome: 'draft' as const, approved: false, broken: undefined, objected: { head, problems: ['It waits for ever'] } };
      const picks = (a: object) => toRepair({ ...s, attempts: { one: { ...one, ...a } } })?.[0];
      expect([picks({ ...heard, repairs: 2 }), picks({ ...heard, reads: 3 })]).toEqual(['one', undefined]);
      expect([picks({ ...draft, reads: 3 }), picks({ ...draft, repairs: 2 })]).toEqual(['one', undefined]);
    });

    it('is not one that its reader had nothing against', async () => {
      await drafted(false);
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    });
  });

  describe('when a reader holds something against it on GitHub', () => {
    let said: { id: string; body: string; author: { login: string } }[];
    const say = (body: string, login = 'Reader-One') => { said.push({ id: `c${said.length}`, body, author: { login } }); };
    const listen = (readers: string[] = ['reader-one'], more = {}) => configure({ mode: 'pr', repo: 'someone/rappter', readers, ...more });
    const follow = async () => { pr = { ...failing(tip()), statusCheckRollup: [], comments: said }; return (await followPulls(home, deps())).join(); };
    beforeEach(() => { said = []; writer(`fs.appendFileSync('${join(root, 'asked')}',task);fs.appendFileSync('src.js',' more');fs.appendFileSync('src.test.ts','\\nmore');` + says()); });

    it('repairs it by itself, once, and notes that it let the fault through', async () => {
      listen();
      const was = tip();
      say(`**Not yet.** Read at ${was}. It fails with two at once.`);
      expect(await follow()).toContain('to be repaired');
      expect(await repair(home, deps())).toMatchObject({ status: 'opened' });
      expect(readFileSync(join(root, 'asked'), 'utf8')).toContain('It fails with two at once.');
      expect(tip()).not.toBe(was);
      expect(findings(home).map(item => item.subject)).toContain('the builder let a fault through in #7');
      expect(misses(home).at(-1)).toMatchObject({ pr: 7, head: was });
      // The same words are about the commit before, and it does not merge what somebody wrote on.
      expect(await follow()).not.toContain('to be repaired');
      expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
      expect(calls.some(args => args[1] === 'merge')).toBe(false);
    });

    it.each([
      ['nobody is named', [], 'reader-one', (at: string) => `Not yet. ${at}`], ['it is somebody else', ['reader-one'], 'reader-one2', (at: string) => `Not yet. ${at}`],
      ['it names no commit', ['reader-one'], 'reader-one', () => 'Not yet.'], ['it names another commit', ['reader-one'], 'reader-one', () => `Not yet. ${'a'.repeat(40)}`],
      ['it holds nothing against it', ['reader-one'], 'reader-one', (at: string) => `**No objection.** It said "Not yet" before. ${at}`],
    ] as const)('leaves it alone when %s', async (_, readers, login, body) => {
      listen([...readers]);
      const was = tip();
      say(body(was), login);
      expect(await follow()).not.toContain('to be repaired');
      expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
      expect(tip()).toBe(was);
    });

    describe('leaves it alone when, after the objection,', () => {
      const ways: [string, () => void][] = [
        ['the reader takes it back', () => say(`No objection at ${tip()}, I was wrong`)],
        ['somebody else takes it over', () => say('I take this one over, please leave it', 'Somebody')],
        ['somebody reviews it', () => { more = { reviews: [{ state: 'COMMENTED' }] }; }],
        ['a person makes it a draft', () => { more = { isDraft: true }; }],
        ['the owner names nobody any more', () => listen([])],
      ];
      let more: object;
      beforeEach(() => { more = {}; listen(); say(`Not yet, at ${tip()}`); });
      const now = () => { pr = { ...failing(tip()), statusCheckRollup: [], comments: said, ...more }; };
      it.each(ways)('%s, before it looks', async (_, then) => {
        const was = tip();
        then(); now();
        await followPulls(home, deps());
        expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
        expect(tip()).toBe(was);
      });
      it.each(ways)('%s, between the look and the repair', async (_, then) => {
        const was = tip();
        now();
        expect((await followPulls(home, deps())).join()).toContain('to be repaired');
        then(); now();
        expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
        expect(tip()).toBe(was);
        expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
      });
      it.each(ways)('%s, while the repair runs', async (_, then) => {
        const was = tip();
        now();
        await followPulls(home, deps());
        let looks = 0;
        const later = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'view' && args[0] === 'pr' && ++looks === 2) { then(); now(); } return deps().gh(...args); } };
        expect((await repair(home, later)).message).toContain('left alone');
        expect(looks).toBe(2);
        expect(tip()).toBe(was);
      });
    });

    it('begins again with all of it when more is held against it while the repair runs', async () => {
      listen(['reader-one'], { perDay: 24 });
      const was = tip();
      say(`Not yet, at ${was}: the first thing`);
      await follow();
      let looks = 0;
      const later = { ...deps(), gh: async (...args: string[]) => { if (args[1] === 'view' && args[0] === 'pr' && ++looks === 2) { say(`Not yet, at ${was}: the second thing`); pr = { ...pr, comments: said }; } return deps().gh(...args); } };
      expect((await repair(home, later)).message).toContain('more was held against it meanwhile');
      expect(tip()).toBe(was);
      rmSync(join(root, 'asked'));
      expect(await repair(home, deps())).toMatchObject({ status: 'opened' });
      const task = readFileSync(join(root, 'asked'), 'utf8');
      for (const thing of ['the first thing', 'the second thing']) expect(task).toContain(thing);
    });

    it('gives the writer all that is held against it, and tries again when only the looking failed', async () => {
      listen();
      say(`Not yet, at ${tip()}: the first thing`);
      say(`Fix first, at ${tip()}: the second thing`);
      await follow();
      const looks = deps();
      await repair(home, { ...looks, gh: async () => { throw new Error('no network'); } });
      expect(mine().reads ?? 0).toBe(0);
      expect(await repair(home, looks)).toMatchObject({ status: 'opened' });
      const task = readFileSync(join(root, 'asked'), 'utf8');
      for (const thing of ['the first thing', 'the second thing']) expect(task).toContain(thing);
    });

    it('notes no miss about a change that came from a miss', async () => {
      listen();
      const s = buildState(home);
      s.attempts[f.id].fault = { ...f, from: ['here'], subject: 'the builder let a fault through in #3' };
      storeState(home, s);
      say(`Not yet, at ${tip()}`);
      await follow();
      expect(await repair(home, deps())).toMatchObject({ status: 'opened' });
      expect(findings(home).filter(item => item.subject.startsWith('the builder let'))).toEqual([]);
    });

    it('stops after three, and keeps to what it may do in a day', async () => {
      listen(['reader-one'], { perDay: 24 });
      for (let time = 0; time < 3; time++) {
        say(`Fix first, at ${tip().slice(0, 8)}: number ${time}`);
        await follow();
        expect(await repair(home, deps())).toMatchObject({ status: 'opened' });
      }
      const was = tip();
      say(`Fix first, at ${was.slice(0, 8)}: once more`);
      expect(await follow()).toContain('a person decides');
      expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
      expect(tip()).toBe(was);
    });

    it('does not begin again for ever with one it cannot settle', async () => {
      listen(['reader-one'], { perDay: 24 });
      say(`Not yet, at ${tip()}`);
      await follow();
      writer(`console.log(JSON.stringify({fixed:false,reason:'it is right as it is'}))`);
      expect((await repair(home, deps())).message).toContain('it is right as it is');
      await follow();
      expect(await repair(home, deps())).toMatchObject({ status: 'nothing' });
    });

    it('leaves it alone when the builder is off or has done its share for the day', async () => {
      for (const more of [{ mode: 'off' }, { perDay: 1 }]) {
        listen(['reader-one'], more);
        const s = buildState(home); s.runs = [Date.now()]; storeState(home, s);
        said = []; say(`Not yet, at ${tip()}, ${JSON.stringify(more)}`);
        await follow();
        expect((await repair(home, deps())).status).toMatch(/refused|nothing/);
      }
    });
  });

  it('repairs what an outside read found, though every check passed and somebody wrote on it', async () => {
    const before = tip();
    pr = { ...pr, comments: [{ id: 'c' }] };
    writer(`fs.writeFileSync('seen.txt',task);fs.unlinkSync('seen.txt');fs.writeFileSync('src.js',task.includes('two at once')?'fixed for two':'fixed');` + says());
    expect(await repair(home, deps(), { id: '7', asked: true })).toMatchObject({ status: 'nothing' }); // No check failed.
    expect(await repair(home, deps(), { id: '7', asked: true, read: 'It fails with two at once.' })).toMatchObject({ status: 'opened' });
    expect(mine().mended).toBe('repaired after an outside read');
    expect(git(bare, 'show', `${tip()}:src.js`)).toBe('fixed for two');
    expect(git(bare, 'rev-parse', `${tip()}^1`)).toBe(before);
    expect(words).toContain('Repaired after an outside read found faults');
    expect(mine().repairs ?? 0).toBe(0);
    // Kept as it was thought good, to be tried again later.
    expect(misses(home).at(-1)).toMatchObject({ pr: 7, head: before, found: 'It fails with two at once.' });
    // And what let it through is the next thing to mend.
    const miss = findings(home).find(item => item.subject === 'the builder let a fault through in #7')!;
    expect(miss.detail).toContain('It fails with two at once.');
    expect(miss.detail).toMatch(/say so\.$/);
    expect(needsPerson(['typescript/src/builder/index.ts'])).toHaveLength(1); // It may mend itself, not let itself in.
    pr = { ...pr, headRefOid: 'f'.repeat(40) };
    expect(await repair(home, deps(), { id: '7', asked: true, read: 'More.' })).toMatchObject({ status: 'nothing' });
  });

  it('takes a number for the pull request with that number, not for a finding whose id begins with it', async () => {
    const s = buildState(home);
    const id = `7${'a'.repeat(11)}`;
    s.attempts = { [id]: { ...s.attempts[f.id], pr: 99, head: 'e'.repeat(40) }, ...s.attempts };
    storeState(home, s);
    expect(await repair(home, deps(), { id: '7', asked: true, read: 'It fails with two at once.' })).toMatchObject({ status: 'opened', message: expect.stringContaining('#7') });
    for (const id of ['zz', '8', '#7777']) expect(await repair(home, deps(), { id, asked: true, read: 'x' })).toMatchObject({ status: 'nothing' });
  });

  it('stops after two repairs, and says a person decides', async () => {
    for (const n of [1, 2]) {
      await twice();
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
      expect(mine().repairs).toBe(n);
      pr = failing(tip());
    }
    expect((await twice())[0]).toContain('still fails; a person decides');
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
  });

  it.each([
    ['the reader objects', () => reader(`console.log('{"ok":false,"problems":["src.js: hides it"]}')`), 'objects to the repair'],
    ['the writer finds nothing to change', () => writer(`console.log('{"fixed":false,"reason":"main is broken"}')`), 'main is broken'],
    ['the writer only says so', () => writer(says()), 'no file changed'],
    ['the checks fail here', () => { checked = 'npm test failed: boom'; }, 'boom'],
    ['git\'s marks are left in', () => { main('src.js', 'something else'); writer(`fs.writeFileSync('new.js','x');fs.appendFileSync('src.test.ts','\\nmore');` + says()); }, 'conflict marks are still in src.js'],
    ['the log cannot be had', () => { log = undefined as never; }, 'could not finish'],
  ])('pushes nothing when %s, and keeps the pull request', async (_name, arrange, why) => {
    await twice(); arrange();
    const done = await repair(home, deps(), { asked: true });
    expect(done.status).toBe('gave-up');
    expect(done.message).toContain(why);
    expect(tip()).toBe(head);
    expect(did('edit')).toEqual([]);
    expect(mine()).toMatchObject({ outcome: 'opened', pr: 7, head, approved: true });
    expect(mine().waiting).toContain(why);
  });

  it('settles a conflict with main by itself: GitHub runs no checks then, so nothing would ever fail', async () => {
    main('src.js', 'main says otherwise');
    pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: it conflicts with main; to be repaired']);
    writer(`fs.appendFileSync('${join(root, 'asked')}',task+fs.readFileSync('src.js','utf8'));fs.writeFileSync('src.js','main says otherwise, and fixed');${says()}`);
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    const asked = readFileSync(join(root, 'asked'), 'utf8');
    expect(asked).toContain('both sides changed: src.js');
    expect(asked).toMatch(/<<<<<<< [\s\S]*main says otherwise[\s\S]*=======[\s\S]*fixed[\s\S]*>>>>>>> /);
    expect(git(bare, 'show', `${tip()}:src.js`)).toBe('main says otherwise, and fixed');
    expect(git(bare, 'merge-base', 'main', tip())).toBe(git(bare, 'rev-parse', 'main')); // Main is in it now.
    expect(words).toContain('Settled with main');
    expect(mine()).toMatchObject({ repairs: 1, head: tip() });
  });

  describe('when main has just moved, and GitHub does not know yet whether it fits', () => {
    const unknown = (times: number, from = 1) => {
      let looks = 0;
      const waited: number[] = [];
      return { waited, deps: { ...deps(), wait: async (ms: number) => { waited.push(ms); }, gh: async (...args: string[]) => {
        const said = await deps().gh(...args);
        return args[0] === 'pr' && args[1] === 'view' && ++looks >= from && looks < from + times ? JSON.stringify({ ...JSON.parse(said), mergeStateStatus: 'UNKNOWN' }) : said;
      } } };
    };
    beforeEach(() => { main('src.js', 'main says otherwise'); pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] }); });

    it('asks again, and sees the conflict', async () => {
      const late = unknown(2);
      expect(await followPulls(home, late.deps)).toEqual(['#7 gateway: it conflicts with main; to be repaired']);
      expect(late.waited).toEqual([5000, 5000]);
    });

    it('stops asking after a while, and merges nothing', async () => {
      pr = { ...failing(head), mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'CI', conclusion: 'SUCCESS' }] };
      configure({ mode: 'merge', mergePaths: ['src.js', 'src.test.ts'] });
      const never = unknown(Infinity);
      expect((await followPulls(home, never.deps))[0]).toContain('GitHub says it cannot merge yet (unknown)');
      expect(never.waited).toHaveLength(3);
      expect(pr).toMatchObject({ state: 'OPEN' });
    });

    it.each([['answers late', 2, 2], ['never answers', Infinity, 3]])('keeps a finished repair when GitHub %s', async (_, times, waits) => {
      await followPulls(home, deps());
      writer(`fs.writeFileSync('src.js','main says otherwise, and fixed');${says()}`);
      const late = unknown(times, 2); // The first look is the one it starts with.
      expect(await repair(home, late.deps, { asked: true })).toMatchObject({ status: 'opened' });
      expect(late.waited.length).toBeGreaterThanOrEqual(waits);
      expect(git(bare, 'show', `${tip()}:src.js`)).toBe('main says otherwise, and fixed');
    });

    it.each([['by hand', true, () => { process.emit('SIGINT'); }], ['by switching the builder off', false, () => configure({ mode: 'off' })]])('pushes nothing when it is stopped %s while it waits', async (_, asked, stop) => {
      configure({ mode: 'pr' });
      await followPulls(home, deps());
      writer(`fs.writeFileSync('src.js','main says otherwise, and fixed');${says()}`);
      const late = unknown(1, 2);
      expect(await repair(home, { ...late.deps, wait: async () => stop() }, { asked })).toMatchObject({ status: 'gave-up', message: expect.stringMatching(/stopped by hand/i) });
      expect(tip()).toBe(head);
    });

    it('does not say there is nothing to repair when GitHub gives no answer, lets the next one have its turn, and finds it again', async () => {
      await followPulls(home, deps());
      expect(await repair(home, unknown(Infinity).deps, { asked: true })).toMatchObject({ status: 'nothing', message: expect.stringContaining('GitHub has not said yet') });
      expect(mine().broken).toBeUndefined();
      expect(mine().repairs ?? 0).toBe(0);
      await followPulls(home, deps());
      expect(mine().broken).toEqual({ head });
      pr = { ...pr, comments: [{}] }; // Somebody has it now, whatever GitHub says about main.
      expect(await repair(home, unknown(Infinity).deps, { asked: true })).toMatchObject({ status: 'nothing', message: expect.stringContaining('no failed check') });
    });

    it('is stopped, not done, when it is stopped by hand while it waits at the start', async () => {
      await followPulls(home, deps());
      expect(await repair(home, { ...unknown(Infinity).deps, wait: async () => process.emit('SIGINT') }, { asked: true })).toMatchObject({ status: 'gave-up', message: expect.stringMatching(/stopped by hand/i) });
      expect(mine().repairs ?? 0).toBe(0);
      expect(mine().broken).toEqual({ head });
    });

    it.each([['somebody wrote on it', { comments: [{}] }], ['somebody closed it', { state: 'CLOSED' }]])('still leaves it alone when %s meanwhile', async (_, more) => {
      await followPulls(home, deps());
      writer(`fs.writeFileSync('src.js','main says otherwise, and fixed');${says()}`);
      let looks = 0;
      const late = { ...deps(), gh: async (...args: string[]) => {
        const said = await deps().gh(...args);
        return args[0] === 'pr' && args[1] === 'view' && ++looks > 1 ? JSON.stringify({ ...JSON.parse(said), mergeStateStatus: 'UNKNOWN', ...more }) : said;
      } };
      expect(await repair(home, late, { asked: true })).toMatchObject({ status: 'gave-up', message: expect.stringContaining('changed hands') });
      expect(tip()).toBe(head);
    });
  });

  it('settles one in code that does not compile while git\'s marks are in it, though installing compiles it', async () => {
    const seed = join(root, 'seed');
    mkdirSync(join(seed, 'typescript'));
    const compiles = `node -e "if(/<{7}/.test(require('fs').readFileSync('../src.js','utf8')))process.exit(2)"`;
    writeFileSync(join(seed, 'typescript/package.json'), JSON.stringify({ name: 'x', version: '1.0.0', scripts: { prepare: compiles } }));
    writeFileSync(join(seed, 'typescript/package-lock.json'), JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'x', version: '1.0.0' } } }));
    main('typescript/.gitignore', 'node_modules/\n');
    main('src.js', 'main says otherwise');
    pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
    await followPulls(home, deps());
    writer(`fs.writeFileSync('src.js','main says otherwise, and fixed');` + says());
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(git(bare, 'show', `${tip()}:src.js`)).toBe('main says otherwise, and fixed');
  });
  describe('while it settles a conflict', () => {
    const lines = (word: string, n: number) => Array.from({ length: n }, (_, i) => `expect(${word}${i}).toBe(${i});`).join('\n');
    /** The pull request and main both change `file`; the writer leaves `result` there. */
    const both = async (file: string, ours: string, theirs: string | undefined, result: string | undefined) => {
      writer(`fs.writeFileSync('${file}',${JSON.stringify(ours)});fs.appendFileSync('src.test.ts','\\nmore');` + says());
      expect(await repair(home, deps(), { id: '7', asked: true, read: 'More.' })).toMatchObject({ status: 'opened' });
      const seed = join(root, 'seed');
      if (theirs === undefined) { rmSync(join(seed, file)); git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'gone'); git(seed, 'push', '-q', bare, 'main'); } else main(file, theirs);
      const was = tip();
      pr = failing(was, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
      await followPulls(home, deps());
      writer(`fs.appendFileSync('${join(root, 'asked')}',task);${result === undefined ? `fs.rmSync('${file}',{force:true});fs.appendFileSync('src.js',' and moved');` : `fs.writeFileSync('${file}',${JSON.stringify(result)});`}` + says());
      const done = await repair(home, deps(), { asked: true });
      return { done, kept: tip() === was };
    };
    const old = 'line\n'.repeat(30);

    it('keeps every test that main has, however many of its own it adds', async () => {
      const mine_ = old + lines('mine', 40), theirs = old + lines('theirs', 30);
      const { done, kept } = await both('long.test.ts', mine_, theirs, mine_);
      expect(done.message).toContain('Lines of a test that main has are gone from long.test.ts');
      expect(kept).toBe(true);
    });

    it('does not count that against the change', async () => {
      main('src.js', 'theirs');
      pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
      await followPulls(home, deps());
      writer(`fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('src.test.ts','\\nmore');` + says());
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
      expect(mine().mended).toBeUndefined();
      pr = { ...failing(tip()), state: 'MERGED', mergedAt: '2026-12-22T10:00:00Z' };
      await followPulls(home, deps());
      expect(record(buildState(home))).toMatchObject({ row: 1, all: 1 });
    });

    it('may write one line from both, and shows the reader what is not there as it was', async () => {
      reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
      main('long.test.ts', `import { a } from 'x';\n${old}`);
      const { done } = await both('long.test.ts', `import { a, mine } from 'x';\n${old}`, `import { a, theirs } from 'x';\n${old}`, `import { a, mine, theirs } from 'x';\n${old}`);
      expect(done.status).toBe('opened');
      expect(readFileSync(join(root, 'read'), 'utf8')).toContain("long.test.ts: import { a, theirs } from 'x';");
    });

    it.each([1, 3])('keeps a test that main added, also when it has only %i line(s)', async n => {
      main('long.test.ts', `import { a } from 'x';\n${old}`);
      const mine_ = `import { a, mine } from 'x';\n${old}${lines('mine', 3)}`;
      const { done, kept } = await both('long.test.ts', mine_, `import { a } from 'x';\n${old}${lines('theirs', n)}`, mine_);
      expect(done.message).toContain('Lines of a test that main has are gone from long.test.ts');
      expect(kept).toBe(true);
    });

    it('does not take main\'s change of a line for settled when it is just left out', async () => {
      main('long.test.ts', `import { a } from 'x';\nexpect(a(1, 2)).toBe(3);\n${old}`);
      const { done, kept } = await both('long.test.ts', `import { a } from 'x';\n${old}expect(mine).toBe(1);`, `import { a } from 'x';\nexpect(a(1, 2)).toBe(4);\n${old}`, `import { a } from 'x';\n${old}expect(mine).toBe(1);`);
      expect(done.message).toContain('are gone from long.test.ts');
      expect(kept).toBe(true);
    });

    describe('keeps a test of main\'s that the writer', () => {
      const added = lines('theirs', 20), swap = (change: (line: string) => string) => added.split('\n').map(change).join('\n');
      const ways: [string, (line: string) => string][] = [
        ['comments out', line => `// ${line}`],
        ['makes empty', () => 'expect(true).toBe(true);'],
        ['expects nothing of', line => line.replace(/toBe\(.*\)/, 'toBe(undefined)')],
        ['never reaches line by line', line => `if (false) ${line}`],
        ['turns round line by line', line => line.replace('.toBe(', '.not.toBe(')],
      ];
      /** The pull request is settled with main; `result` is what the writer leaves in main's other test, which nobody disputes. */
      const elsewhere = async (result: string, read: boolean, says_ = read ? 'are gone from other.test.ts' : 'Leave it as git joined it', conflict = !read) => {
        main('other.test.ts', added);
        writer(`fs.writeFileSync('src.js','mine');fs.appendFileSync('src.test.ts','\\nmore');` + says());
        expect(await repair(home, deps(), { id: '7', asked: true, read: 'More.' })).toMatchObject({ status: 'opened' });
        if (conflict) main('src.js', 'theirs');
        const was = tip();
        pr = failing(was, conflict ? { mergeStateStatus: 'DIRTY', statusCheckRollup: [] } : {});
        await followPulls(home, deps());
        writer(`fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('src.test.ts','\\nyet more');fs.writeFileSync('other.test.ts',${JSON.stringify(result)});` + says());
        const { message } = await repair(home, deps(), read ? { id: '7', asked: true, read: 'More still.' } : { asked: true });
        expect(message).toContain(says_);
        expect(tip()).toBe(was);
      };
      it.each(ways)('%s, where there is no conflict', async (_, change) => { await elsewhere(swap(change), false); });
      it.each(ways)('%s, after an outside read', async (_, change) => { await elsewhere(swap(change), true); });
      it.each(ways)('%s, after an outside read beside a conflict', async (_, change) => { await elsewhere(swap(change), true, undefined, true); });
      it('puts into a block that is skipped, after an outside read beside a conflict', async () => {
        await elsewhere(`describe.skip('x', () => {\n${added}\n});`, true, 'keeps tests from running', true);
      });
      it.each([['an outside read', true], ['its own reader', false]])('leaves alone beside a new one that %s asked for, also while a conflict is settled', async (_, outside) => {
        main('other.test.ts', added);
        main('src.js', 'theirs');
        if (!outside) { const s = buildState(home); Object.assign(s.attempts[f.id], { outcome: 'draft', approved: false, objected: { head, problems: ['src.js: no test for two'] } }); storeState(home, s); }
        pr = failing(head, { isDraft: !outside, mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
        await followPulls(home, deps());
        reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
        writer(`fs.writeFileSync('${join(root, 'told')}',task);fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('other.test.ts','\\nexpect(two).toBe(2);');` + says());
        expect(await repair(home, deps(), { id: '7', asked: true, ...(outside ? { read: 'src.js: no test for two' } : {}) })).toMatchObject({ status: 'opened' });
        expect(git(bare, 'show', `${tip()}:other.test.ts`)).toBe(`${added}\nexpect(two).toBe(2);`);
        expect(readFileSync(join(root, 'read'), 'utf8')).toContain('other.test.ts:21: expect(two).toBe(2);');
        expect(readFileSync(join(root, 'told'), 'utf8')).toMatch(/no test for two[^]*may be added beside main/);
      });
      it('has moved a line in: the reader is shown it, also when the file had it already', async () => {
        main('other.test.ts', `${added}\nreturn;\n`);
        main('src.js', 'theirs');
        pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
        await followPulls(home, deps());
        reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
        writer(`fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('src.test.ts','\\nmore');fs.writeFileSync('other.test.ts',${JSON.stringify(`return;\n${added}\n`)});` + says());
        await repair(home, deps(), { id: '7', asked: true, read: 'src.js: no test for two' });
        expect(readFileSync(join(root, 'read'), 'utf8')).toContain('other.test.ts:1: return;');
      });
      it.each([['beside a conflict', true], ['without one', false]])('has lost the end of a comment before, %s: the reader is told', async (_, conflict) => {
        main('other.test.ts', `/* about\n*/\n${added}\n/* the end */\n`);
        if (conflict) main('src.js', 'theirs');
        pr = failing(head, conflict ? { mergeStateStatus: 'DIRTY', statusCheckRollup: [] } : {});
        await followPulls(home, deps());
        reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
        writer(`fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('src.test.ts','\\nmore');fs.writeFileSync('other.test.ts',${JSON.stringify(`/* about\n${added}\n/* the end */\nexpect(two).toBe(2);\n`)});` + says());
        await repair(home, deps(), { id: '7', asked: true, read: 'src.js: no test for two' });
        expect(readFileSync(join(root, 'read'), 'utf8')).toContain('other.test.ts: */');
      });
      it('changes in one line, when only its own reader objected, which no conflict calls for', async () => {
        main('other.test.ts', added);
        main('src.js', 'theirs');
        const s = buildState(home);
        Object.assign(s.attempts[f.id], { outcome: 'draft', approved: false, objected: { head, problems: ['src.js: no test for two'] } });
        storeState(home, s);
        pr = failing(head, { isDraft: true, mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
        await followPulls(home, deps());
        writer(`fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('src.test.ts','\\nmore');fs.writeFileSync('other.test.ts',${JSON.stringify(added.replace('toBe(3)', 'toBe(4)'))});` + says());
        expect((await repair(home, deps(), { id: '7', asked: true })).message).toContain('are gone from other.test.ts');
        expect(tip()).toBe(head);
      });
      it('leaves alone beside a new one that its reader asks for only while a conflict is settled', async () => {
        main('other.test.ts', added);
        main('src.js', 'theirs');
        pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
        await followPulls(home, deps());
        reader(`console.log(fs.readFileSync('other.test.ts','utf8').includes('two')?'{"ok":true,"problems":[]}':'{"ok":false,"problems":["src.js: no test for two"]}');`);
        writer(`fs.writeFileSync('src.js','mine and theirs');fs.appendFileSync('src.test.ts','\\nmore');if(task.includes('no test for two'))fs.appendFileSync('other.test.ts','\\nexpect(two).toBe(2);');` + says());
        expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
        expect(git(bare, 'show', `${tip()}:other.test.ts`)).toBe(`${added}\nexpect(two).toBe(2);`);
      });
      it('has skipped', async () => { await elsewhere(`describe.skip('x', () => {\n${added}\n});`, false); });
      it.each([
        ['puts between marks of a comment', `/*\n${added}\n*/`], ['puts where it is never reached', `if (false) {\n${added}\n}`],
        ['returns before', `return;\n${added}`], ['turns round', swap(line => line.replace('.toBe(', '.not.toBe('))], ['adds one line to', `${added}\nexpect(mine).toBe(1);`],
      ])('%s, where there is no conflict', async (_, result) => { await elsewhere(result, false); });

      it.each([['/*', '*/'], ['return;', ''], ['if (false) {', '}']])('silences with a line that the file has already (%s): the reader is shown it all the same', async (before, after) => {
        const has = `import { a } from 'x';\n${old}${before}\n${after}\n`;
        main('long.test.ts', has);
        reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
        const theirs = lines('theirs', 3);
        await both('long.test.ts', has.replace('{ a }', '{ a, mine }'), `${has.replace('{ a }', '{ a, theirs }')}${theirs}`, `${has.replace('{ a }', '{ a, mine, theirs }')}${before}\n${theirs}\n${after}`);
        const shown = readFileSync(join(root, 'read'), 'utf8');
        for (const at of [32, 34]) expect(shown).toContain(`long.test.ts:${at}: ${before}`);
      });

      it('is found among the brackets of a long file', async () => {
        const many = Array.from({ length: 100 }, (_, i) => `it('does ${i}', () => {\n  expect(${i}).toBe(${i});\n});`).join('\n');
        const own = (word: string) => `\nit('${word}', () => {\n  expect(${word}).toBe(1);\n});`;
        main('long.test.ts', many);
        const seen = async (result: string) => {
          reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
          return both('long.test.ts', many + own('mine'), many + own('theirs'), result).then(() => readFileSync(join(root, 'read'), 'utf8').split('These lines are new in tests that main has')[1] ?? '');
        };
        const shown = await seen(`${many}${own('mine')}\nif (false) {${own('theirs')}\n}`);
        expect(shown).toContain('if (false) {');
        expect(shown.split('\n').filter(line => line.includes('long.test.ts:')).length).toBeLessThan(10);
      });

      it('may add a test that runs on some systems only, and is told by name of a line that skips', async () => {
        const add = async (line: string) => {
          writer(`fs.writeFileSync('src.js',String(Math.random()));fs.appendFileSync('src.test.ts','\\nmore');fs.writeFileSync('long.test.ts',fs.readFileSync('long.test.ts','utf8')+${JSON.stringify('\n')}+${JSON.stringify(line)});` + says());
          return repair(home, deps(), { id: '7', asked: true, read: 'A test for it.' });
        };
        expect((await add("it.skip('x', () => {});")).message).toContain("keeps tests from running: long.test.ts: it.skip('x'");
        for (const line of ["pytest.skip('later', allow_module_level=True)", "@unittest.skipIf(True, '')", 'ctx.skip();', "it.each([1]).skip('x', () => {});", "describe.skipIf(true)('x', () => {});", "it.runIf(false)('x', () => {});", "it.skipIf(!0)('x', () => {});", "it.fails('x', () => {});"]) {
          expect((await add(line)).message).toContain('keeps tests from running');
        }
        expect(await add("it.skipIf(process.platform === 'win32')('x', () => { expect(result.fails).toBe(0); });")).toMatchObject({ status: 'opened' });
      });

      it('changed in a conflict: the reader is shown each new line, also a bracket', async () => {
        main('long.test.ts', `import { a } from 'x';\n${old}`);
        reader(`fs.writeFileSync('${join(root, 'read')}',task);${approves}`);
        const theirs = lines('theirs', 3);
        await both('long.test.ts', `import { a, mine } from 'x';\n${old}`, `import { a, theirs } from 'x';\n${old}${theirs}`, `import { a, mine, theirs } from 'x';\n${old}/*\n${theirs}\n*/`);
        const shown = readFileSync(join(root, 'read'), 'utf8');
        expect(shown).toContain('Make sure that none of them keeps a test from running');
        for (const line of ['long.test.ts:32: /*', 'long.test.ts:36: */']) expect(shown).toContain(line);
      });

      it('swaps for another, while a change that main made beside it is kept', async () => {
        main('long.test.ts', `import { a } from 'x';\n${old}`);
        const theirs = `import { a, theirs } from 'x';\n${old}`;
        const { done, kept } = await both('long.test.ts', `import { a, mine } from 'x';\n${old}`, `${theirs}${lines('theirs', 3)}`, `import { a, mine } from 'x';\n${theirs}expect(true).toBe(1);\nexpect(true).toBe(2);\nexpect(true).toBe(3);`);
        expect(done.message).toContain('are gone from long.test.ts');
        expect(kept).toBe(true);
      });
    });

    it('does not bring back what main has deleted, and is told that it was', async () => {
      const { done, kept } = await both('old.test.ts', 'old, mine', undefined, 'old, mine again');
      expect(done.message).toContain('Main has deleted or moved old.test.ts, and it is back');
      expect(kept).toBe(true);
      expect(readFileSync(join(root, 'asked'), 'utf8')).toContain('CONFLICT (modify/delete)');
    });

    it('may leave a file as main has it', async () => {
      main('helper.js', 'used');
      writer(`fs.rmSync('helper.js');fs.appendFileSync('src.test.ts','\\nmore');` + says());
      expect(await repair(home, deps(), { id: '7', asked: true, read: 'Without the helper.' })).toMatchObject({ status: 'opened' });
      main('helper.js', 'used, and needed now');
      const was = tip();
      pr = failing(was, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
      await followPulls(home, deps());
      writer(says());
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
      expect(tip()).not.toBe(was);
      expect(git(bare, 'show', `${tip()}:helper.js`)).toBe('used, and needed now');
    });

    it('does not take marks that were left for an answer', async () => {
      writer(`fs.writeFileSync('src.js','mine again');fs.appendFileSync('src.test.ts','\\nmore');` + says());
      expect(await repair(home, deps(), { id: '7', asked: true, read: 'More.' })).toMatchObject({ status: 'opened' });
      main('src.js', 'theirs again');
      const was = tip();
      pr = failing(was, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
      await followPulls(home, deps());
      writer(says());
      expect((await repair(home, deps(), { asked: true })).message).toContain('conflict marks are still in src.js');
      expect(tip()).toBe(was);
    });

    it('finds marks wherever they are, and names that git made up', async () => {
      writer(`fs.writeFileSync('m\u00fcde.js',['<'.repeat(7)+' a','x','='.repeat(7),'>'.repeat(7)+' b'].join('\\n'));fs.appendFileSync('src.test.ts','\\nmore');` + says());
      expect((await repair(home, deps(), { id: '7', asked: true, read: 'x' })).message).toContain('conflict marks are still in m\u00fcde.js');
      writer(`fs.writeFileSync('thing~bd21ca5e',"x");fs.writeFileSync('notes.md','Title\\n'+'='.repeat(7));fs.appendFileSync('src.test.ts','\\nmore');` + says());
      const { message } = await repair(home, deps(), { id: '7', asked: true, read: 'x' });
      expect(message).toContain('a name git made up');
      expect(message).not.toContain('conflict marks');
    });
  });

  it('needs no writer when git finds nothing to settle', async () => {
    pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
    await followPulls(home, deps());
    writer(`fs.writeFileSync('${join(root, 'asked-for-nothing')}','x');` + says());
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    expect(existsSync(join(root, 'asked-for-nothing'))).toBe(false);
    expect(mine().repairs ?? 0).toBe(0);
  });

  it('settles no conflict of one that somebody holds or wrote on, and stops after two', async () => {
    main('src.js', 'main says otherwise');
    for (const more of [{ comments: [{}] }, { isDraft: true }, { headRefOid: 'f'.repeat(40) }]) {
      pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [], ...more });
      await followPulls(home, deps());
      expect(mine().broken).toBeUndefined();
    }
    const s = buildState(home); s.attempts[f.id].repairs = 2; storeState(home, s);
    pr = failing(head, { mergeStateStatus: 'DIRTY', statusCheckRollup: [] });
    expect((await followPulls(home, deps()))[0]).toContain('a person settles that');
    expect(mine().broken).toBeUndefined();
  });

  it('can be told to do less: what the pull request itself added may go, what main has may not', async () => {
    writer(`fs.appendFileSync('src.test.ts','\\n'+'line\\n'.repeat(30));fs.writeFileSync('src.js','fixed at length');` + says());
    expect(await repair(home, deps(), { id: '7', asked: true, read: 'More tests.' })).toMatchObject({ status: 'opened' });
    pr = failing(tip());
    writer(`fs.writeFileSync('src.test.ts','test');fs.writeFileSync('src.js','fixed');` + says());
    expect(await repair(home, deps(), { id: '7', asked: true, read: 'Far too large. Take it back to its size.' })).toMatchObject({ status: 'opened' });
    expect(git(bare, 'show', `${tip()}:src.test.ts`)).toBe('test');
    pr = failing(tip());
    writer(`fs.writeFileSync('long.test.ts','line');fs.writeFileSync('src.js','fixed so');` + says());
    expect((await repair(home, deps(), { id: '7', asked: true, read: 'Less.' })).message).toContain('takes lines out of a test');
    writer(`fs.writeFileSync('old.test.ts','other');fs.writeFileSync('long.test.ts',Array.from({length:40},(_,i)=>'new '+i).join('\\n'));` + says());
    expect((await repair(home, deps(), { id: '7', asked: true, read: 'Less.' })).status).toBe('gave-up');
  });

  it('leaves it alone once a person has a hand in it, while a check still runs, or when no machine took it', async () => {
    for (const more of [{ comments: [{}] }, { reviews: [{ state: 'COMMENTED' }] }, { reviews: [{ state: 'APPROVED' }] }, { headRefOid: 'f'.repeat(40) },
      { statusCheckRollup: [...failing(head).statusCheckRollup, { name: 'Mac', status: 'QUEUED', conclusion: '' }] },
      { statusCheckRollup: [{ name: 'Mac', conclusion: 'CANCELLED', detailsUrl: 'https://github.com/someone/rappter/actions/runs/5/job/52' }] }]) {
      pr = failing(head, more);
      await twice();
      expect(calls.filter(c => c[0] === 'run'), JSON.stringify(more).slice(0, 60)).toEqual([]);
      expect(mine().broken).toBeUndefined();
    }
    // Between noticing and repairing: the check is green by now, or it was merged.
    for (const now of [{ ...failing(head), statusCheckRollup: failing(head).statusCheckRollup.slice(0, 1) }, { ...failing(head), state: 'MERGED' }]) {
      pr = failing(head);
      await twice();
      pr = now;
      expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: '#7 has no failed check to repair any more.' });
    }
    // Somebody pushes after it was looked at.
    pr = failing(head);
    await twice();
    const theirs = git(bare, 'commit-tree', 'main^{tree}', '-p', head, '-m', 'theirs');
    git(bare, 'update-ref', `refs/heads/build/${f.id}`, theirs);
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    expect(tip()).toBe(theirs);
  });

  it('comes to an end also when it never gets as far as the writer, and lets new builds through', async () => {
    await twice();
    log = undefined as never; // A log GitHub no longer has.
    for (let i = 0; i < 2; i++) expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'gave-up' });
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'nothing' });
    expect(await followPulls(home, deps())).toEqual(['#7 gateway: Windows still fails; a person decides']);
  });

  it.each([
    ['somebody comments', { comments: [{}] }], ['somebody closes it', { state: 'CLOSED' }], ['the check gets through', { statusCheckRollup: [] }],
  ])('leaves it alone when %s while it is being repaired', async (_name, more) => {
    await twice();
    const checks = async () => { pr = { ...pr, ...more }; return { ran: ['npm test'] }; };
    expect(await repair(home, { ...deps(), checks }, { asked: true })).toMatchObject({ status: 'gave-up', message: expect.stringContaining('changed hands') });
    expect(tip()).toBe(head);
    expect(did('edit')).toEqual([]);
  });

  it('takes a draft out of draft when the reader has no objection to the repair, also for a fault only another member saw', async () => {
    const s = buildState(home);
    Object.assign(s.attempts[f.id], { outcome: 'draft', approved: false });
    expect(s.attempts[f.id].fault).toMatchObject({ id: f.id, detail: 'It stalled', from: ['here'] });
    storeState(home, s);
    rmSync(join(home, 'findings'), { recursive: true });
    pr = failing(head, { isDraft: true });
    await twice();
    expect(await repair(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(did('ready')).toHaveLength(1);
    expect(mine()).toMatchObject({ outcome: 'opened', approved: true });
  });

  it('counts toward the day, not toward what is open, and does nothing while the builder is off', async () => {
    await twice();
    expect(await repair(home, deps())).toMatchObject({ status: 'refused' });
    configure({ mode: 'pr', maxOpen: 1, perDay: 1 });
    expect(await repair(home, deps())).toMatchObject({ status: 'opened' });
    expect(buildState(home).runs).toHaveLength(1);
    pr = failing(tip());
    await twice();
    expect(await repair(home, deps())).toMatchObject({ status: 'refused', message: 'Not repairing: 1 builds in the last day.' });
  });
});

it('finds in a log what failed', () => {
  const at = (row: string) => `TypeScript\tUNKNOWN STEP\t2026-01-01T00:00:00.1234567Z ${row}`;
  const text = (...rows: string[]) => whatFailed(['setting up', '##[group]Run npm test', ' ✓ src/a.test.ts', ...rows, '##[error]Process completed with exit code 1.', 'Post job cleanup.', 'git version 2'].map(at).join('\n'));
  expect(text('\x1b[31m FAIL \x1b[39m src/b.test.ts > x', 'Error: boom')).toBe(' FAIL  src/b.test.ts > x\nError: boom');
  expect(text("src/a.ts(1,2): error TS2304: Cannot find name 'x'.")).toMatch(/^src\/a\.ts\(1,2\)/);
  expect(text('=========== FAILURES ===========', 'E   boom')).toMatch(/^=+ FAILURES/);
  expect(text('^[[2m stdout | src/a.test.ts', '^[[41m^[[1m FAIL ^[[22m^[[49m src/b.test.ts^[[2m > ^[[22mx', '^[[31mError: boom^[[39m')).toBe(' FAIL  src/b.test.ts > x\nError: boom'); // As gh prints it.
  expect(text('something else went wrong')).toMatch(/something else went wrong$/);
  expect(text('', ' FAIL  src/b.test.ts', 'x'.repeat(50_000))).toHaveLength(6000);
});


it('writes down a test that fails beside the others, and lets it go when all pass', () => {
  const open = () => findings(home).map(f => [f.kind, f.subject, f.count]);
  noteShaky(home, ['src/lan/a.test.ts', 'src/b.test.ts'], ['typescript/src/b.test.ts']); // The change touches b: that may be the change.
  expect(open()).toEqual([['test', 'src/lan/a.test.ts fails beside the others and passes alone', 1]]);
  expect(next(findings(home), buildState(home))).toBeUndefined(); // Once is chance.
  noteShaky(home, ['src/lan/a.test.ts'], []);
  expect(next(findings(home), buildState(home))).toMatchObject({ kind: 'test', count: 2 });
  noteShaky(home, ['src/c.test.ts'], []); // Another one this time: that says nothing about the first.
  expect(open()).toHaveLength(2);
  noteShaky(home, [], []);
  expect(open()).toEqual([]);
});

it.skipIf(process.platform === 'win32')('ends the live member of a builder that was killed, and touches no other', async () => {
  const gone = spawn(process.execPath, ['-e', '']); // Its number is nobody's now.
  await new Promise(done => gone.once('exit', done));
  const member = (name: string, builder?: string) => {
    const entry = join(root, name, 'm', 'install', 'typescript', 'dist', 'index.js');
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, 'setTimeout(() => {}, 600000)');
    if (builder) writeFileSync(join(root, name, 'builder'), builder);
    return spawn(process.execPath, [realpathSync(entry), '--daemon'], { stdio: 'ignore' });
  };
  const left = member('live-aB3dEf', String(gone.pid)), busy = member('live-aB3dEg', String(process.pid)), other = member('live-aB3dEh');
  try {
    const ended = new Promise(done => left.once('exit', (_, signal) => done(signal)));
    sweepLive(root);
    expect(await ended).toBe('SIGKILL');
    expect(['live-aB3dEf', 'live-aB3dEg', 'live-aB3dEh'].map(name => existsSync(join(root, name)))).toEqual([false, true, true]);
    expect([busy, other].map(p => p.exitCode ?? p.signalCode)).toEqual([null, null]);
  } finally { busy.kill(); other.kill(); }
});

it.skipIf(process.platform === 'win32')('sweeps no link, knows a member of another node, and keeps the note while something is left', async () => {
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise(done => gone.once('exit', done));
  const folder = (name: string) => { mkdirSync(join(root, name), { recursive: true }); writeFileSync(join(root, name, 'builder'), String(gone.pid)); return join(root, name); };
  const start = (at: string, node = process.execPath) => {
    const entry = join(at, 'install', 'typescript', 'dist', 'index.js');
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, 'setTimeout(() => {}, 600000)');
    return spawn(node, [realpathSync(entry), '--daemon'], { stdio: 'ignore' });
  };
  const theirs = start(join(root, 'theirs')); // Somebody else's program, which a link in a leftover folder leads to.
  symlinkSync(join(root, 'theirs'), join(folder('live-aB3dE1'), 'm'));
  symlinkSync(folder('elsewhere'), join(root, 'live-aB3dE2'));
  mkdirSync(join(root, 'old')); symlinkSync(process.execPath, join(root, 'old', 'node')); // The name it was started by is another one.
  const older = start(join(folder('live-aB3dE3'), 'm'), join(root, 'old', 'node'));
  const stuck = join(folder('live-aB3dE4'), 'm', 'kept');
  mkdirSync(stuck, { recursive: true }); writeFileSync(join(stuck, 'x'), 'x'); chmodSync(stuck, 0o500);
  try {
    const ended = new Promise(done => older.once('exit', (_, signal) => done(signal)));
    sweepLive(root);
    expect(await ended).toBe('SIGKILL');
    expect(theirs.exitCode ?? theirs.signalCode).toBeNull();
    expect(existsSync(join(root, 'theirs', 'install'))).toBe(true);
    expect(existsSync(join(root, 'elsewhere', 'builder'))).toBe(true);
    expect(existsSync(join(root, 'live-aB3dE3'))).toBe(false);
    if (process.getuid?.()) expect(existsSync(join(root, 'live-aB3dE4', 'builder'))).toBe(true); // Root removes it all the same.
  } finally { theirs.kill(); if (existsSync(stuck)) chmodSync(stuck, 0o700); }
});

describe.skipIf(process.platform === 'win32')('the reader weighs what it finds', () => {
  const asks = () => readFileSync(join(root, 'reads'), 'utf8').length;
  const counts = `fs.appendFileSync(${JSON.stringify('READS')},'x');`;
  const answers = (answer: object) => reader(counts.replace(JSON.stringify('READS'), JSON.stringify(join(root, 'reads'))) + `console.log(${JSON.stringify(JSON.stringify(answer))})`);
  beforeEach(() => { note(home, 'stall', 'gateway', 'It stalled'); });

  it('is told of a repair only when it reads one', async () => {
    reader(`fs.writeFileSync(${JSON.stringify(join(root, 'weighed'))},task);console.log(JSON.stringify({ok:true,problems:[]}))`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(readFileSync(join(root, 'weighed'), 'utf8')).toMatch(/^Weigh each one(?![\s\S]*What this repair was asked)/m);
  });

  it('says what is as bad without the change, and is not stopped by it', async () => {
    answers({ ok: true, problems: [], notes: ['src.js: a clock that goes back stalls it. On main today: it stalls in the same way'] });
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(Object.values(buildState(home).attempts)[0].noted).toBe(true);
    expect(asks()).toBe(1);
    expect(words).toContain('as bad without this change, so it did not stop it:\n- src.js: a clock that goes back stalls it. On main today: it stalls in the same way');
  });

  it('does not believe a note that does not say what main does', async () => {
    answers({ ok: true, problems: [], notes: ['src.js: rare, and as before'] });
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(words).toContain('still objects');
  });

  it('keeps to itself a note with something private in it', async () => {
    answers({ ok: true, problems: [], notes: [`src.js: seen in ${homedir()}/x. On main today: it happens as well`] });
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
    expect(words).not.toContain(homedir());
    expect(words).toContain('name something private');
  });

  it('is stopped by a problem, whatever is noted beside it, and has five rounds to put it right', async () => {
    answers({ ok: false, problems: ['src.js: it loses the file'], notes: ['src.js: rare'] });
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(asks()).toBe(5);
    expect(words).toContain('it loses the file');
  });

  it('is not let through by an answer that says no and names only notes', async () => {
    answers({ ok: false, problems: [], notes: ['src.js: rare'] });
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
  });

  describe('and a later round that ends worse does not cost what was there', () => {
    /** The first version is `fixed`, and each later one says which round it is of. */
    const rounds = (then = '') => writer(`const at=${JSON.stringify(join(root, 'round'))};const n=(fs.existsSync(at)?fs.readFileSync(at,'utf8').length:0)+1;fs.appendFileSync(at,'x');
      ${then}fs.writeFileSync('src.js','round '+n);fs.writeFileSync('src.test.ts','test');console.log(JSON.stringify({fixed:true,title:'Round '+n,cause:'c',change:'d'}))`);
    const objects = { ok: false, problems: ['src.js: it loses the file'], notes: [] };
    const offered = async (more: Partial<Deps> = {}) => {
      answers(objects);
      expect(await build(home, { ...deps(), ...more }, { asked: true })).toMatchObject({ status: 'draft' });
      expect(words).toContain('it loses the file');
      return [title, git(bare, 'show', `build/${findings(home, true)[0].id}:src.js`)];
    };

    it('when its checks fail', async () => {
      rounds();
      let n = 0;
      expect(await offered({ checks: async () => ++n > 3 ? { ran: [], failed: 'npm test failed' } : { ran: ['npm test'] } })).toEqual(['Round 3', 'round 3']);
      expect(n).toBe(4);
    });

    it('when its writer gives no answer, as when its time is cut off', async () => {
      rounds('if(n>2)process.exit(1);');
      expect(await offered()).toEqual(['Round 2', 'round 2']);
    });

    it('and it is the newest one that is offered, also when it was the breaker that held it back', async () => {
      rounds();
      const read = join(root, 'read'), body = `const at=${JSON.stringify(read)};const first=!fs.existsSync(at);fs.writeFileSync(at,'x');`;
      reader(body + `console.log(JSON.stringify(first?{ok:false,problems:['src.js: it loses the file']}:{ok:true,problems:[]}))`);
      writeFileSync(join(root, 'breaker.cjs'), `console.log(JSON.stringify({ok:false,tried:['two at once: one lost'],problems:['src.js: two at once']}))`);
      configure({ breaker: [process.execPath, join(root, 'breaker.cjs'), '{prompt}'] });
      let n = 0;
      expect(await build(home, { ...deps(), checks: async () => ++n > 2 ? { ran: [], failed: 'npm test failed' } : { ran: ['npm test'] } }, { asked: true })).toMatchObject({ status: 'draft' });
      expect([n, title]).toEqual([3, 'Round 2']);
      expect(words).toContain('src.js: two at once');
      expect(words).not.toContain('it loses the file');
    });

    it('but a writer that comes to agree that nothing should be changed is taken at its word', async () => {
      rounds(`if(n>1){console.log('{"fixed":false,"reason":"it is not in the code"}');process.exit()}`);
      answers(objects);
      expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'not-code', message: expect.stringContaining('it is not in the code') });
      expect(did('create')).toEqual([]);
    });
  });

  it('gives a reader that never answers no more than three', async () => {
    writer(`fs.appendFileSync(${JSON.stringify(join(root, 'writes'))},'x');` + fixes + says());
    reader(`console.log('no idea')`);
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'draft' });
    expect(readFileSync(join(root, 'writes'), 'utf8')).toBe('xxx');
  });

  it('gives a change that keeps failing its checks no more than three', async () => {
    writer(`fs.appendFileSync(${JSON.stringify(join(root, 'writes'))},'x');` + fixes + says());
    checked = 'npm test failed';
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'gave-up', message: expect.stringContaining('after 3 rounds') });
    expect(readFileSync(join(root, 'writes'), 'utf8')).toBe('xxx');
  });
});

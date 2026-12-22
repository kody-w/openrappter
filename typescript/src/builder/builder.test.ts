import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findings, note, type Finding } from '../findings/index.js';
import { save } from '../lan/peers.js';
import { addedLines, assistants, build, buildSettings, buildState, followPulls, holdsMerge, lastJson, mayStart, needsPerson, next, plain, privateIn, run,
  storeState, type Deps } from './index.js';
import { tendBuilder } from './watch.js';
import { z } from 'zod';

let root: string, home: string, bare: string, calls: string[][];
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-C', cwd, ...args], { encoding: 'utf8' }).trim();
const configure = (builder: object) => save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' }, builder: { repo: 'someone/rappter',
  writer: [process.execPath, join(root, 'writer.cjs'), '{prompt}'], reader: [process.execPath, join(root, 'reader.cjs'), '{prompt}'], ...builder } }));
const writer = (body: string) => writeFileSync(join(root, 'writer.cjs'), `const fs=require('fs');const task=fs.readFileSync('.openrappter-build/task.md','utf8');${body}`);
const reader = (body: string) => writeFileSync(join(root, 'reader.cjs'), `const fs=require('fs');const task=fs.readFileSync('.openrappter-build/review.md','utf8');${body}`);
const fixes = `fs.writeFileSync('src.js','fixed');fs.writeFileSync('src.test.ts','test');`;
const says = (extra = '') => `console.log('Done.\\n'+JSON.stringify({fixed:true,title:'Fix the stall',cause:'It waited.',change:'It no longer waits.'${extra}}))`;
const approves = `console.log('{"ok":true,"problems":[]}')`;
let pr: object;
let checked: string | undefined;
const deps = (): Deps => ({
  run, log: () => {}, remote: () => bare, checks: async () => ({ ran: ['npm test'], failed: checked }),
  gh: async (...args) => {
    calls.push(args);
    if (args[0] === 'repo') return 'WRITE';
    if (args[1] === 'list') return JSON.stringify(taken);
    if (args[1] === 'create') return 'https://github.com/someone/rappter/pull/7';
    if (args[1] === 'merge') { pr = { ...pr, state: 'MERGED' }; return ''; }
    return JSON.stringify(pr);
  },
});
let taken: object[];
const did = (verb: string) => calls.filter(c => c[1] === verb);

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
  writeFileSync(join(seed, '.gitignore'), 'secret-out/\n');
  git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'start');
  git(root, 'clone', '-q', '--bare', seed, bare);
  calls = []; taken = []; checked = undefined;
  configure({});
  writer(fixes + says());
  reader(approves);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

describe.skipIf(process.platform === 'win32')('building a finding', () => {
  it('fixes, checks, has it read, and opens one pull request naming the finding', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled for 9 s')!;
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened', message: 'Opened #7 in someone/rappter.' });
    expect(git(bare, 'show', `build/${f.id}:src.js`)).toBe('fixed');
    expect(git(bare, 'show', 'main:src.js')).toBe('broken');
    expect(git(bare, 'log', '-1', '--format=%an %ae', `build/${f.id}`)).toBe('OpenRappter builder builder@openrappter.invalid');
    expect(git(bare, 'ls-tree', '-r', '--name-only', `build/${f.id}`).split('\n')).toEqual(['.gitignore', 'old.test.ts', 'src.js', 'src.test.ts']);
    expect(did('create')[0]).not.toContain('--draft');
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

  it('cuts an answer that is too long instead of losing the fix', async () => {
    note(home, 'stall', 'gateway', 'It stalled');
    writer(fixes + says(`,left:'x'.repeat(9000)`));
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'opened' });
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
    taken = [{ number: 2, state: 'OPEN', mergedAt: null, isCrossRepository: true }, { number: 3, state: 'CLOSED', mergedAt: null, isCrossRepository: false }];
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

  it('lets one member build a fault: the branch is the lock, and it is freed when nothing came of it', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    const branch = `build/${f.id}`;
    git(bare, 'branch', branch, 'main');
    expect(await build(home, deps(), { asked: true })).toMatchObject({ status: 'nothing', message: `Another member is building ${f.id}.` });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'stopped', tries: 0 });
    git(bare, 'branch', '-D', branch);
    writer(`console.log('nothing useful')`);
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'gave-up' });
    expect(git(bare, 'branch', '--list', branch)).toBe('');
    // GitHub refusing the pull request frees it too.
    writer(fixes + says());
    const gh = deps().gh;
    expect(await build(home, { ...deps(), gh: async (...args) => { if (args[1] === 'create') throw new Error('no'); return gh(...args); } }, { id: f.id, asked: true })).toMatchObject({ status: 'gave-up' });
    expect(git(bare, 'branch', '--list', branch)).toBe('');
  });

  it('does not count a failed clone as a try, and leaves its own open pull request alone', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    expect(await build(home, { ...deps(), remote: () => join(root, 'gone.git') }, { asked: true })).toMatchObject({ status: 'gave-up' });
    expect(buildState(home).attempts[f.id]).toMatchObject({ outcome: 'stopped', tries: 0 });
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'opened' });
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'nothing', message: `#7 is already open for ${f.id}.` });
    expect(buildState(home).attempts[f.id].outcome).toBe('opened');
  });

  it('stops a program and its children when the time is up', async () => {
    const file = join(root, 'slow.sh');
    writeFileSync(file, '#!/bin/sh\nsleep 30 & sleep 30\n'); chmodSync(file, 0o700);
    const started = Date.now();
    expect(await run([file], root, 200)).toMatchObject({ code: null });
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('merging its own', () => {
  const head = 'a'.repeat(40);
  const green = { number: 7, state: 'OPEN', isDraft: false, headRefOid: head, mergeStateStatus: 'CLEAN',
    files: [{ path: 'typescript/src/tui/a.ts' }], reviews: [{ state: 'APPROVED' }], comments: [], statusCheckRollup: [{ name: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'Mac', conclusion: 'SKIPPED' }] };
  const open = (f: Finding) => storeState(home, { runs: [], followed: 0, started: 0, attempts: { [f.id]: { at: 1, tries: 1, outcome: 'opened', subject: f.subject, why: '', pr: 7, head, approved: true, files: ['typescript/src/tui/a.ts'] } } });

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

  it('merges only listed places by itself, and looks at the old name of a renamed file', () => {
    const person = ['.github/workflows/ci.yml', '.claude/settings.json', '.husky/pre-commit', 'docs/hive-protocol.md', 'docs/builder.md', 'docs/stand-in.md', 'CLAUDE.md', 'install.sh',
      'Dockerfile', 'keeper/keeper.py', 'typescript/package.json', 'typescript/vitest.config.ts', 'typescript/src/builder/state.ts', 'typescript/src/needs/stand-in.ts',
      'typescript/src/lan/gate.ts', 'typescript/src/agents/ShellAgent.ts', 'typescript/src/providers/copilot-auth.ts', 'typescript/src/cli/builder.ts', 'typescript/src/index.ts',
      'python/openrappter/needs.py', 'python/tests/conftest.py', 'a file nobody thought of', 'typescript/src/tui/../needs/index.ts'];
    expect(needsPerson(person)).toEqual(person);
    expect(needsPerson(['typescript/src/tui/a.ts', 'typescript/src/cli/doctor.ts', 'docs/needs.md', 'CHANGELOG.md'])).toEqual([]);
    expect(needsPerson(['typescript/src/lan/wake.ts', 'typescript/src/lanes.ts'], { mergePaths: ['typescript/src/lan/'] })).toEqual(['typescript/src/lanes.ts']);
    const moved = { at: 1, tries: 1, outcome: 'opened' as const, subject: 'x', why: '', pr: 7, head, approved: true, files: ['typescript/src/lan/gate.ts', 'typescript/src/tui/a.ts'] };
    expect(holdsMerge({ ...buildSettings(home), mode: 'merge' }, moved, green as never)).toBe('a person merges changes to typescript/src/lan/gate.ts');
  });
});

describe('deciding', () => {
  it('is off until the owner turns it on, and keeps to its limits', () => {
    save(join(home, 'config.json'), '{}');
    note(home, 'stall', 'gateway', 'It stalled');
    const start = vi.fn();
    expect(buildSettings(home).mode).toBe('off');
    tendBuilder(home, start, Date.now(), true);
    expect(start).not.toHaveBeenCalled();
    configure({ mode: 'pr' });
    tendBuilder(home, start, Date.now(), false); // A workbench never builds by itself.
    expect(start).not.toHaveBeenCalled();
    tendBuilder(home, start, Date.now(), true);
    tendBuilder(home, start, Date.now(), true);
    expect(start).toHaveBeenCalledTimes(1);
    const s = buildState(home);
    expect(mayStart(buildSettings(home), { ...s, runs: [Date.now(), Date.now()] })).toContain('2 builds');
  });

  it('turns off, and says so, when its settings or its memory cannot be read', async () => {
    const f = note(home, 'stall', 'gateway', 'It stalled')!;
    configure({ mode: 'merge', perDay: 100 });
    const start = vi.fn();
    expect(buildSettings(home)).toMatchObject({ mode: 'off', invalid: true });
    expect(tendBuilder(home, start, Date.now(), true)[0]).toContain('Check the builder settings');
    expect(await build(home, deps(), { id: f.id, asked: true })).toMatchObject({ status: 'refused' });
    configure({ mode: 'pr' });
    mkdirSync(join(home, 'build'));
    save(join(home, 'build/state.json'), '{"runs":');
    expect(() => tendBuilder(home, start, Date.now(), true)).toThrow('cannot be read');
    expect(start).not.toHaveBeenCalled();
  });

  it('takes the fault seen most, and one that failed only after it is seen again', () => {
    const one = note(home, 'stall', 'a', 'x')!;
    note(home, 'stall', 'b', 'x'); const two = note(home, 'stall', 'b', 'x')!;
    const s = buildState(home);
    expect(next(findings(home), s)?.id).toBe(two.id);
    s.attempts[two.id] = { at: Date.now(), tries: 1, outcome: 'gave-up', subject: 'b', why: '', approved: false, files: [] };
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
    expect(assistants(set, name => name === 'claude')?.reader[0]).toBe('claude');
    expect(assistants(set, () => false)).toBeUndefined();
    const shape = z.object({ ok: z.boolean() });
    expect(lastJson('{"ok":false} then\n```json\n{"ok": true, "x": {"y": 1}}\n```', shape)).toEqual({ ok: true });
    expect(lastJson('{"ok":"yes"} }{', shape)).toBeUndefined();
  });

  it('finds every added line, and publishes no mention or closing word', () => {
    expect(addedLines('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n-b\n+++ c\n+d\n@@ -9 +10 @@\n-x\n+y\n\\ No newline at end of file')).toEqual(['++ c', 'd', 'y']);
    expect(plain('Fixes #12, thanks @someone <!-- x')).not.toMatch(/#\d|@\w|<!/);
    const long = lastJson(JSON.stringify({ t: 'x'.repeat(9000) }), z.object({ t: z.string() }));
    expect(long?.t).toHaveLength(9000);
  });

  it('knows private text', () => {
    save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' } }));
    expect(privateIn(home, 'seen on kitchen-box')).toBeTruthy();
    expect(privateIn(home, 'ghp_' + 'a'.repeat(30))).toBeTruthy();
    expect(privateIn(home, 'see /Us' + 'ers/me-laptop/x')).toBeTruthy();
    expect(privateIn(home, 'AKIA' + 'A'.repeat(16))).toBeTruthy();
    expect(privateIn(home, 'RAPPTER-1 waits; see /Users/runner/work')).toBeUndefined();
    writeFileSync(join(home, 'peers.json'), '{');
    expect(privateIn(home, 'anything')).toContain('peers.json is unreadable');
  });
});

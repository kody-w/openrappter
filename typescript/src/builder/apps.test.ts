import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { steers } from './steers.js';
import { registerAppCommand } from '../cli/app.js';
import { registerBuilderCommand } from '../cli/builder.js';
import { closeFinding, note } from '../findings/index.js';
import { save } from '../lan/peers.js';
import * as apps from './apps.js';
import { appLines, back, dress, lookAtApps, mayTurn, nextApp, readManifest, take, turn } from './apps.js';
import { buildSettings, buildState, run, storeState, type Deps, type State } from './index.js';
import { tendAll } from './watch.js';

let root: string, home: string, app: string;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-C', app, ...args], { encoding: 'utf8' }).trim();
const deps = { run, log: () => {} } as unknown as Deps;
const configure = (builder: object = {}) => save(join(home, 'config.json'), JSON.stringify({ lan: { name: 'Kitchen-Box' }, builder: { repo: 'someone/rappter',
  writer: [process.execPath, join(root, 'writer.cjs'), '{prompt}', '{model}'], reader: [process.execPath, join(root, 'reader.cjs'), '{prompt}', '{model}'], apps: [{ name: 'Tip Jar', folder: app }], ...builder } }));
const script = (name: string, file: string, body: string) => writeFileSync(join(root, `${name}.cjs`),
  `const fs=require('fs');const task=fs.readFileSync('.openrappter-build/${file}','utf8');fs.writeFileSync(${JSON.stringify(join(root, `${name}.txt`))},task+process.argv.at(-1));${body}`);
const writer = (body: string) => script('writer', 'task.md', body), reader = (body: string) => script('reader', 'review.md', body);
const told = (name: string) => readFileSync(join(root, `${name}.txt`), 'utf8');
const put = (file: string, text: string) => `fs.mkdirSync(require('path').dirname(${JSON.stringify(file)}),{recursive:true});fs.writeFileSync(${JSON.stringify(file)},${JSON.stringify(text)});`;
const says = (more = {}) => `console.log('Done.\\n'+${JSON.stringify(JSON.stringify({ changed: true, title: 'Nobody to split with is no error', wrong: 'split(9, 0) said Infinity', change: 'It says 9', ...more }))})`;
const approves = `console.log('{"ok":true,"problems":[]}')`;
const test = (name: string, claim: string) => `const t=require('node:test'),a=require('node:assert'),x=require('../tip.cjs');t(${JSON.stringify(name)},()=>a.equal(${claim}));\n`;
const code = 'exports.tip = n => n / 10;\nexports.split = (n, people) => n / people;\n';
const mends = put('tip.cjs', code.replace('n / people', 'n / (people || 1)')), newTest = put('test/split.test.cjs', test('split', 'x.split(9,0),9'));
const own = { name: 'Tip Jar', for: 'Works out a tip', check: ['node', '--test'] };
const commit = (files: Record<string, string>, message = 'mine') => {
  for (const [file, text] of Object.entries(files)) { mkdirSync(join(app, file, '..'), { recursive: true }); writeFileSync(join(app, file), text); }
  git('add', '.'); git('commit', '-qm', message);
  return git('rev-parse', 'HEAD');
};
const withCheck = (more = {}) => commit({ 'openrappter.json': JSON.stringify({ ...own, ...more }), 'test/tip.test.cjs': test('tip', 'x.tip(100),10') });
const fault = (id: string, what: string) => { mkdirSync(join(home, 'app-faults', 'tip-jar'), { recursive: true }); writeFileSync(join(home, 'app-faults', 'tip-jar', `${id}.json`), JSON.stringify({ v: 1, app: 'Tip Jar', what, detail: 'x', count: 2 })); };
const one = async () => ({ due: undefined, ...(await lookAtApps(home))[0] });
const memory = (change: Partial<State['apps'][string]>) => { const s = buildState(home); Object.assign(s.apps['tip-jar'], change); storeState(home, s); };
/** What the owner sees: branch, commit, files. A turn must leave all of it. */
const owners = () => [git('symbolic-ref', 'HEAD'), git('rev-parse', 'HEAD'), git('status', '--porcelain', '--ignored'), readFileSync(join(app, 'tip.cjs'), 'utf8')].join('\n');
const branches = () => git('for-each-ref', '--format=%(refname)').split('\n');

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'apps-')));
  home = join(root, 'home'); app = join(root, 'tip');
  mkdirSync(home); mkdirSync(app);
  vi.stubEnv('OPENRAPPTER_HOME', home);
  git('init', '-q', '-b', 'mine');
  commit({ 'tip.cjs': code }, 'start');
  configure();
  writer(mends + newTest + says());
  reader(approves);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); process.exitCode = undefined; rmSync(root, { recursive: true, force: true }); });

describe('what an app says about itself', () => {
  it('says plainly what is wrong with openrappter.json', () => {
    expect(readManifest(JSON.stringify({ ...own, leaveAlone: ['./data/'] }))).toMatchObject({ ...own, leaveAlone: ['data'] });
    expect(readManifest('{')).toMatch(/^openrappter.json is not JSON/);
    expect(readManifest('[]')).toBe('openrappter.json: openrappter.json is not one JSON object');
    expect(readManifest(JSON.stringify({ ...own, chek: [] }))).toBe('openrappter.json: it does not know "chek"');
    expect(readManifest(JSON.stringify({ name: '../x', for: 'x', check: 'npm test' }))).toMatch(/"name" is 1 to 40 letters.*"check" is a list of words/);
    expect(readManifest(JSON.stringify({ ...own, leaveAlone: ['../other'] }))).toContain('without ".."');
  });

  it('gives the assistants the model, spelled as each knows it, and the program the check needs', () => {
    expect(dress(['claude', '-p', '{prompt}', '--allowedTools', 'Read'], 'claude-opus-5.6', ['node'])).toEqual(['/usr/bin/env', '-u', 'COPILOT_GITHUB_TOKEN', 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1', 'claude', '-p', '{prompt}', '--allowedTools', 'Read,Bash(node:*)', '--model', 'claude-opus-5-6']);
    expect(dress(['copilot', '-p', '{prompt}'], 'claude-opus-5.6', ['node'])).toEqual(['/usr/bin/env', '-u', 'ANTHROPIC_API_KEY', '-u', 'ANTHROPIC_AUTH_TOKEN', '-u', 'CLAUDE_CODE_OAUTH_TOKEN', 'copilot', '-p', '{prompt}', '--model', 'claude-opus-5.6', '--secret-env-vars=COPILOT_GITHUB_TOKEN', '--no-custom-instructions', '--allow-tool', 'shell(node:*)']);
    expect(dress(['mine', '--as={model}'], 'm')).toEqual(['mine', '--as=m']);
  });

  it.skipIf(process.platform === 'win32')('keeps the sign-ins from the check that the writer may run', async () => {
    // Stand-ins: each says what it was started with, and what a command of its own would get by the word it was given.
    const names = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'COPILOT_GITHUB_TOKEN'];
    for (const name of names) vi.stubEnv(name, 'x');
    const seen = `const all=${JSON.stringify(names)},has=all.filter(n=>process.env[n]);`;
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'bin', 'copilot'), `#!${process.execPath}\n${seen}const kept=(process.argv.find(a=>a.startsWith('--secret-env-vars='))??'').split('=')[1]?.split(',')??[];console.log(has+'|'+has.filter(n=>!kept.includes(n)))`, { mode: 0o755 });
    writeFileSync(join(root, 'bin', 'claude'), `#!${process.execPath}\n${seen}console.log(has+'|'+has.filter(n=>!(process.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB&&/^(ANTHROPIC|CLAUDE)/.test(n))))`, { mode: 0o755 });
    vi.stubEnv('PATH', `${join(root, 'bin')}:${process.env.PATH}`);
    const start = async (words: string[]) => (await run(dress(words, 'm', ['node']), root, 20_000, true)).out.trim();
    expect(await start(['copilot'])).toBe('COPILOT_GITHUB_TOKEN|');
    expect(await start(['claude'])).toBe(`${names.slice(0, 3)}|`);
  });

  it('loads settings and a memory from before there were apps', () => {
    save(join(home, 'config.json'), JSON.stringify({ builder: { mode: 'pr', perDay: 3 } }));
    expect(buildSettings(home)).toMatchObject({ mode: 'pr', apps: [], appTurns: false, appModel: 'claude-opus-5.6' });
    mkdirSync(join(home, 'build'));
    writeFileSync(join(home, 'build', 'state.json'), JSON.stringify({ runs: [1], attempts: {} }));
    expect(buildState(home)).toMatchObject({ runs: [1], apps: {} });
  });
});

describe.skipIf(process.platform === 'win32')('a turn on an app of the owner\'s', () => {
  it('writes a check first, then keeps a change, and leaves the owner\'s copy alone', async () => {
    const before = owners();
    writer(put('test/tip.test.cjs', test('tip', 'x.tip(100),10')) + `console.log('{"check":["node","--test"],"for":"Works out a tip"}')`);
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'kept', message: expect.stringContaining('1 change waits: raptr app take tip-jar') });
    expect(JSON.parse(git('show', 'ouroboros:openrappter.json'))).toEqual(own);
    expect(told('writer')).toContain('It has no check.');
    expect(buildState(home).runs).toHaveLength(1);

    fault('aaaaaaaaaaaa', 'Splitting with nobody says Infinity');
    writer(mends + newTest + says({ fault: 'aaaaaaaaaaaa' }));
    expect(await turn(home, deps, 'Tip Jar', { asked: true })).toMatchObject({ status: 'kept', message: expect.stringContaining('2 changes wait') });
    expect(told('writer')).toContain('aaaaaaaaaaaa (seen 2 times): "Splitting with nobody says Infinity"');
    expect(told('writer')).toContain('from the Ouroboros deck in RAR');
    expect(told('writer')).toMatch(/claude-opus-5\.6$/);
    expect(told('reader')).toContain('+exports.split = (n, people) => n / (people || 1);');
    expect(told('reader')).toContain('Infinity == 9'); // Why the new test fails on the old app.
    expect(git('show', 'ouroboros:tip.cjs')).toContain('people || 1');
    expect(git('log', '-1', '--format=%an%n%B', 'ouroboros')).toMatch(/^OpenRappter builder\nNobody to split with is no error\n[^]*both with claude-opus-5\.6/);

    expect(owners()).toBe(before);
    expect(branches()).toEqual(['refs/heads/mine', 'refs/heads/ouroboros']);
    expect(existsSync(join(app, '.git', 'FETCH_HEAD'))).toBe(false);
    expect(readdirSync(join(home, 'build', 'apps', 'tip-jar'))).toEqual([]);
    expect(buildState(home).runs).toHaveLength(1); // The owner's own turn is not one of the day's.
    expect((await one()).due).toBe('again');
  });

  it('puts the fault in the commit in the words of the app, unless they are private', async () => {
    withCheck();
    writer(mends + newTest + says({ fault: 'aaaaaaaaaaaa' }));
    for (const [what, kept] of [['Splitting with nobody', ': Splitting with nobody\n'], ['The bill on Kitchen-Box', '.\n']]) {
      fault('aaaaaaaaaaaa', what);
      expect((await turn(home, deps, 'tip-jar')).status).toBe('kept');
      const said = git('log', '-1', '--format=%B', 'ouroboros');
      expect(said).toContain(`The app had written it down itself${kept}`);
      expect(said).not.toContain('Kitchen-Box');
      git('update-ref', '-d', 'refs/heads/ouroboros');
      memory({ answered: [] });
    }
  });

  it.each<[string, () => void, RegExp]>([
    ['a test that was there changed', () => writer(mends + newTest + `fs.appendFileSync('test/tip.test.cjs','//');` + says()), /changes or removes a test that was there, .*: test\/tip\.test\.cjs/],
    ['no new test', () => writer(mends + says()), /There is no new test/],
    ['a new test that passes on the old app', () => writer(mends + put('test/more.test.cjs', test('more', 'x.tip(10),1')) + says()), /passes on the old app too/],
    ['a check that fails with the change', () => writer(put('tip.cjs', code.replace('n / 10', 'n / 9').replace('n / people', '9')) + newTest + says()), /does not pass twice with the change/],
    ['what decides which tests run', () => writer(mends + newTest + put('package.json', '{"type":"commonjs"}') + says()), /changes what decides which tests run, .*: package\.json/],
    ['what the app says to leave alone', () => writer(mends + newTest + put('data/old.txt', 'x') + says()), /says to leave alone: data\/old\.txt/],
    ['private text', () => writer(mends + newTest + put('note.md', 'Ask Kitchen-Box') + says()), /private text: a name or address of this pack/],
    ['private text after a new line', () => writer(mends + newTest + says({ wrong: 'It said\n/root/abc' })), /private text/],
    ['a key in quotes', () => writer(mends + newTest + says({ change: `secret="${'a1B2'.repeat(10)}"` })), /private text/],
    ['nothing changed', () => writer(says()), /no file changed/],
    ['a reader who objects', () => reader(`console.log('{"ok":false,"problems":["tip.cjs: a refund is lost"]}')`), /a refund is lost/],
    ['a reader who says yes and objects', () => reader(`console.log('{"ok":true,"problems":["tip.cjs: a refund is lost"]}')`), /a refund is lost/],
    ['a reader who says nothing', () => reader(''), /no answer is not a yes/],
  ])('throws a change away: %s', async (what, set, why) => {
    withCheck({ leaveAlone: ['data'] });
    set();
    const before = owners(), done = await turn(home, deps, 'tip-jar');
    expect(done).toMatchObject({ status: 'gave-up', message: expect.stringMatching(why) });
    expect(branches()).toEqual(['refs/heads/mine']);
    expect(owners()).toBe(before);
    const m = buildState(home).apps['tip-jar'];
    expect(m).toMatchObject({ outcome: 'refused', refusals: 1, why: expect.stringMatching(why) });
    if (what !== 'nothing changed') expect(readFileSync(m.patch!, 'utf8')).toMatch(/^diff --git/);
    // The next writer knows, and a second one in a row is the last.
    await turn(home, deps, 'tip-jar');
    expect(told('writer')).toContain('What was tried and thrown away');
    expect(await one()).toMatchObject({ due: undefined, memory: { refusals: 2 } });
    expect(appLines([await one()])[0]).toMatch(/two changes in a row were thrown away/);
  });

  it.each<[string, string[], Record<string, string>, string, string, RegExp]>([
    ['the script it runs', ['sh', 'run-tests.sh'], { 'run-tests.sh': 'node --test\n' }, 'run-tests.sh', 'node --test test/split.test.cjs\n', /what the check itself runs: run-tests\.sh/],
    ['a script that script runs', ['sh', '-c', 'cd . && ./ci/all.sh'], { 'ci/all.sh': '#!/bin/sh\nset -e\n. "$(dirname "$0")/lib.sh"\nall\n', 'ci/lib.sh': 'all() { node --test; }\n' }, 'ci/lib.sh', 'all() { node --test test/split.test.cjs; }\n', /what the check itself runs: ci\/lib\.sh/],
    ['the script of a package script', ['npm', 'test', '--silent'], { 'package.json': '{"scripts":{"test":"npm run -s verify","verify":"node scripts/verify.mjs"}}', 'scripts/verify.mjs': `import './run.mjs';`, 'scripts/run.mjs': `import{execFileSync}from'child_process';execFileSync('node',['--test'],{stdio:'inherit'});` }, 'scripts/run.mjs', `import{execFileSync}from'child_process';execFileSync('node',['--test','test/split.test.cjs'],{stdio:'inherit'});`, /what the check itself runs: scripts\/run\.mjs/],
    ['a script that a variable starts', ['sh', '-c', '${PYTHON:-python3} scripts/verify.py && node --test'], { 'scripts/verify.py': 'assert 1\n' }, 'scripts/verify.py', '\n', /what the check itself runs: scripts\/verify\.py/],
    ['a script that a variable of make starts', ['make', 'check'], { Makefile: 'PYTHON ?= python3\ncheck:\n\t$(PYTHON) verify.py\n\tnode --test\n', 'verify.py': 'assert 1\n' }, 'verify.py', '\n', /what the check itself runs: verify\.py/],
    ['a snapshot beside the source', ['node', '--test'], { 'src/__snapshots__/tip.snap': '10' }, 'src/__snapshots__/tip.snap', '11', /what one is held against: src\/__snapshots__\/tip\.snap/],
    ['set-up of the tests', ['node', '--test'], { 'src/setupTests.js': '1' }, 'src/setupTests.js', '2', /what one is held against: src\/setupTests\.js/],
    ['set-up only the settings name', ['node', '--test'], { 'jest.config.js': `module.exports = { setupFilesAfterEnv: ['<rootDir>/src/before.js'] };`, 'src/before.js': '1' }, 'src/before.js', '2', /what the check itself runs: src\/before\.js/],
  ])('throws a change away that also changes %s', async (_, check, more, path, text, why) => {
    withCheck({ check });
    commit(more);
    for (const file of Object.keys(more)) if (file.endsWith('.sh')) git('update-index', '--chmod=+x', file);
    if (git('diff', '--cached', '--name-only')) { git('commit', '-qm', 'x'); git('checkout', '-q', '--', '.'); }
    writer(mends + newTest + put(path, text) + says());
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringMatching(why) });
    expect(branches()).toEqual(['refs/heads/mine']);
    // Without it the same change is kept.
    writer(mends + newTest + says());
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
  });

  it('gives the old app the snapshot of a new test, or it fails only for want of that', async () => {
    withCheck();
    writer(mends + put('src/__snapshots__/more.snap', '1') + put('test/more.test.cjs', `const t=require('node:test'),a=require('node:assert');t('x',()=>a.equal(require('fs').readFileSync('src/__snapshots__/more.snap','utf8'),String(require('../tip.cjs').tip(10))));`) + says());
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ message: expect.stringContaining('passes on the old app too') });
  });

  it('tells what a check runs from what it only looks at, and from the app', async () => {
    const all: Record<string, string> = { 'app.py': '', 'web/app.js': '', 'tools/check.py': 'import lib\nfrom app import x\n', 'tools/lib.py': '', 'web/verify.mjs': `import './app.js'`, 'web/start.sh': '', Makefile: 'run:\n\tsh web/start.sh\ncheck: lint\n\t@python3 tools/check.py\nlint:\n\teslint web/app.js\n',
      'package.json': '{"scripts":{"start":"sh web/start.sh","pretest":"node --check web/app.js","test":"node web/verify"}}' };
    const ran = async (...check: string[]) => [...await steers(check, Object.keys(all), async path => all[path])].sort();
    expect(await ran('make', 'check')).toEqual(['tools/check.py', 'tools/lib.py']);
    expect(await ran('npm', 't')).toEqual(['web/verify.mjs']);
    expect(await ran('sh', '-c', 'python3 -m py_compile app.py && cd web && node verify.mjs')).toEqual(['web/verify.mjs']);
    expect(await ran('python3', '-m', 'unittest', 'discover', '-s', 'test')).toEqual([]);
    expect(await ran('python3', 'app.py', '--selftest')).toEqual(['app.py']);
  });

  it.each<[string, string[], Record<string, string>, string[]]>([
    // Only given to a program, or named as what the app is: free to change.
    ['a package\'s way in', ['node', '--test'], { 'package.json': '{"main":"./index.js","exports":{".":{"import":"./index.js","require":"./index.cjs"}},"imports":{"#x":{"import":"./src/main.ts"}}}' }, []],
    ['a copy before the tests', ['npm', 'test'], { 'package.json': '{"scripts":{"pretest":"cp index.js dist/ && cp -r src dist","test":"node --test"}}' }, []],
    ['what coverage is taken of', ['pytest', '--cov=app'], {}, []],
    ['coverage of a run', ['coverage', 'run', '--source=app', '-m', 'pytest'], {}, []],
    ['the same through python', ['python3', '-m', 'coverage', 'run', '--source', 'app', '-m', 'pytest', 'app'], {}, []],
    ['a folder of a runner', ['npx', 'vitest', 'run', 'src'], {}, []],
    ['the whole folder', ['node', '--test', '.'], {}, []],
    ['a compiler before the tests', ['sh', '-c', 'tsc -p . && node --test'], {}, []],
    ['a bundler', ['sh', '-c', 'esbuild src/main.ts --bundle --outfile=dist/main.js && node --test'], {}, []],
    ['coverage around a run', ['npx', 'c8', '--include', 'src', 'node', '--test'], {}, []],
    ['words in runner settings that are no path', ['npx', 'jest'], { 'jest.config.js': `module.exports = { testEnvironment: 'node', roots: ['./src'], transform: { x: 'app' } };`, 'node.js': '' }, []],
    ['a bundler\'s settings', ['node', '--test'], { 'vite.config.ts': `import { version } from './src/main';\nexport default { define: { version } };` }, []],
    // Run by a shell or an interpreter, or set-up of a runner: not free.
    ['a shell script', ['sh', '-eu', '-o', 'pipefail', 'run-tests.sh'], { 'run-tests.sh': 'cp index.js dist/\nfor t in scripts/a.mjs scripts/b.mjs; do\n  node "$t" index.js\ndone\n', 'scripts/a.mjs': '', 'scripts/b.mjs': '' }, ['run-tests.sh', 'scripts/a.mjs', 'scripts/b.mjs']],
    ['a script started as a program', ['timeout', '60', './run-tests.sh'], { 'run-tests.sh': 'set -e\nout="$(node scripts/verify.mjs)"\n', 'scripts/verify.mjs': '' }, ['run-tests.sh', 'scripts/verify.mjs']],
    ['a script of an interpreter', ['node', '--no-warnings', 'scripts/verify.mjs', 'index.js'], { 'scripts/verify.mjs': '' }, ['scripts/verify.mjs']],
    ['what is only said to that script', ['node', 'scripts/verify.mjs', '--check', '--config', 'src/main.ts'], { 'scripts/verify.mjs': '' }, ['scripts/verify.mjs']],
    ['a script in a folder of tools', ['node', 'scripts/verify'], { 'scripts/verify/index.js': '' }, ['scripts/verify/index.js']],
    ['package scripts', ['npm', 'test'], { 'package.json': '{"scripts":{"test":"concurrently \\"npm run verify\\"","verify":"npx tsx scripts/verify.ts src"}}', 'scripts/verify.ts': '' }, ['scripts/verify.ts']],
    ['a script under coverage', ['coverage', 'run', '--source', 'app', 'tools/check.py'], { 'tools/check.py': 'from app import core\n' }, ['tools/check.py']],
    ['a module', ['python3', '-W', 'error', '-m', 'tools.check'], { 'tools/check.py': '' }, ['tools/check.py']],
    ['set-up named on the line', ['node', '--import', './src/before.mjs', '--test', 'src'], { 'src/before.mjs': '' }, ['src/before.mjs']],
    ['set-up named in package.json', ['npx', 'jest'], { 'package.json': '{"exports":{"import":"./index.js"},"jest":{"setupFiles":["<rootDir>/src/before"]},"mocha":{"require":["./src/first.js"]}}', 'src/before.ts': '', 'src/first.js': '' }, ['src/before.ts', 'src/first.js']],
    ['settings named on the line', ['npx', 'vitest', 'run', '--config', 'conf/unit.mjs'], { 'conf/unit.mjs': '' }, ['conf/unit.mjs']],
    // However it is started: what is not known to be only given to a tool may be run.
    ['a program only a variable knows', ['sh', '-c', '"$PYTHON" scripts/verify.py'], { 'scripts/verify.py': '' }, ['scripts/verify.py']],
    ['a variable with another choice', ['sh', '-c', '${PYTHON:-python3} scripts/verify.py && node --test'], { 'scripts/verify.py': '' }, ['scripts/verify.py']],
    ['a variable in make', ['make', 'check'], { Makefile: 'all:\n\techo\ncheck:\n\t$(NODE) run-all.mjs\n', 'run-all.mjs': '' }, ['run-all.mjs']],
    ['variables, needs and includes in make', ['make'], { Makefile: 'PYTHON ?= python3\nRUN = $(PYTHON) verify.py\ninclude more.mk\n.DEFAULT_GOAL := check\nall: index.js\ncheck: more qa/last.sh\n\t@$(RUN)\n\tnode --test\n\tsh $(word 2,$^)\n', 'more.mk': 'more: first.rb\n\truby $<\n', 'first.rb': '', 'verify.py': '', 'qa/last.sh': '' }, ['first.rb', 'more.mk', 'qa/last.sh', 'verify.py']],
    ['an option that takes a file', ['node', '--env-file', '.env.test', 'scripts/verify.mjs'], { '.env.test': '', 'scripts/verify.mjs': '' }, ['.env.test', 'scripts/verify.mjs']],
    ['an option that takes a number', ['node', '--stack-trace-limit', '1', 'go.mjs'], { 'go.mjs': '' }, ['go.mjs']],
    ['ts-node with its project', ['ts-node', '-P', 'tsconfig.json', 'go.ts'], { 'tsconfig.json': '', 'go.ts': '' }, ['go.ts']],
    ['deno with its settings', ['deno', 'run', '--config', 'deno.json', 'go.ts'], { 'deno.json': '{}', 'go.ts': '' }, ['go.ts']],
    ['ruby with a folder', ['ruby', '-I', 'lib', 'verify.rb'], { 'lib/tip.rb': '', 'verify.rb': '' }, ['verify.rb']],
    ['a script given a known program', ['timeout', '60', './run.sh', 'npm', 'test'], { 'run.sh': '"$@"\n' }, ['run.sh']],
    ['the same through exec', ['sh', '-c', 'exec ./run.sh node --test'], { 'run.sh': '"$@"\n' }, ['run.sh']],
    ['uv', ['uv', 'run', 'verify.py'], { 'verify.py': '' }, ['verify.py']],
    ['xargs', ['sh', '-c', 'echo 1 | xargs node go.mjs'], { 'go.mjs': '' }, ['go.mjs']],
    ['a folder that node starts', ['node', 'qa-suite'], { 'qa-suite/index.js': '' }, ['qa-suite/index.js']],
    ['a folder whose package says where', ['node', 'unit'], { 'unit/package.json': '{"main":"go.js"}', 'unit/go.js': '' }, ['unit/go.js']],
    ['a folder that python starts', ['python3', 'suite'], { 'suite/__main__.py': '' }, ['suite/__main__.py']],
    ['what bun loads first', ['bun', 'test', '--preload', './src/before.ts'], { 'src/before.ts': '' }, ['src/before.ts']],
    ['what mocha loads first, in one word', ['mocha', '-r./go.mjs', 'src'], { 'go.mjs': '' }, ['go.mjs']],
    ['a plug-in of pytest', ['pytest', '-p', 'plug', 'app'], { 'plug.py': '' }, ['plug.py']],
    ['a program nobody knows', ['frobnicate', '--with', 'conf.yml', 'go.mjs'], { 'go.mjs': '', 'conf.yml': '' }, ['conf.yml', 'go.mjs']],
    ['a script with the name of a harmless program', ['./scripts/test'], { 'scripts/test': '#!/bin/sh\nnode --test\n' }, ['scripts/test']],
    ['a place only the shell knows', ['sh', '-c', 'cd "$ROOT" && node "$QA/go.mjs" && sh $(pwd)/last.sh'], { 'qa/go.mjs': '', 'last.sh': '' }, ['last.sh', 'qa/go.mjs']],
    ['a # that starts no comment', ['sh', '-c', 'echo "Step #1" && node go.mjs # and not index.js \\\nnode last.mjs'], { 'go.mjs': '', 'last.mjs': '' }, ['go.mjs', 'last.mjs']],
    ['a file only looked at', ['sh', '-c', 'if ! grep -q "tip #1" index.js; then cat src/main.ts | head -3; fi; wc -l app.py && node --test | tee log'], {}, []],
    ['what is looked for', ['grep', '-qf', 'words.txt', 'index.js'], { 'words.txt': '' }, ['words.txt']],
    ['a file read into a program', ['sh', '-c', 'cat go.mjs | node'], { 'go.mjs': '' }, ['go.mjs']],
    ['the same without a pipe', ['bash', '-c', 'node $(ls go.mjs) && bash <(cat last.sh)'], { 'go.mjs': '', 'last.sh': '' }, ['go.mjs', 'last.sh']],
    ['a star', ['sh', '-c', 'for t in unit/*.mjs; do node "$t"; done'], { 'unit/a.mjs': '', 'unit/b.mjs': '', 'unit/c.test.mjs': '' }, ['unit/a.mjs', 'unit/b.mjs']],
    ['a setting in the environment', ['sh', '-c', 'NODE_OPTIONS="--import ./src/before.mjs" PYTHONPATH=src node --test'], { 'src/before.mjs': '' }, ['src/before.mjs']],
    ['code on the line', ['node', '-e', `require('./go.js')`], { 'go.js': '' }, ['go.js']],
    ['words passed on to a package script', ['npm', 'test', '--', 'go.mjs'], { 'package.json': '{"scripts":{"test":"node"}}', 'go.mjs': '' }, ['go.mjs']],
    ['the same words for a runner', ['npm', 'test', '--', 'src'], { 'package.json': '{"scripts":{"test":"vitest run"}}' }, []],
    ['a copy of what a variable names', ['sh', '-c', 'MAIN=index.js; cp $MAIN dist/ && [ -f dist/index.js ] && node --test'], {}, []],
    // What a script of the check takes in.
    ['a harness beside the app', ['node', 'scripts/verify.mjs'], { 'scripts/verify.mjs': `import { run } from '../lib/harness.mjs';\nimport { tip } from '../lib/tip.mjs';`, 'lib/harness.mjs': '', 'lib/tip.mjs': '' }, ['lib/harness.mjs', 'scripts/verify.mjs']],
    ['a runner beside the check', ['node', 'verify.mjs'], { 'verify.mjs': `import './runner.mjs';\nimport tip from './index.js';`, 'runner.mjs': `import './deep/harness.mjs'`, 'deep/harness.mjs': '' }, ['deep/harness.mjs', 'runner.mjs', 'verify.mjs']],
    ['a package of helpers', ['python3', 'scripts/verify.py'], { 'scripts/verify.py': 'from helpers import run\nfrom app import core\n', 'scripts/helpers/__init__.py': '', 'scripts/helpers/run.py': '' }, ['scripts/helpers/__init__.py', 'scripts/helpers/run.py', 'scripts/verify.py']],
    ['a helper that the app uses too', ['node', 'scripts/verify.mjs'], { 'scripts/verify.mjs': `import '../lib/helpers.mjs';`, 'lib/helpers.mjs': '', 'src/page.ts': `import '../lib/helpers.mjs';` }, ['scripts/verify.mjs']],
  ])('tells the app from its judge: %s', async (_, check, more, judges) => {
    const all: Record<string, string> = { 'index.js': '', 'index.cjs': '', 'src/index.ts': '', 'src/main.ts': '', 'app.py': '', 'app/__init__.py': '', 'app/__main__.py': '', 'app/core.py': '', ...more };
    expect([...await steers(check, Object.keys(all), async path => all[path])].sort()).toEqual(judges);
  });

  it('writes the first check of a package that says where it starts, and then mends that file', async () => {
    commit({ 'package.json': '{"name":"tip","exports":{".":{"import":"./tip.cjs"}}}' });
    writer(put('test/tip.test.cjs', test('tip', 'x.tip(100),10')) + `console.log('{"check":["node","--test"],"for":"Works out a tip"}')`);
    // The app is one file, and package.json names it.
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
    writer(mends + newTest + says());
    expect(await turn(home, deps, 'tip-jar', { asked: true })).toMatchObject({ status: 'kept' });
    expect(told('writer')).not.toContain('The check runs these');
    expect(git('show', 'ouroboros:tip.cjs')).toContain('people || 1');
  });

  it('starts no turn on an app with a link that leads out of it, and writes through none', async () => {
    writeFileSync(join(root, 'mine.txt'), 'years of work'); mkdirSync(join(root, 'photos'));
    const checks = put('test/tip.test.cjs', test('tip', 'x.tip(100),10')) + `console.log('{"check":["node","--test"]}')`;
    for (const [name, to] of [['data', '../mine.txt'], ['pictures', join(root, 'photos')], ['lib/up', '../lib/../../mine.txt']]) {
      mkdirSync(join(app, 'lib'), { recursive: true });
      symlinkSync(to, join(app, name));
      commit({ 'lib/a.txt': name });
      writer(checks);
      expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'refused', message: expect.stringContaining(`leads out of its folder (${name})`) });
      expect((await one()).due).toBeUndefined();
      expect(appLines([await one()])[0]).toContain(name);
      rmSync(join(app, name)); commit({});
    }
    // Links within the app are no trouble, to a file or to a folder.
    symlinkSync('tip.cjs', join(app, 'main.cjs')); symlinkSync('../lib', join(app, 'lib', 'same'));
    commit({});
    // The writer puts one where the builder writes next.
    writer(`fs.symlinkSync(${JSON.stringify(join(root, 'mine.txt'))},'openrappter.json');` + checks);
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
    expect(readFileSync(join(root, 'mine.txt'), 'utf8')).toBe('years of work');
  });

  it('makes no change to an app whose own check fails, and asks no assistant', async () => {
    commit({ 'tip.cjs': 'exports.tip = () => 0;\n' }); withCheck();
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringContaining('does not pass twice on an untouched copy') });
    expect(existsSync(join(root, 'writer.txt'))).toBe(false);
  });

  it.each<[string, string, object, RegExp]>([
    ['checks nothing', `require('node:test')('x',()=>{});`, { check: ['node', '--test'] }, /also passes when every file of the app is empty/],
    ['runs only itself', test('tip', 'x.tip(100),10'), { check: ['node', '--test', 'test/tip.test.cjs'] }, /does not run a test file put beside the others \(test\/ouroboros_probe\.test\.cjs\)/],
    ['fails', test('tip', 'x.tip(100),11'), { check: ['node', '--test'] }, /new check does not pass twice/],
  ])('keeps no first check that %s', async (_, text, answer, why) => {
    writer(put('test/tip.test.cjs', text) + `console.log(${JSON.stringify(JSON.stringify(answer))})`);
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringMatching(why) });
    expect(branches()).toEqual(['refs/heads/mine']);
  });

  it('can read again what it wrote down when the app is described in two lines', async () => {
    writer(put('test/tip.test.cjs', test('tip', 'x.tip(100),10')) + `console.log(JSON.stringify({check:["node","--test"],for:"Works out\\na tip"}))`);
    expect((await turn(home, deps, 'tip-jar')).status).toBe('kept');
    expect(JSON.parse(git('show', 'ouroboros:openrappter.json')).for).toBe('Works out a tip');
    writer(mends + newTest + says());
    expect((await turn(home, deps, 'tip-jar')).status).toBe('kept');
  });

  it('keeps no first check that changes the app as well', async () => {
    writer(mends + put('test/tip.test.cjs', test('tip', 'x.tip(100),10')) + `console.log('{"check":["node","--test"]}')`);
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ message: expect.stringContaining('only writes a check, and it touched tip.cjs') });
  });

  it('does nothing to an app the owner did not name, or to a branch that is not from here', async () => {
    expect(await turn(home, deps, 'other')).toMatchObject({ status: 'refused', message: expect.stringContaining('No app is called other') });
    withCheck();
    git('checkout', '-qb', 'ouroboros'); commit({ 'mine.txt': 'x' }); git('checkout', '-q', 'mine');
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'refused', message: expect.stringContaining('not from here') });
  });

  it('lets go of a fault that was put right before, at once or with what waits', async () => {
    const files = () => readdirSync(join(home, 'app-faults', 'tip-jar'));
    withCheck();
    fault('dddddddddddd', 'It stopped');
    writer(`console.log('{"changed":false,"reason":"Nothing left","over":["dddddddddddd","eeeeeeeeeeee"]}')`);
    expect((await turn(home, deps, 'Tip Jar')).status).toBe('nothing');
    expect(files()).toEqual([]);
    fault('dddddddddddd', 'It stopped'); // It happened again, so it is new.
    expect((await one()).due).toBe('fault');
    writer(mends + newTest + says({ over: ['dddddddddddd'] }));
    expect((await turn(home, deps, 'Tip Jar')).status).toBe('kept');
    expect(files()).toHaveLength(1); // The owner's version still has it.
    writer(`console.log('{"changed":false,"reason":"Nothing left"}')`);
    await turn(home, deps, 'Tip Jar');
    expect(told('writer')).not.toContain('It stopped');
    expect((await take(home, deps, 'Tip Jar')).status).toBe('kept');
    expect(files()).toEqual([]);
  });

  it('is due after a new version, model or fault, and rests when nothing is worth changing', async () => {
    withCheck();
    expect((await one()).due).toBe('new');
    writer(`console.log('{"changed":false,"reason":"It is fine"}')`);
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'nothing', message: expect.stringContaining('It is fine') });
    expect((await one()).due).toBeUndefined();
    configure({ appModel: 'newer-model' });
    expect((await one()).due).toBe('model');
    configure();
    fault('bbbbbbbbbbbb', 'It stopped');
    expect((await one()).due).toBe('fault');
    memory({ faults: ['bbbbbbbbbbbb'] });
    expect((await one()).due).toBeUndefined();
    commit({ 'readme.md': 'x' });
    expect((await one()).due).toBe('version');
    // An assistant that could not answer is no refusal; it is asked again hours later.
    writer('process.exit(1)');
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringContaining('did not finish') });
    expect(await one()).toMatchObject({ due: undefined, memory: { outcome: 'stopped', refusals: 0 } });
    expect((await lookAtApps(home, Date.now() + 7 * 3_600_000))[0].due).toBe('again');
    // Five that nobody took are enough.
    git('checkout', '-qb', 'ouroboros');
    for (let i = 0; i < 5; i++) git('-c', 'user.email=builder@openrappter.invalid', 'commit', '-qm', `${i}`, '--allow-empty');
    git('checkout', '-q', 'mine');
    expect(await one()).toMatchObject({ due: undefined, waiting: 5 });
    expect(appLines([await one()])).toEqual(['App Tip Jar: 5 changes wait, and no more are made until you take or drop them: raptr app take tip-jar']);
  });

  it('starts by itself only when the owner said so, a run is left and nothing of its own waits', async () => {
    withCheck();
    const start = vi.fn(), tend = () => { const s = buildState(home); s.started = 0; storeState(home, s); return tendAll(home, start, Date.now(), true, () => root); };
    configure({ mode: 'pr' });
    await tend();
    expect(start).not.toHaveBeenCalled();
    configure({ mode: 'pr', appTurns: true });
    const own = note(home, 'stall', 'gateway', 'It stalled')!;
    storeState(home, { ...buildState(home), runs: [Date.now(), Date.now()] });
    await tend();
    expect(start).not.toHaveBeenCalled();
    storeState(home, { ...buildState(home), runs: [] });
    closeFinding(home, own.id, 'gone');
    await tend();
    expect(start).toHaveBeenCalledTimes(1);
    expect(nextApp(await lookAtApps(home)).name).toBe('Tip Jar');
    await turn(home, deps, 'tip-jar');
    expect(await tend()).toContain('App Tip Jar: 1 change waits: raptr app take tip-jar');
    configure({ mode: 'off', appTurns: true });
    expect(await tend()).toEqual([]);
  });

  it.each<[string, object]>([['the builder', { mode: 'off', appTurns: true }], ['its turns on apps', { mode: 'pr', appTurns: false }]])('starts none when %s was switched off while it looked', async (_, then) => {
    withCheck();
    const program = new Command(), looked = await lookAtApps(home), took = vi.spyOn(apps, 'turn').mockResolvedValue({ status: 'kept', message: 'kept' });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    registerBuilderCommand(program);
    vi.stubEnv('PATH', root); // Nobody is asked anything.
    let next: object = { mode: 'pr', appTurns: true };
    vi.spyOn(apps, 'lookAtApps').mockImplementation(async () => { configure(next); return looked; });
    configure(next);
    await program.parseAsync(['builder', 'tick'], { from: 'user' });
    expect(took).toHaveBeenCalledTimes(1);
    next = then;
    await program.parseAsync(['builder', 'tick'], { from: 'user' });
    expect(took).toHaveBeenCalledTimes(1);
  });

  it.each(['writer', 'reader'])('keeps nothing when it was switched off while the %s worked, unless its owner asked for the turn', async who => {
    withCheck();
    const on = { mode: 'pr', appTurns: true };
    configure(on);
    const text = readFileSync(join(home, 'config.json'), 'utf8').replace(/"mode": ?"pr"/, '"mode":"off"'), off = `fs.writeFileSync(${JSON.stringify(join(home, 'config.json'))},${JSON.stringify(text)});`;
    if (who === 'writer') writer(off + mends + newTest + says()); else reader(off + approves);
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringContaining('The builder was switched off') });
    expect(branches()).toEqual(['refs/heads/mine']);
    expect(buildState(home).runs).toEqual([]);
    configure(on);
    expect((await turn(home, deps, 'tip-jar', { asked: true })).status).toBe('kept');
  });

  it('is not held up by a fault that has to wait for a pull request to close', async () => {
    withCheck();
    note(home, 'stall', 'gateway', 'It stalled');
    const open = { outcome: 'opened', pr: 7, at: Date.now(), subject: 's' };
    storeState(home, { ...buildState(home), attempts: { aaaaaaaaaaaa: open } as unknown as State['attempts'] });
    const own = (more: object) => { configure({ mode: 'pr', appTurns: true, ...more }); return mayTurn(buildSettings(home), buildState(home), true); };
    expect(own({ maxOpen: 2 })).toBe(false); // The fault can start, so it goes first.
    expect(own({ maxOpen: 1 })).toBe(true);
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation(text => { said.push(String(text)); });
    const program = new Command().exitOverride();
    registerBuilderCommand(program);
    await program.parseAsync(['node', 'openrappter', 'builder']);
    expect(said.join('\n')).toMatch(/Next app: Tip Jar\nWaiting: 1 pull requests of its own still open\.[^]*It starts by itself/);
  });
});

describe.skipIf(process.platform === 'win32')('take and back', () => {
  const installs = { install: ['node', '-e', `require('fs').copyFileSync('tip.cjs','../in-use.cjs')`] };
  const inUse = () => readFileSync(join(root, 'in-use.cjs'), 'utf8');

  it('takes what waits, checks and installs it, and puts the version before back', async () => {
    const mine = withCheck(installs);
    fault('cccccccccccc', 'Infinity');
    writer(mends + newTest + says({ fault: 'cccccccccccc' }));
    await turn(home, deps, 'tip-jar');
    writeFileSync(join(app, 'loose.txt'), 'x');
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'refused', message: expect.stringContaining('not committed (?? loose.txt)') });
    rmSync(join(app, 'loose.txt'));
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'kept', message: expect.stringMatching(/taken and installed:\n- Nobody to split with/) });
    expect(readFileSync(join(app, 'tip.cjs'), 'utf8')).toContain('people || 1');
    expect(inUse()).toContain('people || 1');
    expect(readdirSync(join(home, 'app-faults', 'tip-jar'))).toEqual([]);
    expect(await one()).toMatchObject({ waiting: 0, due: 'again' });
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'nothing' });

    expect(await back(home, deps, 'tip-jar')).toMatchObject({ status: 'kept', message: expect.stringContaining('installed again') });
    expect([git('rev-parse', 'HEAD'), git('status', '--porcelain'), inUse()]).toEqual([mine, '', code]);
    expect(await one()).toMatchObject({ waiting: 1, due: undefined }); // Its owner did not want it: no more by itself.
    expect(await back(home, deps, 'tip-jar')).toMatchObject({ status: 'nothing' });
    await take(home, deps, 'tip-jar');
    expect((await one()).due).toBe('again'); // They took it after all.
  });

  it('overwrites no file that git ignores, in either direction', async () => {
    commit({ '.gitignore': 'secrets/\n*.db\n', 'old.db': 'tracked' });
    git('add', '-f', 'old.db'); git('commit', '-qm', 'x');
    const mine = withCheck();
    writer(mends + newTest + `fs.rmSync('old.db');` + put('notes.md', 'x') + says());
    expect(await turn(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
    writeFileSync(join(app, '.git', 'info', 'exclude'), 'notes.md\ntest/split.test.cjs\n');
    for (const path of ['notes.md', 'test/split.test.cjs']) {
      writeFileSync(join(app, path), 'years of work');
      expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'refused', message: expect.stringContaining(`${path} lies in your folder and in no commit`) });
      expect([git('rev-parse', 'HEAD'), readFileSync(join(app, path), 'utf8')]).toEqual([mine, 'years of work']);
      rmSync(join(app, path));
    }
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
    writeFileSync(join(app, 'old.db'), 'years of work');
    expect(await back(home, deps, 'tip-jar')).toMatchObject({ status: 'refused', message: expect.stringContaining('old.db lies in your folder') });
    expect(readFileSync(join(app, 'old.db'), 'utf8')).toBe('years of work');
    rmSync(join(app, 'old.db'));
    expect(await back(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
    expect([git('rev-parse', 'HEAD'), readFileSync(join(app, 'old.db'), 'utf8')]).toEqual([mine, 'tracked']);
  });

  it('joins it with what the owner did meanwhile, and does not undo that', async () => {
    withCheck();
    await turn(home, deps, 'tip-jar');
    commit({ 'other.txt': 'mine' });
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'kept' });
    expect([readFileSync(join(app, 'other.txt'), 'utf8'), git('rev-list', '--count', '--merges', 'HEAD')]).toEqual(['mine', '1']);
    commit({ 'later.txt': 'mine' });
    expect(await back(home, deps, 'tip-jar')).toMatchObject({ status: 'refused', message: expect.stringContaining('newer commits') });
    expect(existsSync(join(app, 'later.txt'))).toBe(true);
  });

  it('goes back when the check fails in the owner\'s folder', async () => {
    withCheck();
    await turn(home, deps, 'tip-jar');
    // What the owner added since does not go with the change.
    const mine = commit({ 'test/mine.test.cjs': test('mine', 'x.split(9,0),Infinity') });
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringMatching(/not taken, its check failed here[^]*Your version is back as it was/) });
    expect([git('rev-parse', 'HEAD'), git('status', '--porcelain')]).toEqual([mine, '']);
    expect((await one()).waiting).toBe(1);
  });

  it('goes back and undoes when the install fails', async () => {
    const mine = withCheck({ install: ['node', '-e', `require('fs').writeFileSync('../in-use.cjs','half');process.exit(3)`], undo: ['node', '-e', `require('fs').writeFileSync('../in-use.cjs','undone')`] });
    await turn(home, deps, 'tip-jar');
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'gave-up', message: expect.stringMatching(/its install failed[^]*Its undo ran/) });
    expect([git('rev-parse', 'HEAD'), inUse()]).toEqual([mine, 'undone']);
  });

  it('says when both changed the same lines, and starts no turn on that', async () => {
    withCheck();
    await turn(home, deps, 'tip-jar');
    commit({ 'tip.cjs': code.replace('n / people', 'people ? n / people : 0') });
    expect(await one()).toMatchObject({ due: undefined, problem: expect.stringContaining('both changed tip.cjs') });
    expect(await take(home, deps, 'tip-jar')).toMatchObject({ status: 'refused' });
    expect(git('status', '--porcelain')).toBe('');
  });
});

describe.skipIf(process.platform === 'win32')('raptr app', () => {
  const cli = async (...args: string[]) => {
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation(text => { said.push(String(text)); });
    vi.spyOn(console, 'error').mockImplementation(text => { said.push(String(text)); });
    const program = new Command().exitOverride();
    registerAppCommand(program); registerBuilderCommand(program);
    await program.parseAsync(['node', 'openrappter', ...args]);
    return said.join('\n');
  };

  it('adds, lists and removes an app, and keeps the other settings', async () => {
    configure({ apps: [], perDay: 7 });
    expect(await cli('app', 'add', join(root, 'none'))).toContain('There is no folder');
    mkdirSync(join(root, 'plain'));
    expect(await cli('app', 'add', join(root, 'plain'))).toContain('no git repository');
    writeFileSync(join(app, 'openrappter.json'), JSON.stringify(own));
    expect(await cli('app', 'add', app)).toContain('is not committed');
    expect(process.exitCode).toBe(75);
    withCheck();
    expect(await cli('app', 'add', app)).toMatch(/Added Tip Jar .*Its check: node --test/);
    expect(await cli('app', 'add', app)).toContain('it is there already, as Tip Jar');
    expect(buildSettings(home)).toMatchObject({ perDay: 7, apps: [{ name: 'Tip Jar', folder: app }], appTurns: false, mode: 'off' });
    expect(await cli('app', 'list')).toMatch(/tip-jar .*no turn yet, due/);
    expect(await cli('builder', 'on', '--apps')).toContain('It also improves Tip Jar');
    expect(buildSettings(home)).toMatchObject({ perDay: 7, appTurns: true, mode: 'pr' });
    expect(await cli('builder', 'on')).toContain('leaves your other apps alone now');
    expect(buildSettings(home).appTurns).toBe(false);
    expect(await cli('app', 'remove', 'tip-jar')).toContain('Removed Tip Jar');
    expect(buildSettings(home).apps).toEqual([]);
  });
});

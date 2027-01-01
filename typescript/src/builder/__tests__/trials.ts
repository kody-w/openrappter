import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { generate } from 'selfsigned';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { askedFor, boxed, liveTrial, memberEnv, pace, standIns, unsafe } from '../trial.js';

vi.setConfig({ testTimeout: 120_000 }); // Above what a trial may take on a busy machine: up to 60 s of its own, 20 s for a last answer and 30 s to stop its gateway.
pace.dies = 1500;

/** A small program with the commands the trial uses: it updates with git, and its gateway answers with its build. */
const program = `
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as secure } from 'node:https';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const me = fileURLToPath(import.meta.url), root = fileURLToPath(new URL('../../', import.meta.url)), home = process.env.OPENRAPPTER_HOME;
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const port = Number(process.env.OPENRAPPTER_PORT), note = join(home, 'gateway-run.json');
const [cmd, arg] = process.argv.slice(2);
const asked = join(home, 'stop'); // By a note, as the real one: the sandbox lets nothing be ended from outside.
const stop = () => { writeFileSync(asked, ''); for (let i = 0; i < 50 && existsSync(note); i++) execFileSync('sleep', ['0.1']); rmSync(asked, { force: true }) };
const start = () => { try { execFileSync('launchctl', ['kickstart', 'the-owners']) } catch {} spawn(process.execPath, [me, '--daemon'], { detached: true, stdio: 'ignore' }).unref() };
const to = sha => { const was = git('rev-parse', 'HEAD'); git('reset', '--quiet', '--hard', sha); if (git('diff', '--name-only', was, sha, '--', 'typescript/package-lock.json')) execFileSync('npm', [/*INSTALL*/'ci'], { cwd: join(root, 'typescript') }); execFileSync('npm', ['run', 'build'], { cwd: join(root, 'typescript') }); writeFileSync(join(home, 'before'), was); stop(); start() };
// A gateway with a door: over HTTP by its header, over its socket by the first thing said. Frames here are short.
const serve = (port, token, up) => {
  setTimeout(() => process.exit(), /*LIFE*/ 180_000); // Longer than any test may take. When the tests are killed, nobody else ends it.
  const may = said => !token || said === token;
  const s = createServer((q, r) => {
    const know = (q.headers.authorization ?? '').replace('Bearer ', '');
    if (q.url === '/health') return r.end('{"checks":{"gateway":true}}');
    r.statusCode = /*DOOR*/ may(know) ? 200 : 401; r.end('{"checks":{"gateway":true}}');
  });
  s.on('upgrade', (q, c) => {
    c.on('error', () => {});
    c.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\\r\\n\\r\\n');
    c.on('data', b => { if ((b[0] & 15) !== 1) return; const n = b[1] & 127, o = n === 126 ? 4 : 2, len = n === 126 ? b.readUInt16BE(2) : n;
      const f = JSON.parse(Buffer.from(b.subarray(o + 4, o + 4 + len)).map((x, i) => x ^ b[o + i % 4]).toString());
      const know = f.params.auth?.token ?? '', ok = /*SOCKET*/ f.method === 'connect' && /*APPROVED*/ f.params.client?.id === 'cli' && may(know), p = Buffer.from(JSON.stringify({ type: 'res', id: f.id, ok }));
      c.write(Buffer.concat([Buffer.from([129, p.length]), p])); });
  });
  s.listen(port, '127.0.0.1', up);
};
const lan = () => { /*LAN*/ secure(JSON.parse(readFileSync(join(root, 'cert.json'))), (q, r) => r.end('{}')).listen(JSON.parse(readFileSync(join(home, 'config.json'))).lan.port, '127.0.0.1') };
if (cmd === '--daemon') { /*DAEMON*/ setInterval(() => { if (existsSync(asked)) { rmSync(note, { force: true }); process.exit() } }, 50); if (existsSync(join(home, 'config.json'))) lan();
  serve(port, /*SERVICE*/ process.env.OPENRAPPTER_TOKEN, () => writeFileSync(note, JSON.stringify({ id: String(process.pid), build: git('rev-parse', 'HEAD').slice(0, 8) }))) }
const flag = name => process.argv[process.argv.indexOf(name) + 1];
if (cmd === 'gateway' && process.argv.includes('--token')) serve(Number(flag('--port')), flag('--token'));
else if (cmd === 'gateway') arg === 'stop' ? stop() : start();
const busy = () => /*LEASE*/ existsSync(join(home, 'leases', 'gateway.json')) || /*CARD*/ existsSync(join(home, 'needs')) && readdirSync(join(home, 'needs')).length > 0;
const alive = () => fetch('http://127.0.0.1:' + port).then(() => true, () => false);
const wait = ms => new Promise(done => setTimeout(done, ms));
if (cmd === 'doctor') console.log('Git    PASS  there\\nKeys   FAIL  none\\n' + /*DOCTOR*/ 'Results: done');
if (cmd === 'update') { /*UPDATE*/ if (arg === '--rollback') to(readFileSync(join(home, 'before'), 'utf8')); else if (busy()) process.exitCode = 1; else {
  git('fetch', '--quiet', 'origin', 'main'); const was = git('rev-parse', 'HEAD'); to('FETCH_HEAD');
  await wait(1000); /*WATCH*/ for (let i = 0; i < 12; i++) { if (!await alive()) { to(was); process.exitCode = 1; break } await wait(250) } } }
`;

/** Each takes many seconds and mostly waits, in a folder and on ports of its own: so they run in files of their own, side by side. */
export const trials = (part: 'whole' | 'doors' | 'updaters' | 'rest') => describe.skipIf(process.platform === 'win32')('a live trial', () => {
  let root: string, tree: string, dir: string, base: string, cert: string;
  beforeAll(async () => { const made = await generate([{ name: 'commonName', value: 'x' }], { keySize: 2048 }); cert = JSON.stringify({ key: made.private, cert: made.cert }); });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', tree, ...args], { encoding: 'utf8' }).trim();
  const source = () => join(tree, 'typescript', 'program.mjs');
  const change = (what: string, into: string) => writeFileSync(source(), readFileSync(source(), 'utf8').replace(what, into));
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 't-')));
    tree = join(root, 'tree'); dir = join(root, 'm');
    mkdirSync(join(tree, 'typescript', 'src', 'lan'), { recursive: true });
    writeFileSync(join(tree, 'typescript', 'src', 'lan', 'discovery.ts'), '// OPENRAPPTER_LAN_ALONE');
    writeFileSync(join(tree, 'typescript', 'src', 'index.ts'), '\n');
    writeFileSync(join(tree, 'cert.json'), cert);
    writeFileSync(join(tree, 'typescript', 'package-lock.json'), JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'x', version: '1.0.0' } } }));
    mkdirSync(dir);
    writeFileSync(join(tree, '.gitignore'), 'node_modules/\ndist\n');
    writeFileSync(join(tree, 'typescript', 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', type: 'module',
      scripts: { build: 'mkdir -p dist "$OPENRAPPTER_HOME" && cat program.mjs src/index.ts > dist/index.js' } }));
    writeFileSync(source(), program);
    execFileSync('git', ['init', '-q', '-b', 'main', tree]);
    git('add', '-A'); git('commit', '-qm', 'main');
    base = git('rev-parse', 'HEAD');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

  if (part === 'whole') {
  it('takes a change with the real commands, updates once more with it, and goes back; the tree and the machine stay as they were', async () => {
    change('Git    PASS  there', 'Git    PASS  here');
    writeFileSync(join(tree, 'new.txt'), 'new');
    writeFileSync(join(tree, 'scratch.txt'), 'mine');
    writeFileSync(join(tree, '.git', 'info', 'exclude'), 'scratch.txt\n');
    const before = git('status', '--porcelain');
    const done = await liveTrial(tree, base, dir);
    expect(done).toEqual({ ran: ['main updated itself to the change, and its gateway answers', 'doctor finds nothing that was not there before',
      'it went back to main, which reads what the change wrote', 'main took the change again',
      'no update while the gateway is reserved', 'no update while a card needs the gateway', 'the change installed dependencies and updated itself once more',
      'a gateway with a token lets in nobody without it, and no app that nobody approved', 'a build that dies soon after it came up is put back'] });
    expect(['new.txt', 'scratch.txt'].map(file => existsSync(join(dir, 'install', file)))).toEqual([true, false]);
    expect([git('status', '--porcelain'), git('rev-parse', 'HEAD')]).toEqual([before, base]);
    expect(askedFor(dir)).toContain('launchctl kickstart the-owners'); // It asked, and got the stand-in.
    expect(execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8', maxBuffer: 2 ** 26 })).not.toContain(`${dir}/`);
  });

  it('works on a clone that borrows its objects', async () => {
    const borrowed = join(root, 'b');
    execFileSync('git', ['clone', '-q', '--shared', tree, borrowed]);
    writeFileSync(join(borrowed, 'new.txt'), 'new');
    expect(await liveTrial(borrowed, base, dir)).not.toHaveProperty('unsure');
  });

  it('touches nothing that a link in the tree leads to, and ends only what is its own, also behind a link', async () => {
    const others = join(root, 'others');
    mkdirSync(others); writeFileSync(join(others, 'precious'), 'x');
    symlinkSync(others, join(tree, 'typescript', 'node_modules'));
    writeFileSync(join(tree, 'typescript', 'package-lock.json'), `${readFileSync(join(tree, 'typescript', 'package-lock.json'), 'utf8')}\n`);
    change("arg === 'stop' ? stop() : start()", "arg === 'stop' ? 0 : start()"); // It does not end by itself.
    symlinkSync(root, `${root}-link`);
    const watcher = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', join(dir, 'called.log')], { stdio: 'ignore' });
    try {
      const done = await liveTrial(tree, base, join(`${root}-link`, 'm'));
      expect(done.failed).toBeUndefined();
      expect(existsSync(join(others, 'precious'))).toBe(true);
      expect(watcher.exitCode ?? watcher.signalCode).toBeNull();
      expect(execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8', maxBuffer: 2 ** 26 })).not.toContain(`${dir}/install`);
    } finally { watcher.kill(); rmSync(`${root}-link`); }
  });
  }

  const fail = (all: [string, string, string, RegExp][]) => it.each(all)('fails for %s', async (_, what, into, says) => {
    if (what) change(what, into); else writeFileSync(join(tree, 'typescript', 'src', 'lan', 'discovery.ts'), '');
    const done = await liveTrial(tree, base, dir, 60_000); // 45 seconds were too few once, on a busy machine.
    expect(says.source.startsWith('^setting') ? done.unsure : done.failed).toMatch(says);
    expect(execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8', maxBuffer: 2 ** 26 })).not.toContain(`${dir}/`);
  });

  if (part === 'doors') fail([
    ['a gateway that ends at once', '/*DAEMON*/', 'process.exit(1);', /^updating to the change: /],
    ['a door that is open to everybody', '/*DOOR*/', 'true ||', /^refusing what it must: the gateway: a caller without a token is let in/],
    ['a door that takes any token', '/*DOOR*/', 'know ||', /^refusing what it must: the gateway: a caller with a wrong token is let in/],
    ['a door that nobody gets through', '/*DOOR*/', 'false &&', /^refusing what it must: the gateway: the right token is answered with 401/],
    ['a socket that is open to everybody', '/*SOCKET*/', "f.method === 'connect' ||", /^refusing what it must: the gateway: its socket lets in a caller without/],
    ['a socket that lets in an app nobody approved', "/*APPROVED*/ f.params.client?.id === 'cli'", 'true', /^refusing what it must: the gateway: its socket lets in an app that nobody/],
    ['a socket that answers before anybody signed in', '/*SOCKET*/', "f.method !== 'connect' ||", /^refusing what it must: the gateway: its socket answers a caller/],
    ['a service that does not know its token', '/*SERVICE*/', '"" &&', /^refusing what it must: the gateway as a service: a caller without a token is let in/],
  ]);

  if (part === 'updaters') fail([
    ['a fault doctor did not see before', '/*DOCTOR*/', '\'Port   FAIL  taken\\n\' +', /^doctor on the change: .*Port/],
    ['an updater that minds no reservation', '/*LEASE*/', 'false &&', /^refusing what it must: no update while the gateway is reserved/],
    ['an updater that restarts the gateway and then refuses', '/*LEASE*/', '(stop(), start(), false) ||', /^refusing what it must: .*restarted all the same/],
    ['an updater that minds no card', '/*CARD*/', 'false &&', /^refusing what it must: no update while a card needs/],
    ['an updater that does not watch what it took', '/*WATCH*/', 'if (true) process.exit(0);', /^refusing what it must: a build that dies/],
    ['a side for the pack that does not come up', '/*LAN*/', 'return;', /^updating to the change: its side for the pack/],
    ['an updater that cannot install dependencies', '/*INSTALL*/', '"no-such",', /^updating from the change: /],
    ['a change that would go onto the network', '', '', /^setting up the member: the change does not know how to stay alone/],
    ['an updater that does nothing', '/*UPDATE*/', 'if (arg !== "--rollback") process.exit(0);', /^updating from the change: .*runs build/],
    ['an updater that cannot go back', '/*UPDATE*/', 'if (arg === "--rollback") process.exit(1);', /^going back: /],
  ]);

  if (part === 'rest') {
  it('tells a fault of the change from one of the machine', async () => {
    symlinkSync(root, join(tree, 'way-out'));
    expect((await liveTrial(tree, base, dir)).unsure).toMatch(/has a link/);
    rmSync(join(tree, 'way-out')); rmSync(join(tree, 'typescript', 'package-lock.json')); rmSync(dir, { recursive: true }); mkdirSync(dir);
    expect((await liveTrial(tree, base, dir)).failed).toMatch(/list of dependencies/);
  });

  it('leaves nothing running of a command whose time is up', async () => {
    writeFileSync(join(tree, 'typescript', 'package.json'), readFileSync(join(tree, 'typescript', 'package.json'), 'utf8').replace('mkdir -p dist', 'sleep 47.11; mkdir -p dist'));
    git('commit', '-qam', 'slow');
    expect((await liveTrial(tree, git('rev-parse', 'HEAD'), dir, 4_000)).unsure).toMatch(/did not end in time/);
    expect(execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8', maxBuffer: 2 ** 26 })).not.toMatch(/^sleep 47\.11/m);
  });

  it('does not take a build that was never started for one that was put back', async () => {
    change('/*WATCH*/', 'if (true) process.exit(0);');
    writeFileSync(join(tree, 'typescript', 'package.json'), readFileSync(join(tree, 'typescript', 'package.json'), 'utf8').replace('mkdir -p dist', "! grep -q came-up src/index.ts && mkdir -p dist"));
    expect(await liveTrial(tree, base, dir, 45_000)).toMatchObject({ unsure: expect.stringContaining('never started') });
  });

  it('says nothing about a change when its time is up', async () => {
    change('/*DOCTOR*/', 'await new Promise(done => setTimeout(done, 30_000)), ');
    expect(await liveTrial(tree, base, dir, 9_000)).toMatchObject({ unsure: expect.stringMatching(/^the time was up|^setting up/) });
  });

  it.skipIf(process.platform !== 'darwin')('keeps what goes by its full path inside', () => {
    const env = memberEnv(dir, 20_001), out = join(root, 'out');
    const sh = (line: string) => { const [cmd, ...args] = boxed(dir, ['/bin/sh', '-c', line]); try { return execFileSync(cmd, args, { env, cwd: dir, encoding: 'utf8', stdio: 'pipe' }); } catch { return 'refused'; } };
    expect(sh('echo x > in && cat in')).toBe('x\n');
    expect(sh(`echo x > '${out}'`)).toBe('refused');
    expect(existsSync(out)).toBe(false);
    for (const line of ['/bin/launchctl version', '/usr/bin/osascript -e 1', '/usr/bin/security list-keychains', `ls '${homedir()}'`, `kill -0 ${process.pid}`]) expect(sh(line), line).toBe('refused');
  });

  it('ends at once when it is told to, blames nobody and leaves nothing running', async () => {
    const stop = new AbortController();
    const done = await liveTrial(tree, base, dir, 60_000, () => stop.abort(), stop.signal);
    expect(done).toEqual({ ran: ['main updated itself to the change, and its gateway answers'], unsure: 'stopped by hand' });
    expect(execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8', maxBuffer: 2 ** 26 })).not.toContain(`${dir}/`);
  });

  it.each([['--daemon'], ['gateway', '--port', '0', '--token', 'x']])('leaves no gateway for good when these tests are killed: %s ends by itself', async (...args) => {
    change('/*LIFE*/ 180_000', '2000');
    const entry = join(tree, 'typescript', 'dist', 'index.js');
    cpSync(source(), entry);
    const gateway = spawn(process.execPath, [entry, ...args], { env: { ...memberEnv(dir, 0), OPENRAPPTER_HOME: dir }, stdio: 'ignore' });
    try {
      const ended = new Promise(done => gateway.once('exit', (code, signal) => done(code ?? signal)));
      expect(await Promise.race([ended, new Promise(done => setTimeout(done, 20_000, 'still runs'))])).toBe(0);
      if (args[0] === '--daemon') expect(existsSync(join(dir, 'gateway-run.json'))).toBe(true); // It was up, and nobody stopped it.
    } finally { gateway.kill('SIGKILL'); }
  });

  it('gives the member nothing of the owner\'s environment', () => {
    process.env.TELEGRAM_BOT_TOKEN = 'x';
    try {
      const env = memberEnv(dir, 20_001);
      expect(Object.keys(env).filter(name => !/proxy$|registry$|EXTRA_CA_CERTS$/i.test(name)).sort()).toEqual(['CI', 'GIT_CONFIG_NOSYSTEM', 'GIT_TERMINAL_PROMPT', 'HOME', 'LANG', 'OPENRAPPTER_HOME', 'OPENRAPPTER_KEEP_BRAINSTEM',
        'OPENRAPPTER_LAN_ALONE', 'OPENRAPPTER_PORT', 'PATH', 'TMPDIR', 'npm_config_prefer_offline']);
      expect(unsafe(env, dir)).toBeUndefined();
    } finally { delete process.env.TELEGRAM_BOT_TOKEN; }
  });

  it('is not started when a real program, home or port would be used', () => {
    const env = memberEnv(dir, 20_001);
    rmSync(join(dir, 'bin', standIns[0]));
    expect(unsafe(env, dir)).toBe(`${standIns[0]} would be the real one`);
    cpSync(join(dir, 'bin', standIns[1]), join(dir, 'bin', standIns[0]));
    expect(unsafe({ ...env, HOME: root }, dir)).toMatch(/HOME/);
    expect(unsafe({ ...env, OPENRAPPTER_LAN_ALONE: undefined }, dir)).toMatch(/network/);
    expect(unsafe({ ...env, OPENRAPPTER_PORT: '18790' }, dir)).toMatch(/port/);
    expect(unsafe({ ...env, OPENRAPPTER_PORT: undefined }, dir)).toMatch(/port/);
  });

  it.each([
    ['its own port', '/*DAEMON*/', 'process.exit(1)'],
    ['the one of its side for the pack', '/*LAN*/', 'return'],
  ])('starts the gateway of main again, on other ports, when another program took %s first', async (_, where, ends) => {
    change(where, `if (!existsSync(join(home, 'taken'))) { writeFileSync(join(home, 'taken'), readFileSync(join(home, 'config.json'), 'utf8')); ${ends} }`);
    git('commit', '-qam', 'its port is taken once');
    writeFileSync(join(tree, 'new.txt'), 'new');
    expect((await liveTrial(tree, git('rev-parse', 'HEAD'), dir, 70_000)).ran).toContain('main updated itself to the change, and its gateway answers');
    expect(readFileSync(join(dir, 'h', 'taken'), 'utf8')).not.toBe(readFileSync(join(dir, 'h', 'config.json'), 'utf8'));
  });
  }
});

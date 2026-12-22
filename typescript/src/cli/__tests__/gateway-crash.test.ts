import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findings } from '../../findings/index.js';
import { crashNote } from '../gateway.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));

describe('a crash of the running gateway', () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'gateway-crash-')); });
  afterEach(() => { rmSync(home, { recursive: true, force: true }); });

  /** Run the real command, and break it from inside once it is up. */
  async function crash(statement: string) {
    const fault = join(home, 'fault.mjs');
    writeFileSync(fault, `import { existsSync } from 'node:fs';
const timer = setInterval(() => {
  if (!existsSync(${JSON.stringify(join(home, 'gateway-run.json'))})) return;
  clearInterval(timer);
  breakIt();
}, 50);
function breakIt() { ${statement} }
`);
    const child = spawn(process.execPath,
      ['--import', 'tsx', '--import', pathToFileURL(fault).href, 'src/index.ts', 'gateway', '--port', '0'], {
        cwd: root, stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, OPENRAPPTER_HOME: home },
      });
    let stderr = '';
    child.stderr.on('data', data => { stderr += data; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 50_000);
    const code = await new Promise(done => child.once('close', done));
    clearTimeout(timer);
    return { code, stderr };
  }

  it('is written down with its reason, counted when it repeats, and exits non-zero', async () => {
    for (const attempt of [1, 2]) {
      const { code, stderr } = await crash(`void Promise.reject(new TypeError('discarded ${attempt}'));`);
      expect(code, stderr).toBe(1);
      expect(stderr).toContain(`discarded ${attempt}`);
    }
    const list = findings(home);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: 'crash', count: 2 });
    expect(list[0].subject).toMatch(/^TypeError at breakIt \([^/\\]+[/\\]fault\.mjs\)$/);
    expect(list[0].detail).toMatch(/^TypeError: discarded 2 at breakIt \([^/\\]+[/\\]fault\.mjs:\d+:\d+\)/);
    expect(existsSync(join(home, 'gateway-run.json'))).toBe(false);
  }, 120_000);

  it('is written down when what was thrown is not an error', async () => {
    const { code, stderr } = await crash('throw Object.create(null);');
    expect(code, stderr).toBe(1);
    expect(findings(home)).toMatchObject([{ kind: 'crash', subject: 'Thrown value' }]);
  }, 60_000);
});

describe('what a crash is called', () => {
  const own = fileURLToPath(new URL('../../../', import.meta.url));
  const failed = (message: unknown, ...frames: string[]) =>
    Object.assign(new TypeError('x'), { message, stack: `TypeError: x\n${frames.map(f => `    at ${f}`).join('\n')}` });

  it('names our own place, and drops only what others installed', () => {
    const lan = crashNote(failed('a', `send (${own}node_modules/ws/lib/a.js:1:2)`, `node:events:5:1`, `reply (${own}dist/lan/server.js:10:5)`));
    const slack = crashNote(failed('a', `post (${own}dist/channels/slack.js:7:1)`));
    expect(lan.subject).toBe('TypeError at reply (lan/server.js)');
    expect(slack.subject).toBe('TypeError at post (channels/slack.js)');
  });

  it('keeps nothing of a path with spaces, and no token', () => {
    const { subject, detail } = crashNote(failed(`request to https://api.telegram.org/bot123456789:${'A'.repeat(35)}/send?token=abc failed for https://bob:pw@host.invalid/x`,
      `run (/Us` + `ers/Ann Lee/My App/lan/server.js:1:2)`, `file:///opt/a b/lan/find.js:3:4`));
    expect(subject).toBe('TypeError at run (lan/server.js)');
    expect(detail).toBe('TypeError: request to https://api.telegram.org/bot…/send?… failed for https://…@host.invalid/x at run (lan/server.js:1:2) at lan/find.js:3:4');
  });

  it('survives a message that is not text', () => {
    expect(crashNote(failed({ toString: () => 'odd' }, `x (${own}dist/a/b.js:1:1)`)).detail).toContain('TypeError: odd');
  });

  it('knows our own place in a copy installed by npm, as Node writes it', () => {
    // On Windows, and wherever the path has a space, the address of a module does not look like its path.
    for (const root of [process.platform === 'win32' ? 'file:///C:/Us' + 'ers/Ann%20Lee/npm/node_modules/openrappter/' : 'file:///opt/my%20tools/lib/node_modules/openrappter/']) {
      const subject = (frame: string) => crashNote(failed('a', `send (${root}node_modules/ws/a.js:1:2)`, frame), root).subject;
      expect(subject(`reply (${root}dist/lan/server.js:10:5)`)).toBe('TypeError at reply (lan/server.js)');
      expect(subject(`post (${root}dist/channels/slack.js:7:1)`)).toBe('TypeError at post (channels/slack.js)');
      expect(subject(`post (${fileURLToPath(root)}dist/channels/slack.js:7:1)`)).toBe('TypeError at post (channels/slack.js)');
    }
  });
});

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findings } from '../../findings/index.js';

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

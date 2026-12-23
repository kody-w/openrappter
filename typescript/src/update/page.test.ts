import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// scripts/build-page.mjs, in a copy built beside a running one, on a machine that has no npm: every real build fails.
describe.skipIf(process.platform === 'win32')('the control panel in a build', () => {
  let root: string, stage: string, tree: string;
  const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const git = (...args: string[]) => execFileSync('git', ['-C', stage, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  const build = (...args: string[]) => {
    const { CI: _, ...env } = process.env;
    return spawnSync(process.execPath, [join(stage, 'scripts', 'build-page.mjs'), ...args], { encoding: 'utf8', env: { ...env, PATH: join(root, 'bin') } });
  };
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'page-')));
    stage = join(root, '.update-stage', 'typescript');
    put(join(stage, 'ui', 'package.json'), '{}');
    mkdirSync(join(stage, 'scripts'));
    copyFileSync(fileURLToPath(new URL('../../scripts/build-page.mjs', import.meta.url)), join(stage, 'scripts', 'build-page.mjs'));
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'one');
    tree = git('rev-parse', 'HEAD:./ui');
    mkdirSync(join(root, 'bin'));
    symlinkSync(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), join(root, 'bin', 'git'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const live = (source: string) => { put(join(root, 'typescript/dist/ui/index.html'), 'running now'); put(join(root, 'typescript/dist/ui/.source'), source); };
  const page = () => existsSync(join(stage, 'dist/ui/index.html')) ? readFileSync(join(stage, 'dist/ui/index.html'), 'utf8') : undefined;

  it('is taken from the running copy when nothing in it changed', () => {
    live(tree);
    expect(build('--must')).toMatchObject({ status: 0, stdout: 'Control panel: unchanged.\n' });
    expect(page()).toBe('running now');
  });

  it('never keeps the gateway from being built: the page of before stays', () => {
    live('another tree');
    const done = build();
    expect(done.status).toBe(0);
    expect(done.stderr).toContain('the one of before is used');
    expect(page()).toBe('running now');
  });

  it('says so when there is none, and fails only when asked to', () => {
    const done = build();
    expect(done.status).toBe(0);
    expect(done.stderr).toContain('npm run build:page');
    expect(page()).toBeUndefined();
    expect(build('--must').status).toBe(1);
  });
});

it('takes every package from the public registry, checked by a strong sum', () => {
  // A machine with a registry of its own writes that one's address into the lock file: private, and out of reach for others.
  for (const file of ['package-lock.json', 'ui/package-lock.json']) {
    const { packages } = JSON.parse(readFileSync(join(process.cwd(), file), 'utf8')) as { packages: Record<string, { resolved?: string; integrity?: string }> };
    const odd = Object.entries(packages).filter(([, p]) => p.resolved && (!p.resolved.startsWith('https://registry.npmjs.org/') || !p.integrity?.startsWith('sha512-')));
    expect(odd.map(([name]) => `${file}: ${name}`)).toEqual([]);
  }
});

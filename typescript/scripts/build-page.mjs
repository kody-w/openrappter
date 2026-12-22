/**
 * The control panel: the web page the gateway shows (ui/), built into dist/ui, so that it is swapped, kept and put back
 * together with the program it belongs to. Part of `npm run build`. A machine that cannot build it (no network) still
 * gets its gateway: then the page of before is used, or none, and this says so. With --must it fails instead.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const must = process.argv.includes('--must');
const ts = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ui = join(ts, 'ui'), out = join(ts, 'dist', 'ui'), mark = '.source';
const win = process.platform === 'win32';
// Windows starts .cmd files only through its shell, which splits at spaces.
const run = (cmd, args, cwd) => execFileSync(win ? `${cmd}.cmd` : cmd, win ? args.map(arg => /\s/.test(arg) ? `"${arg}"` : arg) : args, { cwd, stdio: 'pipe', encoding: 'utf8', timeout: 5 * 60_000, shell: win, windowsHide: true });
const source = () => {
  try { return execFileSync('git', ['-C', ts, 'rev-parse', 'HEAD:./ui'], { encoding: 'utf8', stdio: 'pipe', windowsHide: true }).trim(); } catch { return ''; }
};
/** The page of the copy this one is built beside (update/index.ts). */
const stage = ts.split(sep).at(-2) === '.update-stage' ? join(ts, '..', '..', 'typescript', 'dist', 'ui') : undefined;

if (!existsSync(join(ui, 'package.json')) || process.env.CI && !must) process.exit(0);
const id = source();
try {
  if (stage && id && existsSync(join(stage, 'index.html')) && existsSync(join(stage, mark)) && readFileSync(join(stage, mark), 'utf8') === id) {
    cpSync(stage, out, { recursive: true });
    console.log('Control panel: unchanged.');
  } else {
    if (!existsSync(join(ui, 'node_modules'))) run('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts'], ui);
    run('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir'], ui);
    if (!existsSync(join(out, 'index.html'))) throw new Error('it has no index.html');
    writeFileSync(join(out, mark), id);
    console.log('Control panel: built.');
  }
} catch (error) {
  // npm's last lines say where its log is; the first ones say what is wrong.
  const lines = String(error.stderr || error.message).split('\n').map(line => line.replace(/^npm (error|ERR!)( code)?\s*/, '').trim()).filter(Boolean);
  const why = (error.stderr?.includes('npm ') ? lines.slice(0, 2).join(': ') : lines.at(-1) ?? 'unknown').slice(0, 200);
  if (must) { console.error(`Control panel not built: ${why}`); process.exit(1); }
  rmSync(out, { recursive: true, force: true });
  if (stage && existsSync(join(stage, 'index.html'))) cpSync(stage, out, { recursive: true });
  console.warn(`Control panel not built (${why}); ${existsSync(out) ? 'the one of before is used' : 'the gateway runs without it. Later: npm run build:page in typescript/'}.`);
}

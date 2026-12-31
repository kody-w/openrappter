// An update stops the gateway and starts the new one itself. When the updater dies in between (the system ends it, somebody
// closes its window), nobody else would: the services start a gateway again only after a crash. So the updater starts this
// first (src/update/index.ts, guard). It does nothing as long as the updater lives, and goes when that says it is done.
// Usage: node finish-update.cjs <pid of the updater> <id> <typescript folder> [files: put them back, and start nothing]
const fs = require('node:fs');
const { join } = require('node:path');
const { connect } = require('node:net');
const { spawnSync } = require('node:child_process');

const [pid, id, ts, only] = process.argv.slice(2);
const home = process.env.OPENRAPPTER_HOME;
const marker = join(home, 'update', 'guard');
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } };
const parsed = file => { try { return JSON.parse(read(file)); } catch { return undefined; } };
const sleep = ms => new Promise(done => setTimeout(done, ms));
/** Windows refuses to move or remove what a virus scanner or a program that is just ending still holds. Nobody comes after this one, so it waits.
 * Meanwhile another updater may begin: before every try it is asked whether this is still ours to do. */
async function patient(may, what) {
  for (const until = Date.now() + 30_000; may(); await sleep(300)) try { return what(); } catch (error) {
    if (!['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code) || Date.now() > until) return say(`This could not be done: ${error.message}`);
  }
}
/** Gone, or another updater is at work, with one of these of its own. */
const over = () => read(marker) !== id;
const move = (from, to) => patient(() => !over() && fs.existsSync(from) && !fs.existsSync(to), () => fs.renameSync(from, to));
const done = () => patient(() => !over(), () => fs.rmSync(marker, { force: true }));
const lives = () => { try { process.kill(Number(pid), 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const run = () => parsed(join(home, 'gateway-run.json'));
const first = run();
const port = first?.port ?? Number(process.env.OPENRAPPTER_PORT || 18790);
const stamp = () => read(join(ts, 'dist', '.build'))?.trim();
const notes = join(home, 'update', 'state.json');
/** The new files lie there, and the gateway that answers is still the one from before (as leftBehind in src/update/index.ts). A build
 * this copy never had is another copy's gateway. */
const old = () => {
  const { build } = run() ?? {}, now = stamp(), s = parsed(notes) ?? {};
  return !!build && !!now && !now.startsWith(build) && [s.moving?.from, s.applied?.from, ...Object.keys(s.bad ?? {})].some(sha => sha?.startsWith(build));
};
const held = () => new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port });
  const end = is => { socket.destroy(); done(is); };
  socket.setTimeout(1000, () => end(false)).once('connect', () => end(true)).once('error', () => end(false));
});
/** A gateway of this copy that has not begun to listen: a large home takes minutes, and a second one beside it would fight over the port. */
const flat = text => text.replace(/\\/g, '/').toLowerCase();
function daemons() {
  const { stdout } = process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Where-Object CommandLine | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 2 ** 26 })
    : spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 5000, maxBuffer: 2 ** 26 });
  return flat(stdout ?? '').split('\n').filter(line => line.includes(`${flat(ts)}/dist/index.js`) && line.includes(' --daemon')).map(line => Number(line.trim().split(/\s+/)[0]));
}
/** The same for a copy from npm, which carries no build: the gateway that answers is the version that lies beside now. */
const beside = join(ts, '..', '.openrappter-previous'), undone = join(ts, '..', '.openrappter-failed'); // One folder each.
const release = at => parsed(join(at, 'package.json'))?.version;
async function elder() {
  if (old()) return true;
  if (run()?.build || ![beside, undone].some(at => fs.existsSync(at))) return false;
  try {
    const { version } = await (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) })).json();
    return !!version && version !== release(ts) && [beside, undone].some(at => release(at) === version);
  } catch { return false; }
}
const before = daemons(); // Those are not the next one coming up.
const coming = () => daemons().some(it => !before.includes(it));
/** Somebody else works on the gateway. It is theirs until they are done. */
const reserved = () => { const l = parsed(join(home, 'leases', 'gateway.json')); return !!l && l.until > Date.now(); };
const gateway = action => spawnSync(process.execPath, [join(ts, 'dist', 'index.js'), 'gateway', action],
  { stdio: 'inherit', windowsHide: true, timeout: 300_000, env: { ...process.env, OPENRAPPTER_FINISHING: '1' } }).status;
const say = text => console.log(`${new Date().toISOString()} ${text}`);

const modules = join(ts, 'node_modules');
/** Whatever is missing, from where the updater had put it. */
async function back() {
  if (!fs.existsSync(ts)) for (const at of [beside, undone]) if (fs.existsSync(join(at, 'dist', 'index.js'))) { await move(at, ts); break; }
  await move(join(ts, 'dist.previous'), join(ts, 'dist'));
  await move(`${modules}.previous`, modules);
}

(async () => {
  while (lives()) { if (over()) return; await sleep(500); }
  if (over()) return;
  say(`The updater (${pid}) ended before it was done.`);
  // Cut short between two moves: the old files belong together, and the next update goes on from there.
  const { moving } = parsed(notes) ?? {};
  await back();
  if (!over() && moving?.modules && stamp() !== moving.to && fs.existsSync(`${modules}.previous`)) try {
    fs.rmSync(`${modules}.failed`, { recursive: true, force: true });
    fs.renameSync(modules, `${modules}.failed`);
    fs.renameSync(`${modules}.previous`, modules);
    const state = parsed(notes); // As it is now: the gateway writes there too.
    if (state?.moving) {
      delete state.moving.modules;
      fs.writeFileSync(`${notes}.finish`, JSON.stringify(state, null, 2), { mode: 0o600 });
      fs.renameSync(`${notes}.finish`, notes);
    }
    fs.rmSync(`${modules}.failed`, { recursive: true, force: true });
  } catch (error) { // Windows keeps what is in use. The update that comes next sees to it.
    if (!fs.existsSync(modules)) await move(`${modules}.failed`, modules);
    say(`The dependencies could not be put back yet: ${error.message}`);
  }
  // What it had reserved, nobody uses any more.
  for (const thing of ['install', 'gateway']) {
    const file = join(home, 'leases', `${thing}.json`);
    await patient(() => parsed(file)?.who === `update-${pid}`, () => fs.rmSync(file, { force: true }));
  }
  if (over()) return;
  if (only === 'files') return void await done(); // It did not run before either.
  // Was the old gateway told to stop? Then it is waited for. Without a word of that it may be stopping all the same, or just run on.
  const told = first?.id && fs.existsSync(join(home, `stop-${first.id}.json`));
  for (const until = Date.now() + (told ? 180_000 : await elder() ? 15_000 : 60_000); Date.now() < until && first && run()?.id === first.id; await sleep(500)) if (over()) return;
  // A service or a person may be starting it already. So may this updater have, just before it died.
  let quiet = Date.now(), starts = 0, again = 0;
  for (const until = Date.now() + 3_600_000; Date.now() < until && !over(); await sleep(1000)) {
    if (await held()) {
      if (again || !await elder()) break;
      await sleep(5000); // One that has just come up writes down a moment later what it is.
      if (!await elder() || over()) break;
      if (reserved()) continue;
      if (gateway('restart') === 75) await sleep(60_000); // A card is open that a restart would lose.
      else again++;
      quiet = Date.now();
    } else if (Date.now() - quiet > (starts ? 30_000 : 12_000) && !reserved()) {
      if (coming()) { await sleep(5000); continue; }
      if (starts++ > 2) break;
      await back(); // What was still held then may be free now.
      if (over() || reserved()) continue;
      gateway('start');
      quiet = Date.now();
    }
  }
  say(await held() ? 'The gateway runs.' : 'The gateway does not run.');
  await done();
})();

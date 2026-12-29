// An update stops the gateway and starts the new one itself. When the updater dies in between (the system ends it, somebody
// closes its window), nobody else would: the services start a gateway again only after a crash. So the updater starts this
// first (src/update/index.ts, guard). It does nothing as long as the updater lives, and goes when that says it is done.
// Usage: node finish-update.cjs <pid of the updater> <id> <typescript folder>
const fs = require('node:fs');
const { join } = require('node:path');
const { connect } = require('node:net');
const { spawnSync } = require('node:child_process');

const [pid, id, ts] = process.argv.slice(2);
const home = process.env.OPENRAPPTER_HOME;
const marker = join(home, 'update', 'guard');
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } };
const parsed = file => { try { return JSON.parse(read(file)); } catch { return undefined; } };
const sleep = ms => new Promise(done => setTimeout(done, ms));
/** Gone, or another updater is at work, with one of these of its own. */
const over = () => read(marker) !== id;
const lives = () => { try { process.kill(Number(pid), 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const run = () => parsed(join(home, 'gateway-run.json'));
const first = run();
const port = first?.port ?? Number(process.env.OPENRAPPTER_PORT || 18790);
const stamp = () => read(join(ts, 'dist', '.build'))?.trim();
/** The new files lie there, and the gateway that answers is still the one from before. */
const old = () => { const { build } = run() ?? {}, now = stamp(); return !!build && !!now && !now.startsWith(build); };
const held = () => new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port });
  const end = is => { socket.destroy(); done(is); };
  socket.setTimeout(1000, () => end(false)).once('connect', () => end(true)).once('error', () => end(false));
});
/** A gateway of this copy that has not begun to listen: a large home takes minutes, and a second one beside it would fight over the port. */
const flat = text => text.replace(/\\/g, '/').toLowerCase();
function coming() {
  const { stdout } = process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Process | Where-Object CommandLine).CommandLine'], { encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 2 ** 26 })
    : spawnSync('ps', ['-axo', 'command='], { encoding: 'utf8', timeout: 5000, maxBuffer: 2 ** 26 });
  return flat(stdout ?? '').split('\n').some(line => line.includes(`${flat(ts)}/dist/index.js`) && line.includes(' --daemon'));
}
/** Somebody else works on the gateway. It is theirs until they are done. */
const reserved = () => { const l = parsed(join(home, 'leases', 'gateway.json')); return !!l && l.until > Date.now(); };
const gateway = action => spawnSync(process.execPath, [join(ts, 'dist', 'index.js'), 'gateway', action],
  { stdio: 'inherit', windowsHide: true, timeout: 300_000, env: { ...process.env, OPENRAPPTER_FINISHING: '1' } }).status;
const say = text => console.log(`${new Date().toISOString()} ${text}`);

(async () => {
  while (lives()) { if (over()) return; await sleep(500); }
  if (over()) return;
  say(`The updater (${pid}) ended before it was done.`);
  // What it had reserved, nobody uses any more.
  for (const thing of ['install', 'gateway']) {
    const file = join(home, 'leases', `${thing}.json`);
    if (parsed(file)?.who === `update-${pid}`) fs.rmSync(file, { force: true });
  }
  // Cut short between two moves: the old files belong together, and the next update goes on from there.
  const kept = join(home, 'update', 'state.json'), state = parsed(kept), modules = join(ts, 'node_modules');
  if (!fs.existsSync(join(ts, 'dist')) && fs.existsSync(join(ts, 'dist.previous'))) fs.renameSync(join(ts, 'dist.previous'), join(ts, 'dist'));
  if (!fs.existsSync(modules) && fs.existsSync(`${modules}.previous`)) fs.renameSync(`${modules}.previous`, modules);
  else if (state?.moving?.modules && stamp() !== state.moving.to && fs.existsSync(`${modules}.previous`)) try {
    fs.rmSync(`${modules}.failed`, { recursive: true, force: true });
    fs.renameSync(modules, `${modules}.failed`);
    fs.renameSync(`${modules}.previous`, modules);
    delete state.moving.modules;
    fs.writeFileSync(`${kept}.finish`, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(`${kept}.finish`, kept);
    fs.rmSync(`${modules}.failed`, { recursive: true, force: true });
  } catch (error) { // Windows keeps what is in use. The update that comes next sees to it.
    if (!fs.existsSync(modules)) fs.renameSync(`${modules}.failed`, modules);
    say(`The dependencies could not be put back yet: ${error.message}`);
  }
  // Was the old gateway told to stop? Then it is waited for. Without a word of that it may be stopping all the same, or just run on.
  const told = first?.id && fs.existsSync(join(home, `stop-${first.id}.json`));
  for (const until = Date.now() + (told ? 180_000 : old() ? 15_000 : 60_000); Date.now() < until && first && run()?.id === first.id; await sleep(500)) if (over()) return;
  // A service or a person may be starting it already. So may this updater have, just before it died.
  let quiet = Date.now(), starts = 0;
  for (const until = Date.now() + 3_600_000; Date.now() < until && !over(); await sleep(1000)) {
    if (await held()) {
      if (!old() || starts > 2) break;
      if (reserved()) continue;
      starts++;
      if (gateway('restart') === 75) { starts--; await sleep(60_000); } // A card is open that a restart would lose.
      quiet = Date.now();
    } else if (Date.now() - quiet > (starts ? 30_000 : 12_000) && !reserved()) {
      if (coming()) { await sleep(5000); continue; }
      if (starts++ > 2) break;
      gateway('start');
      quiet = Date.now();
    }
  }
  say(await held() ? 'The gateway runs.' : 'The gateway does not run.');
  if (!over()) fs.rmSync(marker, { force: true });
})();

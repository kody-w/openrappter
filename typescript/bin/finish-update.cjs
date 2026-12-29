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
const held = port => new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port });
  const end = is => { socket.destroy(); done(is); };
  socket.setTimeout(1000, () => end(false)).once('connect', () => end(true)).once('error', () => end(false));
});

(async () => {
  while (lives()) { if (over()) return; await sleep(500); }
  if (over()) return;
  console.log(`${new Date().toISOString()} The updater (${pid}) ended before it was done.`);
  // What it had reserved, nobody uses any more.
  for (const thing of ['install', 'gateway']) {
    const file = join(home, 'leases', `${thing}.json`);
    if (parsed(file)?.who === `update-${pid}`) fs.rmSync(file, { force: true });
  }
  // Cut short between taking the old files away and putting the new ones there: the old ones run, and the next update goes on.
  for (const name of ['node_modules', 'dist']) {
    const live = join(ts, name);
    if (!fs.existsSync(live) && fs.existsSync(`${live}.previous`)) fs.renameSync(`${live}.previous`, live);
  }
  // Was the old gateway told to stop? Then it is waited for. Without a word of that it may be stopping all the same, or just run on.
  const port = first?.port ?? Number(process.env.OPENRAPPTER_PORT || 18790);
  const told = first?.id && fs.existsSync(join(home, `stop-${first.id}.json`));
  for (const until = Date.now() + (told ? 180_000 : 20_000); Date.now() < until && first && run()?.id === first.id; await sleep(500)) if (over()) return;
  // A service or a person may be starting it already.
  for (const until = Date.now() + 12_000; Date.now() < until && !await held(port); await sleep(500)) if (over()) return;
  for (let i = 0; i < 5 && !over() && !await held(port); i++) {
    if (i) await sleep(10_000);
    const { status } = spawnSync(process.execPath, [join(ts, 'dist', 'index.js'), 'gateway', 'start'], { stdio: 'inherit', windowsHide: true, timeout: 120_000 });
    if (status === 0) { console.log(`${new Date().toISOString()} The gateway runs again.`); break; }
  }
  if (!over()) fs.rmSync(marker, { force: true });
})();

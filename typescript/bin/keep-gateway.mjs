// Windows has no launchd or systemd, so this small process does their part: it waits for the gateway, and starts it again
// unless it ended with code 0. The gateway starts it (src/cli/gateway.ts, keepGateway) and ends it when it stops on purpose.
// Usage: node keep-gateway.mjs <index.js> [first wait in ms]. Its standard input is a pipe the gateway holds: it ends with it.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [entry, first = '5000'] = process.argv.slice(2);
const home = process.env.OPENRAPPTER_HOME || join(homedir(), '.openrappter');
const port = Number(process.env.OPENRAPPTER_PORT ?? 18790);
/** Here from a crash until the gateway is up again. Whoever stops or starts the gateway meanwhile removes it, and this one gives way. */
const claim = join(home, 'gateway-keeper');
const id = randomUUID();
const mine = () => { try { return readFileSync(claim, 'utf8') === id; } catch { return false; } };
const held = () => new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port });
  const end = is => { socket.destroy(); done(is); };
  socket.setTimeout(1000, () => end(false)).once('connect', () => end(true)).once('error', () => end(false));
});

let began = Date.now();
let wait = Number(first);
await new Promise(done => process.stdin.on('error', done).on('close', done).resume());

for (;;) {
  // A run of ten minutes was a good one. One that ends at every start is tried after 5 s, 10 s, 20 s, up to a quarter of an hour.
  if (Date.now() - began > 600_000) wait = Number(first);
  if (await held()) break; // Another gateway has the port: this one was too many.
  let claimed = true;
  try { writeFileSync(claim, id, { mode: 0o600 }); } catch { claimed = false; } // A full disk, for example: try again later.
  await sleep(wait);
  wait = Math.min(wait * 2, 900_000);
  if (!claimed) continue;
  if (!mine()) break;
  if (await held()) { rmSync(claim, { force: true }); break; }

  began = Date.now();
  const child = spawn(process.execPath, [entry, '--daemon'],
    { detached: true, windowsHide: true, stdio: 'ignore', env: { ...process.env, OPENRAPPTER_KEEPER: String(process.pid) } });
  let over = false;
  const ended = new Promise(done => child.once('exit', done).once('error', () => done(1))).then(code => { over = true; return code; });
  let gaveWay = false;
  while (!over) {
    if (!mine()) { gaveWay = true; child.kill(); break; }
    if (await held()) { rmSync(claim, { force: true }); break; }
    await Promise.race([ended, sleep(500)]);
  }
  if (gaveWay) break;
  if (await ended === 0) { if (mine()) rmSync(claim, { force: true }); break; }
}
process.exit(0);

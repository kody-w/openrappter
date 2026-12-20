import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

const [, , home, python, agent] = process.argv;
const root = join(home, 'hatch');
const log = join(root, 'service.log');
const paired = join(root, 'paired.json');
const children = new Set();
let previous;

function record(data) {
  appendFileSync(log, data, { mode: 0o600 });
  if (statSync(log).size > 2 * 1024 * 1024) {
    writeFileSync(log, readFileSync(log).subarray(-1024 * 1024));
  }
}

function stop() {
  for (const child of children) child.kill();
}

function check() {
  // Task Scheduler can terminate the parent without notifying its children.
  if (existsSync(join(root, 'stop'))) return shutdown();
  const addresses = [...new Set(Object.values(networkInterfaces()).flat()
    .filter(n => n && !n.internal && n.family === 'IPv4' &&
      /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(n.address))
    .map(n => n.address))].sort();
  // Foreground serve loads the pinned certificates only at startup.
  const current = JSON.stringify([addresses, statSync(paired).mtimeMs]);
  if (current === previous && children.size === addresses.length) return;
  if (children.size) {
    previous = undefined;
    stop();
    return;
  }
  previous = current;
  for (const address of addresses) {
    record(`${new Date().toISOString()} starting ${address}:8443\n`);
    const child = spawn(python, [agent, 'serve', '--address', address, '--sync'], {
      env: { ...process.env, OPENRAPPTER_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);
    child.stdout.on('data', record);
    child.stderr.on('data', record);
    child.on('error', error => record(`${error.message}\n`));
    child.on('close', () => children.delete(child));
  }
}

function shutdown() {
  clearInterval(timer);
  stop();
}

const timer = setInterval(check, 3000);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('exit', stop);
check();

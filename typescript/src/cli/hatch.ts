import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { loadEnv } from '../env.js';
import { service } from '../infra/hatch-service.js';
import { addVisit } from '../visits/index.js';

const packaged = fileURLToPath(new URL('../organs/hatch/', import.meta.url));
const bundle = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/hatch/', import.meta.url));
const digest = '77f413996db72227d6b96cf4b81c0094411cddaacdb4d175d8bd8a1fa48ecdec';
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const home = () => process.env.OPENRAPPTER_HOME || join(homedir(), '.openrappter');
const host = /^[a-z0-9][a-z0-9-]{0,62}\.local$/;

export function verifiedAgent(path: string) {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Hatch agent checksum mismatch');
  return bytes;
}

function interpreter(brainstem: string, serving: boolean) {
  const venv = join(brainstem, 'venv', windows ? 'Scripts/python.exe' : 'bin/python');
  const candidates = windows ? [[venv], ['py', '-3']] :
    [[venv], ['python3'], ...(mac ? [['/opt/homebrew/bin/python3'], ['/usr/local/bin/python3']] : [])];
  let first;
  for (const [cmd, ...args] of candidates) {
    const probe = spawnSync(cmd, [...args, '-c',
      'import sys, ssl; sys.exit(1) if sys.version_info < (3,10) or not ssl.HAS_TLSv1_3 else print(sys.executable)'],
    { encoding: 'utf8' });
    if (probe.status !== 0) continue;
    const path = probe.stdout.trim();
    if (!mac || !serving) return path;
    first ??= path;
    const rule = spawnSync('/usr/libexec/ApplicationFirewall/socketfilterfw',
      ['--getappblocked', realpathSync(path)], { encoding: 'utf8' });
    if (rule.status === 0 && /\ballowed\b/i.test(rule.stdout) && !/not allowed/i.test(rule.stdout)) return path;
  }
  if (first) {
    // Remote-first: nobody may be at this Mac to click Allow, so queue the exact step for the next visit and say so.
    const step = `Allow incoming connections for ${realpathSync(first)} (System Settings > Network > Firewall > ` +
      'Options > + > that file > Allow incoming connections)';
    const visit = addVisit(step, { why: 'other machines can send to Hatch here' });
    console.error(`The firewall blocks incoming Hatch connections here. Queued for your next visit (${visit.id}): ${step}. ` +
      'Sending from this machine still works meanwhile.');
    return first;
  }
  throw new Error('Hatch requires Python 3.10+ with TLS 1.3.');
}

function bonjourName() {
  const name = mac ? execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim()
    : hostname().split('.')[0];
  return `${name.toLowerCase()}.local`;
}

function listening(address: string) {
  return new Promise<boolean>(done => {
    const socket = createConnection(8443, address);
    const finish = (ok: boolean) => { socket.destroy(); done(ok); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(500, () => finish(false));
  });
}

export async function hatchStatus(root: string, interfaces = networkInterfaces()) {
  const read = (file: string) => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '';
  const name = read('identity/name').trim();
  function snapshot(file: string) {
    try {
      return JSON.parse(read(file) || '{}');
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error(`Invalid Hatch ${file}`);
    }
  }
  const peers = Object.keys(snapshot('paired.json')).filter(p => host.test(p));
  const checked = snapshot('presence.json').checked;
  const addresses = Object.values(interfaces).flat().filter(n => n && !n.internal && n.family === 'IPv4' &&
    /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(n.address)).map(n => n!.address);
  const open = await Promise.all(addresses.map(listening));
  return {
    identity: host.test(name) ? name : null, peers,
    listeners: addresses.filter((_, i) => open[i]).map(a => `${a}:8443`),
    lastSyncCheck: typeof checked === 'number' ? new Date(checked * 1000).toISOString() : null,
  };
}

export async function runHatch(action: string, args: string[] = []) {
  const root = join(home(), 'hatch');
  if (action === 'status') return console.log(JSON.stringify(await hatchStatus(root), null, 2));
  if (action === 'down') return service(root);
  const brainstem = join(homedir(), '.brainstem');
  const kernel = join(brainstem, 'src/rapp_brainstem');
  const env = await loadEnv(join(kernel, '.env'));
  const agent = resolve(kernel, env.AGENTS_PATH || 'agents', 'hatch_agent.py');
  const python = interpreter(brainstem, action === 'up');
  if (action === 'install') {
    const bytes = verifiedAgent(join(bundle, 'hatch_agent.py'));
    if (!existsSync(kernel)) throw new Error('Install the global Brainstem first.');
    mkdirSync(dirname(agent), { recursive: true });
    if (existsSync(agent)) verifiedAgent(agent);
    else writeFileSync(agent, bytes, { flag: 'wx', mode: 0o600 });
    if (existsSync(join(root, 'identity/name')) && existsSync(join(root, 'paired.json'))) return;
    if (windows && spawnSync('where.exe', ['openssl']).status !== 0) {
      const git = join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'usr', 'bin');
      if (!existsSync(join(git, 'openssl.exe'))) throw new Error('Install OpenSSL or Git for Windows.');
      process.env.PATH = `${git};${process.env.PATH}`;
    }
    action = 'init';
    args = [bonjourName()];
  } else {
    if (!existsSync(agent) || !existsSync(join(root, 'identity/name'))) throw new Error('Run openrappter hatch install first.');
    verifiedAgent(agent);
  }
  if (action === 'up') return service(root, [process.execPath, join(bundle, 'serve.mjs'), home(), python, agent]);
  if (action === 'invite') {
    args = [resolve(`hatch-${Date.now()}.json`)];
    console.log(`Invitation: ${args[0]}`);
  }
  const result = spawnSync(python, [agent, action, '--', ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

export function registerHatchCommand(program: Command) {
  const hatch = program.command('hatch').description('Pair and exchange text with nearby Brainstems');
  for (const action of ['install', 'up', 'down', 'status', 'invite']) {
    hatch.command(action).action(() => runHatch(action));
  }
  hatch.command('pair <file>').action((file: string) => runHatch('pair', [file]));
  hatch.command('send <peer> <text>').action((peer: string, text: string) => runHatch('send', [peer, text]));
  hatch.command('history <peer>').action((peer: string) => runHatch('history', [peer]));
}

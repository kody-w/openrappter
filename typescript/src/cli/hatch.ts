import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { loadEnv } from '../env.js';
import { service } from '../infra/hatch-service.js';
import { addVisit } from '../visits/index.js';
import { config, localPeer, save, type Peer } from '../lan/peers.js';
import { relaySetting } from '../lan/cards.js';
import { create, get, notifyCommand } from '../needs/index.js';

const packaged = fileURLToPath(new URL('../organs/hatch/', import.meta.url));
const bundle = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/hatch/', import.meta.url));
const previous = new Set([
  '77f413996db72227d6b96cf4b81c0094411cddaacdb4d175d8bd8a1fa48ecdec',
  '8e78533f8dcf2f12b5ac984002a899ad3d1741b37d0653a3a15a5fda368f749c',
  '6368fef6fc8040c6708c3dcd75814b9216ebc60192b2d7a21ba58276bca40fe4',
]);
const digest = '1d382efa9362041d2bc528417d1503e24a3ccaa7fb993596273c18f34b004fda';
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
      'Sending and collecting from this machine still work meanwhile.');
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

function privateAddresses(interfaces: ReturnType<typeof networkInterfaces>) {
  return Object.values(interfaces).flat().filter(n => n && !n.internal && n.family === 'IPv4' &&
    /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(n.address)).map(n => n!.address);
}

/** better-sqlite3, or null when its built part is missing: that shows only when a database is opened. */
async function sqlite() {
  try {
    const { default: open } = await import('better-sqlite3');
    open(':memory:').close();
    return open;
  } catch { return null; }
}

export async function atFence(root: string, known: Pick<Peer, 'id' | 'host'>[]) {
  const paired = join(root, 'paired.json');
  if (!existsSync(paired)) return [];
  const pins: Record<string, string> = JSON.parse(readFileSync(paired, 'utf8'));
  if (!Object.keys(pins).some(name => host.test(name))) return [];
  const file = join(root, 'messages.sqlite3');
  const stored = existsSync(file);
  const open = stored ? await sqlite() : null;
  const db = open && open(file, { readonly: true });
  try {
    const current = !!db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='invites'").get();
    const fence = [];
    for (const [name, cert] of Object.entries(pins)) {
      if (!host.test(name)) continue;
      const channel = current ? `${name}:${createHash('sha256').update(new X509Certificate(cert).raw).digest('hex')}` : '';
      const member = current && db?.prepare('SELECT pin FROM members WHERE channel=?').get(channel) as { pin: string } | undefined;
      if (known.some(p => member ? p.id === member.pin : p.host === name)) continue;
      const latest = current && db?.prepare(`SELECT state, invites.expires, pending FROM invites
        JOIN messages USING(channel,role,id) WHERE channel=?
        ORDER BY created DESC LIMIT 1`).get(channel) as { state: string; expires: number; pending: number } | undefined;
      let invite = stored && !db ? 'invitation unreadable, run raptr doctor' : 'not invited';
      if (latest) {
        if (['approved', 'declined', 'visit'].includes(latest.state)) invite = latest.state;
        else if (latest.expires <= Date.now() / 1000) invite = 'expired';
        else if (latest.state === 'queued') invite = latest.pending ? 'queued' : 'delivered';
        else invite = 'awaiting approval';
      }
      fence.push({ name, invite });
    }
    return fence;
  } finally {
    db?.close();
  }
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
  const addresses = privateAddresses(interfaces);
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
    if (!existsSync(join(kernel, 'brainstem.py'))) throw new Error('Install the global Brainstem first.');
    mkdirSync(dirname(agent), { recursive: true });
    if (!existsSync(agent)) writeFileSync(agent, bytes, { flag: 'wx', mode: 0o600 });
    else if (lstatSync(agent).isFile() && previous.has(createHash('sha256').update(readFileSync(agent)).digest('hex'))) {
      save(agent, bytes.toString());
    } else verifiedAgent(agent);
    // Brainstem and the login service may not inherit the interactive user's PATH.
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const source = import.meta.url.endsWith('.ts');
    const entry = fileURLToPath(new URL(source ? '../index.ts' : '../index.js', import.meta.url));
    const loader = source ? ['--import', import.meta.resolve('tsx')] : [];
    save(join(root, 'cli.json'), JSON.stringify([process.execPath, ...loader, entry]));
    if (existsSync(join(root, 'identity/name')) && existsSync(join(root, 'paired.json'))) return;
    if (windows && spawnSync('where.exe', ['openssl']).status !== 0) {
      const git = join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'usr', 'bin');
      if (!existsSync(join(git, 'openssl.exe'))) throw new Error('Install OpenSSL or Git for Windows.');
      process.env.PATH = `${git};${process.env.PATH}`;
    }
    action = 'init';
    args = [bonjourName()];
  } else {
    if (!existsSync(agent) || !existsSync(join(root, 'identity/name'))) throw new Error('Run raptr hatch install first.');
    verifiedAgent(agent);
  }
  if (action === 'up') return service(root, [process.execPath, join(bundle, 'serve.mjs'), home(), python, agent]);
  if (action === 'invite-to-pack') {
    const { lan } = config();
    if (!lan.enabled) throw new Error('Enable LAN on the inviting member first.');
    const member = await localPeer(home(), lan);
    const addresses = [...new Set(privateAddresses(networkInterfaces()))].slice(0, 8);
    if (!addresses.length) throw new Error('No private LAN address available.');
    args.push(JSON.stringify({ name: member.name, addresses, port: member.port,
      fingerprint: member.id, expires: Math.floor(Date.now() / 1000) + 1800 }));
  }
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
  for (const [action, what] of Object.entries({ install: 'Set it up on this computer', up: 'Start it, now and at every login', down: 'Stop it; messages and pairings stay',
    status: 'Whether it runs, and with whom it is paired', invite: 'Write an invitation file for another computer' })) {
    hatch.command(action).description(what).action(() => runHatch(action));
  }
  hatch.command('pair <file>').description('Accept an invitation file').action((file: string) => runHatch('pair', [file]));
  hatch.command('send <peer> <text>').description('Send a message').action((peer: string, text: string) => runHatch('send', [peer, text]));
  hatch.command('history <peer>').description('The messages with one of them').action((peer: string) => runHatch('history', [peer]));
  hatch.command('invite-to-pack <peer>').description('Ask one that is paired here to join your computers').action((peer: string) => runHatch('invite-to-pack', [peer]));
  hatch.command('approval <id> <title> <context> <expires>', { hidden: true })
    .action(async (id: string, title: string, ctx: string, expires: string) => {
      if (!await get(id)) await create(title, ['Join', 'Not now'], { id, class: 'invite', ctx, source: 'hatch', expires: Number(expires) });
      if (!notifyCommand() && !relaySetting(home()).peer) console.log('Hatch return required');
    });
}

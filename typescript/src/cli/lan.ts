import type { Command } from 'commander';
import { createConnection, isIPv4 } from 'node:net';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { saveConfig } from '../env.js';
import { joinPack, pair, peerStatus, task, unreachable, slow } from '../lan/client.js';
import { address, bonjour, type Discovery } from '../lan/discovery.js';
import { carrier, config, defaultPort, homeDir, identity, localPeer, peers, save, setCallsign, updatePeer } from '../lan/peers.js';
import { acceptChannel, channels, watchChannels } from '../lan/channels.js';
import { carrierState, statePath, wideRoute } from '../lan/carrier-state.js';
import { queueWide } from '../lan/carriers.js';
import { readPairKey, socketPath } from '../lan/server.js';
import { offerFirewall } from '../lan/firewall.js';
import { complete, drop, enqueue, forgetDirect, job, newClaim, newTicket, noteDirect, outbox, savedAnswer, waitForResult } from '../lan/outbox.js';
import { ability, bestMember } from '../lan/abilities.js';
import { form, formation, formations, report } from '../lan/formation.js';

function named<T extends { name: string; id: string }>(list: T[], name: string) {
  const matches = list.filter(p => p.name.toLowerCase() === name.toLowerCase() || p.id === name);
  if (matches.length > 1) throw new Error('More than one match. Use the peer ID.');
  return matches[0];
}

/** For a script or another AI. Who sits at a terminal is asked instead. */
export const NOT_CONNECTED = 'This computer is not connected to your others yet. First run: raptr lan on';

export function paired(name: string) {
  const all = peers(homeDir()), peer = named(all, name);
  if (!peer) throw new Error(`No paired computer is called ${name || '""'}. ${all.length ? `Paired: ${all.map(p => p.name).join(', ')}.` : 'None is paired yet. To pair one: raptr join'}`);
  return peer;
}

function enabled() {
  const { lan } = config();
  if (!lan.enabled) throw new Error(NOT_CONNECTED);
  return lan;
}

async function turn(mode: 'on' | 'off', remote = false, firewall = false) {
  const { path, data, lan } = config(), saved = typeof data.lan === 'object' ? data.lan : {};
  if (lan.enabled !== (mode === 'on')) await saveConfig({ ...data, lan: { ...saved, enabled: mode === 'on' } }, path);
  const running = await gatewayRunning();
  console.log(running ? `LAN is ${mode}` : `LAN configured ${mode}. Applies at next gateway start.`);
  if (mode === 'on' && !remote) await offerFirewall(lan.port, firewall);
  return running;
}

/** Who types join or pair at a terminal wants the LAN on. Where nobody sees what it says, it stays as the owner left it. -> whether it just came on. */
async function wanted(): Promise<boolean> {
  if (config().lan.enabled || !process.stdin.isTTY || !process.stdout.isTTY) { enabled(); return false; }
  const running = await turn('on', true);
  // Going out needs no opening in the firewall, so a no there is no reason to stop.
  try { await offerFirewall(config().lan.port, false); } catch (error) { console.log((error as Error).message); }
  console.log('To turn it off again: raptr lan off');
  return running;
}

export function taskAnswer(answer: string) {
  let result;
  try {
    result = JSON.parse(answer);
  } catch (error) {
    if (error instanceof SyntaxError) return answer; // Plain text is also a valid answer.
    throw error;
  }
  if (result?.status === 'error' && result.no_model === true) throw new Error(String(result.message)); // The next member can try.
  if (result?.status === 'error' && result.approval === 'pending') {
    throw new Error('The remote task is waiting for a second approval.');
  }
  return answer;
}

export async function remoteTask(name: string, message: string, { wait = true, ttl }: { wait?: boolean; ttl?: number } = {}) {
  const local = await localPeer(homeDir(), enabled());
  if (name.startsWith('best:')) {
    const { restState } = await import('../lan/homeostasis.js');
    const needs = ability.array().parse(name.slice(5).split(','));
    const known = peers(local.home);
    const match = bestMember(restState(local.home).members.filter(m => known.some(p => p.id === m.id)), needs);
    if (!match) throw new Error('No paired member advertises those abilities');
    name = match.id;
  }
  const peer = address(paired(name), await bonjour.find(1200));
  job.parse({ task: message });
  console.error(`Sent to ${peer.name}. The person at ${peer.name} must allow it on an approval card there (or on their ` +
    `phone, if that machine texts its cards).`);
  const direct = newClaim(ttl);
  noteDirect(local.home, peer, direct, message);
  console.error(`If this command stops first, read the answer with: raptr lan outbox read ${direct.id}`);
  let answer: string | undefined;
  let reached: true | undefined;
  try {
    answer = await task(local, peer, message, direct);
    complete(local.home, peer, { id: direct.id, answer });
  } catch (error) {
    if (!unreachable(error)) {
      forgetDirect(local.home, peer, direct.id);
      throw error;
    }
    // The connection can break after the member took the task, and a check-in may have brought the answer already.
    answer = savedAnswer(local.home, direct.id);
    if (slow(error)) reached = true;
  }
  if (answer !== undefined) return taskAnswer(answer);
  forgetDirect(local.home, peer, direct.id);
  const item = newTicket(direct);
  enqueue(local.home, peer, item, message, reached);
  console.error(`${peer.name} can't take incoming connections right now; the task is queued and will run ` +
    `when ${peer.name} checks in (it asks its owner first)`);
  return wait ? taskAnswer(await waitForResult(local.home, peer, item)) : item.id;
}

/** Lead the paired members in a formation from this machine. `only` narrows it to named members. */
export async function leadFormation(word: string, message: string, { only, ttl }: { only?: string; ttl?: number } = {}) {
  const kind = formation(word);
  const local = await localPeer(homeDir(), enabled());
  const members = only ? only.split(',').map(n => paired(n.trim()).name) : peers(local.home).map(p => p.name);
  const tasks = kind === 'hive' ? message.split('\n').map(t => t.trim()).filter(Boolean) : [message];
  const outcomes = await form(kind, members, tasks, async (member, task) => String(await remoteTask(member, task, { ttl })));
  return report(kind, local.name, outcomes);
}

export function listFormations() {
  const { lan } = config();
  const members = peers(homeDir()).map(p => p.name);
  for (const [name, what] of Object.entries(formations)) console.log(`${name.padEnd(6)} ${what}`);
  console.log(lan.enabled && members.length
    ? `\nThis machine can lead: ${members.join(', ')}. Run: raptr --task "<job>" --formation <name>`
    : '\nNo paired members yet. Run: raptr join');
}

export async function listPeers(discovery: Discovery) {
  const { lan } = config();
  if (!lan.enabled) {
    console.log('LAN off: this computer does not look for others. To connect them: raptr lan on');
    for (const p of peers(homeDir())) console.log(`${p.name}  paired  offline  ${p.id}`);
    return;
  }
  const local = await localPeer(homeDir(), lan);
  const known = peers(local.home);
  const found = (await discovery.find(1500)).filter(p => p.id !== local.id);
  for (const p of found) {
    if (!known.some(peer => peer.id === p.id)) console.log(`${p.name}  discovered  online  ${p.host}:${p.port}  ${p.id}`);
  }
  await Promise.all(known.map(async peer => {
    const target = address(peer, found);
    const info = await peerStatus(local, target);
    const status = info.status === 'inbound' ? 'online (inbound)' : info.status;
    console.log(`${info.name}  paired  ${status}  ${target.host}:${target.port}  ${peer.id}`);
  }));
  if (!known.length && !found.length) console.log('No peers found.');
}

async function pairCode(name?: string, code?: string, notify = false) {
  if (name && (!code || !/^\d{6}$/.test(code))) throw new Error('Use pair <name-or-host> <six digits>');
  const fresh = await wanted(), lan = enabled();
  if (!name) {
    const nobody = async () => new Error(await gatewayRunning() ? 'Check that the gateway is running and try again in a few seconds.'
      : 'OpenRappter does not run here, and it gives out the code. To start it: raptr gateway start');
    // A gateway that hears only now that the LAN is on needs a moment. On Windows its socket is no file.
    const ready = () => { try { return readPairKey(homeDir()) && (process.platform === 'win32' || existsSync(socketPath(homeDir()))); } catch { return false; } };
    for (let left = fresh ? 30 : 0; left && !ready(); left--) await sleep(500);
    let key: string;
    try { key = readPairKey(homeDir()); } catch { throw await nobody(); }
    let socket = createConnection(socketPath(homeDir()));
    // The key of an earlier time can still lie there while the gateway is not listening yet.
    for (let left = fresh ? 20 : 0; left; left--) {
      if (await new Promise<boolean>(done => { socket.once('connect', () => done(true)); socket.once('error', () => done(false)); })) break;
      await sleep(500); try { key = readPairKey(homeDir()); } catch { /* The one we have. */ }
      socket = createConnection(socketPath(homeDir()));
    }
    socket.write(`${key}${notify ? ' notify' : ''}\n`);
    let output = '';
    try {
      for await (const chunk of socket.setEncoding('utf8')) {
        process.stdout.write(chunk);
        output += chunk;
      }
    } catch { throw await nobody(); }
    if (!output.includes('\nPaired with ')) process.exitCode = 1;
    return;
  }
  const local = await localPeer(homeDir(), lan);
  const [host, port] = name.split(':');
  const discovered = isIPv4(host) ? undefined : named((await bonjour.find(1500)).filter(p => p.id !== local.id), name);
  const target = discovered ?? { host, port: port ? Number(port) : defaultPort };
  console.log(`Paired with ${await pair(local, target, code!)}`);
}

/** Longer looks for a pack member after the first 1.5 seconds finds none: about 16 more seconds in all. */
export const joinLooks = [3000, 5000, 8000];

async function join(host?: string, pin?: string, fallback: string[] = []) {
  // What was typed is checked first: a slip of the finger turns nothing on.
  if (pin !== undefined) {
    if (!identity.shape.id.safeParse(pin).success) throw new Error('That is no ID of a member. A computer that knows it shows its ID with raptr peers.');
    if (!host) throw new Error('A pinned join requires a host.');
  } else if (fallback.length) throw new Error('Fallback addresses require a pin.');
  const [target, ...others] = host ? [...new Set([host, ...fallback])].map(value => {
    const match = /^([\w.-]+)(?::(\d{1,5}))?$/.exec(value);
    if (!match || Number(match[2]) > 65535 || Number(match[2]) === 0) throw new Error('Use join host[:port]');
    return { host: match[1], port: Number(match[2] ?? defaultPort), id: pin };
  }) : [];
  await wanted();
  const local = await localPeer(homeDir(), enabled());
  if (target) {
    console.log(await joinPack(local, target, others));
    return;
  }
  let found = (await bonjour.find(1500)).filter(p => p.id !== local.id);
  const [known] = peers(local.home);
  if (known) return console.log(await joinPack(local, address(known, found)));
  // A gateway that only just started (the installer joins seconds after starting it) has heard no Bonjour answer yet,
  // and one short look can miss a member that is there. Keep looking for a while before giving up.
  for (const ms of joinLooks) {
    if (found.length) break;
    found = (await bonjour.find(ms)).filter(p => p.id !== local.id);
  }
  if (found.length !== 1) throw new Error(`${found.length ? 'Several members' : 'No member'} found. Use raptr join host[:port].`);
  console.log(await joinPack(local, found[0]));
}

export async function gatewayHealth(port = Number(process.env.OPENRAPPTER_PORT ?? 18790)) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
    if (response.ok) return (await response.json()).checks as { gateway: boolean; busy?: boolean };
  } catch {
    return undefined;
  }
}

export async function gatewayRunning(port?: number) {
  return (await gatewayHealth(port))?.gateway === true;
}

interface LanOptions {
  firewall?: boolean; remote?: boolean; notify?: boolean; file?: string; cmd?: string;
  send?: string; read?: string; to?: string;
}

async function carriers(action: string | undefined, id: string | undefined, value: string | undefined, options: LanOptions) {
  const home = homeDir();
  const { data, path, lan } = config(home);
  const list = lan.carriers ?? [];
  if (action === 'list' || action === 'status') {
    console.log(list.map(c => c.name).join('\n') || 'No local carriers.');
    if (action === 'status') {
      const file = statePath(home, 'dropped');
      console.log(`Dropped: ${existsSync(file) ? readFileSync(file, 'utf8') : 0}`);
      for (const p of peers(home)) {
        const s = carrierState(home, p);
        console.log(`${p.name}: ${s.remaining}/200 left today; lending ${p.lend ? 'on' : 'off'}; ${s.data.last ?? 'idle'}`);
      }
    }
    return;
  }
  if (!id) throw new Error('Specify a carrier name or paired peer.');
  if (action === 'add' || action === 'remove') {
    const next = list.filter(c => c.name !== id);
    if (action === 'add') {
      const { send, read, to } = options;
      next.push(carrier.parse({ name: id, send, read, to }));
    } else if (next.length === list.length) throw new Error('No such carrier');
    const saved = typeof data.lan === 'object' ? data.lan : {};
    mkdirSync(home, { recursive: true, mode: 0o700 });
    save(path, JSON.stringify({ ...data, lan: { ...saved, carriers: carrier.array().max(16).parse(next) } }, null, 2));
    return;
  }
  const peer = paired(id);
  if (action === 'lend' && (value === 'on' || value === 'off')) {
    return updatePeer(home, peer.id, { ...peer, lend: value === 'on' });
  }
  if (action !== 'test') throw new Error('Use lan carriers add|list|status|test|remove|lend <peer> on|off');
  enabled();
  const reasons: string[] = [];
  const route = wideRoute(home, peer, reasons);
  if (!route) throw new Error(reasons.join('; ') || 'No carrier or willing lender');
  const { limit } = carrierState(home, peer);
  if (limit) throw new Error(`${peer.name}: ${limit}`);
  const ping = randomUUID();
  const marker = statePath(home, ping);
  const start = Date.now();
  save(marker, peer.id);
  try {
    queueWide(home, peer, { payload: { ping } }, start + 120_000);
    while (Date.now() - start < 120_000) {
      await sleep(250);
      const end = Number(readFileSync(marker, 'utf8'));
      if (end) return console.log(`${route.label}: ${peer.name} round trip ${end - start} ms`);
    }
    throw new Error(`No pong from ${peer.name}: ${carrierState(home, peer).data.last ?? 'check both gateways'}`);
  } finally { rmSync(marker, { force: true }); }
}

export function registerLanCommand(program: Command) {
  const sign = program.command('callsign').description("Show or change this machine's call sign");
  function showCallsign() {
    const { callsign, data, lan } = config();
    console.log(`${lan.name} (${callsign ? data.callsignAuto === true ? 'auto' : 'manual' : 'not assigned'})`);
  }
  sign.action(showCallsign);
  sign.command('set <name>').description('Give this computer a name of your choice').action((name: string) => { setCallsign(homeDir(), name); showCallsign(); });
  sign.command('auto').description('Let it take the next free name').action(() => { setCallsign(homeDir()); showCallsign(); });
  program.command('join [host]').description('Join a LAN pack with an approval card')
    .option('--pin <id>', 'Require this member certificate ID')
    .option('--fallback <hosts...>', 'Other addresses for the same pinned member')
    .action(async (host: string | undefined, options: { pin?: string; fallback?: string[] }) => {
      await join(host, options.pin, options.fallback);
      // Queue the Windows visit under the final call sign, not the pre-join hostname.
      if (process.platform === 'win32') await offerFirewall(enabled().port, false, undefined, true);
    });
  program.command('lan [mode] [action] [id] [value]').description('LAN settings, pairing, outbox, carriers, route and channels')
    .option('--json', 'Print channel offers as JSON')
    .option('--file <path>', 'Negotiated channel to accept instead of stdin')
    .option('--cmd <command>', 'Watch negotiated channels from this command')
    .option('--send <command>', 'Send one carrier line')
    .option('--read <command>', 'Read new carrier lines')
    .option('--to <address>', 'Carrier thread address')
    .option('--notify', 'Send the pairing code to the owner through a needs card')
    .option('--firewall', 'Allow node through Windows Firewall on Private networks when turning LAN on')
    .option('--remote', 'Defer inbound firewall setup until join instead of prompting')
    .action(async (mode = 'status', action: string | undefined, id: string | undefined, value: string | undefined, options: LanOptions) => {
      if (mode === 'pair-code') return pairCode(undefined, undefined, options.notify);
      if (options.notify) throw new Error('Use lan pair-code --notify');
      if (mode === 'carriers') return carriers(action, id, value, options);
      if (['channels', 'accept-channel', 'watch-channels', 'route'].includes(mode)) {
        const local = await localPeer(homeDir(), enabled());
        if (mode === 'channels') return console.log(JSON.stringify(channels(local)));
        if (mode === 'accept-channel') {
          const result = await acceptChannel(local, JSON.parse(readFileSync(options.file ?? 0, 'utf8')));
          console.log(result.message);
          process.exitCode = result.code;
          return;
        }
        if (mode === 'watch-channels') {
          if (!options.cmd) throw new Error('Specify --cmd');
          return watchChannels(local, options.cmd);
        }
        const peer = address(paired(action ?? ''), await bonjour.find(1200));
        const info = await peerStatus(local, peer);
        if (info.status === 'inbound') return console.log(`${peer.name}: direct (pinned hello succeeded)`);
        if (info.status === 'busy') return console.log(`${peer.name}: busy (try next check-in)`);
        if (info.status === 'slow') return console.log(`${peer.name}: slow to answer (connected, no reply in 5 s)`);
        if (info.status === 'pull-only') return console.log(`${peer.name}: pull (recent check-in)`);
        if (info.blocked) return console.log(`${peer.name}: no fallback (check peer identity and pairing)`);
        const reasons: string[] = [];
        const route = wideRoute(local.home, peer, reasons);
        const { limit, data } = carrierState(local.home, peer);
        console.log(`${peer.name}: ${route?.label ?? (reasons.join('; ') || 'no willing lender or carrier')} (no direct connection or recent check-in)` +
          `; ${limit ?? data.last ?? 'idle'}`);
        return;
      }
      if (mode === 'outbox') {
        const home = homeDir();
        if (action === 'drop' && id) {
          drop(home, id);
          console.log(`Dropped ${id}`);
          return;
        }
        if (action === 'read' && id) {
          console.log(savedAnswer(home, id) ?? 'No answer yet.');
          return;
        }
        if (action) throw new Error('Use lan outbox [read|drop <id>]');
        const rows = peers(home).flatMap(peer => outbox(home, peer).map(item =>
          `${item.id}  ${peer.name}  expires ${new Date(item.expires).toISOString()}`));
        console.log(rows.join('\n') || 'No queued tasks.');
        return;
      }
      const { lan } = config();
      if (mode === 'status') {
        console.log(`LAN configured ${lan.enabled ? 'on' : 'off'}: ${lan.name}, port ${lan.port}`);
        if (!lan.enabled) console.log('To connect your computers: raptr lan on');
        return;
      }
      if (action || (mode !== 'on' && mode !== 'off')) throw new Error('Use lan on|off|status|pair-code|outbox|carriers|route|channels|accept-channel|watch-channels');
      await turn(mode, options.remote, options.firewall);
    });
  program.command('peers').description('List nearby and paired machines').action(() => listPeers(bonjour));
  program.command('pair [name-or-host] [code]').description('Show or enter a LAN pairing code')
    .action((name?: string, code?: string) => pairCode(name, code));
  program.command('unpair <name>').description('Forget a LAN peer').action((name: string) => {
    const peer = paired(name);
    updatePeer(homeDir(), peer.id);
    console.log(`Unpaired ${peer.name}`);
  });
}

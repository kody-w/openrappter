import type { Command } from 'commander';
import { createConnection, isIPv4 } from 'node:net';
import { saveConfig } from '../env.js';
import { joinPack, pair, peerStatus, task, unreachable } from '../lan/client.js';
import { address, bonjour, type Discovery } from '../lan/discovery.js';
import { config, defaultPort, homeDir, identity, localPeer, peers, setCallsign, updatePeer } from '../lan/peers.js';
import { readPairKey, socketPath } from '../lan/server.js';
import { offerFirewall } from '../lan/firewall.js';
import { drop, enqueue, job, newClaim, newTicket, outbox, waitForResult } from '../lan/outbox.js';
import { ability, bestMember } from '../lan/abilities.js';

function named<T extends { name: string; id: string }>(list: T[], name: string) {
  const matches = list.filter(p => p.name.toLowerCase() === name.toLowerCase() || p.id === name);
  if (matches.length > 1) throw new Error('More than one match. Use the peer ID.');
  return matches[0];
}

export function paired(name: string) {
  const peer = named(peers(homeDir()), name);
  if (!peer) throw new Error('No such paired peer');
  return peer;
}

function enabled() {
  const { lan } = config();
  if (!lan.enabled) throw new Error('Run openrappter lan on first.');
  return lan;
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
  try {
    return await task(local, peer, message, direct);
  } catch (error) {
    if (!unreachable(error)) throw error;
  }
  const item = newTicket(direct);
  enqueue(local.home, peer, item, message);
  console.error(`${peer.name} can't take incoming connections right now; the task is queued and will run ` +
    `when ${peer.name} checks in (it asks its owner first)`);
  return wait ? waitForResult(local.home, peer, item) : item.id;
}

export async function listPeers(discovery: Discovery) {
  const { lan } = config();
  if (!lan.enabled) {
    console.log('LAN off');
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
  const lan = enabled();
  if (!name) {
    let key: string;
    try { key = readPairKey(homeDir()); } catch { throw new Error('Check that the gateway is running and try again in a few seconds.'); }
    const socket = createConnection(socketPath(homeDir()));
    socket.write(`${key}${notify ? ' notify' : ''}\n`);
    let output = '';
    try {
      for await (const chunk of socket.setEncoding('utf8')) {
        process.stdout.write(chunk);
        output += chunk;
      }
    } catch {
      throw new Error('Check that the gateway is running and try again in a few seconds.');
    }
    if (!output.includes('\nPaired with ')) process.exitCode = 1;
    return;
  }
  if (!code || !/^\d{6}$/.test(code)) throw new Error('Use pair <name-or-host> <six digits>');
  const local = await localPeer(homeDir(), lan);
  const [host, port] = name.split(':');
  const discovered = isIPv4(host) ? undefined : named((await bonjour.find(1500)).filter(p => p.id !== local.id), name);
  const target = discovered ?? { host, port: port ? Number(port) : defaultPort };
  console.log(`Paired with ${await pair(local, target, code)}`);
}

async function join(host?: string, pin?: string, fallback: string[] = []) {
  const local = await localPeer(homeDir(), enabled());
  if (pin !== undefined) {
    identity.shape.id.parse(pin);
    if (!host) throw new Error('A pinned join requires a host.');
  } else if (fallback.length) throw new Error('Fallback addresses require a pin.');
  if (host) {
    const [target, ...others] = [...new Set([host, ...fallback])].map(value => {
      const match = /^([\w.-]+)(?::(\d{1,5}))?$/.exec(value);
      if (!match || Number(match[2]) > 65535 || Number(match[2]) === 0) throw new Error('Use join host[:port]');
      return { host: match[1], port: Number(match[2] ?? defaultPort), id: pin };
    });
    console.log(await joinPack(local, target, others));
    return;
  }
  const found = (await bonjour.find(1500)).filter(p => p.id !== local.id);
  const [known] = peers(local.home);
  if (known) return console.log(await joinPack(local, address(known, found)));
  if (found.length !== 1) throw new Error(`${found.length ? 'Several members' : 'No member'} found. Use openrappter join host[:port].`);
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

export function registerLanCommand(program: Command) {
  const sign = program.command('callsign').description("Show or change this machine's call sign");
  function showCallsign() {
    const { callsign, data, lan } = config();
    console.log(`${lan.name} (${callsign ? data.callsignAuto === true ? 'auto' : 'manual' : 'not assigned'})`);
  }
  sign.action(showCallsign);
  sign.command('set <name>').action((name: string) => { setCallsign(homeDir(), name); showCallsign(); });
  sign.command('auto').action(() => { setCallsign(homeDir()); showCallsign(); });
  program.command('join [host]').description('Join a LAN pack with an approval card')
    .option('--pin <id>', 'Require this member certificate ID')
    .option('--fallback <hosts...>', 'Other addresses for the same pinned member')
    .action(async (host: string | undefined, options: { pin?: string; fallback?: string[] }) => {
      await join(host, options.pin, options.fallback);
      // Queue the Windows visit under the final call sign, not the pre-join hostname.
      if (process.platform === 'win32') await offerFirewall(enabled().port, false, undefined, true);
    });
  program.command('lan <mode> [action] [id]').description('Turn LAN on or off, show status, request a pair-code, or manage the outbox')
    .option('--notify', 'Send the pairing code to the owner through a needs card')
    .option('--firewall', 'Allow node through Windows Firewall on Private networks when turning LAN on')
    .option('--remote', 'Defer inbound firewall setup until join instead of prompting')
    .action(async (mode: string, action: string | undefined, id: string | undefined, options: { firewall?: boolean; notify?: boolean; remote?: boolean }) => {
      if (mode === 'pair-code') return pairCode(undefined, undefined, options.notify);
      if (options.notify) throw new Error('Use lan pair-code --notify');
      if (mode === 'outbox') {
        const home = homeDir();
        if (action === 'drop' && id) {
          drop(home, id);
          console.log(`Dropped ${id}`);
          return;
        }
        if (action) throw new Error('Use lan outbox [drop <id>]');
        const rows = peers(home).flatMap(peer => outbox(home, peer).map(item =>
          `${item.id}  ${peer.name}  expires ${new Date(item.expires).toISOString()}`));
        console.log(rows.join('\n') || 'No queued tasks.');
        return;
      }
      const { path, data, lan } = config();
      if (mode === 'status') {
        console.log(`LAN configured ${lan.enabled ? 'on' : 'off'}: ${lan.name}, port ${lan.port}`);
        return;
      }
      if (action || (mode !== 'on' && mode !== 'off')) throw new Error('Use lan on|off|status|pair-code|outbox');
      const saved = typeof data.lan === 'object' ? data.lan : {};
      if (lan.enabled !== (mode === 'on')) await saveConfig({ ...data, lan: { ...saved, enabled: mode === 'on' } }, path);
      console.log(await gatewayRunning() ? `LAN is ${mode}` : `LAN configured ${mode}. Applies at next gateway start.`);
      if (mode === 'on' && !options.remote) await offerFirewall(lan.port, options.firewall);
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

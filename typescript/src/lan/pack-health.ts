/**
 * Pack health, as doctor reports it: is this machine's LAN listener up, does each paired member answer, is it
 * advertising, and is anyone on the network not paired yet. Read-only: it asks members only for public identity.
 */
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { BUILD, VERSION } from '../version.js';
import { call, mute, PeerError, slow, unreachable } from './client.js';
import { bonjour, type Discovery } from './discovery.js';
import { config, localPeer, peers } from './peers.js';
import { again, short, updateSettings, updateState, tried as triedHere } from '../update/state.js';

export interface PackCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  message: string;
  detail?: string;
}

function listening(port: number) {
  return new Promise<boolean>(done => {
    const socket = createConnection(port, '127.0.0.1');
    const finish = (ok: boolean) => { socket.destroy(); done(ok); };
    socket.once('connect', () => finish(true)).once('error', () => finish(false)).setTimeout(1500, () => finish(false));
  });
}

/** The version of a member on a later line of OpenRappter than this one, such as 4 beside 3, when it names no build. */
function laterLine(info: unknown) {
  const { version, build } = (info ?? {}) as { version?: unknown; build?: unknown };
  const line = typeof build !== 'string' && typeof version === 'string' ? /^(\d{1,4})\.\d{1,5}\.\d{1,5}(?![\w.])/.exec(version) : null;
  return line && Number(line[1]) > parseInt(VERSION, 10) ? line[0] : undefined;
}

/** What a member says it runs. Any other member that names no build is on an OpenRappter from before builds were reported. */
function runs(info: unknown) {
  const { version, build } = (info ?? {}) as { version?: unknown; build?: unknown };
  if (typeof build === 'string') return `${typeof version === 'string' ? `${version} ` : ''}build ${build}`;
  const later = laterLine(info);
  return later ? `OpenRappter ${later}, a later line that names no build` : 'an older OpenRappter (build not reported)';
}

export async function packChecks(home: string, discovery: Discovery = bonjour, look = 1500): Promise<PackCheck[]> {
  const { lan } = config(home);
  const paired = peers(home);
  if (!lan.enabled) {
    return paired.length ? [{ name: 'Pack', status: 'warn', message: `LAN is off; ${paired.length} paired machine(s) can't be reached`,
      detail: 'Run: openrappter lan on' }] : [];
  }
  const checks: PackCheck[] = [];
  const up = await listening(lan.port);
  checks.push(up ? { name: 'Pack listener', status: 'pass', message: `Listening on ${lan.port}${BUILD ? ` (build ${BUILD})` : ''}` }
    : { name: 'Pack listener', status: 'fail', message: `LAN is on but nothing listens on ${lan.port}`,
      detail: 'Run: openrappter gateway start' });
  try {
    const health = JSON.parse(readFileSync(join(home, 'lan', 'health.json'), 'utf8')) as {
      at: number; worst?: { ms: number; section: string }; scan?: { at?: number; ms: number; failed?: string; ready: boolean } };
    if (up && Date.now() - health.at < 60_000) {
      const scan = health.scan ? health.scan.failed ? `inventory scan failed (${health.scan.failed}); trying again`
        : health.scan.ready ? `inventory scan ${health.scan.ms} ms in the background` : 'first inventory scan running'
        : 'inventory scanned inline';
      checks.push(health.worst
        ? { name: 'Pack responsiveness', status: 'warn', message: `stalled ${health.worst.ms} ms in the last hour; ${scan}`,
          detail: `Last started before the stall: ${health.worst.section}. Other members see this machine as slow while it stalls.` }
        : { name: 'Pack responsiveness', status: health.scan?.failed ? 'warn' : 'pass', message: `no stall over 1 s in the last hour; ${scan}` });
    }
  } catch { /* Written by gateways from this build on. */ }
  const kept = updateState(home);
  const { mode, channel, onlyProven } = updateSettings(home);
  let waiting: PackCheck | undefined; // For a build that another machine has proven.
  if (kept.checked) {
    const build = short(kept.checked.target);
    const tried = triedHere(kept, kept.checked.target);
    checks.push(tried ? { name: 'Update', status: 'warn', message: `build ${build} was tried and put back: ${tried.reason}`,
      detail: `It is tried again ${again(tried)}, or now: openrappter update${tried.own ? '' : ' --force'}` }
      : kept.checked.behind && !kept.checked.ahead ? { name: 'Update', status: 'warn',
        message: `build ${build} is out (${kept.checked.behind} commit(s) newer, ${channel})`,
        detail: mode === 'off' ? 'Run: openrappter update' : `This machine ${mode === 'auto' ? 'updates by itself' : 'asks you'} once the pack has proven it. Now: openrappter update` }
        : { name: 'Update', status: 'pass', message: `on the newest build it knows of (${channel}; updates ${mode === 'off' ? 'off' : mode === 'auto' ? 'by itself' : 'ask first'})` });
  }
  if (kept.checked?.behind && !kept.checked.ahead && onlyProven && mode !== 'off' && !triedHere(kept, kept.checked.target)) waiting = checks.at(-1);
  let mayProve = false;
  const local = await localPeer(home, lan);
  const found = (await discovery.find(look)).filter(p => p.id !== local.id);
  for (const peer of paired) {
    const seen = found.find(p => p.id === peer.id);
    const name = `Pack: ${peer.name}`;
    let info: unknown;
    const ask = () => call(local, { host: seen?.host ?? peer.host, port: seen?.port ?? peer.port, id: peer.id }, 'peer.joinInfo', {}, peer.token_we_use);
    try {
      // A busy member can miss one five-second window; ask twice before calling it unreachable.
      info = (await ask().catch(error => {
        if (!unreachable(error)) throw error;
        return ask();
      })).result;
    } catch (error) {
      mayProve = true; // Nobody knows what it runs.
      if (error instanceof PeerError && (error.status === 429 || error.status === 403)) {
        checks.push({ name, status: 'warn', message: error.status === 429 ? 'refused: busy' : 'refused: not paired' });
        continue;
      }
      if (slow(error)) {
        checks.push({ name, status: 'warn', message: 'there, but too slow to answer',
          detail: 'It is on and reachable, and did not answer in time, twice. If this lasts, look at what keeps it busy.' });
        continue;
      }
      if (mute(error)) {
        checks.push({ name, status: 'warn', message: `takes the connection at ${peer.host}:${peer.port}, then says nothing`,
          detail: 'Most likely its gateway or the whole machine is stuck. If this lasts, restart its gateway, or the machine when you cannot sign in to it either.' });
        continue;
      }
      checks.push({ name, status: 'warn', message: `no answer at ${peer.host}:${peer.port}`,
        detail: 'It may be asleep, off this network, or behind a firewall (it can still reach this machine).' });
      continue;
    }
    const theirs = (info as { build?: unknown }).build;
    mayProve ||= typeof theirs === 'string';
    const later = laterLine(info);
    const differs = !later && (typeof theirs !== 'string' || (BUILD !== undefined && theirs !== BUILD));
    checks.push({
      name, status: seen && !differs ? 'pass' : 'warn',
      message: `Answering; runs ${runs(info)}${seen ? '' : '; not advertising on the network'}`,
      detail: [
        later ? 'It takes the builds of its own line, so it cannot try one first for this machine.' : differs ? `This machine runs${BUILD ? ` build ${BUILD}` : ' an unknown build'}; update the older one so both have the same fixes.` : '',
        seen ? '' : 'New machines cannot find it to join; paired ones still reach it by address. Restart its gateway.',
      ].filter(Boolean).join(' ') || undefined,
    });
  }
  if (waiting && !mayProve) {
    waiting.detail = `No paired machine says which build it runs, so none can prove one, and this machine ${mode === 'auto' ? 'takes none by itself' : 'does not ask'}. Now: openrappter update`;
  }
  for (const stranger of found.filter(p => !paired.some(peer => peer.id === p.id))) {
    checks.push({ name: `Pack: ${stranger.name}`, status: 'warn', message: `On the network at ${stranger.host}:${stranger.port} but not paired`,
      detail: `Run: openrappter join ${stranger.host}:${stranger.port}` });
  }
  if (!paired.length && !found.length) {
    checks.push({ name: 'Pack', status: 'warn', message: 'LAN is on, but no paired or nearby machines',
      detail: 'Run: openrappter join <host>' });
  }
  return checks;
}

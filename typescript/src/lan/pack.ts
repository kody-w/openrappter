import { autostartInstalled } from '../cli/gateway.js';
import { join } from 'node:path';
import { atFence } from '../cli/hatch.js';
import { listOpen } from '../needs/index.js';
import { VERSION } from '../version.js';
import { peerStatus } from './client.js';
import { address, bonjour } from './discovery.js';
import { lastSeenAt } from './outbox.js';
import type { PackStatus } from './pack-types.js';
import { config, fingerprint, homeDir, localPeer, peers, redactTokens } from './peers.js';
import { packVisits } from './visits.js';
import { counts, packBenches, scanned } from './absorb.js';
import { benchLines } from './benches.js';
import { atGate } from './gate.js';
import { holdings, key } from './holdings.js';
import { carrierState, lastAdvert, wideRoute } from './carrier-state.js';
import { z } from 'zod';
import { restState } from './homeostasis.js';
import { harvestList } from './harvest.js';
import { history } from './ledger.js';
import { day, folder, load, vitals } from './rest-store.js';
import { loadVisits } from '../visits/index.js';

export function resting(home: string, cards: Awaited<ReturnType<typeof listOpen>>, display: (s: string) => string,
  visits: Awaited<ReturnType<typeof packVisits>>['open'] = loadVisits(home).filter(v => !v.done)) {
  const state = restState(home);
  const known = peers(home);
  const members = [vitals(home), ...known.map(p => state.members.find(m => m.id === p.id))];
  const waiting = [
    ...Object.values(state.waiting).flat(),
    ...visits.map(v => ({ since: v.added ?? 0, text: `${v.machine}: ${v.what}` })),
    ...cards.map(c => ({ since: Math.floor(c.created * 1000), text: `Review ${c.source === 'absorb' ? 'absorb ' : ''}approval in needs` })),
  ];
  for (const peer of known) {
    const listed = load(join(folder(home), `listed-${peer.id}.json`),
      z.object({ paired: z.string(), missing: z.string().array() }));
    if (listed?.paired === peer.paired_at) {
      for (const id of listed.missing) if (!waiting.some(w => w.text.startsWith(`${id} listed`))) {
        waiting.push({ since: Date.parse(peer.paired_at), text: `${id} listed on ${peer.name}` });
      }
    }
  }
  return {
    members: members.map((p, i) => ({
      name: display(i ? known[i - 1].name : config(home).lan.name), time: p?.time, level: p?.level, reason: p?.reason,
    })),
    changes: history(home).filter(d => d.digest === Math.floor(Date.now() / day)).length,
    waiting: waiting.map(w => ({ ...w, text: display(w.text) }))
      .sort((a, b) => a.since - b.since || a.text.length - b.text.length),
    harvest: harvestList(home),
  };
}

const unix = 'curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --join';
const hatchery = {
  macOS: unix,
  'Windows (PowerShell)': '& ([scriptblock]::Create((irm https://kody-w.github.io/openrappter/install.ps1))) -Join',
  Linux: unix,
};

export async function packStatus(): Promise<PackStatus> {
  const home = homeDir();
  const { lan } = config(home);
  const known = peers(home);
  const { items: here, abilities } = holdings(home);
  const versions = new Map<string, Set<string>>();
  for (const i of [...here, ...known.flatMap(p => scanned(home, p)?.remote.items ?? [])]) {
    if (i.kind === 'bench' || i.kind === 'repo' || i.kind === 'organ') continue;
    const hashes = versions.get(key(i)) ?? new Set<string>();
    versions.set(key(i), hashes.add(i.sha256));
  }
  const local = lan.enabled && known.length ? await localPeer(home, lan) : null;
  const found = local ? await bonjour.find(1500).catch(() => {
    console.warn('Bonjour unavailable; checking saved pack addresses.');
    return [];
  }) : [];
  const targets = known.map(peer => address(peer, found));
  const [machines, visits, cards] = await Promise.all([
    Promise.all(targets.map(async peer => {
      const info = local ? await peerStatus(local, peer) : {
        name: peer.name, os: null, version: null, status: 'offline' as const, lastSeen: lastSeenAt(home, peer),
      };
      const scan = scanned(home, peer);
      const { remaining } = carrierState(home, peer);
      const route = local && wideRoute(home, peer);
      return { fingerprint: fingerprint(peer.id), ...info, holds: scan && counts(scan.remote.items),
        abilities: lastAdvert(home, peer)?.advert?.abilities ?? scan?.remote.abilities,
        wide: info.status === 'offline' && !('blocked' in info) && route ? display(route.label) : undefined,
        budget: route || peer.lend ? `${remaining}/200 carrier sends left today` : undefined,
        newToYou: scan?.missing.length, absorb: scan && [scan.status, ...scan.details.map(display)].join(' · ') };
    })),
    packVisits(local ? targets : []),
    listOpen(home),
  ]);

  // Visits can contain pasted text. Never forward pairing data or private delivery records.
  function display(text: string) {
    return redactTokens(text, known)
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[redacted]')
      .replace(/[\w-]{43,}/g, '[redacted]');
  }
  return {
    resting: resting(home, cards, display, visits.open),
    local: {
      name: display(config(home).lan.name), os: process.platform, version: VERSION,
      lan: lan.enabled, autostart: autostartInstalled(), holds: counts(here), abilities,
    },
    versions: [...versions].filter(([, hashes]) => hashes.size > 1).map(([id, hashes]) => display(`${id}: ${hashes.size} versions`)),
    peers: machines.map(p => ({ ...p, name: display(p.name) })),
    benches: packBenches(home).map(({ bench }) => benchLines(bench).map(display)),
    gate: atGate(home).map(g => ({ ...g, name: display(g.name) })),
    fence: await atFence(join(home, 'hatch'), known),
    visits: visits.open.map(v => ({
      machine: display(v.machine), what: display(v.what), why: v.why && display(v.why),
      waiting: v.link?.pending === 'add',
    })),
    unavailable: (local ? visits.offline : known.map(p => p.name)).map(display),
    openCards: cards.length,
    hatchery,
  };
}

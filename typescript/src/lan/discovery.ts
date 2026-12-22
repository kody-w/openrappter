import Bonjour from 'bonjour-service';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { BUILD, VERSION } from '../version.js';
import { identity, type LocalPeer, type Peer } from './peers.js';

export type Found = Pick<LocalPeer, 'name' | 'id' | 'port'> & { host: string; version: string; build?: string };
export interface Discovery {
  advertise(peer: Found): () => Promise<void>;
  find(ms: number): Promise<Found[]>;
}

export function address(peer: Peer, found: Found[]) {
  const current = found.find(entry => entry.id === peer.id);
  return current ? { ...peer, host: current.host, port: current.port } : peer;
}

const service = { type: 'openrappter', protocol: 'tcp' } as const;
const warn = () => console.warn('Bonjour unavailable; try pairing by host.');

/**
 * One of these per network this machine is on. The library sends on a single one, and on a Mac that is en0: a Mac mini
 * whose Ethernet port holds any address then announces itself there and never on its Wi-Fi.
 *
 * A socket error (another program holding port 5353, a network that went away) comes out on the library's inner object,
 * and nobody listening there means it ends the whole gateway. Being found is worth less than running.
 */
function everywhere(failed: () => void): Bonjour[] {
  const networks = Object.values(networkInterfaces()).flatMap(all => (all ?? []).filter(a => a.family === 'IPv4' && !a.internal && a.mac !== '00:00:00:00:00:00').slice(0, 1));
  return (networks.length ? networks.map(a => ({ interface: a.address, bind: '0.0.0.0' })) : [{}]).map(options => {
    const mdns = new Bonjour(options as ConstructorParameters<typeof Bonjour>[0], failed);
    (mdns as unknown as { server?: { mdns?: { on(event: 'error', heard: () => void): void } } }).server?.mdns?.on('error', failed);
    return mdns;
  });
}

/** How often a member announces itself afresh. A socket that lost the network keeps running and hears nothing. */
export const renewal = 10 * 60_000;

/** A member that is only tried out (builder/trial.ts): it is there for this computer alone and announces itself to nobody. */
export const alone = () => process.env.OPENRAPPTER_LAN_ALONE === '1';

export const bonjour: Discovery = {
  advertise({ id, name, port }) {
    if (alone()) return async () => undefined;
    let warned = false;
    const start = () => {
      const failed = () => { if (!warned) warn(); warned = true; };
      const all = everywhere(failed);
      // The name holds this machine's own certificate id, so nobody else can have it. With the probe, a gateway that
      // starts while the copy it replaces still answers takes itself for a stranger and stays silent until restarted.
      for (const mdns of all) {
        mdns.publish({ ...service, name: `OpenRappter-${id}`, port, probe: false,
          txt: { name, id, version: VERSION, ...(BUILD ? { build: BUILD } : {}) } }).on('error', failed);
      }
      return all;
    };
    let live = start();
    const timer = setInterval(() => {
      const old = live;
      try { live = start(); } catch { return; } // Keep the old copy and try again next time.
      for (const mdns of old) mdns.destroy(); // Without a goodbye: it is the same service, and the new copy takes over at once.
    }, renewal);
    timer.unref();
    return async () => {
      clearInterval(timer);
      await Promise.all(live.map(mdns => new Promise<void>(resolve => mdns.unpublishAll(() => mdns.destroy(resolve)))));
    };
  },
  async find(ms) {
    if (alone()) return [];
    const all = everywhere(warn);
    const browsers = all.map(mdns => mdns.find(service));
    try {
      await sleep(ms);
      const found = new Map<string, Found>();
      for (const entry of browsers.flatMap(browser => browser.services)) {
        const data = identity.safeParse({ ...entry.txt, port: entry.port });
        const host = entry.referer?.address ?? entry.addresses?.find(isIPv4);
        if (data.success && !found.has(data.data.id) && host && isIPv4(host) && typeof entry.txt.version === 'string') {
          const build = typeof entry.txt.build === 'string' && /^[0-9a-f]{8}$/.test(entry.txt.build) ? entry.txt.build : undefined;
          found.set(data.data.id, { ...data.data, host, version: entry.txt.version, ...(build ? { build } : {}) });
        }
      }
      return [...found.values()];
    } finally {
      for (const browser of browsers) browser.stop();
      for (const mdns of all) mdns.destroy();
    }
  },
};

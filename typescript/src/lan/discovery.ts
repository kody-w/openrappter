import Bonjour from 'bonjour-service';
import { isIPv4 } from 'node:net';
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
 * A socket error (another program holding port 5353, a network that went away) comes out on the library's inner object,
 * and nobody listening there means it ends the whole gateway. Being found is worth less than running.
 */
function open(failed: () => void) {
  const mdns = new Bonjour({}, failed);
  (mdns as unknown as { server?: { mdns?: { on(event: 'error', heard: () => void): void } } }).server?.mdns?.on('error', failed);
  return mdns;
}

/** How often a member announces itself afresh. A socket that lost the network keeps running and hears nothing. */
export const renewal = 10 * 60_000;

export const bonjour: Discovery = {
  advertise({ id, name, port }) {
    let warned = false;
    const start = () => {
      const failed = () => { if (!warned) warn(); warned = true; };
      const mdns = open(failed);
      // The name holds this machine's own certificate id, so nobody else can have it. With the probe, a gateway that
      // starts while the copy it replaces still answers takes itself for a stranger and stays silent until restarted.
      mdns.publish({ ...service, name: `OpenRappter-${id}`, port, probe: false,
        txt: { name, id, version: VERSION, ...(BUILD ? { build: BUILD } : {}) } }).on('error', failed);
      return mdns;
    };
    let mdns = start();
    const timer = setInterval(() => {
      const old = mdns;
      try { mdns = start(); } catch { return; } // Keep the old copy and try again next time.
      old.destroy(); // Without a goodbye: it is the same service, and the new copy takes over at once.
    }, renewal);
    timer.unref();
    return () => new Promise<void>(resolve => {
      clearInterval(timer);
      mdns.unpublishAll(() => mdns.destroy(resolve));
    });
  },
  async find(ms) {
    const mdns = open(warn);
    const browser = mdns.find(service);
    try {
      await sleep(ms);
      const found: Found[] = [];
      for (const entry of browser.services) {
        const data = identity.safeParse({ ...entry.txt, port: entry.port });
        const host = entry.referer?.address ?? entry.addresses?.find(isIPv4);
        if (data.success && host && isIPv4(host) && typeof entry.txt.version === 'string') {
          const build = typeof entry.txt.build === 'string' && /^[0-9a-f]{8}$/.test(entry.txt.build) ? entry.txt.build : undefined;
          found.push({ ...data.data, host, version: entry.txt.version, ...(build ? { build } : {}) });
        }
      }
      return found;
    } finally {
      browser.stop();
      mdns.destroy();
    }
  },
};

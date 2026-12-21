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

export const bonjour: Discovery = {
  advertise({ id, name, port }) {
    const mdns = new Bonjour({}, warn);
    mdns.publish({ ...service, name: `OpenRappter-${id}`, port, txt: { name, id, version: VERSION, ...(BUILD ? { build: BUILD } : {}) } })
      .on('error', warn);
    return () => new Promise<void>(resolve => mdns.unpublishAll(() => mdns.destroy(resolve)));
  },
  async find(ms) {
    const mdns = new Bonjour({}, warn);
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

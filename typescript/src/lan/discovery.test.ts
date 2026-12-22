import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const log: string[] = [];
const failures: (() => void)[] = [];
const socketErrors: (() => void)[] = [];
let count = 0;
let broken = false;
type Address = { address: string; family: string; internal: boolean; mac: string };
const at = (address: string, more: Partial<Address> = {}): Address => ({ address, family: 'IPv4', internal: false, mac: '02:00:00:00:00:01', ...more });
let ports: Record<string, Address[]>;
vi.mock('node:os', async original => ({ ...await original<object>(), networkInterfaces: () => ports }));
const sendsOn: (string | undefined)[] = [];
let heard: Record<string, object[]> = {};
vi.mock('bonjour-service', () => ({
  default: class {
    n = ++count;
    server = { mdns: { on: (event: string, heard: () => void) => { if (event === 'error') socketErrors.push(heard); } } };
    constructor(private options: { interface?: string; bind?: string }, failed: () => void) {
      if (broken) throw new Error('no interfaces');
      if (options.interface) expect(options.bind).toBe('0.0.0.0'); // Bound to its own address it would hear nothing.
      sendsOn.push(options.interface);
      failures.push(failed);
    }
    publish(config: { name: string; probe?: boolean }) {
      log.push(`publish ${this.n} ${config.name} probe=${config.probe}`);
      return { on: () => undefined };
    }
    find() { return { services: heard[this.options.interface ?? ''] ?? [], stop: () => undefined }; }
    unpublishAll(done: () => void) { log.push(`goodbye ${this.n}`); done(); }
    destroy(done?: () => void) { log.push(`destroy ${this.n}`); done?.(); }
  },
}));
const { bonjour, renewal } = await import('./discovery.js');

beforeEach(() => { vi.useFakeTimers(); log.length = 0; failures.length = 0; socketErrors.length = 0; count = 0; broken = false;
  ports = { en0: [at('192.0.2.1')] }; sendsOn.length = 0; heard = {}; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('always announces itself, renews without a gap or a goodbye, and says goodbye once', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = bonjour.advertise({ id: 'A', name: 'Desk', port: 1, host: '', version: '' });
  // Asking first whether the name is taken made a restarted gateway mistake the copy it replaced for a stranger.
  expect(log).toEqual(['publish 1 OpenRappter-A probe=false']);
  vi.advanceTimersByTime(renewal);
  expect(log.slice(1)).toEqual(['publish 2 OpenRappter-A probe=false', 'destroy 1']);
  for (const failed of failures) failed();
  expect(warn).toHaveBeenCalledTimes(1); // A machine with no network does not say so every ten minutes.
  await stop();
  vi.advanceTimersByTime(3 * renewal);
  expect(log.slice(3)).toEqual(['goodbye 2', 'destroy 2']);
});

it('hears a socket error instead of letting it end the gateway, and keeps the old copy when a new one cannot start', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = bonjour.advertise({ id: 'A', name: 'Desk', port: 1, host: '', version: '' });
  expect(socketErrors).toHaveLength(1);
  socketErrors[0]();
  expect(warn).toHaveBeenCalledTimes(1);
  broken = true;
  expect(() => vi.advanceTimersByTime(renewal)).not.toThrow();
  expect(log).toEqual(['publish 1 OpenRappter-A probe=false']);
  broken = false;
  vi.advanceTimersByTime(renewal);
  expect(log.slice(1)).toEqual(['publish 3 OpenRappter-A probe=false', 'destroy 1']);
  await stop();
});

it('announces itself on every network the machine is on, not only on the first port', async () => {
  // A Mac mini on Wi-Fi whose Ethernet port holds an address that leads nowhere.
  ports = { lo0: [at('127.0.0.1', { internal: true })], en0: [at('169.254.7.7'), at('169.254.7.8')], en1: [at('fe80::1', { family: 'IPv6' }), at('192.0.2.9')],
    utun4: [at('198.51.100.1', { mac: '00:00:00:00:00:00' })] };
  const stop = bonjour.advertise({ id: 'A', name: 'Desk', port: 1, host: '', version: '' });
  expect(sendsOn).toEqual(['169.254.7.7', '192.0.2.9']);
  expect(log).toEqual(['publish 1 OpenRappter-A probe=false', 'publish 2 OpenRappter-A probe=false']);
  ports = { en1: [at('192.0.2.10')] }; // Another network by now.
  vi.advanceTimersByTime(renewal);
  expect(sendsOn.slice(2)).toEqual(['192.0.2.10']);
  expect(log.slice(2)).toEqual(['publish 3 OpenRappter-A probe=false', 'destroy 1', 'destroy 2']);
  await stop();
  ports = {}; // No network yet: the library's own choice.
  await bonjour.advertise({ id: 'A', name: 'Desk', port: 1, host: '', version: '' })();
  expect(sendsOn.at(-1)).toBeUndefined();
});

it('looks on every network, and lists a member heard on two of them once', async () => {
  const member = (letter: string, address: string) => ({ port: 7, referer: { address }, txt: { id: letter.repeat(43), name: `Desk ${letter}`, version: '1' } });
  ports = { en0: [at('192.0.2.1')], en1: [at('198.51.100.1')] };
  heard = { '192.0.2.1': [member('A', '192.0.2.50')], '198.51.100.1': [member('A', '198.51.100.50'), member('B', '198.51.100.60')] };
  const looking = bonjour.find(1000);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await looking).map(p => [p.name, p.host])).toEqual([['Desk A', '192.0.2.50'], ['Desk B', '198.51.100.60']]);
  expect(log.filter(row => row.startsWith('destroy'))).toHaveLength(2);
});

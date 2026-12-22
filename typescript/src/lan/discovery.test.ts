import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const log: string[] = [];
const failures: (() => void)[] = [];
const socketErrors: (() => void)[] = [];
let count = 0;
let broken = false;
vi.mock('bonjour-service', () => ({
  default: class {
    n = ++count;
    server = { mdns: { on: (event: string, heard: () => void) => { if (event === 'error') socketErrors.push(heard); } } };
    constructor(_options: object, failed: () => void) {
      if (broken) throw new Error('no interfaces');
      failures.push(failed);
    }
    publish(config: { name: string; probe?: boolean }) {
      log.push(`publish ${this.n} ${config.name} probe=${config.probe}`);
      return { on: () => undefined };
    }
    unpublishAll(done: () => void) { log.push(`goodbye ${this.n}`); done(); }
    destroy(done?: () => void) { log.push(`destroy ${this.n}`); done?.(); }
  },
}));
const { bonjour, renewal } = await import('./discovery.js');

beforeEach(() => { vi.useFakeTimers(); log.length = 0; failures.length = 0; socketErrors.length = 0; count = 0; broken = false; });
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

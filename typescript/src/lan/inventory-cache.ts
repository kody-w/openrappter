// One cached inventory scan per home for a long-running gateway. No imports from holdings: fold and collapse
// invalidate through here without a cycle.
export type Builder<T> = (home: string) => Promise<T>;
type Entry = {
  build: Builder<unknown>; raw?: unknown; at: number; built?: number; ms: number; failed?: string;
  building?: Promise<void>; again: boolean; timer?: NodeJS.Timeout; stopped: boolean;
};
const served = new Map<string, Entry>();
export const floor = 15_000;

function start(home: string, e: Entry): Promise<void> {
  if (e.building) return e.building;
  clearTimeout(e.timer);
  const began = Date.now();
  e.again = false;
  e.building = e.build(home).then(raw => {
    e.raw = raw;
    e.ms = Date.now() - began;
    e.at = e.again ? 0 : Date.now(); // Invalidated mid-scan: still stale.
    e.built = Date.now();
    e.failed = undefined;
  }, error => {
    e.failed = error instanceof Error ? error.message : String(error);
    e.ms = Date.now() - began;
    console.warn(`LAN inventory scan failed: ${e.failed}`);
  }).finally(() => {
    e.building = undefined;
    if (e.stopped) return;
    if (e.again) void start(home, e);
    else {
      // Never more than a fifth of one core: a slow scan waits longer before the next. Without any scan yet this
      // member cannot say what it holds, so that one is tried again soon.
      e.timer = setTimeout(() => void start(home, e), e.raw ? Math.max(floor, e.ms * 5) : floor);
      e.timer.unref();
    }
  });
  return e.building;
}

/** Serve this home's inventory from a background scan. Returns a stop function. */
export function serve<T>(home: string, build: Builder<T>) {
  const prior = served.get(home);
  if (prior) return () => {};
  const e: Entry = { build, at: 0, ms: 0, again: false, stopped: false };
  served.set(home, e);
  void start(home, e);
  return () => {
    e.stopped = true;
    clearTimeout(e.timer);
    if (served.get(home) === e) served.delete(home);
  };
}

/** A caller that could not wait scanned inline: keep the result so the next one need not. */
export function seed(home: string, raw: unknown) {
  const e = served.get(home);
  if (e && !e.raw) { e.raw = raw; e.built = Date.now(); }
}

export const serving = (home: string) => served.has(home);
export const cached = <T>(home: string) => served.get(home)?.raw as T | undefined;

/** Something that feeds the inventory changed. Rescan now, or once more after the scan in flight. */
export function invalidate(home: string) {
  const e = served.get(home);
  if (!e) return;
  e.at = 0;
  if (e.building) e.again = true;
  else void start(home, e);
}

/** A scan no older than maxAge, waiting for one without blocking the event loop. */
export async function fresh<T>(home: string, maxAge: number) {
  const e = served.get(home);
  if (!e) return undefined;
  for (let tries = 0; tries < 3 && (!e.raw || Date.now() - e.at > maxAge); tries++) {
    await start(home, e);
    if (e.failed) break;
  }
  return e.raw as T | undefined;
}

export function scanStatus(home: string) {
  const e = served.get(home);
  return e && { at: e.built, ms: e.ms, failed: e.failed, ready: e.raw !== undefined };
}

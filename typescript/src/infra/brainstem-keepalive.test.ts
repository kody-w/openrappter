import { describe, expect, it } from 'vitest';
import { keepaliveDecision, launchdKeepsBrainstem, startBrainstemKeepalive } from './brainstem-keepalive.js';

const down = { installed: true, healthy: false, portBusy: false, launchdManaged: false, starting: false };

describe('Brainstem keepalive', () => {
  it('is off under Vitest', () => {
    expect(process.env.OPENRAPPTER_KEEP_BRAINSTEM).toBe('0');
    expect(startBrainstemKeepalive()).toBeUndefined();
  });

  it.each([
    { installed: false }, { healthy: true }, { portBusy: true },
    { launchdManaged: true }, { starting: true },
  ])('does not start for %j', state => {
    expect(keepaliveDecision({ ...down, ...state }, 0, 0, 60_000).start).toBe(false);
  });

  it('backs off until the deadline, caps at ten minutes and resets on health', () => {
    let retryAt = 0;
    let delay = 60_000;
    for (const seconds of [60, 120, 240, 480, 600, 600]) {
      const now = retryAt;
      const next = keepaliveDecision(down, now, retryAt, delay);
      expect(next.start).toBe(true);
      expect(next.retryAt - now).toBe(seconds * 1000);
      ({ retryAt, delay } = next);
      expect(keepaliveDecision(down, retryAt - 1, retryAt, delay).start).toBe(false);
    }
    expect(keepaliveDecision({ ...down, healthy: true }, 1, retryAt, delay))
      .toEqual({ start: false, retryAt: 0, delay: 60_000 });
  });

  it('only defers to a running launchd Brainstem label', () => {
    const list = 'PID\tStatus\tLabel\n-\t0\tcom.brainstem\n123\t0\tcom.other';
    expect(launchdKeepsBrainstem(list)).toBe(false);
    expect(launchdKeepsBrainstem(`${list}\n457\t-1\tcom.rapp.Brainstem.server`)).toBe(true);
  });
});

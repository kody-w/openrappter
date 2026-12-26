import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BAR_OPEN_COMMAND, closedAppLine } from '../bar.js';

const installed = () => '/Applications/OpenRappter.app';

describe('what is said about a closed Mac app', () => {
  it('installed and closed: one line with how to open it, and no promise about login', async () => {
    const line = await closedAppLine('darwin', installed, async () => false);
    expect(line).toMatch(/^closed\./);
    expect(line).toContain(BAR_OPEN_COMMAND);
    expect(line).toContain('asks macOS to start it at login; whether it will is not checked here');
    expect(line).not.toContain('comes back at login');
    expect(line).not.toContain('\n');
  });

  it('installed and open, or not installed: nothing', async () => {
    expect(await closedAppLine('darwin', installed, async () => true)).toBeUndefined();
    expect(await closedAppLine('darwin', () => null, async () => false)).toBeUndefined();
  });

  it('not a Mac: nothing, and nothing is asked', async () => {
    const find = vi.fn(installed);
    expect(await closedAppLine('linux', find, async () => false)).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });

  it('does not call it closed, or break status, when the check itself fails', async () => {
    expect(await closedAppLine('darwin', installed, async () => { throw new Error('no'); })).toBe('could not check whether it is open');
  });

  it.each(['../doctor.ts', '../../index.ts'])('is said by %s', file => {
    expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain('await closedAppLine()');
  });
});

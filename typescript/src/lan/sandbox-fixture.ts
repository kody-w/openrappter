import { vi } from 'vitest';
import { runIsolated, sandbox, scratch } from './judge-runner.js';

// Some CI workers cannot nest Seatbelt or create Linux namespaces.
// Only trusted Node fixtures use runtime permissions there.
export const unavailable = await scratch(async dir => {
  try {
    await runIsolated(dir, [process.execPath, '-v'], 1);
    return false;
  } catch (e) {
    if (!(e instanceof Error) || !/sandbox_apply: Operation not permitted|bwrap.*(?:ENOENT|not permitted|namespace)|no supported OS sandbox/i.test(e.message)) throw e;
    return true;
  }
});

export function isolateNodeFixtures() {
  if (!unavailable) return;
  vi.spyOn(sandbox, 'launch').mockImplementation((dir, [node, ...args], reads = [], writes = []) => {
    if (node !== process.execPath) throw Error('Node fixtures only');
    const flag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';
    return [node, flag, ...[dir, ...reads].map(path => `--allow-fs-read=${path}`),
      ...[dir, ...writes].map(path => `--allow-fs-write=${path}`), ...args];
  });
}

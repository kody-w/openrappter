import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appleScript, speakToFile } from './speak.js';

// Stand-ins that write down what they were given: no sound is made, and nothing is sent.
describe.skipIf(process.platform === 'win32')('what an answer says is said, not run', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'speak-'));
    const tool = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(dir, name), 0o755); };
    tool('say', `cat > "${dir}/said"; printf '%s\\n' "$@" > "${dir}/say-args"`);
    tool('ffmpeg', `printf '%s\\n' "$@" > "${dir}/ffmpeg-args"`);
    tool('osascript', `printf '%s' "$2" > "${dir}/script"`);
    vi.stubEnv('PATH', `${dir}${delimiter}${process.env.PATH}`);
  });
  afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

  it.each(['$(touch HIT)', '`touch HIT`', '"; touch HIT; "', '-o HIT', "it's 5 > 3 & done"])('%s', async words => {
    const text = `Hello ${words}`.replaceAll('HIT', join(dir, 'hit'));
    for (const one of [text, words.replaceAll('HIT', join(dir, 'hit'))]) {
      await speakToFile(one, join(dir, 'a.aiff'), join(dir, 'a.ogg'), ['-c:a', 'libopus']);
      expect(readFileSync(join(dir, 'said'), 'utf8')).toBe(one);
      await appleScript(one);
      expect(readFileSync(join(dir, 'script'), 'utf8')).toBe(one);
    }
    expect(readFileSync(join(dir, 'say-args'), 'utf8').split('\n')).toEqual(['-v', 'Samantha', '-o', join(dir, 'a.aiff'), '']);
    expect(readFileSync(join(dir, 'ffmpeg-args'), 'utf8')).toContain('libopus');
    expect(existsSync(join(dir, 'hit'))).toBe(false);
  });

  it('says so when the program fails', async () => {
    writeFileSync(join(dir, 'say'), '#!/bin/sh\nexit 3\n');
    await expect(speakToFile('Hello', join(dir, 'a.aiff'), join(dir, 'a.ogg'), [])).rejects.toThrow();
  });
});

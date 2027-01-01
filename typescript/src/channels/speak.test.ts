import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSAgent } from '../agents/TTSAgent.js';
import { appleScript, asText, forSpeech, play, speakAloud, speakToFile } from './speak.js';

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

  it('also aloud, as a file to play, and as a name in a script', async () => {
    const hit = join(dir, 'hit'), words = `$(touch ${hit})"; touch ${hit}; "`;
    await speakAloud(words);
    expect(readFileSync(join(dir, 'said'), 'utf8')).toBe(words);
    for (const name of ['afplay', 'mpv']) { writeFileSync(join(dir, name), `#!/bin/sh\nfor last; do :; done; printf '%s' "$last" > "${dir}/played"\n`); chmodSync(join(dir, name), 0o755); }
    await play(words);
    expect(readFileSync(join(dir, 'played'), 'utf8')).toBe(words);
    expect(asText('a" & (do shell script "x") & "\\')).toBe('a\\" & (do shell script \\"x\\") & \\"\\\\');
    expect(existsSync(hit)).toBe(false);
  });

  it('takes no format it does not know into the name of a file', async () => {
    const agent = new TTSAgent(), asked: string[] = [];
    Object.assign(agent, { ttsService: { synthesize: async (_: string, options: { format?: string }) => { asked.push(String(options?.format)); throw new Error('no sound here'); } } });
    await agent.perform({ action: 'speak', text: 'Hello', format: `mp3";touch ${join(dir, 'hit')};"` });
    expect(asked.join()).not.toContain('touch');
    expect(existsSync(join(dir, 'hit'))).toBe(false);
  });

  it('says so when the program fails', async () => {
    writeFileSync(join(dir, 'say'), '#!/bin/sh\nexit 3\n');
    await expect(speakToFile('Hello', join(dir, 'a.aiff'), join(dir, 'a.ogg'), [])).rejects.toThrow();
  });
});

it('says no key aloud', () => {
  const key = ['sk', 'abc12DEF34ghi56JKL78mno'].join('-'), other = ['ghp', 'a1B2c3D4e5F6'.repeat(3)].join('_'), said = forSpeech(`Your key is ${key}, token: ${other}. See test_cart.py, commit ${'a1b2c3d4'.repeat(5)}.`);
  const code = 'Ab1'.repeat(10); expect(forSpeech(`It is **${code}**, "${code}", (${code}) and token:${code}.`)).toBe('It is a long code, "a long code", (a long code) and token:a long code.');
  expect(said).toBe('Your key is a key, token: a key. See test cart.py, commit a long code.');
});

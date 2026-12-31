import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), execFile: vi.fn() }));
const home = mkdtempSync(join(tmpdir(), 'tips-'));
vi.stubEnv('OPENRAPPTER_HOME', home);
const { DailyTipAgent, TIPS } = await import('./DailyTipAgent.js');
const { GROUPS } = await import('../help.js');
const { reckon } = await import('../gateway/sums.js');
beforeEach(() => { vi.mocked(execFile).mockClear(); });
afterAll(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('has a tip for each of 30 days, and names no command and no agent that is gone', async () => {
  expect(TIPS.map(t => t.day)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  const { readdirSync } = await import('node:fs');
  const commands = GROUPS.flatMap(([, all]) => Object.keys(all));
  const agents = readdirSync(new URL('.', import.meta.url)).filter(f => f.endsWith('Agent.ts')).map(f => f.slice(0, -'Agent.ts'.length));
  for (const { command } of TIPS) {
    const [, said, word] = /^raptr (?:"([^"]+)"|(\S+).*)$/.exec(command)!;
    if (word) expect(['--web', '--help', ...commands], command).toContain(word);
    // "Cron list" names an agent. What begins otherwise is a sentence.
    else if (/^[A-Z]/.test(said)) expect(agents, command).toContain(said.split(' ')[0]);
    if (/%|miles|time is it|how many days/.test(said ?? '')) expect(reckon(said), command).toBeDefined();
  }
}, 60_000);

it('gives the words to the screen as words, with every sign that is in them', async () => {
  const said = JSON.parse(await new DailyTipAgent().perform({ query: 'send 5' }));
  expect(said).toMatchObject({ status: 'success', day: 5, tip: { command: TIPS[4].command } });
  if (process.platform === 'win32') { expect(execFile).not.toHaveBeenCalled(); return; }
  const args = vi.mocked(execFile).mock.calls[0][1] as string[];
  expect(args.slice(-2)).toEqual([TIPS[4].title, `${TIPS[4].body}\nTry: ${TIPS[4].command}`]);
  expect(args.join(' ')).not.toContain('Glass');
});

it('sends one a day, and none for a day there is not', async () => {
  expect(JSON.parse(await new DailyTipAgent().perform({}))).toMatchObject({ status: 'success', day: 1, remaining: 29 });
  expect(JSON.parse(await new DailyTipAgent().perform({}))).toMatchObject({ status: 'already_sent' });
  for (const day of [0, 31, 2.5]) expect(JSON.parse(await new DailyTipAgent().perform({ action: 'send', day }))).toMatchObject({ status: 'error' });
});

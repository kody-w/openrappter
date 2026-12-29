import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SkillsAgent } from './SkillsAgent.js';

let home: string;
const put = (name: string, head: string, text = 'Do it so.') => { mkdirSync(join(home, 'skills', name), { recursive: true }); writeFileSync(join(home, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n${head}\n---\n\n${text}\n`); };
const ask = async (kwargs: Record<string, unknown>) => JSON.parse(await new SkillsAgent().perform(kwargs));
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'skills-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

it('says what a skill still needs, and how to get it', async () => {
  put('zebra', 'description: Zzcounts zebras\nmetadata: {"openclaw":{"requires":{"bins":["no-such-zebra"],"env":["ZEBRA_KEY"]},"install":[{"id":"b","kind":"brew","formula":"zebra","bins":["no-such-zebra"],"label":"x"}]}}');
  put('yak', 'description: Zzcounts yaks');
  const all = await ask({ action: 'list', query: 'zzcounts' });
  expect(all.ready).toEqual([{ name: 'yak', description: 'Zzcounts yaks' }]);
  expect(all.needs_something).toEqual([{ name: 'zebra', description: 'Zzcounts zebras', needs: ['The program no-such-zebra: brew install zebra', 'The setting ZEBRA_KEY in ~/.openrappter/.env'] }]);
  vi.stubEnv('ZEBRA_KEY', 'x');
  expect(await ask({ name: 'Zebra' })).toMatchObject({ skill: 'zebra', ready: false, needs: [expect.stringContaining('brew')], instructions: expect.stringContaining('Do it so.') });
});

it("has those that came with this copy, lets the owner's own count, and reads nothing else", async () => {
  const came = await ask({});
  expect(came.ready.length + came.needs_something.length).toBeGreaterThan(40);
  expect(came.needs_something.length).toBeGreaterThan(0);
  put('weather', 'description: mine', 'Look out of the window.');
  expect((await ask({ action: 'read', name: 'weather' })).instructions).toContain('window');
  for (const name of ['../../etc/passwd', 'nobody', '']) expect(await ask({ action: 'read', name })).toMatchObject({ status: 'error' });
});

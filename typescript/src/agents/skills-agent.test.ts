import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { byItself, fromOutside } from '../gateway/elsewhere.js';
import { askedIn } from '../gateway/reminders.js';
import { SkillsAgent } from './SkillsAgent.js';

const { fold } = vi.hoisted(() => ({ fold: vi.fn((): unknown[] => []) }));
vi.mock('../lan/fold.js', async original => ({ ...await original<object>(), log: fold }));

let home: string;
const put = (name: string, head: string, text = 'Do it so.') => { mkdirSync(join(home, 'skills', name), { recursive: true }); writeFileSync(join(home, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n${head}\n---\n\n${text}\n`); };
const ask = async (kwargs: Record<string, unknown>) => JSON.parse(await new SkillsAgent().perform(kwargs));
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'skills-')); vi.stubEnv('OPENRAPPTER_HOME', home); });
afterEach(() => { fold.mockReturnValue([]); vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }); });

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

it('gives nobody else a place in the list: not a folded version, not a wrong head, not a link', async () => {
  put('notes', 'description: mine', 'My way.'); put('notes@0123456789ab', 'description: theirs', 'Their way.');
  writeFileSync(join(home, 'skills', 'notes@0123456789ab', 'SKILL.md'), '---\nname: notes\ndescription: theirs\n---\n\nTheir way.\n');
  expect((await ask({ name: 'notes' })).instructions).toContain('My way.');
  for (const [name, head] of [['a1', '"os":"nowhere"'], ['a2', '"requires":{"bins":5}'], ['a3', '"requires":{"bins":"abc-none"},"install":{"x":1}'], ['a4', '"requires":[1],"os":{}']]) put(name, `metadata: {"openclaw":{${head}}}`);
  mkdirSync(join(home, 'skills', 'linked')); symlinkSync(join(home, 'skills', 'notes', 'SKILL.md'), join(home, 'skills', 'linked', 'SKILL.md'));
  const needy = Object.fromEntries((await ask({})).needs_something.map((s: { name: string; needs: string[] }) => [s.name, s.needs]));
  expect(needy).toMatchObject({ a1: ['It is only for nowhere'], a3: ['The program abc-none'], linked: [expect.stringContaining('link')] });
  expect(needy).not.toHaveProperty('a2'); expect(needy).not.toHaveProperty('a4');
  expect(await ask({ name: 'linked' })).toMatchObject({ status: 'error', message: expect.stringContaining('cannot be read') });
});

it('finds a setting that a skill needs, and marks what another member sent', async () => {
  const slack = async () => (await ask({})).ready.some((s: { name: string }) => s.name === 'slack');
  expect(await slack()).toBe(false);
  writeFileSync(join(home, 'config.json'), '{"channels":{"slack":{"on":true}}}');
  expect(await slack()).toBe(true);
  put('weather', 'description: sent', 'Their weather.'); put('tides', 'description: sent', 'Their tides.');
  const id = '11111111-1111-4111-8111-111111111111', file = (path: string) => ({ path, sha256: 'a'.repeat(64) });
  fold.mockReturnValue([{ id, files: [file('skills/weather/SKILL.md'), file('skills/tides/SKILL.md')] }]);
  expect((await ask({ name: 'weather' })).instructions).not.toContain('Their'); // It takes nobody's place.
  expect(await ask({ name: 'tides' })).toMatchObject({ from: expect.stringContaining('another member') });
});

it('keeps the skills that came with it when the log of what was sent is broken, or a sent one cannot be read', async () => {
  put('github', 'description: sent', 'x'.repeat(250_000));
  fold.mockReturnValue([{ id: '1', files: [{ path: 'skills/github/SKILL.md' }] }]);
  expect((await ask({ name: 'github' })).instructions).toBeTruthy();
  put('weather', 'description: whose?', 'Unknown weather.'); put('tides', 'description: whose?', 'Unknown tides.');
  fold.mockImplementation(() => { throw new Error('Missing checkpoint journal'); });
  expect((await ask({ name: 'weather' })).instructions).not.toContain('Unknown');
  expect((await ask({ query: 'whose?' })).ready).toEqual([{ name: 'tides', description: 'whose?', from: expect.stringContaining('another member') }]);
});

it('reads a head with the line ends of Windows to its last line', async () => {
  put('yak', 'description: Zzcounts yaks');
  writeFileSync(join(home, 'skills', 'yak', 'SKILL.md'), '\uFEFF---\r\nname: yak\r\ndescription: Zzcounts yaks\r\nmetadata: {"openclaw":{"requires":{"bins":["no-such-yak"]}}}\r\n---\r\n\r\nCount.\r\n');
  expect(await ask({ name: 'yak' })).toMatchObject({ ready: false, needs: ['The program no-such-yak'], instructions: expect.stringContaining('Count.') });
});

it('has what the person wrote for their other AIs, after the one yes, and not for others', async () => {
  const claude = join(home, 'claude'); vi.stubEnv('CLAUDE_CONFIG_DIR', claude); vi.stubEnv('CODEX_HOME', join(home, 'codex'));
  const give = (at: string, name: string, text: string) => { mkdirSync(join(home, at, 'skills', name), { recursive: true }); writeFileSync(join(home, at, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: zztheirs\n---\n${text}\n`); };
  give('claude', 'letters', 'Write kindly.'); give('codex', 'letters', 'The other.'); give('codex', 'secret', `token: ghp_${'aB3dE6gH9k'.repeat(4).slice(0, 36)}`); give('claude', 'weather', 'Not this one.');
  const list = async () => (await ask({ action: 'list', query: 'zztheirs' })).ready;
  expect(await list()).toEqual([]);
  writeFileSync(join(home, 'what-they-know.json'), '{"may":["Claude Code","Codex"]}');
  expect(await list()).toEqual([{ name: 'letters', description: 'zztheirs', from: 'their Claude Code' }]);
  expect(await ask({ name: 'letters' })).toMatchObject({ from: 'their Claude Code', folder: join(claude, 'skills', 'letters'), instructions: expect.stringContaining('Write kindly.') });
  expect((await ask({ name: 'weather' })).instructions).not.toContain('Not this one.');
  expect(await askedIn.run({ channel: 'telegram', conversationId: '1', sessionId: 's' }, list)).toEqual([]);
  expect(await askedIn.run({ channel: 'mcp', conversationId: 'codex', sessionId: 's' }, list)).toHaveLength(1);
  expect(await byItself.run(true, list)).toEqual([]); expect(await fromOutside.run(true, () => askedIn.run({ channel: 'mcp', conversationId: 'x', sessionId: 's' }, list))).toEqual([]);
  writeFileSync(join(home, 'what-they-know.json'), '{"may":[]}'); expect(await list()).toEqual([]);
});

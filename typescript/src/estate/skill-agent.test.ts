import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SkillAgent } from './skill-agent.js';
import { lately, used } from './use.js';

let home: string, folder: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'skills-')); folder = join(home, 'skills'); });
afterEach(() => rmSync(home, { recursive: true, force: true }));
const lay = (name: string, about: string, day = 1) => { const at = join(folder, name); mkdirSync(at, { recursive: true }); const file = join(at, 'SKILL.md'); writeFileSync(file, `---\nname: ${name}\ndescription: ${about}\n---\nDo it so: ${name}.\n`); utimesSync(file, day * 86_400, day * 86_400); };
const tool = () => SkillAgent.from(folder, home)!, says = () => tool().metadata.description, takes = () => tool().metadata.parameters as unknown as { properties: { name: { enum?: string[] }; find?: object }; required: string[] };
const ask = async (what: object) => JSON.parse(await tool().perform(what as Record<string, unknown>)) as { status: string; instructions?: string; message?: string; found?: { name: string }[] };

it('says what each is for, and what helped lately goes first', async () => {
  expect(SkillAgent.from(folder, home)).toBeUndefined();
  lay('mail', 'Sorts letters', 1); lay('invoices', 'Writes an invoice', 3); lay('photos', 'Finds pictures', 2);
  expect(says()).toMatch(/invoices: Writes an invoice\nphotos: Finds pictures\nmail: Sorts letters$/); expect(takes()).toMatchObject({ required: ['name'] }); expect(takes().properties.find).toBeUndefined();
  expect((await ask({ name: 'Mail' })).instructions).toContain('Do it so: mail.'); expect((await ask({ name: 'nothing' })).message).toBe('There is no skill nothing.');
  expect(takes().properties.name.enum).toEqual(['mail', 'invoices', 'photos']);
  // An agent that is called the same is another thing.
  expect(lately(home, ['mail.py'], 5)).toEqual([]); used(home, 'photos.py'); expect(takes().properties.name.enum![1]).toBe('invoices');
  expect(Object.keys(JSON.parse(readFileSync(join(home, 'estate', 'used.json'), 'utf8')) as object)).toEqual(['skill:mail', 'photos']);
});

it('has room for hundreds: it names what fits, and finds the rest', async () => {
  for (let n = 0; n < 300; n++) lay(`skill-${n}`, `Something long about thing number ${n} ${'and more of it '.repeat(30)}`, 1000 - n);
  lay('tax-return', 'Fills in the yearly form', 1); lay('plain', '', 2); writeFileSync(join(folder, 'plain', 'SKILL.md'), 'No head at all');
  expect(says().length).toBeLessThanOrEqual(1024); expect(says()).toMatch(/\nskill-0: Something long .*…\n/); expect(says()).toMatch(/You have \d+ more: "find" one/);
  expect(takes().properties.name.enum).toBeUndefined(); expect(takes()).toMatchObject({ required: [], properties: { find: { type: 'string' } } });
  for (let n = 150; n < 300; n++) rmSync(join(folder, `skill-${n}`), { recursive: true });
  expect(takes().properties.name.enum).toHaveLength(152); expect(takes().properties.find).toBeDefined(); // Few enough to name them all.
  expect((await ask({ find: 'my tax form' })).found![0].name).toBe('tax-return'); expect(await ask({ find: 'zebra' })).toMatchObject({ found: [], message: 'None of your skills says that of itself.' }); expect(await ask({})).toMatchObject({ status: 'error', message: 'Say which skill.' });
  expect((await ask({ name: 'tax-return' })).instructions).toContain('tax-return'); expect(says()).toContain('did not give.\ntax-return: Fills in the yearly form\nplain');
});

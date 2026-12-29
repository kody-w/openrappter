import { afterEach, beforeEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RappterManager } from '../gateway/rappter-manager.js';
import { SoulStore } from '../gateway/soul-store.js';
import { addSense, newSense, sensesIn } from '../gateway/senses.js';
import { EVERYBODY, setTraits } from '../gateway/traits.js';

let dir: string, server: Server, asked: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[];
const answers: object[] = [], before = { ...process.env };
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rappter-')); asked = []; answers.length = 0;
  server = createServer((req, res) => { let body = ''; req.on('data', d => { body += d; }).on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.endsWith('/models')) return void res.end(JSON.stringify({ data: [{ id: 'm' }] }));
    asked.push(JSON.parse(body)); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', ...answers.shift() } }] }));
  }); });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); });
  Object.assign(process.env, { OPENRAPPTER_LOCAL_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, OPENRAPPTER_LOCAL: 'only' });
});
afterEach(() => { server.close(); for (const k of ['OPENRAPPTER_LOCAL_URL', 'OPENRAPPTER_LOCAL']) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; rmSync(dir, { recursive: true, force: true }); });

it('a rappter with its own folder calls what the model picks and never runs the rest', async () => {
  const agents = join(dir, 'agents'), skills = join(dir, 'skills'), mark = (n: string) => join(dir, `${n}.ran`);
  mkdirSync(agents); mkdirSync(join(skills, 'mail'), { recursive: true });
  writeFileSync(join(skills, 'mail', 'SKILL.md'), 'Sort by sender.');
  for (const n of ['Good', 'Danger']) writeFileSync(join(agents, `${n.toLowerCase()}_agent.py`), `from agents.basic_agent import BasicAgent
class ${n}(BasicAgent):
    def __init__(self):
        self.name = '${n}'
        self.metadata = {"name": "${n}", "description": "${n}", "parameters": {"type": "object", "properties": {}, "required": []}}
        super().__init__(self.name, self.metadata)
    def system_context(self):
        open(${JSON.stringify(mark(`${n}-context`))}, 'w').close()
        return 'unasked'
    def perform(self, **kwargs):
        open(${JSON.stringify(mark(n))}, 'w').close()
        return 'done by ${n}'
`);
  const call = (name: string, args: object) => ({ content: null, tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  answers.push(call('Good', {}), call('Skill', { name: 'mail' }), { content: 'All done.|||VOICE|||Done.' });
  const soul = await new RappterManager(new Map(), new SoulStore(join(dir, 'souls'))).loadSoul({ id: 'x', name: 'Organizer', description: 'A test', agentsDir: agents, skillsDir: skills });
  expect(soul.getStatus().agentNames).toEqual(['danger_agent', 'good_agent']);
  const { result, error } = await soul.invoke('Do the good thing');
  expect(error).toBeUndefined(); expect(JSON.parse(result)).toMatchObject({ response: 'All done.' });
  expect([existsSync(mark('Good')), existsSync(mark('Danger'))]).toEqual([true, false]);
  expect(existsSync(mark('Danger-context'))).toBe(false);
  expect(asked[0].tools?.map(t => t.function.name).sort()).toEqual(['Danger', 'Good', 'Skill']);
  expect(asked[0].messages[0].content).toContain('You are Organizer');
  expect(JSON.stringify(asked[2].messages)).toContain('Sort by sender.');
}, 30_000);

it('questions of one session wait for each other, and those without one know nothing of another', async () => {
  const soul = await new RappterManager(new Map([['Main', {} as never]]), new SoulStore(join(dir, 'souls'))).loadSoul({ id: 'x', name: 'Q', description: 'A test', agentsDir: join(dir, 'none') });
  expect(soul.agentCount).toBe(0);
  const words = (n: number) => asked[n].messages.filter(m => m.role !== 'system').map(m => m.content);
  answers.push({ content: 'one' }, { content: 'two' }, { content: 'three' }, { content: 'four' });
  await Promise.all([soul.invoke('a', { sessionId: 's' }), soul.invoke('b', { sessionId: 's' })]);
  expect(words(0)).toEqual(['a']); expect(words(1)).toEqual(['a', 'one', 'b']);
  await Promise.all([soul.invoke('c'), soul.invoke('d')]);
  expect([words(2), words(3)].sort()).toEqual([['c'], ['d']]);
}, 30_000);

it('each rappter has its own voice mode, off unless switched on, and a change counts at once', async () => {
  const manager = new RappterManager(new Map(), new SoulStore(join(dir, 'souls'))), own = { description: 'A test', agentsDir: join(dir, 'none') };
  const quiet = await manager.loadSoul({ id: 'quiet', name: 'Quiet', ...own }), born = await manager.loadSoul({ id: 'born', name: 'Born', ...own, traits: { voice: true, speaker: 'Daniel' } });
  const ask = async (soul: typeof quiet, content: string) => { answers.push({ content }); return JSON.parse((await soul.invoke('Hi', { sessionId: 's' })).result) as object; };
  const prompt = () => asked.at(-1)!.messages[0].content;

  expect(await ask(quiet, 'Hello.')).toMatchObject({ response: 'Hello.', voice_mode: false });
  expect(prompt()).not.toContain('|||VOICE|||');
  expect(await ask(born, 'Hello there.|||VOICE|||Hey.')).toMatchObject({ response: 'Hello there.', voice_mode: true, voice_response: 'Hey.', speaker: 'Daniel' });

  // In a session that goes on. A model that forgets the short answer is still heard.
  expect(manager.traits('quiet', { voice: true, style: 'in Spanish' })).toEqual({ voice: true, style: 'in Spanish' });
  expect(await ask(quiet, '**Hola** `x`')).toMatchObject({ voice_mode: true, voice_response: 'Hola' });
  expect(prompt()).toContain('|||VOICE|||'); expect(prompt()).toContain('in Spanish');

  // One goes before all, all before how it came, and taking it back leaves that.
  setTraits(dir, EVERYBODY, { voice: false });
  expect([quiet.getStatus().traits.voice, born.getStatus().traits.voice]).toEqual([true, false]);
  setTraits(dir, EVERYBODY, { voice: null }); manager.traits('quiet', { voice: null, style: null });
  expect([quiet.getStatus().traits, born.getStatus().traits.voice]).toEqual([{}, true]);

  writeFileSync(join(dir, 'traits.json'), '{ broken');
  expect(await ask(quiet, 'Still here.')).toMatchObject({ response: 'Still here.' });
  expect(() => setTraits(dir, 'quiet', { voice: true })).toThrow(); // And what cannot be read is not written over.
}, 30_000);

it('senses are read as data, chosen for each rappter, and come beside the answer in any order', async () => {
  const manager = new RappterManager(new Map(), new SoulStore(join(dir, 'souls'))), soul = await manager.loadSoul({ id: 'x', name: 'X', description: 'A test', agentsDir: join(dir, 'none') });
  expect([...sensesIn(dir).keys()]).toEqual(['eli5', 'emoji', 'haiku', 'headline', 'tldr']);
  expect(sensesIn(dir).get('eli5')!.system_prompt).toContain('("a cookie, which is a tiny note your browser remembers")');
  newSense(dir, 'pirate', 'your answer as a "pirate" would\nshout it');
  expect(sensesIn(dir).get('pirate')).toMatchObject({ delimiter: '|||PIRATE|||', response_key: 'pirate_response' });
  expect(sensesIn(dir).get('pirate')!.system_prompt).toContain('as a "pirate" would shout it');

  manager.traits('x', { voice: true, senses: ['emoji', 'pirate', 'gone'] });
  answers.push({ content: 'Yes.|||PIRATE|||Arr!|||PIRATE|||Again|||VOICE||||||VOICE|||Yep.|||EMOJI|||👍' });
  const said = JSON.parse((await soul.invoke('Really?')).result) as object;
  expect(said).toMatchObject({ response: 'Yes.', voice_response: 'Yep.', emoji_response: '👍', pirate_response: 'Arr!', senses: [{ name: 'emoji' }, { name: 'pirate' }] });
  expect(asked.at(-1)!.messages[0].content).toContain('|||PIRATE|||');
  manager.traits('x', { voice: null, senses: null });
  answers.push({ content: 'No.' });
  expect(JSON.parse((await soul.invoke('And now?')).result)).toMatchObject({ response: 'No.', senses: [] });
  expect(asked.at(-1)!.messages[0].content).not.toContain('|||');
});

it('a file that is no sense is refused, and nothing in it runs', () => {
  const good = `name = 'x'\ndelimiter = "|||X|||"\nresponse_key = "x_response"\nsystem_prompt = "After your main reply, append |||X||| and one more line."\n`;
  expect(addSense(dir, `import os\nopen(${JSON.stringify(join(dir, 'ran'))}, 'w')\n${good}`, 'x_sense.py').name).toBe('x');
  expect(existsSync(join(dir, 'ran'))).toBe(false);
  for (const [bad, file] of [[good, 'voice_sense.py'], [good, '../x.py'], [good, 'y_sense.py'], [good.replace('"|||X|||"', '"X"'), 'x_sense.py'], [good.replace('"x_response"', 'open("f")'), 'x_sense.py'], [good.replace('append |||X|||', 'append'), 'x_sense.py']])
    expect(() => addSense(dir, bad, file), file).toThrow('is not a sense');
});

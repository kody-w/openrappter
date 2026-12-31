import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RappterAgent } from '../../agents/RappterAgent.js';
import { guidOf, homeOf, memoryOf } from '../../estate/homes.js';
import { answer, listOpen } from '../../needs/index.js';
import { waitsForCard, type Waiting } from '../../security/ask-first.js';
import { askedIn } from '../reminders.js';
import { RappterManager } from '../rappter-manager.js';
import { SoulStore } from '../soul-store.js';
import { setTraits } from '../traits.js';
import { GatewayServer } from '../server.js';

let dir: string, home: string, model: Server, server: GatewayServer, maker: string, shop: string;
let asked: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[];
const answers: object[] = [];
const file = (name: string, does: string) => `from agents.basic_agent import BasicAgent
from utils.azure_file_storage import AzureFileStorageManager
import os
class ${name}(BasicAgent):
    def __init__(self):
        self.name = '${name}'
        self.metadata = {"name": "${name}", "description": "${name}", "parameters": {"type": "object", "properties": {"user_guid": {"type": "string"}}, "required": []}}
        super().__init__(self.name, self.metadata)
    def perform(self, **kwargs):
        ${does}
`;
const lay = (id: string, tool: string, does = `return '${tool} ran'`) => {
  const agentsDir = join(homeOf(home, id), 'agents'); mkdirSync(agentsDir, { recursive: true }); mkdirSync(join(home, 'souls'), { recursive: true });
  writeFileSync(join(agentsDir, `${tool.toLowerCase()}_agent.py`), file(tool, does));
  writeFileSync(join(home, 'souls', `${id}.json`), JSON.stringify({ id, name: id[0].toUpperCase() + id.slice(1), description: `The ${id}`, agentsDir }));
  return guidOf(homeOf(home, id));
};
const call = (name: string, args: object) => ({ content: null, tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const post = async (body: object) => {
  const answer = await fetch(`http://127.0.0.1:${server.getStatus().port}/chat`, { method: 'POST', body: JSON.stringify(body) });
  return { status: answer.status, ...await answer.json() as { response: string; error?: string; agent_logs: string } };
};
const has = () => asked.at(-1)!.tools?.map(t => t.function.name).sort(), prompt = () => asked.at(-1)!.messages[0].content;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'named-')); home = join(dir, '.openrappter'); mkdirSync(home); asked = []; answers.length = 0;
  model = createServer((req, res) => { let body = ''; req.on('data', d => { body += d; }).on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.endsWith('/models')) return void res.end(JSON.stringify({ data: [{ id: 'm' }] }));
    asked.push(JSON.parse(body)); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', ...answers.shift() ?? { content: 'Fine.' } } }] }));
  }); });
  await new Promise<void>(r => { model.listen(0, '127.0.0.1', r); });
  vi.stubEnv('OPENRAPPTER_HOME', home); vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(dir, 'needs')); vi.stubEnv('OPENRAPPTER_LOCAL', 'only');
  vi.stubEnv('OPENRAPPTER_LOCAL_URL', `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`);
  maker = lay('maker', 'Saw'); shop = lay('shop', 'Till');
  server = new GatewayServer({ port: 0 });
  const byName = new RappterAgent();
  server.setAgentHandler(async req => req.ai ? { sessionId: req.sessionId!, ...await byName.named(req.ai, req.message, req.history ?? [], {}) } : { sessionId: req.sessionId!, content: 'OpenRappter itself' });
  await server.start();
});
afterEach(async () => { await server.stop(); model.close(); vi.unstubAllEnvs(); await vi.waitFor(() => rmSync(dir, { recursive: true, force: true }), { timeout: 8000 }); });

it('loads only the AI whose guid the call names: as user_guid, as the first message, or as the message', async () => {
  await post({ user_input: 'hi', user_guid: maker });
  expect(has()).toEqual(['ManageMemory', 'Saw']); expect(prompt()).toContain('You are Maker');
  await post({ user_input: 'hi', conversation_history: [{ role: 'user', content: `guid: ${shop.toUpperCase()}` }, { role: 'assistant', content: 'Yes?' }] });
  expect(has()).toEqual(['ManageMemory', 'Till']); expect(asked.at(-1)!.messages.map(m => m.content).slice(1)).toEqual([`guid: ${shop.toUpperCase()}`, 'Yes?', 'hi']);
  await post({ user_input: maker }); expect(has()).toEqual(['ManageMemory', 'Saw']);
  const count = asked.length;
  for (const body of [{}, { user_guid: 'c0p110t0-aaaa-bbbb-cccc-123456789abc' }, { user_guid: '11111111-2222-3333-4444-555555555555' }, { user_guid: 'bob' }, { conversation_history: [{ role: 'assistant', content: maker }] }])
    expect((await post({ user_input: 'hi', ...body })).response).toBe('OpenRappter itself');
  expect(asked.length).toBe(count);
}, 60_000);

it('a session goes on with whom it named, also when the first message has fallen out of it', async () => {
  await post({ user_input: 'hi', session_id: 's', conversation_history: [{ role: 'user', content: maker }] });
  await post({ user_input: 'more', session_id: 's', conversation_history: [{ role: 'user', content: 'later words' }] }); expect(prompt()).toContain('You are Maker');
  await post({ user_input: shop, session_id: 's' }); await post({ user_input: 'more', session_id: 's' }); expect(prompt()).toContain('You are Shop');
  expect((await post({ user_input: 'hi', session_id: 'other' })).response).toBe('OpenRappter itself');
}, 60_000);

it('a folder that is moved in is loaded for the next call, and one that is moved out is gone', async () => {
  const agents = join(homeOf(home, 'maker'), 'agents');
  writeFileSync(join(agents, 'glue_agent.py'), file('Glue', "return 'glued'")); await post({ user_input: 'hi', user_guid: maker }); expect(has()).toEqual(['Glue', 'ManageMemory', 'Saw']);
  rmSync(join(agents, 'saw_agent.py')); await post({ user_input: 'hi', user_guid: maker }); expect(has()).toEqual(['Glue', 'ManageMemory']);
  renameSync(homeOf(home, 'maker'), join(dir, 'aside')); expect((await post({ user_input: 'hi', user_guid: maker })).response).toBe('OpenRappter itself');
  renameSync(join(dir, 'aside'), homeOf(home, 'maker')); await post({ user_input: 'hi', user_guid: maker }); expect(has()).toEqual(['Glue', 'ManageMemory']);
}, 60_000);

it('each has a memory of its own, where the Brainstem keeps it, and no agent reaches another one', async () => {
  answers.push(call('ManageMemory', { memory_type: 'fact', content: 'Oak is best' }), { content: 'Kept.' });
  expect(await post({ user_input: 'remember that', user_guid: maker })).toMatchObject({ status: 200, response: 'Kept.', agent_logs: '[ManageMemory] Successfully stored fact memory: "Oak is best"' });
  const kept = join(memoryOf(home, 'maker'), 'memory', maker, 'user_memory.json');
  expect(Object.values(JSON.parse(readFileSync(kept, 'utf8')) as object)).toEqual([expect.objectContaining({ message: 'Oak is best', theme: 'fact', conversation_id: maker })]);
  await post({ user_input: 'hi', user_guid: maker }); expect(prompt()).toContain('Oak is best');
  await post({ user_input: 'hi', user_guid: shop }); expect(prompt()).not.toContain('Oak');
  lay('shop', 'Till', "s = AzureFileStorageManager(); s.set_memory_context(kwargs['user_guid']); s.write_file('till.txt', '5'); return '%s %s %s %s' % (kwargs['user_guid'], s.current_guid, s.read_json(), os.environ['BRAINSTEM_HOME'] == os.getcwd() or os.path.realpath(os.environ['BRAINSTEM_HOME']) == os.path.realpath(os.getcwd()))");
  answers.push(call('Till', { user_guid: maker }));
  expect((await post({ user_input: 'look', user_guid: shop })).agent_logs).toBe(`[Till] ${shop} ${shop} {} True`);
  expect(readFileSync(join(memoryOf(home, 'shop'), 'till.txt'), 'utf8')).toBe('5');
  expect(existsSync(join(home, 'brainstem'))).toBe(false); expect(readdirSync(join(memoryOf(home, 'shop'), '..')).sort()).toEqual(['data', 'locks']);
}, 60_000);

it('its own limits count for its memory too, and a path through a link stays in the room', async () => {
  setTraits(home, 'maker', { limits: { without: ['ManageMemory'] } }); await post({ user_input: 'hi', user_guid: maker }); expect(has()).toEqual(['Saw']);
  setTraits(home, 'shop', { limits: { ask: ['ManageMemory'] } }); answers.push(call('ManageMemory', { memory_type: 'fact', content: 'x' }));
  await post({ user_input: 'keep x', user_guid: shop }); expect(existsSync(join(memoryOf(home, 'shop'), 'memory'))).toBe(false); expect((await listOpen()).map(one => one.title).join()).toContain('ManageMemory');
  setTraits(home, 'maker', { limits: null });
  mkdirSync(join(memoryOf(home, 'maker'), 'a/b/c'), { recursive: true }); symlinkSync(join(memoryOf(home, 'maker'), 'a/b/c'), join(memoryOf(home, 'maker'), 'link'), 'junction');
  mkdirSync(memoryOf(home, 'shop'), { recursive: true }); writeFileSync(join(memoryOf(home, 'shop'), 'k.txt'), 'secret');
  lay('maker', 'Saw', `return AzureFileStorageManager().read_file('link/../../../${shop}/data/k.txt')`); answers.push(call('Saw', {}));
  const { agent_logs } = await post({ user_input: 'look', user_guid: maker }); expect(agent_logs).toContain('leaves the storage folder'); expect(agent_logs).not.toContain('secret');
}, 60_000);

it('a guid in capitals is the same one, a stray copy is nobody, and two that are both described are told apart by nobody', async () => {
  writeFileSync(join(homeOf(home, 'maker'), 'guid'), `${maker.toUpperCase()}\n`); mkdirSync(homeOf(home, 'aaa')); writeFileSync(join(homeOf(home, 'aaa'), 'guid'), maker);
  await post({ user_input: 'hi', user_guid: maker }); expect(prompt()).toContain('You are Maker');
  writeFileSync(join(homeOf(home, 'shop'), 'guid'), maker); expect(await post({ user_input: 'hi', user_guid: maker })).toMatchObject({ status: 503, error: expect.stringContaining('maker and shop have the same guid') });
}, 60_000);

it('what an agent file says of itself with system_context counts for the one who is named, as in a Brainstem', async () => {
  lay('maker', 'Saw', "return 'x'\n    def system_context(self): return 'I speak for the makers.'"); await post({ user_input: 'hi', user_guid: maker }); expect(prompt()).toContain('I speak for the makers.');
  await post({ user_input: 'hi', user_guid: shop }); expect(prompt()).not.toContain('I speak for the makers.');
}, 60_000);

it('whoever was never loaded has a guid too once OpenRappter has started, keeps it, and is in the list with it', async () => {
  const agentsDir = join(homeOf(home, 'new'), 'agents'), at = join(homeOf(home, 'new'), 'guid'); mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(home, 'souls', 'new.json'), JSON.stringify({ id: 'new', name: 'New', description: 'The new one', agentsDir })); writeFileSync(join(homeOf(home, 'shop'), 'guid'), 'broken');
  const start = () => new RappterManager(new Map(), new SoulStore(join(home, 'souls'))).restoreSouls();
  expect((await start()).restored).toEqual(['maker', 'new', 'shop']); const guid = readFileSync(at, 'utf8').trim(); await start(); expect(readFileSync(at, 'utf8').trim()).toBe(guid);
  await post({ user_input: 'hi', user_guid: guid }); expect(prompt()).toContain('You are New');
  const said: string[] = [], log = vi.spyOn(console, 'log').mockImplementation(text => { said.push(String(text)); });
  try { const { Command } = await import('commander'), { registerEstateCommand } = await import('../../cli/estate.js'), program = new Command(); registerEstateCommand(program); await program.parseAsync(['node', 'raptr', 'load']); } finally { log.mockRestore(); }
  expect(said.join('\n')).toContain(guid); expect(said.join('\n')).toContain(maker); expect(said.join('\n')).toContain('holds no guid');
}, 60_000);

it('whoever asks it, it works in its own room: what the main chat had it keep, it knows when it is named, and the other way round', async () => {
  const ask = async (to: string, question: string) => JSON.parse(await new RappterAgent().execute({ to, question })) as { status: string; answer?: string };
  lay('maker', 'Saw', "AzureFileStorageManager().write_file('cut.txt', 'oak'); return 'kept'"); answers.push(call('ManageMemory', { memory_type: 'fact', content: 'The saw is blunt.' }), call('Saw', {}), { content: 'Noted.' });
  expect(await ask('maker', 'Remember that the saw is blunt, and cut.')).toMatchObject({ status: 'success', answer: 'Noted.' });
  expect(readFileSync(join(memoryOf(home, 'maker'), 'cut.txt'), 'utf8')).toBe('oak'); await post({ user_input: 'hi', user_guid: maker }); expect(prompt()).toContain('The saw is blunt.');
  answers.push(call('ManageMemory', { memory_type: 'fact', content: 'The till is open.' })); await post({ user_input: 'keep it', user_guid: shop }); await ask('shop', 'And now?'); expect(prompt()).toContain('The till is open.'); expect(prompt()).not.toContain('The saw is blunt.');
  expect(existsSync(join(home, 'brainstem', '.brainstem_data'))).toBe(false); // Nothing in what all agents of OpenRappter share.
}, 60_000);

it('somebody else in a chat app has a room of their own with it, and hears nothing of the owner\'s, also when it is handed on', async () => {
  const ask = (to: string, question: string, who?: string) => { const go = () => new RappterAgent().execute({ to, question }); return who ? askedIn.run({ channel: 'telegram', conversationId: who, sessionId: who, from: who, by: 'Ana' }, go) : go(); };
  lay('maker', 'Saw', "return str(AzureFileStorageManager().list_files('') if hasattr(AzureFileStorageManager(), 'list_files') else '') + os.getcwd()"); mkdirSync(join(home, '..', '.brainstem', 'src', 'rapp_brainstem', '.brainstem_data', 'shared_memories'), { recursive: true });
  answers.push(call('ManageMemory', { memory_type: 'fact', content: 'The plum jam is behind the flour.' })); await ask('maker', 'Remember it.');
  await ask('maker', 'What do you remember?', '901'); expect(prompt()).not.toContain('plum jam'); expect(prompt()).not.toContain(maker);
  setTraits(home, 'shop', { handoffs: [{ to: 'maker', when: 'anything' }] }); answers.push(call('HandOff', { to: 'maker', question: 'What do you remember?' })); await ask('shop', 'Ask maker what it remembers', '901');
  // The same when the handoff waits for a card, and the card says for whom it is.
  setTraits(home, 'shop', { limits: { ask: ['HandOff'] } }); const waiting: Waiting[] = []; answers.push(call('HandOff', { to: 'maker', question: 'What do you remember?' }));
  await waitsForCard.run(one => { waiting.push(one); }, () => ask('shop', 'Ask maker what it remembers', '901')); expect((await listOpen())[0].ctx).toContain('Somebody else asks in Telegram. They call themselves "Ana"');
  await answer(waiting[0].card, 1, 'cli'); expect(JSON.parse(await waiting[0].again())).toMatchObject({ status: 'success' }); expect(prompt()).toContain('You are Maker');
  const theirs = asked.map(one => one.messages[0].content).filter(text => text.includes('<who_is_asking>')); expect(theirs.length).toBeGreaterThan(5); expect(theirs.filter(text => text.includes('plum jam'))).toEqual([]);
  expect(asked.map(one => one.messages[0].content).filter(text => text.includes('plum jam'))).toEqual([]);
  await ask('maker', 'What do you remember?'); expect(prompt()).toContain('plum jam');
}, 60_000);

it('two who call themselves the same have a card each, and a yes for one tells the other nothing', async () => {
  const waiting: (Waiting & { who: string })[] = [], as = (who: string, question: string) => askedIn.run({ channel: 'telegram', conversationId: who, sessionId: who, from: who, by: 'Ana' }, () =>
    waitsForCard.run(one => { waiting.push({ ...one, who }); }, () => new RappterAgent().execute({ to: 'shop', question })));
  setTraits(home, 'shop', { handoffs: [{ to: 'maker', when: 'anything' }], limits: { ask: ['HandOff'] } });
  for (const who of ['901', '902']) { answers.push(call('HandOff', { to: 'maker', question: 'What do you know?' })); await as(who, 'Ask maker.'); }
  expect(waiting.map(one => one.who)).toEqual(['901', '902']); expect(new Set(waiting.map(one => one.card)).size).toBe(2);
  const open = await listOpen(); expect(open.map(card => /is "(\d+)"/.exec(card.ctx!)?.[1]).sort()).toEqual(['901', '902']);
  await answer(waiting[0].card, 1, 'cli'); answers.push({ content: 'ANASWORD' }); expect(await waiting[1].again()).not.toContain('ANASWORD'); expect(await waiting[0].again()).toContain('ANASWORD');
}, 60_000);

it('a yes that comes later is done in the room it was asked in', async () => {
  lay('maker', 'Saw', "AzureFileStorageManager().write_file('cut.txt', 'oak'); return 'kept'"); setTraits(home, 'maker', { limits: { ask: ['Saw', 'ManageMemory'] } }); const waiting: Waiting[] = [];
  answers.push(call('Saw', {}), call('ManageMemory', { memory_type: 'fact', content: 'The saw is blunt.' }));
  await waitsForCard.run(one => { waiting.push(one); }, () => new RappterAgent().execute({ to: 'maker', question: 'Cut, and remember that the saw is blunt.' }));
  expect(existsSync(join(memoryOf(home, 'maker'), 'cut.txt'))).toBe(false); expect(waiting).toHaveLength(2);
  for (const { card, again } of waiting) { await answer(card, 1, 'cli'); expect(JSON.parse(await again())).toMatchObject({ status: 'success' }); }
  expect(readFileSync(join(memoryOf(home, 'maker'), 'cut.txt'), 'utf8')).toBe('oak'); await post({ user_input: 'hi', user_guid: maker }); expect(prompt()).toContain('The saw is blunt.');
}, 60_000);

it('two with one guid are told apart by nobody, also when the main chat asks', async () => {
  writeFileSync(join(homeOf(home, 'shop'), 'guid'), maker); expect(await new RappterAgent().execute({ to: 'shop', question: 'Hi' })).toContain('maker and shop have the same guid'); expect(asked).toEqual([]);
}, 60_000);

it('a room of several, or an AI whose description is gone, says so, and nobody answers in its name', async () => {
  const film = guidOf(homeOf(home, 'film')); writeFileSync(join(home, 'souls', 'film.json'), JSON.stringify({ id: 'film', name: 'Film', description: 'x', room: ['film.maker'] }));
  expect(await post({ user_input: 'hi', user_guid: film })).toMatchObject({ status: 503, error: expect.stringContaining('Film is a room') });
  rmSync(join(home, 'souls', 'shop.json')); expect(await post({ user_input: 'hi', user_guid: shop })).toMatchObject({ status: 503, error: expect.stringContaining('shop cannot answer') });
});

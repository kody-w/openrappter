import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build, entries, MOST_TOOLS, plan, tidy, undo, withoutDownloads } from './build.js';
import { downloadsOnWindows, isMade, search } from './find.js';
import { fitting, rappters } from '../agents/RappterAgent.js';
import { choose, chosen } from './everywhere.js';
import { places, writeMap } from './map.js';
import { EstateAgent } from '../agents/EstateAgent.js';
import { answer, listOpen } from '../needs/index.js';
import { estateTour, told } from '../cli/estate.js';
import { askedIn } from '../gateway/reminders.js';
import { used } from './use.js';
import { unchosen } from '../agents/python.js';
import { checkpoint } from '../lan/fold.js';
import { hash } from '../lan/repos.js';
import { save } from '../lan/peers.js';

const pack = vi.hoisted(() => ({ asks: false }));
vi.mock('../security/ask-first.js', async real => ({ ...await real<object>(), forMember: () => pack.asks }));
let root: string, home: string;
const agent = (name: string, description: string, extra = '') => `from agents.basic_agent import BasicAgent\nclass ${name}(BasicAgent):\n    def __init__(self):\n        self.name = '${name}'\n        self.metadata = {"name": "${name}", "description": "${description}"}\n${extra}`;
const put = (path: string, text: string, day = 1) => { const p = join(root, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); utimesSync(p, day, day); return p; };
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'estate-')); home = join(root, '.openrappter'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const look = async () => plan(await search(root, { skip: [home], home: root }));

it('finds agents and skills, and leaves out copies, builds, tests, links and what may hold a key', async () => {
  const film = agent('Film', 'Makes a video');
  put('work/film_agent.py', film); put('Downloads/film_agent.py', film);
  put('work/build/other_agent.py', agent('Other', 'x')); put('work/tests/t_agent.py', agent('T', 'x')); put('work/node_modules/n_agent.py', agent('N', 'x'));
  put('work/notes_agent.py', '# only words about class X(BasicAgent)');
  put('work/key_agent.py', agent('Key', 'x', 'api_key = "abcdef123456"\n'));
  put('.claude/skills/mail/SKILL.md', '---\nname: mail\ndescription: Sort the e-mail\n---\nDo it.');
  put('linked/.git', 'gitdir: /x/.git/worktrees/linked'); put('linked/w_agent.py', agent('W', 'x'));
  symlinkSync(join(root, 'work'), join(root, 'again'), 'junction'); // Windows lets everybody make a junction.
  const p = await look();
  expect(p.search.found.map(f => f.name).sort()).toEqual(['film_agent', 'film_agent', 'mail']);
  expect(p.search).toMatchObject({ copies: 1, whole: true }); expect(p.search.private).toHaveLength(1);
  expect(p.rappters.map(r => [r.id, r.agents.length, r.skills.length]).sort()).toEqual([['maker', 1, 0], ['organizer', 0, 1]]);
  expect(told(p)).toContain('may hold a password'); expect(existsSync(home)).toBe(false);
});

it('finds an agent whatever its file is called, and gives its copy a name that a Brainstem loads', async () => {
  const tip = agent('TipAgent', 'Works out the tip');
  for (const file of ['tip_agent.py', 'tip_agent (1).py', 'tip_agent(2).py', 'tip_agent copy.py', 'tip_agent copy 2.py', 'tip_agent 3.py', 'tip_agent - Copy (2).py']) put(`Downloads/${file}`, tip);
  put('garden/agent.py', agent('HousePlantsAgent', 'Says when to water')); put('tides/agent.py', agent('Agent', 'Knows the tide'));
  put('work/BirthdayAgent.py', agent('BirthdayAgent', 'Knows the birthdays')); put('work/RSSNewsAgent.py', agent('RSSNewsAgent', 'x'));
  put('work/BasicAgent.py', agent('BasicAgent', 'x')); put('work/agent copy of mine.py', tip); put('other/agent.py', '# no agent at all'); put('work/TestAgent_notes.py', tip);
  const p = await look(), names = p.search.found.map(f => f.name);
  expect(names.filter(n => n === 'tip_agent')).toHaveLength(7); expect(p.search.copies).toBe(6);
  expect([...new Set(names)].sort()).toEqual(['birthday_agent', 'house_plants_agent', 'rss_news_agent', 'tides_agent', 'tip_agent']);
  build(home, p);
  const has = p.rappters.flatMap(r => readdirSync(join(home, 'rappters', r.id, 'agents'))).sort();
  expect(has).toEqual(['birthday_agent.py', 'house_plants_agent.py', 'rss_news_agent.py', 'tides_agent.py', 'tip_agent.py']);
});

it('keeps different agents apart, prefers the one that is called so, and tidies nothing that a script can import', async () => {
  const plain = (what: string) => agent('Agent', what);
  put('tides/src/agent.py', plain('tides')); put('bees/src/agents/agent.py', plain('bees')); put('Café Mitte/2025/agent.py', plain('coffee')); put('7/agent.py', plain('seven')); put('8/agent.py', plain('eight'));
  put('invoices/invoice_agent.py', agent('InvoiceAgent', 'mine'), 1); put('tutorial/agent.py', agent('InvoiceAgent', 'a lesson'), 9);
  const tip = agent('TipAgent', 'Works out the tip'), script = put('Desktop/TipAgent.py', tip), copy = put('Desktop/rate_agent (1).py', agent('RateAgent', 'Rates')); put('work/rate_agent.py', agent('RateAgent', 'Rates')); put('work/tip_agent.py', tip);
  const p = await look(), names = p.rappters.flatMap(r => r.agents.map(f => f.name)).sort();
  expect(names.filter(n => !/^agent_[\da-f]{8}_agent$/.test(n))).toEqual(['bees_agent', 'cafe_mitte_agent', 'invoice_agent', 'rate_agent', 'tides_agent', 'tip_agent']); expect(names).toHaveLength(8);
  expect(p.rappters.flatMap(r => r.agents).find(f => f.name === 'invoice_agent')!.description).toBe('mine');
  expect(p.tidy.map(f => f.path)).toEqual([copy]); expect(existsSync(script)).toBe(true);
});

it('takes the own file before one of another computer, also when only its name was made, and finds every way to write a name', async () => {
  put('a/WeatherAgent.py', agent('WeatherAgent', 'mine')); put('b/SQLAgent.py', agent('SQLAgent', 'sql')); put('crm/Agent.py', agent('Agent', 'customers'));
  put('Downloads/agent.py', agent('Agent', 'one')); put('Downloads/agent (1).py', agent('Agent', 'two'));
  const s = await search(root, { skip: [home], home: root }), own = s.found.find(f => f.name === 'weather_agent')!;
  expect(s.found.map(f => f.name).filter(n => !/^agent_[\da-f]{8}_agent$/.test(n)).sort()).toEqual(['crm_agent', 'sql_agent', 'weather_agent']); expect(new Set(s.found.map(f => f.name)).size).toBe(5);
  const p = plan({ ...s, found: [{ ...own, derived: undefined, path: '/there/weather_agent.py', on: 'studio', sha256: 'f'.repeat(64), changed: 1 }, ...s.found] });
  expect(p.rappters.flatMap(r => r.agents).find(f => f.name === 'weather_agent')!.path).toBe(own.path);
});

it('knows by its words which agent or skill a question is for, and lets small talk be', async () => {
  put('a/tip_agent.py', agent('TipAgent', 'Works out the tip for a restaurant bill')); put('b/agent.py', agent('PlantsAgent', 'Says how often a house plant needs water'));
  put('c/stock_agent.py', agent('StockAgent', 'Counts bolts')); put('d/report_agent.py', agent('ReportAgent', 'Reads a table'));
  put('.claude/skills/thank-you-note/SKILL.md', '---\nname: thank-you-note\ndescription: Write a short note after a gift\n---\nx');
  build(home, await look());
  const first = (question: string) => fitting(question, rappters(home)).map(it => it.name);
  expect(first('What is the tip for a bill of 50?')).toEqual(['tip']); expect(first('how often does my cactus need watering')).toEqual(['plants']);
  expect(first('a thank-you note to Ada')).toEqual(['thank-you-note']); expect(first('two reports please')).toEqual(['report']);
  for (const other of ['hello', 'thanks', 'fix the failing test', 'what can you do for me?', 'house', '', '___']) expect(first(other)).toEqual([]);
});

it('takes the newest version, and touches none of them', async () => {
  const old = put('a/film_agent.py', agent('Film', 'old video'), 1), now = put('b/film_agent.py', agent('Film', 'new video'), 9);
  const p = await look();
  expect(p.older.map(f => f.path)).toEqual([old]);
  build(home, p);
  expect(readFileSync(join(home, 'rappters/maker/agents/film_agent.py'), 'utf8')).toBe(readFileSync(now, 'utf8'));
  expect(existsSync(old)).toBe(true);
  expect(JSON.parse(readFileSync(join(home, 'souls/maker.json'), 'utf8'))).toMatchObject({ id: 'maker', agentsDir: join(home, 'rappters/maker/agents') });
});

it('moves only loose copies aside, never part of a repo or a backup, and only what a rappter has', async () => {
  const film = agent('Film', 'Makes a video');
  const loose = put('Downloads/film_agent.py', film), mine = put('work/film_agent.py', film), backup = put('Downloads/old-backup/film_agent.py', film);
  put('Downloads/repo/.git/HEAD', 'x'); const repo = put('Downloads/repo/film_agent.py', film);
  const p = await look();
  expect(tidy(home, p)).toEqual({ moved: [], left: [loose] }); // No rappter has it yet.
  build(home, p);
  expect(tidy(home, p, new Date(5)).moved).toEqual([loose]);
  expect([loose, mine, backup, repo].map(existsSync)).toEqual([false, true, true, true]);
  expect(undo(home)).toMatchObject({ what: 'tidy', back: 1, kept: [] }); expect(readFileSync(loose, 'utf8')).toBe(film);
});

it('leaves a file that changed since the search', async () => {
  const loose = put('Downloads/film_agent.py', agent('Film', 'video')); const p = await look(); build(home, p);
  writeFileSync(loose, 'mine now');
  expect(tidy(home, p, new Date(5))).toEqual({ moved: [], left: [loose] }); expect(readFileSync(loose, 'utf8')).toBe('mine now');
});

it('takes a build back, but not what the person changed in it', async () => {
  put('a/film_agent.py', agent('Film', 'video')); put('a/song_agent.py', agent('Song', 'music'));
  build(home, await look());
  const changed = join(home, 'rappters/maker/agents/song_agent.py'); writeFileSync(changed, 'better');
  expect(undo(home)).toEqual({ what: 'build', back: 2, kept: [changed] });
  expect(existsSync(join(home, 'souls/maker.json'))).toBe(false); expect(readFileSync(changed, 'utf8')).toBe('better');
  build(home, await look(), new Date(7)); expect(readFileSync(changed, 'utf8')).toBe('better'); // Nor does another build overwrite it.
});

it('says when it stopped early', async () => {
  put('a/film_agent.py', agent('Film', 'video')); const stop = AbortSignal.abort();
  const p = plan(await search(root, { stop })); expect(p.search.whole).toBe(false); expect(told(p)).toContain('not everything');
});

it('measures loose from the home folder, whatever folder is searched, and leaves projects there whole', async () => {
  const film = agent('Film', 'Makes a video'), all = ['repo/film_agent.py', 'Downloads/brainstem-main/agents/film_agent.py', 'Desktop/film_agent.py'].map(p => put(p, film));
  put('repo/.git/HEAD', 'x');
  for (const at of ['repo', 'Downloads/brainstem-main/agents']) expect((await search(join(root, at), { home: root })).found.map(f => f.loose)).toEqual([false]);
  expect((await look()).tidy.map(f => f.path)).toEqual([all[2]]);
  put('.git/HEAD', 'x'); expect((await look()).tidy).toEqual([]); // The home folder itself is kept in a repo.
});

it('reads a submodule and leaves out a linked worktree, and says which folders were closed', async () => {
  put('sub/.git', 'gitdir: ../.git/modules/sub'); put('sub/a_agent.py', agent('A', 'x')); put('_b_agent.py', agent('B', 'x')); put('shut/c_agent.py', agent('C', 'x'));
  const shut = process.platform !== 'win32' && process.getuid?.() !== 0;
  if (shut) chmodSync(join(root, 'shut'), 0);
  try {
    const p = await look();
    expect(p.search.found.map(f => f.name).sort()).toEqual(shut ? ['a_agent'] : ['a_agent', 'c_agent']);
    if (shut) { expect(p.search.closed).toBe(1); expect(told(p)).toContain('1 folder could not be read'); }
  } finally { chmodSync(join(root, 'shut'), 0o700); }
});

it('a second build takes the newer version, keeps the number at hand, moves what changed its kind, and can be taken back', async () => {
  for (let n = 0; n < MOST_TOOLS; n++) put(`a/video${n}_agent.py`, agent(`V${n}`, 'video'), n + 1);
  build(home, await look(), new Date(1));
  const dir = join(home, 'rappters/maker'), list = (d: string) => existsSync(join(dir, d)) ? readdirSync(join(dir, d)).sort() : [], before = list('agents'), text = readFileSync(join(dir, 'agents/video3_agent.py'), 'utf8');
  writeFileSync(join(dir, 'agents/video5_agent.py'), 'mine');
  const newer = agent('V3', 'video, better'); put('b/video3_agent.py', newer, 90);
  for (let n = 0; n < 5; n++) put(`b/film${n}_agent.py`, agent(`F${n}`, 'film'), 80 + n);
  const { changed } = build(home, await look(), new Date(2));
  expect(list('agents')).toHaveLength(MOST_TOOLS); // The one the person changed stays at hand, and takes one of the places.
  expect(list('agents')).toEqual(expect.arrayContaining(['film0_agent.py', 'film4_agent.py', 'video5_agent.py']));
  expect(readFileSync(join(dir, 'agents/video3_agent.py'), 'utf8')).toBe(newer); expect(readFileSync(join(dir, 'agents/video5_agent.py'), 'utf8')).toBe('mine');
  expect(changed).toEqual([join(dir, 'agents/video5_agent.py')]);
  expect(undo(home, new Date(3))).toMatchObject({ what: 'build', kept: [] });
  expect(list('agents')).toEqual(before); expect(list('more')).toEqual([]); expect(readFileSync(join(dir, 'agents/video3_agent.py'), 'utf8')).toBe(text);
  // A search of one folder only makes room too.
  build(home, plan(await search(join(root, 'b'), { home: root })), new Date(4)); expect(list('agents')).toHaveLength(MOST_TOOLS);
  put('b/video3_agent.py', agent('V3', 'x').replace('"description"', '"category": "devtools", "description"'), 95); build(home, await look(), new Date(5));
  expect(existsSync(join(home, 'rappters/builder/agents/video3_agent.py'))).toBe(true); expect([...list('agents'), ...list('more')]).not.toContain('video3_agent.py');
});

it('leaves a rappter of the same name alone and makes the next one', async () => {
  const own = put('.openrappter/souls/maker.json', '{"id":"maker","name":"Mine","description":"d"}'); put('Downloads/film_agent.py', agent('Film', 'video'));
  const p = await look(), { rappters } = build(home, p, new Date(1));
  expect(rappters.map(r => [r.id, r.name])).toEqual([['maker-2', 'Maker 2']]); expect(readFileSync(own, 'utf8')).toContain('Mine');
  expect(JSON.parse(readFileSync(join(home, 'souls/maker-2.json'), 'utf8')).agentsDir).toBe(join(home, 'rappters/maker-2/agents'));
  expect(build(home, p, new Date(2)).rappters[0].id).toBe('maker-2'); expect(tidy(home, p, new Date(3)).moved).toHaveLength(1);
});

it('takes back a copy that was cut off in the middle', async () => {
  put('a/film_agent.py', agent('Film', 'video')); build(home, await look());
  const file = join(home, 'rappters/maker/agents/film_agent.py'); rmSync(file); writeFileSync(`${file}.new`, 'from ag');
  expect(undo(home).kept).toEqual([]); expect(existsSync(join(home, 'rappters/maker'))).toBe(false);
});

it('takes the person\'s own agent before a newer download, and says so', async () => {
  const own = agent('Film', 'my video'); put('work/film_agent.py', own, 1);
  const down = put('Downloads/unpacked/film_agent.py', agent('Film', 'a video of somebody'), 9), only = agent('Song', 'music'); put('Downloads/song_agent.py', only, 9);
  const p = await look(); build(home, p);
  expect(readFileSync(join(home, 'rappters/maker/agents/film_agent.py'), 'utf8')).toBe(own);
  expect(readFileSync(join(home, 'rappters/maker/agents/song_agent.py'), 'utf8')).toBe(only); // There is no other.
  expect(p.passed.map(f => f.path)).toEqual([down]); expect(told(p)).toContain(down);
});

it('leaves out what another computer put in the Brainstem, until somebody here chooses it', async () => {
  const agents = '.brainstem/src/rapp_brainstem/agents', text = agent('Film', 'video'), twelve = hash(Buffer.from(text)).slice(0, 12);
  put(`${agents}/mine_agent.py`, agent('Mine', 'video'));
  const sent = [put(`${agents}/film_agent.py`, text), put(`${agents}/song_agent.py@${twelve}/song_agent.py`, text)];
  mkdirSync(home, { recursive: true });
  const j = checkpoint(home, undefined, []), file = join(home, 'absorb/checkpoints', j.id, 'journal.json');
  j.files.push({ path: 'brainstem/film_agent.py', hash: hash(Buffer.from(text)) }, { path: `brainstem/song_agent.py@${twelve}/song_agent.py`, hash: hash(Buffer.from(text)) });
  writeFileSync(file, JSON.stringify(j));
  const see = async () => plan(await search(root, { skip: [home], home: root, waiting: unchosen(home) })), names = (p: Awaited<ReturnType<typeof see>>) => p.search.found.map(f => f.name);
  const p = await see();
  expect(names(p)).toEqual(['mine_agent']); expect(p.search.sent).toEqual(sent.sort()); for (const f of sent) expect(told(p)).toContain(f);
  put('work/film_agent.py', text); expect(names(await see())).toEqual(['mine_agent', 'film_agent']); // The same bytes in the person's own folder are the person's.
  rmSync(join(root, 'work'), { recursive: true });
  save(join(home, 'config.json'), JSON.stringify({ absorb: { active: { 'brainstem-agent:film_agent.py': hash(Buffer.from(text)) } } }));
  expect(names(await see())).toEqual(['film_agent', 'mine_agent']);
  save(join(home, 'config.json'), '{}'); writeFileSync(sent[0], agent('Film', 'video, and I changed it')); expect(names(await see())).toEqual(['film_agent', 'mine_agent']);
});

it('makes a rappter of a project whose parts fit no other, and leaves single ones with the rest', async () => {
  mkdirSync(join(root, 'code/pip-app/.git'), { recursive: true });
  for (const n of ['one', 'two', 'three', 'four', 'five']) put(`code/pip-app/brain/agents/${n}_agent.py`, agent(n, `Asks ${n}`));
  put('code/pip-app/film_agent.py', agent('Film', 'Makes a video')); // It fits one, so it goes there.
  mkdirSync(join(root, 'other/.git'), { recursive: true }); put('other/lone_agent.py', agent('Lone', 'Nods'));
  for (const n of ['a', 'b', 'c', 'd', 'e']) put(`Downloads/stuff/${n}x_agent.py`, agent(`${n}x`, 'Nods')); // A download names no rappter.
  const p = await look();
  expect(p.rappters.map(r => [r.id, r.name, r.agents.length]).sort()).toEqual([['helper', 'Helper', 6], ['maker', 'Maker', 1], ['pip-app', 'Pip App', 5]]);
  build(home, p);
  expect(readdirSync(join(home, 'rappters/pip-app/agents'))).toHaveLength(5);
  expect(JSON.parse(readFileSync(join(home, 'souls/pip-app.json'), 'utf8'))).toMatchObject({ name: 'Pip App' });
  expect(build(home, await look()).rappters.map(r => r.id).sort()).toEqual(['helper', 'maker', 'pip-app']); // Again gives the same.
});

it('writes down where each one is, with its copies and other versions', async () => {
  const now = agent('Film', 'Makes a [video]');
  const best = put('a/film_agent.py', now, 9), copy = put('b/film_agent.py', now, 3), old = put('c/film_agent.py', agent('Film', 'old'), 1);
  const p = await look();
  expect(places(p)).toMatchObject([{ name: 'film_agent', rappter: 'maker', path: best, copies: [copy], versions: [old] }]);
  const { file, count } = writeMap(home, p), page = readFileSync(file, 'utf8');
  expect(count).toBe(1); expect(page).toContain('Makes a \\[video\\]'); expect(page).toContain('other version');
});

it('does all of it as an agent without a model, and changes something only after a yes', async () => {
  vi.stubEnv('OPENRAPPTER_HOME', home); mkdirSync(home, { recursive: true });
  try {
    put('work/film_agent.py', agent('Film', 'Makes a video')); const loose = put('Downloads/film_agent.py', agent('Film', 'Makes a video'));
    const estate = new EstateAgent(root), ask = async (action: string) => JSON.parse(await estate.perform({ action })) as { status: string; message: string; approval?: string };
    const yes = async () => { const [card] = await listOpen(); await answer(card.id, 1, 'test'); };
    expect((await ask('look')).message).toMatch(/2 agents and skills, 1 of them an exact copy: [\s\S]*Maker: 1 agent$/m);
    expect((await ask('map')).message).toContain('MAP.md');
    put('work/login_agent.py', agent('Login', 'x', 'password = input()\n')); expect((await ask('look')).message).not.toContain('looks like a real one');
    const real = put('work/pay_agent.py', agent('Pay', 'x', `api_key = "${[...'q7Rz9KdLw2Vx8Bn4Mc6Tf'].reverse().join('')}"\n`)); expect((await ask('look')).message).toContain('pay_agent.py:');
    await ask('build'); const [shown] = await listOpen(); expect(JSON.stringify(shown)).toContain('may hold a password'); expect(JSON.stringify(shown)).not.toContain('pay_agent.py:'); await answer(shown.id, 2, 'test');
    pack.asks = true; const member = (await ask('look')).message; pack.asks = false; expect(member).not.toContain('looks like a real one');
    expect((await askedIn.run({ channel: 'telegram', conversationId: '7', sessionId: 't' }, () => ask('look'))).message).not.toContain('looks like a real one'); rmSync(real); rmSync(join(root, 'work/login_agent.py'));
    expect(await ask('build')).toMatchObject({ approval: 'pending' }); expect(existsSync(join(home, 'rappters'))).toBe(false);
    await yes(); expect(await ask('build')).toMatchObject({ status: 'success', message: expect.stringContaining('Maker') });
    expect(await ask('tidy')).toMatchObject({ approval: 'pending' }); await yes();
    expect((await ask('tidy')).message).toContain('1 moved aside'); expect(existsSync(loose)).toBe(false);
    expect(await ask('undo')).toMatchObject({ approval: 'pending' }); await yes(); await ask('undo'); expect(existsSync(loose)).toBe(true);
  } finally { vi.unstubAllEnvs(); }
});

it('a room for any folder name, with no more at hand than at home, by whom the person gave it to, and with what they put beside it', async () => {
  for (const project of ['constructor', 'zoo']) {
    put(`work/${project}/.git/HEAD`, 'x'); for (let n = 0; n < 5; n++) put(`work/${project}/${project}_odd${n}_agent.py`, agent(`${project}Odd${n}`, 'x')); put(`work/${project}/${project}_Mail_agent.py`, agent(`${project}Mail`, 'Sorts the e-mail'));
  }
  for (let n = 0; n < 30; n++) put(`work/zoo/video${n}_agent.py`, agent(`Video${n}`, 'Cuts a video'), n + 1);
  const p = await look(), dirs = (id: string, at = 'agents') => { const dir = join(home, 'rappters', id, at); return existsSync(dir) ? readdirSync(dir).filter(n => n !== 'room_agent.py').sort() : []; };
  build(home, { ...p, rooms: [] }); expect(dirs('maker')).toHaveLength(MOST_TOOLS);
  mkdirSync(join(home, 'rappters/maker/agents/lib')); writeFileSync(join(home, 'rappters/maker/agents/lib/help.py'), 'x = 1\n'); writeFileSync(join(home, 'rappters/maker/agents/mine_agent.py'), 'own'); // An own agent is no part of the project.
  writeFileSync(join(home, 'rappters/maker/agents/zoo_mail_agent.py'), readFileSync(join(home, 'rappters/organizer/agents/zoo_Mail_agent.py'))); rmSync(join(home, 'rappters/organizer/agents/zoo_Mail_agent.py'));
  expect(build(home, p).rooms.map(r => r.id).sort()).toEqual(['constructor-room', 'zoo-room']);
  expect(dirs('zoo-room.maker').filter(n => n.endsWith('_agent.py'))).toHaveLength(MOST_TOOLS); expect(dirs('zoo-room.maker', 'more')).toHaveLength(7); expect(dirs('zoo-room.maker')).toContain('lib'); expect(dirs('zoo-room.maker')).not.toContain('mine_agent.py');
  expect([...dirs('zoo-room.maker'), ...dirs('zoo-room.maker', 'more')]).toContain('zoo_Mail_agent.py'); expect(dirs('zoo-room.organizer')).toEqual([]); expect(dirs('constructor-room.organizer')).toEqual(['constructor_Mail_agent.py']);
});
it('taken back, a room leaves nothing behind, also of who brought it no agent', async () => {
  put('work/film/.git/HEAD', 'x'); put('work/film/cut_agent.py', agent('Cut', 'Cuts a video')); put('work/film/bill_agent.py', agent('Bill', 'Writes an invoice'));
  for (const name of ['mail', 'calendar']) put(`work/film/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Sort the e-mail\n---\nx`);
  expect(build(home, await look()).rooms).toHaveLength(1); expect(readdirSync(join(home, 'rappters')).filter(id => id.startsWith('film-room.')).some(id => !readdirSync(join(home, 'rappters', id, 'agents')).length)).toBe(true);
  undo(home); expect(readdirSync(join(home, 'rappters'))).toEqual([]);
});
it('knows the folder for downloads by any name, and when it was moved', async () => {
  const at = ['T\u00e9l\u00e9chargements', 'downloads', 'OneDrive/Downloads', 'data/dl', 'work/site/downloads', 'work']; for (const [i, dir] of at.entries()) put(`${dir}/a${i}_agent.py`, agent(`A${i}`, 'Makes a video'));
  put('.config/user-dirs.dirs', '# x\nXDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOWNLOAD_DIR="$HOME/T\u00e9l\u00e9chargements"\n'); if (!existsSync(join(root, 'Downloads'))) symlinkSync(join(root, 'data', 'dl'), join(root, 'Downloads'), 'junction');
  const is = async () => (await search(root, { skip: [home], home: root })).found.filter(f => f.downloaded).map(f => f.name).sort();
  const there = await is(); expect(there).toEqual(expect.arrayContaining(['a0_agent', 'a1_agent', 'a2_agent'])); expect(there).not.toContain('a4_agent'); expect(there).not.toContain('a5_agent'); if (process.platform === 'linux') expect(there).toContain('a3_agent');
  put('.config/user-dirs.dirs', 'XDG_DOWNLOAD_DIR="$HOME/"\n'); expect(await is()).not.toContain('a5_agent'); // That says: none.
  expect(downloadsOnWindows('\r\nHKEY_CURRENT_USER\\x\r\n    {374}    REG_EXPAND_SZ    %USERPROFILE%\\My Files\r\n\r\n', 'C:\\u\\a')).toBe('C:\\u\\a\\My Files'); expect(downloadsOnWindows('ERROR', 'x')).toBeUndefined(); expect(isMade('.Trash-1000')).toBe(true);
});
it('a rappter keeps what it has, also when that counts as a download since', async () => {
  for (let i = 0; i < 6; i++) put(`src/shop/a${i}_agent.py`, agent(`A${i}`, 'Does a thing')); put('src/shop/.git/HEAD', 'x');
  const has = () => readdirSync(join(home, 'rappters/shop/agents')).filter(n => n.startsWith('a')).sort();
  build(home, await look(), new Date(1), true); expect(has()).toHaveLength(6);
  put('.config/user-dirs.dirs', 'XDG_DOWNLOAD_DIR="$HOME/src"\n'); put('src/shop/a0_agent.py', agent('A0', 'Does a thing', '# new\n'), 9); put('src/shop/new_agent.py', agent('New', 'Does a thing'));
  const again = async () => plan(withoutDownloads(home, await search(root, { skip: [home], home: root })));
  build(home, await again(), new Date(2), true); expect(has()).toHaveLength(6); expect(readdirSync(join(home, 'rappters'))).toEqual(['shop']); expect(readdirSync(join(home, 'souls'))).toEqual(['shop.json']);
  // What the person took out or changed there is theirs to decide, and one they removed comes back under no other name.
  rmSync(join(home, 'rappters/shop/agents/a1_agent.py')); writeFileSync(join(home, 'rappters/shop/agents/a2_agent.py'), 'mine'); const after = build(home, await again(), new Date(3), true);
  expect(after).toMatchObject({ still: [{ id: 'shop' }], rappters: [] }); expect(has()).toHaveLength(5); expect(readdirSync(join(home, 'rappters'))).toEqual(['shop']); expect(entries(home)).toHaveLength(1);
  rmSync(join(home, 'rappters/shop'), { recursive: true }); rmSync(join(home, 'souls/shop.json')); expect(build(home, await again(), new Date(4), true)).toMatchObject({ still: [], rappters: [] }); expect(readdirSync(join(home, 'souls'))).toEqual([]);
  mkdirSync(join(root, 'src/downloads/.git'), { recursive: true }); rmSync(join(root, '.config'), { recursive: true }); put('src/downloads/b_agent.py', agent('B', 'x')); // A repo that is called so is a project.
  expect((await search(root, { skip: [home], home: root })).found.filter(f => f.downloaded)).toEqual([]);
});
it('what lies only in Downloads stays out where nobody looks at the plan, until it was chosen', async () => {
  put('work/film_agent.py', agent('Film', 'Makes a video')); put('Downloads/film_agent.py', agent('Film', 'Makes a video')); put('Downloads/bill_agent.py', agent('Bill', 'Writes an invoice')); put('Downloads/again/bill_agent.py', agent('Bill', 'Writes an invoice'));
  const all = await search(root, { skip: [home], home: root }), names = (s: typeof all) => plan(s).rappters.flatMap(r => r.agents.map(a => a.name)).sort();
  expect(names(all)).toEqual(['bill_agent', 'film_agent']); const calm = withoutDownloads(home, all); expect(names(calm)).toEqual(['film_agent']); expect(calm.left).toBe(1);
  build(home, plan(all)); expect(names(withoutDownloads(home, all))).toEqual(['bill_agent', 'film_agent']); // Built with the person looking on: chosen.
  put('Downloads/bill_agent.py', agent('Bill', 'Writes an invoice', '# newer\n'), 9); const newer = withoutDownloads(home, await search(root, { skip: [home], home: root })); expect(newer.left).toBe(1); expect(names(newer)).toEqual(['bill_agent', 'film_agent']);
});
it('the same file in Downloads, where its name would be another, neither comes beside it nor back after it was taken out', async () => {
  const same = agent('', 'Waters the plants').replace(/class .*\(BasicAgent\)/, 'class Agent(BasicAgent)'); put('work/garden/agent.py', same, 9); put('Downloads/garden-main/agent.py', same, 1);
  const has = () => readdirSync(join(home, 'rappters')).flatMap(id => readdirSync(join(home, 'rappters', id, 'agents'))).sort(), again = async () => plan(withoutDownloads(home, await look().then(p => p.search)));
  build(home, await again(), new Date(1), true); expect(has()).toEqual(['garden_agent.py']);
  rmSync(join(root, 'work/garden'), { recursive: true }); build(home, await again(), new Date(2), true); expect(has()).toEqual(['garden_agent.py']);
  const [id] = readdirSync(join(home, 'rappters')); rmSync(join(home, 'rappters', id, 'agents/garden_agent.py')); build(home, await again(), new Date(3), true); expect(has()).toEqual([]);
});
it('no agent is called after a folder for downloads, whatever that is called', async () => {
  put('.config/user-dirs.dirs', 'XDG_DOWNLOAD_DIR="$HOME/Descargas"\n');
  const bare = (words: string) => agent('', words).replace(/class .*\(BasicAgent\)/, 'class Agent(BasicAgent)'); put('Descargas/agent.py', bare('one')); put('Descargas/agent (1).py', bare('two')); put('Descargas/garden/agent.py', bare('three')); put('OneDrive/Downloads/agent.py', bare('four')); put('OneDrive/Downloads/agent (1).py', bare('five'));
  const names = (await look()).search.found.map(f => f.name).sort(); expect(names).toHaveLength(5); expect(new Set(names).size).toBe(5); expect(names.join()).not.toContain('descargas'); expect(names).toContain('garden_agent');
});
it('asked in a chat to make rappters, it says what it leaves out: downloads nobody chose, and what the person removed', async () => {
  vi.stubEnv('OPENRAPPTER_HOME', home); mkdirSync(home, { recursive: true });
  try {
    const estate = new EstateAgent(root), ask = async (action: string) => (JSON.parse(await estate.perform({ action })) as { message: string }).message, made = () => readdirSync(join(home, 'rappters')).sort();
    put('Downloads/bill_agent.py', agent('Bill', 'Writes an invoice')); expect(await ask('build')).toMatch(/nothing here[\s\S]*1 more lies in Downloads/); expect(await ask('tidy')).toBe('There are no loose copies to move.'); expect(await listOpen()).toEqual([]);
    put('work/film_agent.py', agent('Film', 'Makes a video')); put('work/mail_agent.py', agent('Mail', 'Sorts the e-mail'));
    const go = async () => { await ask('build'); const [card] = await listOpen(); await answer(card.id, 1, 'test'); return { card: JSON.stringify(card), said: await ask('build') }; };
    const first = await go(); expect(first.card).toContain('1 more lies in Downloads'); expect(made()).toEqual(['maker', 'organizer']);
    rmSync(join(home, 'rappters/maker'), { recursive: true }); rmSync(join(home, 'souls/maker.json')); put('work/post_agent.py', agent('Post', 'Sorts the e-mail too'));
    const second = await go(); expect(second.card).toContain('Maker you removed, so it stays out'); expect(second.said).not.toContain('Maker'); expect(made()).toEqual(['organizer']);
    choose(home, { keep: true }); for (let i = 0; i < 3; i++) { await ask('undo'); const [card] = await listOpen(); await answer(card.id, 1, 'test'); await ask('undo'); } expect(chosen(home).keep).toBe(false);
    choose(home, { keep: true }); await ask('undo'); const [card] = await listOpen(); await answer(card.id, 1, 'test'); expect(await ask('undo')).toBe('There is nothing to take back. It no longer keeps itself in order.'); expect(chosen(home).keep).toBe(false);
  } finally { vi.unstubAllEnvs(); }
});
it('the same rappter has other agents in another room: what that project uses, in its own version', async () => {
  const mail = (words: string) => agent('Mail', 'Sorts the e-mail', `# ${words}\n`);
  for (const [project, n] of [['film', 1], ['shop', 2]] as const) {
    put(`work/${project}/mail_agent.py`, mail(project), n); put(`work/${project}/.git/HEAD`, 'x');
    put(`work/${project}/${project}_video_agent.py`, agent(`${project}Video`, 'Cuts a video')); put(`work/${project}/${project}_invoice_agent.py`, agent(`${project}Invoice`, 'Writes an invoice'));
  }
  put('work/film/skills/budget/SKILL.md', '---\nname: budget\ndescription: Sort the invoices and the money\n---\nx'); put('Downloads/mail_agent.py', mail('downloaded'), 9);
  const p = await look(), { rooms, rappters } = build(home, p); expect(rooms.map(r => r.id).sort()).toEqual(['film-room', 'shop-room']);
  const who = rappters.find(r => r.agents.some(f => f.name === 'mail_agent'))!.id, has = (id: string) => readdirSync(join(home, 'rappters', id, 'agents')).filter(n => n !== 'room_agent.py').sort(), text = (id: string) => readFileSync(join(home, 'rappters', id, 'agents/mail_agent.py'), 'utf8');
  expect([text(who), text(`film-room.${who}`), text(`shop-room.${who}`)].map(t => /# (\w+)/.exec(t)![1])).toEqual(['shop', 'film', 'shop']);
  for (const project of ['film', 'shop']) { const all = readdirSync(join(home, 'rappters')).filter(id => id.startsWith(`${project}-room.`)).flatMap(has); expect(all.sort()).toEqual([`${project}_invoice_agent.py`, `${project}_video_agent.py`, 'mail_agent.py'].sort()); }
  // What the person changed at home is theirs in the room as well, and what they took out of a rappter is in no room.
  undo(home); const again = build(home, p); expect(again.rooms).toHaveLength(2);
  writeFileSync(join(home, 'rappters', who, 'agents/mail_agent.py'), 'mine'); rmSync(join(home, 'rappters', who, 'agents/film_video_agent.py'), { force: true });
  for (const at of readdirSync(join(home, 'rappters')).filter(id => id.includes('-room'))) rmSync(join(home, 'rappters', at), { recursive: true }); for (const at of readdirSync(join(home, 'souls')).filter(id => id.includes('-room'))) rmSync(join(home, 'souls', at));
  build(home, await look()); expect(text(`shop-room.${who}`)).toBe('mine'); expect(text(`film-room.${who}`)).toContain('# film');
  for (const id of readdirSync(join(home, 'rappters')).filter(one => one.startsWith(`film-room.`) && one.endsWith(who))) expect(has(id)).not.toContain('film_video_agent.py');
});

it.skipIf(process.platform === 'win32')('names the folder that was looked in when it says how to build', async () => {
  const root = join(mkdtempSync(join(tmpdir(), 'estate-in-')), "Kim's notes"), lines: string[] = [], tty = process.stdin.isTTY;
  mkdirSync(join(root, 'tea'), { recursive: true });
  writeFileSync(join(root, 'tea', 'SKILL.md'), '---\nname: tea\ndescription: How long tea has to draw\n---\n# Tea\n');
  const log = vi.spyOn(console, 'log').mockImplementation(line => { lines.push(String(line)); });
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
  try {
    await estateTour(root);
    expect(lines.at(-1)).toBe(`\nMake them: raptr estate build --in '${root.replace("'", "'\\''")}' --yes`);
    await expect(estateTour(join(root, 'gone'))).rejects.toThrow('There is no folder ');
  } finally { log.mockRestore(); Object.defineProperty(process.stdin, 'isTTY', { value: tty, configurable: true }); rmSync(join(root, '..'), { recursive: true, force: true }); }
});

it('what is used stays at hand or comes there, what never runs makes room, and nothing is copied twice', async () => {
  for (let n = 0; n < MOST_TOOLS + 3; n++) put(`a/video${n}_agent.py`, agent(`V${n}`, 'video'), n + 1);
  build(home, await look(), new Date(1));
  const list = (d: string) => readdirSync(join(home, 'rappters/maker', d)).sort(), before = list('agents');
  expect(list('more')).toEqual(['video0_agent.py', 'video1_agent.py', 'video2_agent.py']);
  used(home, 'video0_agent.py'); used(home, 'video3_agent.py');
  build(home, await look(), new Date(2));
  expect(list('agents')).toHaveLength(MOST_TOOLS); expect(list('agents')).toEqual(expect.arrayContaining(['video0_agent.py', 'video3_agent.py'])); expect(list('more')).toEqual(['video1_agent.py', 'video2_agent.py', 'video4_agent.py']);
  const log = readFileSync(join(home, 'estate/log.json'), 'utf8'); build(home, await look(), new Date(3)); expect(readFileSync(join(home, 'estate/log.json'), 'utf8')).toBe(log);
  // Cut off after it was written down and before it was moved: the next build moves it.
  const file = join(home, 'estate/log.json'), all = JSON.parse(log) as { steps: { do: string; from: string; to: string; sha256: string }[] }[]; expect(all).toHaveLength(1);
  const from = join(home, 'rappters/maker/more/video1_agent.py'); used(home, from);
  writeFileSync(file, JSON.stringify([...all, { at: new Date(3).toISOString(), what: 'build', steps: [{ do: 'moved', from, to: join(home, 'rappters/maker/agents/video1_agent.py'), sha256: hash(readFileSync(from)) }] }]));
  build(home, await look(), new Date(4)); expect(list('agents')).toContain('video1_agent.py'); expect(list('agents')).toHaveLength(MOST_TOOLS); expect(list('more')).not.toContain('video1_agent.py');
  while (undo(home).what); expect(existsSync(join(home, 'rappters/maker'))).toBe(false);
  rmSync(join(home, 'estate'), { recursive: true }); build(home, await look(), new Date(5)); expect(list('agents')).toEqual(before);
  // Changed by the person: it stays where they have it, and there is one of it.
  writeFileSync(join(home, 'rappters/maker/agents/video4_agent.py'), 'mine'); used(home, 'video0_agent.py'); build(home, await look(), new Date(6));
  expect(list('agents')).toHaveLength(MOST_TOOLS); expect(list('agents')).toContain('video4_agent.py'); expect(list('more')).not.toContain('video4_agent.py'); expect(readFileSync(join(home, 'rappters/maker/agents/video4_agent.py'), 'utf8')).toBe('mine');
});

it('only changing places uses up none of the builds that can be taken back', async () => {
  for (let n = 0; n < MOST_TOOLS + 30; n++) put(`a/video${n}_agent.py`, agent(`V${n}`, 'video'), n + 1);
  build(home, await look(), new Date(1));
  put('a/video50_agent.py', agent('V50', 'video, better'), 90); build(home, await look(), new Date(2));
  const aside = readdirSync(join(home, 'estate/aside'), { recursive: true }).length, p = await look(), dir = join(home, 'rappters/maker');
  for (let n = 0; n < 24; n++) { used(home, `video${n}_agent.py`); build(home, p, new Date(3 + n)); }
  expect(readdirSync(join(dir, 'agents'))).toEqual(expect.arrayContaining(['video0_agent.py', 'video23_agent.py'])); expect(readdirSync(join(dir, 'agents'))).toHaveLength(MOST_TOOLS);
  expect(readdirSync(join(home, 'estate/aside'), { recursive: true })).toHaveLength(aside); expect(JSON.parse(readFileSync(join(home, 'estate/log.json'), 'utf8'))).toHaveLength(2);
  undo(home); expect(readFileSync(join(dir, 'agents/video50_agent.py'), 'utf8')).toBe(agent('V50', 'video'));
});

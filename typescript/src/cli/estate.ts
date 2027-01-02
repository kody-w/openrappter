import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import { brokenWords } from '../estate/broken.js';
import { build, entries, MOST_TOOLS, plan, tidy, undo, type Plan } from '../estate/build.js';
import { search } from '../estate/find.js';
import { tellKeys } from '../estate/keys.js';
import { unchosen } from '../agents/python.js';
import { chosen, choose, due, forget, round, share, wake } from '../estate/everywhere.js';
import { where, writeMap } from '../estate/map.js';
import { config, homeDir, localPeer, peers } from '../lan/peers.js';
import { shellWord } from '../words.js';

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Somebody was named who is not there: say who is. */
const nobody = (id: string, all: { id: string }[]) => new Error(`There is no rappter called ${id}. Yours: ${all.map(c => c.id).join(', ') || 'none yet, make some with raptr estate'}.`);
/** Longest search. A computer with network disks in the home folder could take for ever. */
const LONGEST_MS = 120_000;

/** A search of this computer, and with it what your other computers have. One folder alone is only looked at here. */
async function look(root?: string, say: (line: string) => void = console.log): Promise<Plan> {
  if (root !== undefined && !statSync(resolve(root), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${resolve(root)}.`);
  const home = homeDir(), at = root !== undefined ? resolve(root) : userInfo().homedir, { lan } = config(home), others = root !== undefined || !lan.enabled ? [] : peers(home);
  say(`Searching ${at} for agent.py and SKILL.md files${others.length ? `, and asking ${others.map(p => p.name).join(', ')}` : ''}. The search changes nothing.`);
  const s = await search(at, { stop: AbortSignal.timeout(LONGEST_MS), skip: [home], waiting: unchosen(home) });
  if (!others.length) return plan(s);
  if (!s.whole) { say('  The search ran out of time, so your other computers do not count this time.'); return plan(s); }
  const { gather, heldBack } = await import('../estate/everywhere.js'), { plan: p, went, coming } = await gather(home, s, await localPeer(home, lan)), held = new Map(heldBack(home).map(h => [h.name, h.n]));
  for (const { name, went: how } of went) {
    const n = p.search.found.filter(f => f.on === name).length, stay = held.get(name) ? `, and ${held.get(name)} stay there because they are in repositories of others` : '';
    say(`  ${name}: ${how === 'open' ? `${many(n, 'file')} taken into account${stay}` : how === 'soon' ? 'said yes; its list comes in about a minute, so look again then' : how === 'closed' ? 'waits for your yes on a card there, or you said no there' : how === 'old' ? 'runs an older OpenRappter that cannot do this yet'
      : `does not answer now${n ? `; ${many(n, 'file')} known from before` : ''}`}`);
  }
  if (coming) say(`  ${many(coming, 'file')} still to come from a computer that does not answer now.`);
  return p;
}
export function told(p: Plan, all = false): string {
  const s = p.search, lines = [`Looked in ${many(s.folders, 'folder')} in ${s.seconds.toFixed(0)} s${s.whole ? '' : ' and stopped there, so this is not everything'}: ${many(s.found.length, 'file')}, of which ${many(s.copies, 'copy').replace('copys', 'copies')}.`];
  const some = (files: string[]) => [...(all ? files : files.slice(0, 10)).map(f => `      ${f}`), ...(!all && files.length > 10 ? [`      and ${files.length - 10} more (--all shows them)`] : [])];
  if (s.sent.length) lines.push('', `${many(s.sent.length, 'file')} came from another computer and ${s.sent.length === 1 ? 'is' : 'are'} left out until you choose ${s.sent.length === 1 ? 'it' : 'them'}:`, ...some(s.sent));
  if (!p.rappters.length) return [...lines, 'There is nothing here to make a rappter from.'].join('\n');
  lines.push('', 'They would become these rappters:');
  for (const r of p.rappters) {
    const more = r.agents.length - MOST_TOOLS;
    lines.push(`  ${r.emoji} ${r.name}: ${many(r.agents.length, 'agent')}${more > 0 ? ` (${MOST_TOOLS} at hand, those you use first and then the newest; it finds the other ${more} when it needs one)` : ''} and ${many(r.skills.length, 'skill')}, for ${r.what}`);
    if (all) for (const f of [...r.agents, ...r.skills]) lines.push(`      ${f.name}  ${where(f)}`);
  }
  if (s.closed) lines.push('', `${many(s.closed, 'folder')} could not be read, so what is in there is not in this list.`);
  if (p.older.length) lines.push('', `${many(p.older.length, 'other version')} of the same names stay where they are.`);
  if (p.newer.length) lines.push('', 'Newer on another computer; your own version here is taken:', ...some(p.newer.map(f => `${f.name}, ${where(f)}`)));
  const from = new Map<string, number>();
  for (const f of p.rappters.flatMap(r => [...r.agents, ...r.skills])) if (f.on) from.set(f.on, (from.get(f.on) ?? 0) + 1);
  if (from.size) lines.push('', `This computer does not have ${many([...from.values()].reduce((a, b) => a + b, 0), 'of them')}: ${[...from].map(([name, n]) => `${n} from ${name}`).join(', ')}. As part of a rappter they can run here.`.replace('of thems', 'of them'));
  if (p.rooms.length) lines.push('', 'And these rooms, for projects that need several of them:', ...p.rooms.map(r => `  🚪 ${r.name}: ${r.members.join(', ')}`));
  const downloaded = p.rappters.flatMap(r => [...r.agents, ...r.skills]).filter(f => f.downloaded);
  if (downloaded.length) lines.push('', `${many(downloaded.length, 'of these')} ${downloaded.length === 1 ? 'lies' : 'lie'} in Downloads and may be somebody else's. As part of a rappter an agent can run here:`.replace('of theses', 'of these'), ...some(downloaded.map(f => `${f.name}, ${where(f)}`)));
  if (p.passed.length) lines.push('', 'Newer, but in Downloads, so your own version is taken. If you want one of these, put it where yours is:', ...some(p.passed.map(f => f.path)));
  if (s.private.length) lines.push('', `${many(s.private.length, 'file')} may hold a password or a key and ${s.private.length === 1 ? 'is' : 'are'} left out.`, ...(all ? s.private.map(f => `      ${f}`) : []));
  const keys = tellKeys(s.keys ?? [], all ? Infinity : 10);
  if (keys) lines.push('', keys);
  if (p.tidy.length) lines.push('', `Loose copies in Downloads, on the Desktop or in the home folder that can be moved aside:`, ...some(p.tidy.map(f => f.path)));
  return lines.join('\n');
}
async function yes(message: string, said?: boolean) {
  if (said) return true;
  if (!process.stdin.isTTY) return false;
  const { confirm, isCancel } = await import('@clack/prompts'), ok = await confirm({ message, initialValue: false });
  return !isCancel(ok) && ok;
}
function doBuild(p: Plan) {
  const { rappters, changed, rooms, out } = build(homeDir(), p);
  console.log(`${many(rappters.length, 'rappter')} ready. The files they were made from did not move.`);
  if (rooms.length) console.log(`${many(rooms.length, 'room')} ready: ${rooms.map(r => r.id).join(', ')}. Bring one over your Brainstem: raptr load ${rooms[0].id}`);
  if (changed.length) console.log(`${many(changed.length, 'file')} changed meanwhile and stayed as they were:\n${changed.map(f => `  ${f}`).join('\n')}`);
  if (out.length) console.log(`${many(out.length, 'file')} that you took out of a rappter ${out.length === 1 ? 'stays' : 'stay'} out.`);
  console.log(`Ask one: raptr estate ask ${rappters[0].id} "What can you do?"\nTake it back: raptr estate undo`);
}
async function tellBroken() { const words = await brokenWords(homeDir()); if (words) console.log(words); }
function doTidy(p: Plan) {
  const { moved, left } = tidy(homeDir(), p);
  console.log(`${many(moved.length, 'file')} moved to ${join(homeDir(), 'estate', 'aside')}; nothing was deleted.${left.length ? ` ${many(left.length, 'file')} stayed: changed since, or in no rappter.` : ''} Take it back: raptr estate undo`);
}
/** Search, show, and ask before each of the two steps. Also the last step of setting OpenRappter up. */
export async function estateTour(root?: string, all?: boolean): Promise<void> {
  const p = await look(root);
  console.log(told(p, all));
  if (!p.rappters.length) return;
  if (!process.stdin.isTTY) return console.log(`\nMake them: raptr estate build ${root !== undefined ? `--in ${shellWord(root)} ` : ''}--yes`);
  if (!await yes('Make these rappters? The files stay where they are.')) return console.log('Nothing was changed. Any time: raptr estate');
  doBuild(p); await tellBroken();
  if (p.tidy.length && await yes(`Move ${many(p.tidy.length, 'loose copy').replace('copys', 'copies')} aside? Nothing is deleted.`)) doTidy(p);
  if (!root && !chosen(homeDir()).keep && await yes(`Keep it in order from now on? ${KEEP}`)) keep(true);
}
const KEEP = 'What is new here, or on a computer of yours that shows its own, is then sorted in by itself and can run as part of a rappter. What lies in Downloads waits until you build yourself.';
function keep(on: boolean) {
  choose(homeDir(), { keep: on });
  if (on) wake(homeDir());
  console.log(on ? 'It keeps itself in order while the gateway runs: raptr gateway start. What it did: raptr estate log. Stop: raptr estate keep off' : 'It stays as it is now. Look yourself any time: raptr estate');
}
/** A file, or the name of a card that is kept. */
async function cardAt(name: string) {
  const [{ cardFile }, { existsSync }] = await Promise.all([import('../gateway/traits.js'), import('node:fs')]);
  const path = [resolve(name), ...(/^[a-z][a-z0-9_]*$/.test(name) ? [cardFile(homeDir(), name)] : [])].find(p => existsSync(p));
  if (!path) throw new Error(`There is no card ${name}.`);
  return path;
}
async function showCard({ traits: t, description, senses }: ReturnType<typeof import('../gateway/character.js').opened>) {
  const [{ sensesIn }, { visible }] = await Promise.all([import('../gateway/senses.js'), import('../gateway/traits.js')]);
  const { limits = {} } = t, brought = sensesIn('', undefined, senses);
  console.log([`${t.emoji ?? '🦖'} ${t.name}`, description, t.persona && `\n${t.persona}\n`, t.style && `Answers: ${t.style}`, `Voice mode: ${t.voice ? 'on' : 'off'}${t.speaker ? `, as ${t.speaker}` : ''}`, t.senses?.length && `Senses: ${t.senses.join(', ')}${Object.keys(senses).length ? ` (brings ${Object.keys(senses).join(', ')})` : ''}`,
    limits.never && `Never: ${limits.never.join('; ')}`, limits.without && `Without: ${limits.without.join(', ')}`, limits.ask && `Asks you first: ${limits.ask.join(', ')}`, ...(t.handoffs ?? []).map(h => `Gives to ${h.to}: ${h.when}`), t.basic && `Without an AI: ${t.basic}`,
    ...Object.keys(senses).map(s => `\nWhat it is told for ${s}: ${visible(brought.get(s)?.system_prompt ?? '')}`)].filter(Boolean).join('\n'));
}
const onOff = (value: string) => { if (value !== 'on' && value !== 'off') throw new Error('Say on or off.'); return value === 'on'; };
const safe = <A extends unknown[]>(run: (...args: A) => Promise<unknown> | unknown) => async (...args: A) => {
  try { await run(...args); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
};

/** `raptr load maker`, `raptr unload`: a rappter over the Brainstem, and the plain Brainstem again. */
function registerOverBrainstem(program: Command): void {
  const over = () => import('../estate/over-brainstem.js');
  const souls = async () => { (await import('../estate/twin.js')).layTwin(homeDir()); return new (await import('../gateway/soul-store.js')).SoulStore(join(homeDir(), 'souls')); };
  const moved = (kept: string[]) => { if (kept.length) console.log(`These were not as OpenRappter wrote them, so they were moved and not lost:\n${kept.map(f => `  ${f}`).join('\n')}`); };
  program.command('load [rappter]').description('Load a rappter over your Brainstem, beside those that are there; without a name: which there are').action(safe(async (id?: string) => {
    const { loaded, recheck } = await over(), { loadAll } = await import('../estate/rooms.js'), { guidOf, homeOf } = await import('../estate/homes.js'), store = await souls(), said = recheck(), now = loaded()?.raptrs ?? {};
    if (said) console.log(said);
    if (!id) {
      const named = (one: string) => { try { return guidOf(homeOf(homeDir(), one)); } catch (error) { return (error as Error).message; } };
      const all = await store.list(), wide = Math.max(14, ...all.map(soul => soul.id.length + 2));
      for (const soul of all) console.log(`${now[soul.id] ? '●' : '○'} ${soul.id.padEnd(wide)}${soul.description}\n  ${''.padEnd(wide)}${now[soul.id]?.guid ?? named(soul.id)}`);
      const many = Object.keys(now).length;
      return console.log(many ? `\n${many === 1 ? 'It answers whoever names its guid, and whoever names nobody.' : 'Each answers whoever names its guid. Who names nobody gets the plain Brainstem.'} Take one out: raptr unload <name>`
        : `\nNothing is loaded: this is the plain Brainstem. ${all.length ? 'Load one: raptr load <name>\nOpenRappter\'s own /chat needs no loading: name one that has agents by its guid there, as user_guid or as the first message.' : 'Make rappters of the agents you have: raptr estate'}`);
    }
    const soul = await store.load(id);
    if (!soul) throw nobody(id, await store.list());
    const { name, guid, took, left, kept, others, history } = await loadAll(soul);
    console.log(`${soul.emoji ?? '🦖'} ${name} is loaded over your Brainstem${others.length ? `, beside ${others.join(', ')}` : ''}. It counts from the next message, without a restart.`);
    if (took.length) console.log(`It brought: ${took.join(', ')}`);
    for (const { file, why } of left) console.log(`Left out: ${file} (${why})`);
    moved(kept);
    console.log(`Its guid: ${guid}\nSend that as the first message of a conversation, or as user_guid, and ${name} answers with what it remembers.${others.length ? ' Without a guid the plain Brainstem answers now, because more than one is loaded.' : ' While it is the only one, it also answers without.'}`);
    console.log(`${history ?? `Its history: raptr story ${id}`}\nTake it out again: raptr unload ${id}`);
  }));
  program.command('room [name] [rappters...]').description('A room that several rappters share, each with a space and a memory of its own; without a name: which there are').action(safe(async (id?: string, members: string[] = []) => {
    const { openRoom, staysHome } = await import('../estate/rooms.js'), { loaded, recheck, soulOf, within } = await over(), store = await souls(), said = recheck();
    if (said) console.log(said);
    if (!id) {
      const rooms = (await store.list()).filter(soul => soul.room && !soul.of);
      return console.log(rooms.length ? rooms.map(soul => `🚪 ${soul.id.padEnd(14)}${soul.description}`).join('\n') : 'There are no rooms yet. Make one: raptr room film maker shop');
    }
    if (members.length) {
      const { soul } = await openRoom(id, members), stay = staysHome(homeDir(), members);
      console.log(`${soul.name} is there: ${soul.description}`);
      if (stay.length) console.log(`Only code comes into a room. These stay at home, because they may be what was written down there: ${stay.join(', ')}`);
      console.log('It is loaded over your Brainstem, with all that are in it. It counts from the next message.');
    }
    const soul = await store.load(id);
    if (!soul?.room) throw new Error(soul ? `${id} is a rappter and no room.` : `There is no room called ${id}. Make it: raptr room ${id} <rappter> <rappter>`);
    const { guidOf, homeOf } = await import('../estate/homes.js'), now = loaded()?.raptrs ?? {};
    for (const one of within(homeDir(), id)) { const it = soulOf(homeDir(), one); console.log(`${now[one] ? '●' : '○'} ${(one === id ? id : `  ${one}`).padEnd(24)}${guidOf(homeOf(homeDir(), one))}  ${one === id ? 'the room' : it.room ? `${it.name}, a room in this one` : `${it.name} in this room`}`); }
    console.log(`\nSend the first guid as the first message of a conversation, or as user_guid, and all of the room can answer. With another one you talk to just that one, as it is in this room.\n${now[id] ? `What happened here: raptr story ${id}\nTake it out: raptr unload ${id}` : `Load it: raptr load ${id}`}`);
  }));
  program.command('screen <rappter>').description("Open the computer of this rappter's room: the applications you put there, for you and for it").action(safe(async (id: string) => {
    const { loaded } = await over(), soul = await (await souls()).load(id), { agentPython } = await import('../agents/python.js'), python = agentPython();
    if (!soul) throw nobody(id, await (await souls()).list());
    if (!python) throw new Error('Python 3 is not on this computer.');
    if (!loaded()?.raptrs[id]) await (await import('../estate/rooms.js')).loadAll(soul);
    const { folder, raptrs } = loaded()!, { spawn } = await import('node:child_process');
    // It is the file's own screen, the same as without OpenRappter.
    const it = spawn(python[0], [...python.slice(1), join(folder, raptrs[id].at), '--screen'], { stdio: 'inherit' });
    process.once('SIGINT', () => {}); // That goes to both. This one ends when the screen has.
    process.exitCode = await new Promise<number>((done, no) => { it.once('error', no); it.once('exit', code => done(code ?? 0)); });
  }));
  program.command('unload [rappter]').description('Take this rappter out, or all of them: the plain Brainstem again').action(safe(async (id?: string) => {
    const { was, kept } = (await over()).unload(undefined, id);
    console.log(was.length ? `${was.join(', ')} ${was.length > 1 ? 'are' : 'is'} out. What ${was.length > 1 ? 'each' : 'it'} learned and remembers is kept, and there again the next time.` : kept.length ? 'What was loaded is out.' : 'Nothing is loaded: this is the plain Brainstem.');
    moved(kept);
  }));
}

export function registerEstateCommand(program: Command): void {
  registerOverBrainstem(program);
  const cmd = program.command('estate').description('Find every agent.py and SKILL.md on your computers and make a set of rappters and rooms from them');
  cmd.command('look', { isDefault: true }).description('Search and show; asks before it makes anything').option('--in <folder>', 'Search only there').option('--all', 'Name every file')
    .action(safe((o: { in?: string; all?: boolean }) => estateTour(o.in, o.all)));
  cmd.command('build').description('Make the rappters; the files stay where they are').option('--in <folder>', 'Search only there').option('--yes', 'Without asking').action(safe(async (o: { in?: string; yes?: boolean }) => {
    const p = await look(o.in); console.log(told(p));
    if (!p.rappters.length) return;
    if (await yes('Make these rappters?', o.yes)) { doBuild(p); await tellBroken(); } else console.log('Nothing was changed. Without a question: --yes');
  }));
  cmd.command('tidy').description('Move loose copies of what a rappter has aside; nothing is deleted').option('--in <folder>', 'Search only there').option('--yes', 'Without asking').action(safe(async (o: { in?: string; yes?: boolean }) => {
    const p = await look(o.in);
    if (!p.tidy.length) return console.log('There are no loose copies to move.');
    console.log(p.tidy.map(f => `  ${f.path}`).join('\n'));
    if (await yes(`Move these ${p.tidy.length} aside?`, o.yes)) doTidy(p); else console.log('Nothing was changed. Without a question: --yes');
  }));
  cmd.command('map').description('Write one page that says where each agent and skill is, with its copies and other versions').action(safe(async () => {
    const p = await look(), { file, count } = writeMap(homeDir(), p); // Always of everything: a map of one folder would take its place.
    console.log(`${count} agents and skills, and where each one is: ${file}${p.search.whole ? '' : '\nThe search ran out of time, so this is not everything.'}`);
  }));
  cmd.command('undo').description('Take back the last build or tidy').action(safe(() => {
    const { what, back, kept, rooms } = undo(homeDir());
    if (chosen(homeDir()).keep) {
      choose(homeDir(), { keep: false });
      console.log('It no longer keeps itself in order, or it would do the same again. Any time: raptr estate keep on\nThat it runs in the background is another thing. To end that: raptr gateway autostart off, then raptr gateway stop');
    }
    if (rooms) console.log(`You used or changed ${rooms.join(', ')}, so what was said there is kept. The next build brings ${rooms.length === 1 ? 'it' : 'them'} back as ${rooms.length === 1 ? 'it was' : 'they were'}.`);
    console.log(what ? `Took back the last ${what}: ${many(back, 'file')}.${kept.length ? ` Left alone, because they changed since:\n${kept.map(f => `  ${f}`).join('\n')}` : ''}` : 'There is nothing to take back.');
  }));
  cmd.command('keep <on|off>').description('Sort in by itself what is new, here and on your other computers').action(safe((value: string) => { keep(onOff(value)); if (value === 'on') console.log(KEEP); }));
  cmd.command('share <on|off>').description('Let your paired computers see and copy the agents and skills on this one').action(safe(async (value: string) => {
    const on = onOff(value);
    await share(homeDir(), on);
    console.log(on ? 'Your paired computers can see and copy the agents and skills here, without those that may hold a password. Stop: raptr estate share off' : 'Nobody sees them now. What was copied before stays where it is.');
  }));
  cmd.command('refresh', { hidden: true }).description('What the gateway does for keep and share').action(safe(async () => {
    const home = homeDir();
    if (!due(home)) return;
    const { everywhere, gather, takeStock, tradeAll } = await import('../estate/everywhere.js'), { lan } = config(home), local = lan.enabled && peers(home).length ? await localPeer(home, lan) : undefined;
    await round(home, async () => {
      const s = await search(userInfo().homedir, { stop: AbortSignal.timeout(4 * LONGEST_MS), skip: [home], waiting: unchosen(home) });
      if (!s.whole) throw new Error('The search ran out of time, so nothing was changed.');
      // One that only shows its own asks the others for nothing.
      if (!chosen(home).keep) { takeStock(home, s); if (local) await tradeAll(local); return; }
      const { plan: p } = await gather(home, s, local, true), before = entries(home).length;
      if (!chosen(home).keep) return; // Turned off meanwhile, by an undo for example.
      build(home, p, new Date(), true);
      if (entries(home).length > before) writeMap(home, plan(everywhere(home, s))); // Also what was left out of the rappters.
    }).catch(error => { console.error('The estate:', error instanceof Error ? error.message : error); process.exit(1); });
    process.exit(0);
  }));
  cmd.command('forget').description('Forget what your other computers showed; rappters stay').action(safe(() => { forget(homeDir()); console.log('Forgotten. The rappters that were made stay.'); }));
  cmd.command('mend').description('Get the well-known Python packages that your agents need to start, after your yes').option('--undo', 'Take back what I got last').action(safe(async ({ undo: back }: { undo?: boolean }) => {
    const { mend, takeBack } = await import('../estate/mend.js');
    if (!back) { console.log(await mend(homeDir(), { now: true })); return; }
    const gone = await takeBack(homeDir());
    console.log(gone.length ? `Took back: ${gone.join(', ')}. I do not ask for them again by myself.` : 'There is nothing to take back.');
  }));
  cmd.command('log').description('What was made and moved').action(safe(() => {
    const all = entries(homeDir());
    if (!all.length) console.log('Nothing was made or moved yet. To look what there is: raptr estate');
    for (const e of all) console.log(`${e.at}  ${e.what}  ${many(e.steps.length, 'file')}${e.undone ? '  taken back' : ''}`);
  }));
  cmd.command('ask <rappter> <question>').description('Ask one of your rappters').action(safe(async (id: string, question: string) => {
    const { RappterManager } = await import('../gateway/rappter-manager.js'), { SoulStore } = await import('../gateway/soul-store.js');
    (await import('../estate/twin.js')).layTwin(homeDir());
    const store = new SoulStore(join(homeDir(), 'souls')), config = await store.load(id);
    if (!config) throw nobody(id, await store.list());
    const { loadEnv } = await import('../env.js'), { localSettings } = await import('../providers/local-settings.js');
    for (const [key, value] of Object.entries(await loadEnv())) process.env[key] ??= value;
    // As in the chat: the sign-in that is saved, and none is looked for when only the local model answers.
    const token = localSettings()?.only ? null : await (await import('../copilot-check.js')).resolveGithubToken();
    const manager = new RappterManager(new Map(), store);
    manager.thinksWith = () => ({ githubToken: token ?? undefined, model: process.env.OPENRAPPTER_MODEL, waits: () => console.log('It waits for your OK on a card: in the app, on your phone, or with raptr needs in another window.') });
    await manager.restoreSouls(); // Also those it can give a question to.
    const rappter = manager.getSoul(id) ?? await manager.loadSoul(config), { result, error } = await rappter.invoke(question);
    if (error) throw new Error(error);
    const answer = JSON.parse(result) as { response?: string; voice_response?: string; speaker?: string; senses?: { name: string; key: string }[]; handed_to?: string[] }, { response, voice_response, speaker, senses = [] } = answer;
    console.log(response ?? result);
    if (answer.handed_to) console.log(`\n(asked ${answer.handed_to.join(', ')})`);
    for (const { name, key } of senses) console.log(`\n[${name}] ${(answer as Record<string, unknown>)[key] as string}`);
    if (voice_response) await (await import('../channels/speak.js')).speakAloud(voice_response, speaker);
    process.exit(0);
  }));
  cmd.command('traits [rappter]').description('What makes a rappter its own: voice mode, its voice, how it answers. "all" is for every one of them')
    .option('--voice <on|off>', 'Voice mode: it also says its answer, in short').option('--speaker <name>', 'The voice it speaks with, such as Daniel').option('--senses <names>', 'What else comes with its answer, such as emoji,eli5; none for nothing').option('--style <words>', 'How it answers, in your words').option('--persona <words>', 'Who it is, in your words')
    .option('--never <words...>', 'What it never does, in your words; the model is told').option('--without <tools...>', 'Tools it does not get at all, or all of them; none takes this back')
    .option('--ask-first <tools...>', 'Tools it asks you about on a card before each use, or all of them; none takes this back')
    .option('--without-ai <command>', 'What it does while no AI answers, such as "Rounds"; none for nothing')
    .option('--handoff <rappter: what...>', 'Whom it gives which questions, such as "business: anything about money"; none takes this back').option('--reset', 'Back to how it came; its limits and its card stay')
    .action(safe(async (id: string | undefined, o: { voice?: string; speaker?: string; style?: string; senses?: string; persona?: string; withoutAi?: string; never?: string[]; without?: string[]; askFirst?: string[]; handoff?: string[]; reset?: boolean }) => {
      const [{ EVERYBODY, ownTraits, setTraits, traitsOf }, { sensesIn }, { SoulStore }, { agentsIn }] = await Promise.all([import('../gateway/traits.js'), import('../gateway/senses.js'), import('../gateway/soul-store.js'), import('../agents/python.js')]);
      const mine = await new SoulStore(join(homeDir(), 'souls')).list();
      if (id && id !== EVERYBODY && !mine.some(c => c.id === id)) throw nobody(id, mine);
      if (o.voice !== undefined && o.voice !== 'on' && o.voice !== 'off') throw new Error('--voice is on or off.');
      const senses = o.senses === undefined ? undefined : o.senses === 'none' ? [] : o.senses.split(',').map(s => s.trim().toLowerCase()).filter(Boolean), worn = mine.find(c => c.id === id), there = sensesIn(homeDir(), undefined, worn && traitsOf(homeDir(), worn.id, worn.traits).brings);
      const unknown = senses?.find(s => !there.has(s));
      if (unknown) throw new Error(unknown === 'voice' ? 'Voice mode has its own switch: --voice on.' : `There is no sense called ${unknown}. There are: ${[...there.keys()].join(', ')}. Make one: raptr estate senses new ${unknown} "what it should say"`);
      const unless = (l: string[]) => l.length === 1 && l[0] === 'none' ? [] : l.flatMap(s => s.split(',')).map(s => s.trim()).filter(Boolean);
      // A limit on a tool that is spelled wrong would hold nothing back, and nobody would know.
      const tools = [...(o.without ? unless(o.without) : []), ...(o.askFirst ? unless(o.askFirst) : [])].filter(t => t !== EVERYBODY);
      if (o.askFirst && unless(o.askFirst).some(t => t.toLowerCase() === 'beside')) throw new Error('To look for a tool asks for nothing: what is used there does. To turn it off: --without Beside.');
      if (tools.length) {
        const has = new Set(['Skill', 'HandOff']), { besideIn } = await import('../estate/beside-agent.js');
        for (const c of mine) if ((!id || id === EVERYBODY || c.id === id) && c.agentsDir) {
          const beside = besideIn(c.agentsDir, homeDir());
          if (beside.files.length) has.add('Beside');
          for (const agents of [await agentsIn(c.agentsDir), await agentsIn(beside.folder, beside.files)]) for (const [key, a] of agents) has.add(a.metadata.name ?? key);
        }
        for (const c of mine) if (!id || id === EVERYBODY || c.id === id) c.agents?.forEach(a => has.add(a));
        // One that names no agents has all of them.
        if (mine.some(c => (!id || id === EVERYBODY || c.id === id) && !c.agentsDir && !c.skillsDir && !c.agents)) {
          const { AgentRegistry } = await import('../agents/AgentRegistry.js');
          for (const [key, a] of await new AgentRegistry(fileURLToPath(new URL('../agents', import.meta.url))).getAllAgents()) { has.add(key); has.add(a.metadata?.name ?? key); }
        }
        const wrong = tools.find(t => ![...has].some(h => h.toLowerCase() === t.toLowerCase()));
        if (wrong) throw new Error(`There is no tool called ${wrong}. There are: ${[...has].sort().join(', ')}.`);
      }
      const ways = o.handoff && (o.handoff.length === 1 && o.handoff[0] === 'none' ? [] : o.handoff.map(way => {
        const [, to, when] = /^\s*([^:\s]+)\s*:\s*(\S.*)$/s.exec(way) ?? [];
        if (!to) throw new Error('--handoff looks like "business: anything about money".');
        if (to === id || !mine.some(c => c.id === to)) throw new Error(to === id ? 'A rappter cannot give a question to itself.' : `There is no rappter called ${to}. Yours: ${mine.map(c => c.id).join(', ')}.`);
        return { to, when };
      }));
      // One more limit takes back none that is there; only "none" does.
      const { limits: old = {}, handoffs: gave = [] } = id ? ownTraits(homeDir(), id) : {}, more = (had: string[] = [], now: string[]) => now.length ? [...new Set([...had, ...now])] : [];
      const limits = o.never || o.without || o.askFirst ? { ...old, ...(o.never ? { never: o.never.length === 1 && o.never[0] === 'none' ? [] : more(old.never, o.never) } : {}), ...(o.without ? { without: more(old.without, unless(o.without)) } : {}), ...(o.askFirst ? { ask: more(old.ask, unless(o.askFirst)) } : {}) } : undefined;
      const set = { ...(o.reset ? { voice: null, speaker: null, style: null, senses: null, persona: null, handoffs: null, basic: null, name: null, emoji: null } : {}), ...(limits ? { limits } : {}), ...(ways ? { handoffs: ways.length && !o.reset ? [...gave.filter(g => !ways.some(w => w.to === g.to && w.when === g.when)), ...ways] : ways } : {}), ...(o.withoutAi !== undefined ? { basic: o.withoutAi === 'none' ? null : o.withoutAi } : {}), ...(o.persona !== undefined ? { persona: o.persona } : {}), ...(senses ? { senses } : {}), ...(o.voice ? { voice: o.voice === 'on' } : {}), ...(o.speaker !== undefined ? { speaker: o.speaker } : {}), ...(o.style !== undefined ? { style: o.style } : {}) };
      if (Object.keys(set).length) {
        if (!id) throw new Error('Say which rappter, or all.');
        setTraits(homeDir(), id, set);
        if (o.reset && ownTraits(homeDir(), id).limits) console.log('Its limits stay. Take them back by name: --without none, --ask-first none, --never none.');
      }
      for (const c of mine) if (!id || id === EVERYBODY || c.id === id) {
        const it = traitsOf(homeDir(), c.id, c.traits), { limits = {} } = it;
        console.log(`${it.emoji ?? c.emoji ?? '🦖'} ${c.id}: ${[it.card && `wears ${it.card}`, `voice mode ${it.voice ? 'on' : 'off'}`, it.speaker && `speaks as ${it.speaker}`, it.senses?.length && `also says it as ${it.senses.join(', ')}`, it.style && `answers: ${it.style}`].filter(Boolean).join(', ')}`);
        for (const line of [it.persona && `is: ${it.persona.replace(/\s+/g, ' ').slice(0, 160)}`, limits.never && `never: ${limits.never.join('; ')}`, limits.without && `without: ${limits.without.join(', ')}`, limits.ask && `asks you first: ${limits.ask.join(', ')}`,
          ...(it.handoffs ?? []).map(h => `gives to ${h.to}: ${h.when}${mine.some(m => m.id === h.to) ? '' : ' (not here)'}`), it.basic && `without an AI: ${it.basic}`, it.shut]) if (line) console.log(`     ${line}`);
      }
      if (!mine.length) console.log('There are no rappters yet. Make some: raptr estate');
    }));
  const cards = cmd.command('card').description('A character as one file: save it, look at it, and let a rappter wear it');
  cards.command('save <rappter> [file]').description('Make a card of how a rappter is now, to keep or to share').option('--name <name>', 'What the character is called').action(safe(async (id: string, to: string | undefined, o: { name?: string }) => {
    const [{ cardOf, keepCard }, { cardFile, traitsOf }, { SoulStore }, { existsSync, writeFileSync }, { staysHome }, { unfolded }] = await Promise.all([import('../gateway/character.js'), import('../gateway/traits.js'), import('../gateway/soul-store.js'), import('node:fs'), import('../estate/keys.js'), import('../lan/key-shapes.js')]);
    const store = new SoulStore(join(homeDir(), 'souls')), config = await store.load(id);
    if (!config) throw nobody(id, await store.list());
    const { shut, ...traits } = traitsOf(homeDir(), id, config.traits);
    if (shut) throw new Error(shut);
    const { name, source } = cardOf(homeDir(), { ...config, name: o.name ?? config.name }, { ...traits, persona: traits.persona ?? config.systemPrompt, ...(o.name ? { name: o.name } : {}) });
    if (staysHome(source) || staysHome(unfolded(source))) throw new Error('There may be a password or a key in this character, so no card was made of it.');
    if (to) { if (existsSync(resolve(to))) throw new Error(`${resolve(to)} is there already.`); writeFileSync(resolve(to), source); } else keepCard(homeDir(), source);
    console.log(`${to ? resolve(to) : cardFile(homeDir(), name)}\nIt holds who the rappter is, how it answers, its limits and whom it asks; none of its tools, memory or files. Read it before you share it.`);
  }));
  cards.command('list', { isDefault: true }).description('The cards you have').action(safe(async () => {
    const [{ cardsDir, readCharacter }, { existsSync, readdirSync, readFileSync }] = await Promise.all([import('../gateway/traits.js'), import('node:fs')]), dir = cardsDir(homeDir());
    const files = existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith('_agent.py')).sort() : [];
    for (const f of files) try { const { traits, description } = readCharacter(readFileSync(join(dir, f), 'utf8')); console.log(`${traits.emoji ?? '🦖'} ${f.slice(0, -9)}: ${traits.name}. ${description}`); } catch (error) { console.log(`   ${f}: ${(error as Error).message}`); }
    if (!files.length) console.log('No cards yet. Make one of a rappter: raptr estate card save <rappter>');
  }));
  cards.command('show <file>').description('What is in a card; nothing in it runs').action(safe(async (file: string) => showCard((await import('../gateway/character.js')).opened(await cardAt(file)))));
  cards.command('wear <rappter> <card>').description('Let a rappter be this character. Its tools and memory stay its own').action(safe(async (id: string, file: string) => {
    const [{ keepCard, opened }, { ownTraits, setTraits }, { SoulStore }] = await Promise.all([import('../gateway/character.js'), import('../gateway/traits.js'), import('../gateway/soul-store.js')]);
    const store = new SoulStore(join(homeDir(), 'souls'));
    if (!await store.load(id)) throw nobody(id, await store.list());
    const card = opened(await cardAt(file)), { name, stayed } = keepCard(homeDir(), card.source), { card: _before, limits: _hold, ...own } = ownTraits(homeDir(), id);
    await showCard(card);
    setTraits(homeDir(), id, { card: name });
    console.log(`\n${id} wears ${name} from its next question. Take it off: raptr estate card off ${id}`);
    if (stayed.length) console.log(`You have your own ${stayed.join(', ')}, so that stays.`);
    const over = Object.keys(own).filter(key => key in card.traits);
    if (over.length) console.log(`What you set yourself still goes first: ${over.join(', ')}. Without it: raptr estate traits ${id} --reset`);
  }));
  cards.command('off <rappter>').description('Take its card off; the card is kept').action(safe(async (id: string) => {
    const { ownTraits, setTraits } = await import('../gateway/traits.js'), { card } = ownTraits(homeDir(), id);
    if (!card) return console.log(`${id} wears no card.`);
    setTraits(homeDir(), id, { card: null }); console.log(`${id} is itself again.`);
  }));
  const senses = cmd.command('senses').description('Other ways a rappter can say its answer as well: emoji, for a five-year-old, a headline, and your own');
  senses.command('list', { isDefault: true }).description('Those there are').action(safe(async () => {
    const { sensesDir, sensesIn } = await import('../gateway/senses.js');
    for (const s of sensesIn(homeDir(), why => console.log(`Left out: ${why}`)).values()) console.log(`${s.name}  ${s.delimiter}  ${s.system_prompt.replace(/\s+/g, ' ').replace(/^.*?followed by /, '').slice(0, 90)}`);
    console.log(`\nYour own are in ${sensesDir(homeDir())}\nGive a rappter some: raptr estate traits <rappter> --senses emoji,eli5`);
  }));
  senses.command('new <name> <words>').description('Make one of your own, in your words').action(safe(async (name: string, words: string) => {
    const made = (await import('../gateway/senses.js')).newSense(homeDir(), name.toLowerCase(), words);
    console.log(`${made.name} is there. Give it to a rappter: raptr estate traits <rappter> --senses ${made.name}`);
  }));
  senses.command('add <file>').description('Take one from a *_sense.py file, such as one from RAR; it is read and never run').action(safe(async (file: string) => {
    const [{ addSense }, { readFileSync }] = await Promise.all([import('../gateway/senses.js'), import('node:fs')]);
    console.log(`${addSense(homeDir(), readFileSync(resolve(file), 'utf8'), file).name} is there.`);
  }));
}

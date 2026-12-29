import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import { build, entries, MOST_TOOLS, plan, tidy, undo, type Plan } from '../estate/build.js';
import { search } from '../estate/find.js';
import { unchosen } from '../agents/python.js';
import { homeDir } from '../lan/peers.js';

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Longest search. A computer with network disks in the home folder could take for ever. */
const LONGEST_MS = 120_000;

async function look(root?: string): Promise<Plan> {
  const at = root ? resolve(root) : userInfo().homedir;
  console.log(`Searching ${at} for agent.py and SKILL.md files. Nothing is changed.`);
  return plan(await search(at, { stop: AbortSignal.timeout(LONGEST_MS), skip: [homeDir()], waiting: unchosen(homeDir()) }));
}
export function told(p: Plan, all = false): string {
  const s = p.search, lines = [`Looked in ${many(s.folders, 'folder')} in ${s.seconds.toFixed(0)} s${s.whole ? '' : ' and stopped there, so this is not everything'}: ${many(s.found.length, 'file')}, of which ${many(s.copies, 'copy').replace('copys', 'copies')}.`];
  const some = (files: string[]) => [...(all ? files : files.slice(0, 10)).map(f => `      ${f}`), ...(!all && files.length > 10 ? [`      and ${files.length - 10} more (--all shows them)`] : [])];
  if (s.sent.length) lines.push('', `${many(s.sent.length, 'file')} came from another computer and ${s.sent.length === 1 ? 'is' : 'are'} left out until you choose ${s.sent.length === 1 ? 'it' : 'them'}:`, ...some(s.sent));
  if (!p.rappters.length) return [...lines, 'There is nothing here to make a rappter from.'].join('\n');
  lines.push('', 'They would become these rappters:');
  for (const r of p.rappters) {
    const more = r.agents.length - MOST_TOOLS;
    lines.push(`  ${r.emoji} ${r.name}: ${many(r.agents.length, 'agent')}${more > 0 ? ` (the newest ${MOST_TOOLS} at hand, ${more} kept beside them)` : ''} and ${many(r.skills.length, 'skill')}, for ${r.what}`);
    if (all) for (const f of [...r.agents, ...r.skills]) lines.push(`      ${f.name}  ${f.path}`);
  }
  if (s.closed) lines.push('', `${many(s.closed, 'folder')} could not be read, so what is in there is not in this list.`);
  if (p.older.length) lines.push('', `${many(p.older.length, 'other version')} of the same names stay where they are.`);
  if (p.passed.length) lines.push('', 'Newer, but in Downloads, so your own version is taken. If you want one of these, put it where yours is:', ...some(p.passed.map(f => f.path)));
  if (s.private.length) lines.push('', `${many(s.private.length, 'file')} may hold a password or a key and ${s.private.length === 1 ? 'is' : 'are'} left out.`, ...(all ? s.private.map(f => `      ${f}`) : []));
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
  const { rappters, changed } = build(homeDir(), p);
  console.log(`${many(rappters.length, 'rappter')} ready. The files they were made from did not move.`);
  if (changed.length) console.log(`${many(changed.length, 'file')} changed meanwhile and stayed as they were:\n${changed.map(f => `  ${f}`).join('\n')}`);
  console.log(`Ask one: openrappter estate ask ${rappters[0].id} "What can you do?"\nTake it back: openrappter estate undo`);
}
function doTidy(p: Plan) {
  const { moved, left } = tidy(homeDir(), p);
  console.log(`${many(moved.length, 'file')} moved to ${join(homeDir(), 'estate', 'aside')}; nothing was deleted.${left.length ? ` ${many(left.length, 'file')} stayed: changed since, or in no rappter.` : ''} Take it back: openrappter estate undo`);
}
/** Search, show, and ask before each of the two steps. Also the last step of setting OpenRappter up. */
export async function estateTour(root?: string, all?: boolean): Promise<void> {
  const p = await look(root);
  console.log(told(p, all));
  if (!p.rappters.length) return;
  if (!process.stdin.isTTY) return console.log('\nMake them: openrappter estate build --yes');
  if (!await yes('Make these rappters? The files stay where they are.')) return console.log('Nothing was changed. Any time: openrappter estate');
  doBuild(p);
  if (p.tidy.length && await yes(`Move ${many(p.tidy.length, 'loose copy').replace('copys', 'copies')} aside? Nothing is deleted.`)) doTidy(p);
}
const safe = <A extends unknown[]>(run: (...args: A) => Promise<unknown> | unknown) => async (...args: A) => {
  try { await run(...args); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
};

export function registerEstateCommand(program: Command): void {
  const cmd = program.command('estate').description('Find every agent.py and SKILL.md on this computer and make a set of rappters from them');
  cmd.command('look', { isDefault: true }).description('Search and show; asks before it makes anything').option('--in <folder>', 'Search only there').option('--all', 'Name every file')
    .action(safe((o: { in?: string; all?: boolean }) => estateTour(o.in, o.all)));
  cmd.command('build').description('Make the rappters; the files stay where they are').option('--in <folder>', 'Search only there').option('--yes', 'Without asking').action(safe(async (o: { in?: string; yes?: boolean }) => {
    const p = await look(o.in); console.log(told(p));
    if (!p.rappters.length) return;
    if (await yes('Make these rappters?', o.yes)) doBuild(p); else console.log('Nothing was changed. Without a question: --yes');
  }));
  cmd.command('tidy').description('Move loose copies of what a rappter has aside; nothing is deleted').option('--in <folder>', 'Search only there').option('--yes', 'Without asking').action(safe(async (o: { in?: string; yes?: boolean }) => {
    const p = await look(o.in);
    if (!p.tidy.length) return console.log('There are no loose copies to move.');
    console.log(p.tidy.map(f => `  ${f.path}`).join('\n'));
    if (await yes(`Move these ${p.tidy.length} aside?`, o.yes)) doTidy(p); else console.log('Nothing was changed. Without a question: --yes');
  }));
  cmd.command('undo').description('Take back the last build or tidy').action(safe(() => {
    const { what, back, kept } = undo(homeDir());
    console.log(what ? `Took back the last ${what}: ${many(back, 'file')}.${kept.length ? ` Left alone, because they changed since:\n${kept.map(f => `  ${f}`).join('\n')}` : ''}` : 'There is nothing to take back.');
  }));
  cmd.command('log').description('What was made and moved').action(safe(() => {
    for (const e of entries(homeDir())) console.log(`${e.at}  ${e.what}  ${many(e.steps.length, 'file')}${e.undone ? '  taken back' : ''}`);
  }));
  cmd.command('ask <rappter> <question>').description('Ask one of your rappters').action(safe(async (id: string, question: string) => {
    const { RappterManager } = await import('../gateway/rappter-manager.js'), { SoulStore } = await import('../gateway/soul-store.js');
    const store = new SoulStore(join(homeDir(), 'souls')), config = await store.load(id);
    if (!config) throw new Error(`There is no rappter called ${id}. Yours: ${(await store.list()).map(c => c.id).join(", ") || "none yet, make some with openrappter estate"}.`);
    const { loadEnv } = await import('../env.js'), { localSettings } = await import('../providers/local-settings.js');
    for (const [key, value] of Object.entries(await loadEnv())) process.env[key] ??= value;
    // As in the chat: the sign-in that is saved, and none is looked for when only the local model answers.
    const token = localSettings()?.only ? null : await (await import('../copilot-check.js')).resolveGithubToken();
    const manager = new RappterManager(new Map(), store);
    manager.thinksWith = () => ({ githubToken: token ?? undefined, model: process.env.OPENRAPPTER_MODEL });
    const rappter = await manager.loadSoul(config), { result, error } = await rappter.invoke(question);
    if (error) throw new Error(error);
    console.log(JSON.parse(result).response ?? result);
    process.exit(0);
  }));
}

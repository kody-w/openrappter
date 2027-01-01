import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { appLines, lookAtApps, mayTurn, nextApp, turn } from '../builder/apps.js';
import { steps, upNext } from '../builder/growth.js';
import { build, buildSettings, buildState, followMain, followPulls, isStuck, mayStart, openPulls, prove, realDeps, record, repair, stillSignedOut, storeState } from '../builder/index.js';
import { saveConfig } from '../env.js';
import { gatherFindings } from '../findings/pack.js';
import { resources } from '../lan/homeostasis.js';
import { enabled } from '../lan/rest-store.js';
import { config, homeDir, localPeer } from '../lan/peers.js';
import { installRoot } from '../update/index.js';

async function setMode(home: string, mode: 'off' | 'pr' | 'merge', more: { faults?: 'here' | 'pack'; grow?: boolean; mergeProven?: boolean; appTurns?: boolean } = {}) {
  const { data, path } = config(home);
  const old = typeof data.builder === 'object' ? data.builder : {};
  await saveConfig({ ...data, builder: { ...old, mode, mergeProven: false, ...more } }, path);
}
const words = { off: 'Builder off.', pr: 'Builder on: it opens pull requests; a person merges them.',
  merge: 'Builder on: it opens pull requests and merges the ones the merge rule allows.' };

/** What would hold the builder back in a pause, asked at this moment and not read from the last look. */
async function cannotRest(home: string) {
  if (!enabled(home)) return 'resting is switched off (homeostasis in config.json), and the builder is part of it';
  const { memory, disk, memoryGB, diskGB } = await resources(home);
  return !memory ? `this machine is short of memory (${memoryGB.toFixed(1)} GB to spare)` : !disk ? `this machine is short of disk (${Math.floor(diskGB)} GB left)` : undefined;
}

export function registerBuilderCommand(program: Command): void {
  const cmd = program.command('builder').description('Fix what this copy noticed going wrong with itself: one finding, one pull request');
  cmd.command('on').description('Build by itself while the machine is idle (uses your coding assistant\'s plan)')
    .option('--merge', 'Also merge its own pull requests when every line of the merge rule holds')
    .option('--proven', 'With --merge: also what ran on a live throwaway member, in the places such a run tries')
    .option('--pack', 'Also work on what paired members say is wrong with them. They can then start work here without a card')
    .option('--grow', 'When nothing is broken, and after every third fault, also take a step of growth that lies on main (growth/<name>.md). Somebody else merges those')
    .option('--apps', 'When nothing of its own waits, also improve the other apps you gave it (raptr app add <folder>). You take or drop each change')
    .action(async (opts: { merge?: boolean; proven?: boolean; pack?: boolean; grow?: boolean; apps?: boolean }) => {
      if (process.platform === 'win32') {
        process.exitCode = 75;
        return console.error('The builder runs on macOS and Linux. Turn it on on a paired member there; it covers this machine\'s kind of fault too.');
      }
      if (opts.proven && !opts.merge) { process.exitCode = 64; return console.error('--proven goes with --merge.'); }
      const before = buildSettings(homeDir()), grew = before.grow && !opts.grow;
      await setMode(homeDir(), opts.merge ? 'merge' : 'pr', { faults: opts.pack ? 'pack' : 'here', grow: !!opts.grow, appTurns: !!opts.apps, mergeProven: !!opts.proven });
      console.log(`${words[opts.merge ? 'merge' : 'pr']}${opts.proven ? ' Also what held on a live member.' : ''} ${opts.pack ? `It works on faults of the whole pack, without a card here for another member's.${opts.merge ? ' Those a person merges.' : ''}` : 'It works on faults seen here.'}${opts.grow ? ' When none is open it takes a step of growth from main; somebody else merges those.' : grew ? ' It takes no steps of growth any more; --grow keeps them.' : ''}${opts.apps ? before.apps.length ? ` It also improves ${before.apps.map(a => a.name).join(', ')}; you take or drop what it makes.` : ' You gave it no app yet: raptr app add <folder>.' : before.appTurns ? ' It leaves your other apps alone now; --apps keeps them.' : ''}`);
    });
  cmd.command('off').description('Turn it off').action(async () => { await setMode(homeDir(), 'off'); console.log(words.off); });
  cmd.command('status', { isDefault: true }).description('Whether it is on, and what it builds').action(async () => {
    const home = homeDir();
    const set = buildSettings(home);
    const s = buildState(home);
    console.log(set.invalid ? 'Builder off: its settings in config.json are not valid.' : `${words[set.mode]}${set.mode === 'merge' && set.mergeProven ? ' Also what held on a live member.' : ''}${set.mode !== 'off' && set.grow ? ' It also takes steps of growth.' : ''}${set.mode !== 'off' && set.appTurns && set.apps.length ? ` It also improves ${set.apps.map(a => a.name).join(', ')}.` : ''}`);
    const apps = await lookAtApps(home);
    for (const [id, a] of Object.entries(s.attempts)) {
      console.log(`${id}  ${a.outcome.padEnd(8)}  ${a.pr ? `#${a.pr}  ` : ''}${a.subject}${a.waiting ? ` (${a.waiting})` : a.why ? ` (${a.why})` : ''}`);
    }
    const { row, good, all, broke } = record(s);
    if (all) console.log(`In a row as it made them: ${row}. Of the last ${all}: ${good}.${broke ? ` Last that was not: #${broke.pr} (${broke.why}).` : ''}`);
    const item = await upNext(home, set, s, installRoot());
    console.log(item ? `Next: ${item.id} ${item.subject}${item.from.includes('here') ? '' : ` (from ${item.from.join(', ')})`}` : 'Nothing to build.');
    if (set.grow) for (const step of await steps(installRoot())) if ('wrong' in step) console.log(`Not taken: ${step.file}: ${step.wrong}.`);
    for (const line of appLines(apps)) console.log(line);
    const turns = !!nextApp(apps) && mayTurn(set, s, !!item);
    if (turns) console.log(`Next app: ${nextApp(apps).name}`);
    const wait = set.mode === 'off' ? undefined : mayStart(set, s);
    if (wait) console.log(`Waiting: ${wait}.`);
    const work = !!item || openPulls(s).length > 0 || turns;
    if (set.mode !== 'off' && work && isStuck(s) && await stillSignedOut(s) !== false) console.log(`It could not start by itself ${s.stuck.times} time(s) since ${new Date(s.stuck.since).toISOString().slice(0, 16).replace('T', ' ')}: ${s.stuck.why} See logs/builder.log in its home folder.`);
    // It starts only in a pause of this machine. Without a word a machine that never has one looks like a builder that is well.
    if (set.mode === 'off' || !work || wait && !turns) return;
    const why = await cannotRest(home).catch(() => undefined); // What cannot be told is left out.
    console.log(`It starts by itself once nobody has used this machine for a minute.${why ? ` Now it would not: ${why}.` : ''}`);
  });
  cmd.command('run [finding]').description('Build one finding now')
    .option('--local', 'Stop before pushing; leave the result in the builder\'s own checkout')
    .action(async (id: string | undefined, opts: { local?: boolean }) => {
      const { lan } = config(homeDir());
      if (lan.enabled) await gatherFindings(homeDir(), await localPeer(homeDir(), lan));
      const done = await build(homeDir(), realDeps(), { id, asked: true, local: opts.local });
      console.log(done.message);
      process.exitCode = { opened: 0, draft: 0, kept: 0, nothing: 0, 'not-code': 0, refused: 75, 'gave-up': 1 }[done.status];
    });
  cmd.command('follow').description('Look at the pull requests this machine opened, and merge what the rule allows')
    .action(async () => console.log((await followPulls(homeDir(), realDeps())).join('\n') || 'None open.'));
  cmd.command('repair [finding]').description('Repair a pull request of its own whose checks failed on GitHub')
    .option('--read <file>', 'Repair what somebody found who read and tried it: their words, as a text file (needs the finding or the pull request\'s number)')
    .action(async (id: string | undefined, opts: { read?: string }) => {
      if (opts.read && !id) { process.exitCode = 64; return console.error('Say which one: raptr builder repair <finding or pull request number> --read <file>'); }
      const read = opts.read && readFileSync(opts.read, 'utf8').trim();
      if (opts.read && !read) { process.exitCode = 64; return console.error(`${opts.read} is empty.`); }
      const done = await repair(homeDir(), realDeps(), { id, asked: true, read: read || undefined });
      console.log(done.message);
      process.exitCode = done.status === 'refused' ? 75 : done.status === 'gave-up' ? 1 : 0;
    });
  cmd.command('prove [number]').description('Show whether the builder now finds the faults it once let through (uses your coding assistant\'s plan)')
    .action(async (number?: string) => {
      if (number !== undefined && !/^#?\d{1,9}$/.test(number)) { process.exitCode = 64; return console.error('Give the number of a pull request, or none for every known miss.'); }
      const done = await prove(homeDir(), realDeps(), { pr: number ? Number(number.replace('#', '')) : undefined });
      if (typeof done === 'string') { process.exitCode = 75; return console.log(done); }
      for (const p of done) console.log(`#${p.pr}  ${p.found ? 'found' : p.found === undefined ? 'not compared' : p.ran ? 'missed again' : 'ran nothing'}  (${p.breaker}, ${p.tried.length} states tried, ${p.problems.length} faults named)`);
      const found = done.filter(p => p.found).length;
      console.log(`Found ${found} of ${done.length} known misses. One run each: that it can, not how often.`);
      process.exitCode = found === done.length ? 0 : 1;
    });
  cmd.command('tick', { hidden: true }).action(async () => {
    const home = homeDir();
    const deps = realDeps(text => console.log(`${new Date().toISOString()} ${text}`));
    let blind = '';
    const say = (text: string) => {
      deps.log(text);
      if (/spawn gh ENOENT/.test(text)) blind = 'gh is not where it looks.';
      // From its start: further on there can be the subject of a fault, which says anything.
      else if (/^(#\d+|main): could not look \(gh is not signed in/.test(text)) blind = 'gh is not signed in to GitHub. On this machine run: gh auth login.';
    };
    if (openPulls(buildState(home)).length) for (const text of await followPulls(home, deps)) say(text);
    // What fails on main is a finding too, or nobody but a person reading failed runs sees it.
    for (const text of await followMain(home, deps)) say(text);
    // Finish what is open before starting something new.
    const mended = await repair(home, deps);
    // Whether one may start is asked after the looking: the builder can have been switched off meanwhile, or a fault noted.
    const apps = mended.status === 'nothing' && buildSettings(home).appTurns ? await lookAtApps(home) : [];
    const own = !!await upNext(home, buildSettings(home), buildState(home), installRoot());
    const app = mayTurn(buildSettings(home), buildState(home), own) ? nextApp(apps) : undefined;
    const done = mended.status !== 'nothing' ? mended : app ? await turn(home, deps, app.name) : await build(home, deps);
    deps.log(done.message);
    // Nobody is there to read this. Said where the owner looks, or a builder that is on and never builds looks like one that is well.
    const why = /no coding assistant found|gh is not signed in|gh could not tell|has nothing left just now/.test(done.message) ? done.message : blind;
    const s = buildState(home);
    s.stuck = why ? { why, since: s.stuck?.since ?? Date.now(), times: (s.stuck?.times ?? 0) + 1 } : undefined;
    storeState(home, s);
  });
}

// absorbed: shape from cli/builder.ts; the work is in builder/apps.ts
import type { Command } from 'commander';
import { appLines, back, findApp, lookAtApps, newApp, take, turn, type Look } from '../builder/apps.js';
import { buildSettings, buildState, realDeps, slug, storeState, type Result } from '../builder/index.js';
import { saveConfig } from '../env.js';
import { config, homeDir } from '../lan/peers.js';

async function keepApps(home: string, apps: { name: string; folder: string }[]) {
  const { data, path } = config(home);
  const old = typeof data.builder === 'object' ? data.builder : {};
  await saveConfig({ ...data, builder: { ...old, apps } }, path);
}
const refuse = (text: string, code = 75) => { console.error(text); process.exitCode = code; };
const say = (done: Result) => {
  console.log(done.message);
  process.exitCode = done.status === 'refused' ? 75 : done.status === 'gave-up' ? 1 : 0;
};
const last = ({ memory: m, waiting, due }: Look) => `${m?.at ? `last turn ${new Date(m.at).toISOString().slice(0, 16).replace('T', ' ')} with ${m.model}: ${
  { check: 'wrote a check', kept: 'kept a change', refused: 'threw a change away', nothing: 'nothing worth changing', stopped: 'did not finish' }[m.outcome]}` : 'no turn yet'}${
  waiting ? `, ${waiting} waiting` : ''}${due ? ', due' : ''}`;

export function registerAppCommand(program: Command): void {
  const cmd = program.command('app').description('Let the builder improve your other apps: one change with a test at a time, and you take it or not');
  const deps = () => realDeps(text => console.log(text));
  cmd.command('add <folder>').description('Name an app, by the folder of its git repository').action(async (folder: string) => {
    const home = homeDir(), found = await newApp(home, folder);
    if (typeof found === 'string') return refuse(found);
    const set = buildSettings(home);
    await keepApps(home, [...set.apps, { name: found.name, folder: found.folder }]);
    console.log(`Added ${found.name} (${found.folder}). ${found.check ? `Its check: ${found.check.join(' ')}.` : 'It says no check, so its first turn writes one.'} Turns run its check and what the assistant writes as you, with no sandbox.`);
    console.log(`One turn now: openrappter app turn ${slug(found.name)}${set.mode !== 'off' && set.appTurns ? '. The builder also takes turns by itself.' : '. By itself: openrappter builder on --apps'}`);
  });
  cmd.command('remove <name>').description('Forget an app. Nothing in its folder changes').action(async (name: string) => {
    const home = homeDir(), set = buildSettings(home);
    if (set.invalid) return refuse('The builder settings in config.json are not valid. Put them right first.');
    const app = findApp(set, name);
    if (!app) return refuse(`No app is called ${name}. See: openrappter app list`);
    await keepApps(home, set.apps.filter(a => a !== app));
    const s = buildState(home);
    delete s.apps[slug(app.name)];
    storeState(home, s);
    console.log(`Removed ${app.name}. Its folder is as it was; a branch "ouroboros" in it stays until you delete it.`);
  });
  cmd.command('list', { isDefault: true }).description('The apps you gave it, and what waits').action(async () => {
    const home = homeDir(), set = buildSettings(home);
    if (set.invalid) return refuse('The builder settings in config.json are not valid. Put them right first.');
    if (!set.apps.length) return console.log('No app yet: openrappter app add <folder>');
    const all = await lookAtApps(home);
    for (const l of all) console.log(`${l.slug}  ${l.folder}  ${last(l)}${l.memory?.why ? ` (${l.memory.why.replace(/\s+/g, ' ').slice(0, 160)})` : ''}`);
    for (const line of appLines(all)) console.log(line);
    console.log(set.mode !== 'off' && set.appTurns ? `Turns start by themselves, with ${set.appModel}.` : `Turns start only when you say so, with ${set.appModel}. By itself: openrappter builder on --apps`);
  });
  cmd.command('turn <name>').description('One turn now (uses your coding assistant\'s plan)').action(async (name: string) => say(await turn(homeDir(), deps(), name, { asked: true })));
  cmd.command('take <name>').description('Put what waits into your version, run its check and install it. If that fails, all is as before').action(async (name: string) => say(await take(homeDir(), deps(), name)));
  cmd.command('back <name>').description('Undo the last take').action(async (name: string) => say(await back(homeDir(), deps(), name)));
}

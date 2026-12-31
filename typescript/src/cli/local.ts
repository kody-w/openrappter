import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { PACK, sharedModels } from '../lan/model.js';
import { inCloud } from '../providers/local-model.js';
import { localHome, localSettings, saveLocal } from '../providers/local-settings.js';
import { download, find, first, getOllama, hasOllama, MODELS, pick, PLACES, test, thisComputer } from '../local-setup.js';


const packaged = fileURLToPath(new URL('../organs/on-device-ai/on_device_ai_agent.py', import.meta.url));
const agentFile = existsSync(packaged) ? packaged : fileURLToPath(new URL('../../../organs/on-device-ai/on_device_ai_agent.py', import.meta.url));

async function keep(options: { url: string; model?: string }, only: boolean) {
  console.log(`Asking ${options.url} a question that needs a tool…`);
  const { model, tools, seconds } = await test(options).catch(async (error: Error) => {
    const member = options.url.startsWith(PACK) && options.url.slice(PACK.length);
    if (/is not in this pack/.test(error.message)) throw new Error(`${member} is none of your computers. Which there are: raptr pack`);
    if (!/fetch failed|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH/.test(error.message)) throw error;
    if (member) throw new Error(`${member} does not answer. Is it on, and does OpenRappter run there?`);
    // A model that is too big for the memory takes its server's answer with it: the address is right then.
    const there = await fetch(`${options.url.replace(/\/$/, '')}/models`, { signal: AbortSignal.timeout(5000) }).then(() => true, () => false);
    throw new Error(there ? `the server at ${options.url} is there, but broke off while its model was answering. A smaller model may do: raptr local`
      : `nothing answers at ${options.url}. What runs on this computer: raptr local`);
  });
  if (!tools) console.log(`${model} answers, but did not use the tool it was given. It can talk, and will do little on this computer.`);
  const before = localSettings();
  const share = before?.url === options.url && before.share;
  // By its full name, and always when it is shared: without one everything the server offers would be shared.
  saveLocal({ url: options.url, model: options.model || share ? model : undefined, only, share });
  console.log(`${model} answered in ${seconds.toFixed(1)} s. It is ${only ? 'the only model now: no account is needed, and the cloud is never asked' : 'the backup now: it answers when the cloud does not'}. It counts from the next question.`);
}
/** Says what went wrong in one line; a stack helps nobody here. */
const told = <A extends unknown[]>(run: (...args: A) => Promise<unknown>) => async (...args: A) => {
  try { await run(...args); } catch (error) { console.error(`Not changed: ${error instanceof Error ? error.message : error}`); process.exitCode = 1; }
};

export function registerLocalCommand(program: Command): void {
  const cmd = program.command('local').description('Use a model on your own computer: as a backup when the cloud is out, or as the only one, with no account');
  cmd.command('status', { isDefault: true }).description('What is set, and which local models are running').action(told(async () => {
    const set = localSettings(), [found, pack] = await Promise.all([find(PLACES, undefined, 5000), sharedModels()]);
    if (set) {
      const works = await test(set).then(r => `answers in ${r.seconds.toFixed(1)} s${r.tools ? '' : ', but does not use tools'}`, e => `does not answer: ${e.message}`);
      console.log(`Set: ${set.model ?? 'the first model'} at ${set.url}, ${set.only ? 'the only model' : 'as the backup'}${set.share ? ', shared with the pack' : ''}. It ${works}.`);
    } else console.log('No local model is set.');
    for (const place of found) console.log(`Running: ${place.name} at ${place.url} with ${place.models.join(', ')}`);
    for (const member of pack) console.log(`In the pack: ${member.name} shares ${member.models.join(', ')}`);
    const talks = first(found)?.model, plain = (word: string, or: string) => /^\w[\w.:/@+-]*$/.test(word) ? word : or;
    if (!set) console.log(talks ? `Use ${found.flatMap(place => place.models).length > 1 ? talks.split(/[\\/]/).pop() : 'it'} with: raptr local use`
      : found.some(place => !place.models.length) ? `Use it with: raptr local use ${found.find(place => !place.models.length)!.url}`
      : pack.length ? `Use it with: raptr local use ${plain(pack[0].name, `"${pack[0].name}"`)}` : 'Set one up with: raptr local setup');
  }));
  cmd.command('use [where]').description('Use the model that runs on this computer already, the one at an address (http://127.0.0.1:8090/v1), or the one a member of the pack shares (RAPPTER-2)').option('--model <name>', 'Which of its models')
    .option('--only', 'Never ask the cloud: no account needed').action(told(async (where: string | undefined, o: { model?: string; only?: boolean }) => {
      if (where === undefined) {
        const places = await find(PLACES, undefined, 5000), here = first(places, o.model);
        if (!here) throw new Error(o.model && places.length ? 'no model of that name runs here. Which do: raptr local' : 'no model that can talk runs on this computer. Set one up with: raptr local setup');
        return keep(here, !!o.only);
      }
      const url = /^https?:\/\//.test(where) ? where : `${PACK}${where.replace(/^pack:/, '')}`;
      return keep({ url, model: o.model }, !!o.only);
    }));
  cmd.command('setup').description('Choose a model that fits this computer, download it with Ollama and use it').option('--model <name>', 'Another of Ollama\'s models')
    .option('--only', 'Never ask the cloud: no account needed').option('--yes', 'Download without asking').action(told(async (o: { model?: string; only?: boolean; yes?: boolean }) => {
      // Our copy of it would have a name that says nothing of a cloud.
      if (o.model && inCloud(o.model)) throw new Error(`${o.model} runs in Ollama's cloud, so there is nothing to download. To send your questions there: raptr local use --model ${o.model}`);
      const { memoryGb, freeGb } = thisComputer(), choice = o.model ? MODELS.find(m => m.model === o.model) ?? { model: o.model, gb: undefined } : pick(memoryGb, freeGb);
      if (!choice) throw new Error(`no model fits: ${freeGb.toFixed(0)} GB are free, and the smallest needs ${MODELS[0].gb} GB with 10 GB left over`);
      if (!await hasOllama()) throw new Error(`Ollama is not running. Install it first: ${getOllama}`);
      console.log(`${choice.model}: ${choice.gb ? `${choice.gb} GB to download. ` : ''}This computer has ${memoryGb.toFixed(0)} GB of memory and ${freeGb.toFixed(0)} GB free.`);
      if (!o.yes) {
        if (!process.stdin.isTTY) throw new Error('say --yes to download it');
        const { confirm, isCancel } = await import('@clack/prompts'), ok = await confirm({ message: 'Download it?' });
        if (isCancel(ok) || !ok) throw new Error('nothing was downloaded');
      }
      const options = await download(choice.model, text => { if (process.stdout.isTTY) process.stdout.write(`\r${text.slice(0, 60).padEnd(60)}`); });
      if (process.stdout.isTTY) console.log();
      await keep(options, !!o.only);
    }));
  cmd.command('share').description('Let the members of your pack use the local model of this computer').option('--stop', 'No longer').action(told(async (o: { stop?: boolean }) => {
    const set = localSettings();
    if (!set) throw new Error('no local model is set: raptr local setup');
    if (set.url.startsWith(PACK)) throw new Error('this computer borrows its model itself; share it where it runs');
    if (process.env.OPENRAPPTER_LOCAL_URL) throw new Error('it is set by OPENRAPPTER_LOCAL_URL; use raptr local use <url> instead');
    if (o.stop) { saveLocal({ ...set, share: false }); return console.log('It is no longer shared.'); }
    const { model } = await test(set);
    saveLocal({ ...set, model, share: true });
    console.log(`Every paired member may use ${model} now: raptr local use <this computer's call sign>. Their questions are read by the model here; their tools run on their side. Stop with: raptr local share --stop`);
  }));
  cmd.command('agent').description('Put in the agent that sets up Qwen4 35B on a Mac by itself (M3 or newer, 16 GB of memory, about 37 GB free)').action(told(async () => {
    const folder = join(localHome(), 'agents'), to = join(folder, 'on_device_ai_agent.py');
    if (existsSync(to) && !readFileSync(to).equals(readFileSync(agentFile))) throw new Error(`there is another version at ${to}; move it away first`);
    mkdirSync(folder, { recursive: true });
    copyFileSync(agentFile, to);
    console.log(`In place: ${to}\nIt is live on the next message. Say: "Get the on-device AI ready". It downloads about 27 GB, starts it at login, tests it and makes it the backup.`);
  }));
  cmd.command('off').description('Use only the cloud again; a downloaded model stays').action(told(async () => { saveLocal(null); console.log('No local model is used any more.'); }));
}

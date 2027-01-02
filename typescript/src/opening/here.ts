// The opening on a real computer: its words on the terminal, its hands on what OpenRappter has already.
import { execFile } from 'node:child_process';
import { cpus, loadavg, totalmem, uptime, userInfo } from 'node:os';
import { promisify } from 'node:util';
import { confirm, intro, isCancel, log, outro, select, spinner, text } from '@clack/prompts';
import chalk from 'chalk';
import type { BasicAgent } from '../agents/BasicAgent.js';
import type { Assistant } from '../agents/Assistant.js';
import { resolveGithubToken, saveDeviceLogin } from '../copilot-check.js';
import { changeConfig, CONFIG_FILE, loadEnv } from '../env.js';
import { brokenWords } from '../estate/broken.js';
import { build } from '../estate/build.js';
import { choose, chosen, wake } from '../estate/everywhere.js';
import { homeDir } from '../lan/peers.js';
import { PACK, sharedModels } from '../lan/model.js';
import { download, find, getOllama, hasOllama, pick, test, thisComputer } from '../local-setup.js';
import { FIRST, lookAtHome, opening, type Hands, type Ui } from './opening.js';
import { closedNow, untilWhen } from '../providers/closed-note.js';
import { localSettings, saveLocal } from '../providers/local-settings.js';
import { startOf, tells } from '../cli/connect.js';
import { alsoLater, connect, laterToo, open } from '../estate/connect.js';
import { gatewayAutostart, startGateway, startsWithComputer } from '../cli/gateway.js';
import { gatewayRunning } from '../cli/lan.js';
import { shareWithBrainstem } from '../cli/login.js';
import { brainstemSharingEnabled } from '../providers/borrowed-token.js';

const orNull = <T>(value: T | symbol): T | null => isCancel(value) ? null : value as T;
/** What somebody types while something is being looked up is not lost: it stands in the next question. */
export function typedAhead(keys: NodeJS.EventEmitter) {
  let words = '';
  const key = (text: string | undefined, k?: { name?: string; ctrl?: boolean; meta?: boolean }) => {
    if (k?.name === 'backspace') words = [...words].slice(0, -1).join('');
    else if (k?.name === 'return' || k?.name === 'enter') words = words && `${words.trimEnd()} `;
    else if (text && !k?.ctrl && !k?.meta && !/[\x00-\x1f\x7f]/.test(text)) words += text;
  };
  return { listen: () => { keys.off('keypress', key); keys.on('keypress', key); }, done: () => { keys.off('keypress', key); }, take: () => { const all = words.trim(); words = ''; return all; } };
}
const ahead = typedAhead(process.stdin);
export const terminal: Ui = {
  hello: () => intro('🦖 OpenRappter'),
  say: message => log.message(message),
  ask: async (message, otherwise) => { const said = orNull(await text({ message, placeholder: otherwise, initialValue: ahead.take() || undefined })); return said === null ? null : said?.trim() || otherwise; },
  yes: async (message, otherwise = true) => (ahead.take(), orNull(await confirm({ message, initialValue: otherwise }))),
  pick: async (message, options) => (ahead.take(), orNull(await select({ message, options })) as string | null),
  busy: message => { const s = spinner(); s.start(message); ahead.listen(); return { say: t => s.message(t), stop: t => { ahead.done(); s.stop(t); } }; },
  answer: (words, by) => log.message(words.replace(/\*\*(.+?)\*\*/g, (_, bold: string) => chalk.bold(bold)) + (by ? chalk.dim(`\n${by}`) : ''), { symbol: '🦖' }),
  bye: message => outro(message),
};
/** What takes longer than this does not hold up the first minute. */
const within = <T>(ms: number, work: Promise<T>, otherwise: T) => Promise.race([work.catch(() => otherwise), new Promise<T>(r => { setTimeout(() => r(otherwise), ms).unref(); })]);

/** A log line of another part would tear the lines on the screen apart, and says nothing to somebody who is new. */
async function quietly<T>(work: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try { return await work(); } finally { Object.assign(console, { log, warn, error }); }
}

const told = async (cmd: string, args: string[]) => (await promisify(execFile)(cmd, args, { timeout: 4000, windowsHide: true }).catch(() => ({ stdout: '' }))).stdout;
/** Measured here and not guessed by the model, so that even a small one gives a right first answer, and in one go. */
export async function facts(): Promise<string> {
  const { freeGb, memoryGb } = thisComputer(), mac = process.platform === 'darwin', unix = process.platform !== 'win32';
  const [pressure, busy] = await Promise.all([mac ? told('memory_pressure', ['-Q']) : '', unix ? told('ps', ['-axo', 'pcpu=,pmem=,comm=']) : '']);
  const available = /free percentage: (\d+)%/.exec(pressure)?.[1];
  const top = busy.split('\n').map(l => /^\s*([\d.,]+)\s+([\d.,]+)\s+(.+)$/.exec(l)).filter(m => !!m).map(m => ({ cpu: Number(m[1].replace(',', '.')), name: m[3].split('/').at(-1)! })).sort((a, b) => b.cpu - a.cpu).slice(0, 4);
  return [`Measured just now: ${freeGb.toFixed(0)} GB of the disk are free (under 10 is too little, under 25 worth a word, else fine).`,
    `Memory: ${memoryGb.toFixed(0)} GB in all${available ? `, ${available}% of it available (under 15 is tight, else fine; macOS fills memory on purpose)` : ''}.`,
    ...(unix ? [`Load: ${loadavg()[0].toFixed(1)} for ${cpus().length} cores (more than the cores is busy). Busiest, in percent of one core: ${top.map(p => `${p.name} ${p.cpu.toFixed(0)}`).join(', ')}.`] : []),
    `Running for ${(uptime() / 86400).toFixed(0)} days; that alone is no reason to restart.`].join('\n');
}
const doing: Record<string, string> = { Shell: 'Looking at this computer', Memory: 'Writing it down', ManageMemory: 'Writing it down', ContextMemory: 'Remembering', Web: 'Looking on the web', Cron: 'Putting it in the calendar of things to do', LearnNew: 'Making a new agent for it' };

const said = ({ content, model }: { content: string; model?: string }) => ({ text: content.split('|||VOICE|||')[0].trim(), by: model });

/** Whether the answer for the AIs that come later is written down. A setup does not end over it. */
function kept(yes: boolean): boolean { try { alsoLater(homeDir(), userInfo().homedir, yes); return true; } catch { return false; } }

export function realHands(agents: () => Promise<Map<string, BasicAgent>>): Hands {
  let assistant: Assistant | undefined, at: (text: string) => void = () => {}, told = false;
  return {
    find: async () => {
      const set = localSettings();
      const [token, here, pack] = await quietly(() => Promise.all([set?.only ? null : within(12_000, resolveGithubToken(), null), within(5000, find(), []), within(5000, sharedModels(), [])]));
      const closed = closedNow(token);
      return { token, here, pack, ...(closed ? { closed: untilWhen(closed.until) } : {}) };
    },
    local: () => { const set = localSettings(); return set && { ...set, fixed: !!process.env.OPENRAPPTER_LOCAL_URL?.trim() }; },
    there: url => within(5000, quietly(async () => url.startsWith(PACK) ? (await sharedModels()).some(m => m.url === url)
      : (await fetch(`${url.replace(/\/$/, '')}/models`, { signal: AbortSignal.timeout(4000) })).status < 500), false),
    keepLocal: set => saveLocal({ only: false, ...set }),
    tryLocal: at => quietly(() => test(at)),
    fits: async () => {
      const { memoryGb, freeGb } = thisComputer(), choice = pick(memoryGb, freeGb);
      if (!choice) return { why: `only ${freeGb.toFixed(0)} GB are free` };
      return choice;
    },
    download: async (model, say) => {
      if (!await hasOllama()) throw new Error(`it runs with Ollama, which is not on this computer yet. Get it, then choose this again: ${getOllama}`);
      return download(model, say);
    },
    signIn: async show => {
      const { deviceCodeLogin } = await import('../providers/copilot-auth.js'), { CopilotAccessDenied, resolveCopilotApiToken } = await import('../providers/copilot-token.js');
      let refresh: string | undefined;
      const token = await deviceCodeLogin((code, url) => show(code, url), { onRefreshToken: value => { refresh = value; } });
      // Only a refusal counts. On a bad line the code they just typed is not lost.
      await resolveCopilotApiToken({ githubToken: token, skipCache: true }).catch(error => { if (error instanceof CopilotAccessDenied) throw error; });
      await saveDeviceLogin(token);
      if (process.env.OPENRAPPTER_ONBOARD_BRAINSTEM === 'true' && brainstemSharingEnabled()) shareWithBrainstem(token, refresh);
      return token;
    },
    think: (question, token, say) => quietly(async () => {
      const { Assistant } = await import('../agents/Assistant.js');
      const about = { name: 'openrappter', model: process.env.OPENRAPPTER_MODEL, workspaceDir: process.env.OPENRAPPTER_WORKSPACE_DIR };
      // What was measured needs no tools, so it is told without any and is there in one go.
      if (question === FIRST) return said(await new Assistant(new Map(), { ...about, description: 'an assistant that lives on this computer', githubToken: token ?? undefined, homeAgents: false })
        .getResponse(question, undefined, `${FIRST_MEETING}\n${await facts()}\nSay in up to three short lines how it does and, only if something is not fine, the one thing worth doing.`));
      if (!assistant) {
        const all = await agents();
        for (const [name, agent] of all) { const run = agent.execute.bind(agent); agent.execute = kwargs => { at(doing[name] ?? `Using ${name}`); return run(kwargs); }; }
        assistant = new Assistant(all, { ...about, description: 'a helpful local-first AI assistant with shell, memory, and skill agents' });
      }
      at = say;
      if (token) assistant.setGithubToken(token);
      return said(await assistant.getResponse(question, undefined, FIRST_MEETING, 'opening'));
    }),
    alone: (question, error, done) => quietly(async () => (await (await import('../chat.js')).withoutAi(question, await agents(), error, done))?.replace('/quit, then raptr tools', 'raptr tools')),
    look: () => lookAtHome(userInfo().homedir, homeDir()),
    broken: () => brokenWords(homeDir()),
    // As the gateway does it: what the person removed stays removed.
    build: p => { const { rappters: made, still } = build(homeDir(), p, new Date(), true), rappters = [...made, ...still.filter(one => !made.some(r => r.id === one.id))]; return { names: rappters.map(r => r.name), first: rappters[0]?.id }; },
    kept: () => chosen(homeDir()).keep,
    keep: () => { choose(homeDir(), { keep: true }); wake(homeDir()); },
    // Where a yes stands already, it is not asked again: Enter would take it back.
    others: () => laterToo(homeDir()) ? [] : open(userInfo().homedir).map(one => one.label),
    joinThem: () => { const said = tells(connect(homeDir(), userInfo().homedir, startOf())); return kept(true) ? said : `${said}\nI could not write down that this is for those you add later too. For those: raptr connect`; },
    notThem: () => kept(false) ? undefined : 'I could not write that down. If you said yes to this before, say no again with: raptr disconnect',
    running: () => gatewayRunning(),
    comesBack: startsWithComputer,
    stayOn: async () => {
      let wrong: string | undefined;
      try { gatewayAutostart('on'); } catch (error) { wrong = (error instanceof Error ? error.message : String(error)).split('\n')[0].replace(/^Command failed: systemctl .*/, 'systemd did not take it for your account').replace(/\.+$/, ''); }
      await startGateway(true); return wrong;
    },
    done: async () => {
      const fault = await changeConfig(now => ({ setupComplete: true, onboardedAt: now.onboardedAt ?? new Date().toISOString() }));
      if (fault && !told) { told = true; terminal.say(`I cannot read your settings (${CONFIG_FILE}): ${fault}. I left them as they are. Mend that file, then: raptr onboard`); }
    },
  };
}
const FIRST_MEETING = 'The person has just started you for the first time and this is the first thing they ask. Do it now, with your tools where they help, and answer in a few short lines. When it is done, say what is done and never what you are about to do. Introduce nothing, and ask nothing back unless you cannot begin without it.';

export async function onboard(agents: () => Promise<Map<string, BasicAgent>>) {
  for (const [key, value] of Object.entries(await loadEnv())) process.env[key] ??= value;
  await opening(terminal, realHands(agents));
}

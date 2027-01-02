import fs from 'fs/promises';
import { existsSync, statSync } from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';

export const HOME_DIR = process.env.OPENRAPPTER_HOME || path.join(os.homedir(), '.openrappter');
export const CONFIG_FILE = path.join(HOME_DIR, 'config.json');
export const ENV_FILE = path.join(HOME_DIR, '.env');

const appleTools = '/Library/Developer/CommandLineTools';
/** A new Mac has only stand-ins for git and python3: the first one that is started opens a window that wants to install Apple's
 *  developer tools, and `raptr` asks git where it is at once. Told where the tools will lie, they say no quietly, and work as soon as they are there. */
export function withoutAppleWindow(env: NodeJS.ProcessEnv = process.env, there = existsSync, platform: string = process.platform): void {
  if (platform === 'darwin' && !env.DEVELOPER_DIR && ![appleTools, '/var/db/xcode_select_link', '/Applications/Xcode.app'].some(path => there(path))) env.DEVELOPER_DIR = appleTools;
}
withoutAppleWindow();
/** For an app that is opened: it asks `xcode-select` itself whether the tools are there, which believes this name unseen. */
export function appEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv { const own = { ...env }; if (own.DEVELOPER_DIR === appleTools) delete own.DEVELOPER_DIR; return own; }

export async function ensureHomeDir(): Promise<void> {
  await fs.mkdir(HOME_DIR, { recursive: true });
}

export async function loadEnv(filePath: string = ENV_FILE): Promise<Record<string, string>> {
  try {
    return parseEnv(await fs.readFile(filePath, 'utf-8'));
  } catch {
    return {};
  }
}

export function parseEnv(data: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of data.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      env[key] = val;
    }
  }
  return env;
}

/** Who may write in the settings, and whose they are, is what the stand-in's command is judged by (needs/stand-in.ts). Saving
 *  something else must not make a file look private that was not: it keeps its mode, and one of another user stays theirs. */
export function asItStood(file: string): { mode: number; foreign: boolean } | undefined {
  const info = statSync(file, { throwIfNoEntry: false });
  return info && { mode: info.mode & 0o7777, foreign: !!process.getuid && info.uid !== process.getuid() };
}

/** Whole or not at all: whoever reads it meanwhile finds the old file or the new one, and never half of one. */
async function writeWhole(content: string, filePath: string, stood?: { mode: number; foreign: boolean }): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const file = await fs.realpath(filePath).catch(() => filePath), next = `${file}.${randomUUID()}.tmp`;
  // A folder that takes no new file, one file given to a container, or one held open by another program on Windows: such a
  // file cannot be replaced, only written.
  const refused = (error: NodeJS.ErrnoException) => ['EBUSY', 'EXDEV', 'EPERM', 'EACCES', 'EROFS'].includes(error.code ?? '');
  const inPlace = () => fs.writeFile(file, content, { mode: 0o600 });
  if (stood?.foreign) return inPlace();
  try { await fs.writeFile(next, content, { mode: 0o600 }); if (stood) await fs.chmod(next, stood.mode); }
  catch (error) {
    await fs.rm(next, { force: true }).catch(() => undefined);
    if (!refused(error as NodeJS.ErrnoException)) throw error;
    return inPlace();
  }
  try { await fs.rename(next, file); }
  catch (error) {
    if (refused(error as NodeJS.ErrnoException)) await inPlace(); // Broken off half way, the whole of it is still in the other file.
    await fs.rm(next, { force: true });
    if (!refused(error as NodeJS.ErrnoException)) throw error;
  }
}

/** The whole file anew. To set one thing in it, use `changeEnv`. */
export async function saveEnv(env: Record<string, string>, filePath: string = ENV_FILE): Promise<void> {
  await writeWhole(['# openrappter environment — managed by `raptr onboard`', '', ...Object.entries(env).map(([key, val]) => `${key}="${val}"`), ''].join('\n'), filePath);
}

let last: Promise<unknown> = Promise.resolve();
/** Set some lines, and take away those that are undefined. One change after the other, and every other line stays as it is. */
export function changeEnv(change: Record<string, string | undefined>, filePath: string = ENV_FILE): Promise<void> {
  const mine = last.then(async () => {
    // Only a file that is not there is empty. One that cannot be read holds a sign-in that would be lost.
    const before = await fs.readFile(filePath, 'utf-8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return '# openrappter environment\n'; throw error; });
    for (const [key, value] of Object.entries(change)) if (/[\r\n]/.test(key + (value ?? ''))) throw new Error(`${key.trim()} has to be one line`);
    const kept = before.split(/\r?\n/).filter(line => !Object.hasOwn(change, line.split('=')[0].trim()) || !line.includes('='));
    while (kept.length && !kept.at(-1)!.trim()) kept.pop();
    await writeWhole([...kept, ...Object.entries(change).flatMap(([key, value]) => value === undefined ? [] : [`${key}="${value}"`]), ''].join('\n'), filePath);
  });
  last = mine.catch(() => undefined);
  return mine;
}

export async function loadConfig(filePath: string = CONFIG_FILE): Promise<Record<string, unknown>> {
  try {
    const data = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return {};
  }
}

export async function saveConfig(config: Record<string, unknown>, filePath: string = CONFIG_FILE): Promise<void> {
  await writeWhole(JSON.stringify(config, null, 2), filePath, asItStood(filePath));
}

/** Change the settings, read once. Settings that cannot be read stay as they are, and the reason comes back. */
export async function changeConfig(change: (now: Record<string, unknown>) => Record<string, unknown>, filePath: string = CONFIG_FILE): Promise<string | undefined> {
  let text = '';
  try { text = await fs.readFile(filePath, 'utf-8'); }
  catch (error) { const { code } = error as NodeJS.ErrnoException; if (code !== 'ENOENT') return code ?? 'it cannot be opened'; }
  const { data, fault } = text.trim() ? readSettings(text) : { data: {}, fault: undefined }; // An empty file holds nothing to lose.
  if (fault) return fault;
  await saveConfig({ ...data, ...change(data) }, filePath);
}

/** Settings as they stand in the file, or why they are none. */
export function readSettings(text: string): { data: Record<string, unknown>; fault?: string } {
  if (!text.trim()) return { data: {}, fault: 'it is empty' };
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? { data } : { data: {}, fault: 'it holds no settings' };
  } catch { return { data: {}, fault: 'it is not valid JSON' }; } // Its own words would quote the file, and a key may stand in it.
}

/** Why the settings cannot be read, or undefined when they can, or when there are none yet. */
export async function configFault(filePath: string = CONFIG_FILE): Promise<string | undefined> {
  try { return readSettings(await fs.readFile(filePath, 'utf-8')).fault; }
  catch (error) { const { code } = error as NodeJS.ErrnoException; return code === 'ENOENT' ? undefined : code ?? 'it cannot be opened'; }
}

/** The model the person chose: from now on for whoever starts here outside that chat as well, such as a rappter in a job, and after a restart. */
export function keepModel(model: string, filePath: string = ENV_FILE): Promise<void> {
  process.env.OPENRAPPTER_MODEL = model;
  return changeEnv({ OPENRAPPTER_MODEL: model }, filePath);
}

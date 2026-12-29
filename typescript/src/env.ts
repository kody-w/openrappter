import fs from 'fs/promises';
import { readFileSync } from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';

export const HOME_DIR = process.env.OPENRAPPTER_HOME || path.join(os.homedir(), '.openrappter');
export const CONFIG_FILE = path.join(HOME_DIR, 'config.json');
export const ENV_FILE = path.join(HOME_DIR, '.env');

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

/**
 * The port from the file, for every command and not for the gateway alone: `gateway start` waited at the old one, and `doctor`
 * looked there. A port in the real environment goes first. OPENRAPPTER_PORT_FROM_FILE keeps, for programs started from here
 * too, that nobody set it there, so that it is not written into the service file, where a later change would not reach it.
 */
export function usePortFromFile(filePath: string = ENV_FILE, env: NodeJS.ProcessEnv = process.env): void {
  if (env.OPENRAPPTER_PORT) return;
  let port: string | undefined;
  try { port = parseEnv(readFileSync(filePath, 'utf-8')).OPENRAPPTER_PORT?.trim(); } catch { return; }
  if (port) env.OPENRAPPTER_PORT = env.OPENRAPPTER_PORT_FROM_FILE = port;
}

/** Whole or not at all: whoever reads it meanwhile finds the old file or the new one, and never half of one. */
async function writeEnv(content: string, filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const file = await fs.realpath(filePath).catch(() => filePath), next = `${file}.${randomUUID()}.tmp`;
  // A folder that takes no new file, one file given to a container, or one held open by another program on Windows: such a
  // file cannot be replaced, only written.
  const refused = (error: NodeJS.ErrnoException) => ['EBUSY', 'EXDEV', 'EPERM', 'EACCES', 'EROFS'].includes(error.code ?? '');
  const inPlace = () => fs.writeFile(file, content, { mode: 0o600 });
  try { await fs.writeFile(next, content, { mode: 0o600 }); }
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
  await writeEnv(['# openrappter environment — managed by `openrappter onboard`', '', ...Object.entries(env).map(([key, val]) => `${key}="${val}"`), ''].join('\n'), filePath);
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
    await writeEnv([...kept, ...Object.entries(change).flatMap(([key, value]) => value === undefined ? [] : [`${key}="${value}"`]), ''].join('\n'), filePath);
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
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(config, null, 2));
}

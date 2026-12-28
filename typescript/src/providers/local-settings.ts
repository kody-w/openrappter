/** Which local model is set. A small file of its own, read again for every question, so a change needs no restart. */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOME_DIR } from '../env.js';
import type { LocalModelOptions } from './local-model.js';

export interface LocalSettings extends LocalModelOptions {
  /** Members of the pack may ask it too. */
  share?: boolean;
}

const file = (home: string) => join(home, 'local-model.json');
export const localHome = () => process.env.OPENRAPPTER_HOME || HOME_DIR;

/** The environment first (OPENRAPPTER_LOCAL_URL, _MODEL, OPENRAPPTER_LOCAL=only), else what `openrappter local` saved. */
export function localSettings(home = localHome(), env: Record<string, string | undefined> = process.env): LocalSettings | undefined {
  const url = env.OPENRAPPTER_LOCAL_URL?.trim();
  if (url) return { url, model: env.OPENRAPPTER_LOCAL_MODEL?.trim() || undefined, only: env.OPENRAPPTER_LOCAL?.trim() === 'only' };
  let set;
  try { set = JSON.parse(readFileSync(file(home), 'utf8')); } catch { return undefined; }
  if (typeof set?.url !== 'string' || !set.url) return undefined;
  return { url: set.url, model: typeof set.model === 'string' ? set.model : undefined, only: set.only === true, share: set.share === true };
}

export function saveLocal(settings: LocalSettings | null, home = localHome()) {
  if (!settings) return rmSync(file(home), { force: true });
  const { url, model, only, share } = settings;
  mkdirSync(home, { recursive: true });
  writeFileSync(`${file(home)}.new`, `${JSON.stringify({ url, model, only: !!only, share: !!share }, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file(home)}.new`, file(home));
}

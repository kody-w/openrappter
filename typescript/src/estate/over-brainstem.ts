import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { parseEnv } from '../env.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import { isValidSoulId } from '../gateway/soul-store.js';
import { inWords, traitsOf } from '../gateway/traits.js';
import { brainAgents, brainKernel } from '../lan/holding-files.js';
import { homeDir, save } from '../lan/peers.js';
import { hash } from '../lan/repos.js';

/**
 * A rappter over the Brainstem. The Brainstem is the base and is never edited: it reads its agents folder anew for every message, so
 * a rappter is loaded by putting its files beside the Brainstem's own, and unloaded by taking exactly those out again. The same rule as
 * grail-layers: what is put over the Brainstem only adds, is checked at once, and when it fails the plain Brainstem is what is left.
 */
/** Its files come last in the folder, and the Brainstem keeps the first of two agents with one name: what was there wins. */
export const OVER = 'zz_rappter_';
const front = (id: string) => `${OVER}${id.replace(/\./g, '_')}__`;
/** No file of a rappter starts like this, so none can take its place. */
const soulName = (id: string) => `${front(id)}_soul_agent.py`;
const loadedSchema = z.object({ rappter: z.string(), name: z.string(), at: z.string(), folder: z.string(), /** Set once the Brainstem said that it took it. */ checked: z.boolean(),
  files: z.object({ name: z.string().startsWith(OVER).regex(/^[\w-]+\.py$/), sha256: z.string() }).array() });
export type Loaded = z.infer<typeof loadedSchema>;
const note = (home: string) => join(home, 'over-brainstem.json');
const isThere = (file: string) => !!lstatSync(file, { throwIfNoEntry: false }); // Also a link that leads nowhere.

export function loaded(home = homeDir()): Loaded | undefined {
  if (!existsSync(note(home))) return undefined;
  try { return loadedSchema.parse(JSON.parse(readFileSync(note(home), 'utf8'))); }
  catch { throw new Error(`The note of what is loaded cannot be read: ${note(home)}. raptr unload clears it all away.`); }
}

/** One at a time: two loads at once would each take the other's files for its own. A lock whose program is gone holds nobody up. */
function alone<T>(home: string, run: () => T): T {
  const lock = join(home, 'over-brainstem.lock');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  for (let again = false; ; again = true) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let pid = 0; try { pid = Number(readFileSync(lock, 'utf8')); } catch { /* It is just being let go. */ }
      let runs = false; if (pid > 0) try { process.kill(pid, 0); runs = true; } catch (gone) { runs = (gone as NodeJS.ErrnoException).code !== 'ESRCH'; }
      if (runs || again) throw new Error('Another load or unload is at work right now. Try again in a moment.');
      rmSync(lock, { force: true });
    }
  }
  const free = () => rmSync(lock, { force: true });
  let done: T; try { done = run(); } catch (error) { free(); throw error; }
  if (done instanceof Promise) return done.finally(free) as T;
  free(); return done;
}

/** Who it is, as an agent.py: the Brainstem asks every agent for a `system_context()` at each message, so its own soul.md stays as it is. */
const soulFile = (id: string, name: string, words: string) => `"""Written by OpenRappter: who is loaded over this Brainstem. "raptr unload" takes it out again."""
from agents.basic_agent import BasicAgent

NAME = ${JSON.stringify(name)}
SOUL = ${JSON.stringify(words)}


class LoadedRappter(BasicAgent):
    def __init__(self):
        self.name = "LoadedRappter"
        self.metadata = {
            "name": self.name,
            "description": "Says which rappter is loaded over this Brainstem.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        }
        super().__init__(self.name, self.metadata)

    def system_context(self):
        return SOUL

    def perform(self, **kwargs):
        return f"{NAME} (${id}) is loaded over this Brainstem. To take it out: raptr unload"
`;

export interface Left { file: string; why: string }
export interface Layer { name: string; files: Map<string, Buffer>; left: Left[] }

/** Throws when this rappter may not go over a Brainstem: only OpenRappter keeps such limits, and without them it could do what its owner said it may not. */
function permitted(home: string, soul: RappterSoulConfig) {
  if (!isValidSoulId(soul.id)) throw new Error(`${soul.id} is no name for a rappter.`);
  const traits = traitsOf(home, soul.id, soul.traits), { limits = {} } = traits, name = traits.name ?? soul.name;
  if (traits.shut) throw new Error(`${name} cannot be loaded over a Brainstem. ${traits.shut}`);
  const held = [limits.without?.length && `without ${limits.without.join(', ')}`, limits.ask?.length && `asks first for ${limits.ask.join(', ')}`,
    !soul.agentsDir && soul.agents?.length && `only ${soul.agents.join(', ')}`, !soul.agentsDir && soul.excludeAgents?.length && `without ${soul.excludeAgents.join(', ')}`].filter(Boolean);
  if (held.length) throw new Error(`${name} cannot be loaded over a Brainstem: it has limits (${held.join('; ')}) that a Brainstem does not keep. Ask it here instead: raptr estate ask ${soul.id} "…"`);
  return { traits, name };
}

/** What a rappter puts over the Brainstem, and what of it cannot go there. */
export function layer(home: string, soul: RappterSoulConfig): Layer {
  const { traits, name } = permitted(home, soul), files = new Map<string, Buffer>(), left: Left[] = [], dir = soul.agentsDir;
  const inside = dir && existsSync(dir) ? readdirSync(dir).filter(file => file.endsWith('.py') && file !== 'basic_agent.py').sort() : [], beside = new Set(inside.map(file => file.slice(0, -3)));
  for (const file of inside) {
    if (!file.endsWith('_agent.py')) continue; // Named by the agent that needs it.
    if (!/^[A-Za-z]\w*\.py$/.test(file)) { left.push({ file, why: 'its name has other signs than letters, digits and _' }); continue; }
    if (!lstatSync(join(dir!, file)).isFile()) { left.push({ file, why: 'it is a link' }); continue; }
    const bytes = readFileSync(join(dir!, file));
    // The Brainstem would look for a helper of that name on the internet and install it.
    const helper = [...bytes.toString().matchAll(/^[ \t]*(?:from[ \t]+(\S+)[ \t]+import|import[ \t]+([^#\n]+))/gm)].flatMap(([, from, names]) => from ? [from] : names.split(',').map(one => one.trim().split(/\s/)[0]))
      .map(one => one.replace(/^(?:\.+|agents\.)/, '').split('.')[0]).find(one => beside.has(one) && `${one}.py` !== file);
    if (helper) { left.push({ file, why: `it needs ${helper}.py beside it` }); continue; }
    files.set(`${front(soul.id)}${file}`, bytes);
  }
  if (soul.skillsDir && existsSync(soul.skillsDir) && readdirSync(soul.skillsDir).length) left.push({ file: 'its skills', why: 'a Brainstem runs agent files only' });
  if (!dir) left.push({ file: 'the built-in agents', why: 'they are part of OpenRappter' });
  if (traits.handoffs?.length) left.push({ file: 'its handoffs', why: 'the other rappters are not there' });
  if (traits.voice || traits.senses?.length) left.push({ file: 'its voice mode and senses', why: 'the Brainstem has its own' });
  const words = [`You are ${name}. ${soul.description}`, soul.systemPrompt, inWords({ ...traits, handoffs: [] })].filter(Boolean).join('\n\n');
  files.set(soulName(soul.id), Buffer.from(soulFile(soul.id, name, words)));
  return { name, files, left };
}

function place(home: string): { folder: string; url: string } {
  const folder = brainAgents(home);
  if (!folder) throw new Error('There is no Brainstem on this computer yet. raptr keeper init sets one up.');
  const env = join(brainKernel(home), '.env'), port = existsSync(env) ? parseEnv(readFileSync(env, 'utf8')).PORT : undefined;
  return { folder, url: `http://127.0.0.1:${/^\d{1,5}$/.test(port ?? '') ? port : 7071}` };
}

const agentsSchema = z.object({ files: z.object({ filename: z.string(), agents: z.string().array() }).array() });
const healthSchema = z.object({ quarantined: z.object({ file: z.string(), reason: z.string().nullish() }).array().default([]) });
async function get(url: string) {
  const answer = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) }); // It may be fetching a package that an agent needs.
  if (!answer.ok) throw new Error(`it answered ${answer.status}`);
  return answer.json();
}
async function look(url: string) {
  const { quarantined } = healthSchema.parse(await get(`${url}/health`)), { files } = agentsSchema.parse(await get(`${url}/agents`)), refused = new Map(quarantined.map(q => [q.file, q.reason ?? 'refused']));
  /** Why it does not work there, or nothing when it does. */
  const wrong = (name: string) => refused.get(name) ?? (files.find(f => f.filename === name)?.agents.length ? undefined : 'it did not load');
  return { files, wrong };
}

/** Moves a file out of the way and never loses it, also to another disk. */
function aside(home: string, file: string, name: string, at: Date): string {
  const to = join(home, 'aside', `over-brainstem-${at.toISOString().replace(/\D/g, '')}`, name);
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  try { renameSync(file, to); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    cpSync(file, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false }); rmSync(file, { recursive: true });
  }
  return to;
}
/** Takes exactly these out. One that is not as it was written, or a link in its place, is moved aside. -> where those went. */
function takeOut(home: string, was: Pick<Loaded, 'folder' | 'files'>, at: Date): string[] {
  const kept: string[] = [];
  for (const { name, sha256 } of was.files) {
    const file = join(was.folder, name), it = lstatSync(file, { throwIfNoEntry: false });
    if (!it) continue;
    if (it.isFile() && hash(readFileSync(file)) === sha256) rmSync(file); else kept.push(aside(home, file, name, at));
  }
  return kept;
}

/** The plain Brainstem again, also while it is not running, and also when the note of what was loaded is gone or spoiled. */
export function unload(home = homeDir(), at = new Date()): { was?: string; kept: string[] } {
  return alone(home, () => {
    let was: Loaded | undefined, spoiled = false;
    try { was = loaded(home); } catch { spoiled = true; }
    const kept = was ? takeOut(home, was, at) : [], folder = brainAgents(home);
    // Whatever else is there by our name was left by a load that did not end.
    if (folder) for (const name of readdirSync(folder)) if (name.startsWith(OVER)) kept.push(aside(home, join(folder, name), name, at));
    rmSync(note(home), { force: true });
    return { was: was?.name ?? (spoiled || kept.length ? 'What was loaded' : undefined), kept };
  });
}

export interface Took { name: string; took: string[]; /** What of it did not go there, and why. */ left: Left[]; before?: string; kept: string[] }

/** Load it in the place of the one before. The Brainstem is asked whether it took it; if not, everything is as it was. */
export async function load(soul: RappterSoulConfig, home = homeDir(), at = new Date()): Promise<Took> {
  recheck(home); // The one that is loaded may have got limits in some other way than through here.
  return alone(home, async () => {
    const { folder, url } = place(home), { name, files, left } = layer(home, soul), before = loaded(home);
    try { await get(`${url}/health`); } catch (error) { throw new Error(`Nothing was loaded: your Brainstem does not answer at ${url} (${(error as Error).message}). While the gateway runs, it starts it again within a minute.`); }
    const mine = [...files].map(([file, bytes]) => ({ name: file, sha256: hash(bytes), bytes })), ours = new Set(before?.folder === folder ? before.files.map(f => f.name) : []);
    const foreign = mine.find(file => isThere(join(folder, file.name)) && !ours.has(file.name));
    if (foreign) throw new Error(`Nothing was loaded: ${join(folder, foreign.name)} is there already, and OpenRappter has no note of it. raptr unload moves it aside.`);
    const old = (before?.files ?? []).flatMap(({ name: file }) => { const path = join(before!.folder, file); return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? [{ path, bytes: readFileSync(path) }] : []; });
    const says = (list: Loaded['files'], checked: boolean) => save(note(home), `${JSON.stringify({ rappter: soul.id, name, at: at.toISOString(), folder, checked, files: list.map(({ name: file, sha256 }) => ({ name: file, sha256 })) } satisfies Loaded, null, 1)}\n`);
    try {
      const kept = before ? takeOut(home, before, at) : [], base = await look(url);
      // Written down before it is done: after a power cut in between, unload still knows every file.
      says(mine, false);
      for (const file of mine) save(join(folder, file.name), file.bytes);
      const now = await look(url), who = soulName(soul.id);
      if (!now.files.some(f => f.filename === who)) throw new Error(`the Brainstem at ${url} reads its agents from another folder than ${folder}`);
      if (now.wrong(who)) throw new Error(`the Brainstem did not take who it is: ${now.wrong(who)}`);
      const lost = base.files.map(f => f.filename).filter(file => !base.wrong(file) && now.wrong(file));
      if (lost.length) throw new Error(`the Brainstem's own ${lost.join(', ')} stopped working beside it`);
      // What it did not take has no business in its folder: it would try it again at every message.
      const refused = mine.filter(file => now.wrong(file.name));
      takeOut(home, { folder, files: refused }, at);
      permitted(home, soul); // Its owner may have set a limit meanwhile.
      says(mine.filter(file => !refused.includes(file)), true);
      return { name, took: now.files.filter(f => f.filename !== who && files.has(f.filename) && !now.wrong(f.filename)).flatMap(f => f.agents),
        left: [...refused.map(file => ({ file: file.name.slice(front(soul.id).length), why: now.wrong(file.name)! })), ...left], before: before && before.rappter !== soul.id ? before.name : undefined, kept };
    } catch (error) {
      const stuck: string[] = [], safely = (file: string, run: () => unknown) => { try { run(); } catch { stuck.push(file); } };
      for (const file of mine) if (!ours.has(file.name) || !old.some(o => o.path === join(folder, file.name))) safely(join(folder, file.name), () => takeOut(home, { folder, files: [file] }, at));
      for (const { path, bytes } of old) safely(path, () => { if (!existsSync(path) || !readFileSync(path).equals(bytes)) save(path, bytes); });
      if (stuck.length) throw new Error(`Nothing was loaded: ${(error as Error).message}. These could not be put right: ${stuck.join(', ')}. raptr unload tries again.`);
      safely(note(home), () => before ? save(note(home), `${JSON.stringify(before, null, 1)}\n`) : rmSync(note(home), { force: true }));
      throw new Error(`Nothing was loaded: ${(error as Error).message}. ${before ? `${before.name} is there again.` : 'Your Brainstem is as it was.'}`);
    }
  });
}

/**
 * Whether what is loaded may still be there. Called whenever a rappter's traits or a card change, and before it is shown: one that got a
 * limit only OpenRappter keeps comes out at once, and so does one whose check was cut short. -> what to tell its owner, or nothing.
 */
export function recheck(home = homeDir()): string | undefined {
  let was: Loaded | undefined;
  try { was = loaded(home); } catch { return undefined; } // load and unload say so.
  if (!was) return undefined;
  const out = (why: string) => { unload(home); return `${was!.name} was taken out of your Brainstem: ${why}`; };
  if (!was.checked) return out('loading it was cut short.');
  let soul: RappterSoulConfig = { id: was.rappter, name: was.name, description: '', agentsDir: was.folder }, known = false; // Its file can be gone; what its owner set for it still holds.
  try { soul = JSON.parse(readFileSync(join(home, 'souls', `${was.rappter}.json`), 'utf8')) as RappterSoulConfig; known = true; } catch { /* as above */ }
  try { permitted(home, soul); } catch (error) { return out((error as Error).message); }
  if (!known) return undefined;
  const now = layer(home, soul).files.get(soulName(soul.id)), then = was.files.find(f => f.name === soulName(soul.id));
  return now && then && hash(now) !== then.sha256 ? `${was.name} is loaded over your Brainstem as it was before. To load it as it is now: raptr load ${was.rappter}` : undefined;
}

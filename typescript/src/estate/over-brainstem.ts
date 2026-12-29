import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { parseEnv } from '../env.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import { isValidSoulId } from '../gateway/soul-store.js';
import { inWords, traitsOf } from '../gateway/traits.js';
import { brainAgents } from '../lan/holding-files.js';
import { homeDir, save } from '../lan/peers.js';
import { hash } from '../lan/repos.js';

/**
 * A rappter over the Brainstem. The Brainstem is the base and is never edited: it reads its agents folder anew for every message, so
 * a rappter is loaded by putting its files beside the Brainstem's own, and unloaded by taking exactly those out again. The same rule as
 * grail-layers: what is put over the Brainstem only adds, is checked at once, and when it fails the plain Brainstem is what is left.
 */
/** Its files come last in the folder, and the Brainstem keeps the first of two agents with one name: what was there always wins. */
export const OVER = 'zz_rappter_';
const front = (id: string) => `${OVER}${id.replace(/\./g, '_')}__`;
const loadedSchema = z.object({ rappter: z.string(), name: z.string(), at: z.string(), folder: z.string(), files: z.object({ name: z.string().startsWith(OVER).regex(/^[\w-]+\.py$/), sha256: z.string() }).array() });
export type Loaded = z.infer<typeof loadedSchema>;
const note = (home: string) => join(home, 'over-brainstem.json');

export function loaded(home = homeDir()): Loaded | undefined {
  if (!existsSync(note(home))) return undefined;
  try { return loadedSchema.parse(JSON.parse(readFileSync(note(home), 'utf8'))); }
  catch { throw new Error(`The note of what is loaded cannot be read: ${note(home)}. What OpenRappter put in the Brainstem's agents folder starts with ${OVER}.`); }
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

/** What a rappter puts over the Brainstem, by file name. */
export function layer(home: string, soul: RappterSoulConfig): Map<string, string> {
  if (!isValidSoulId(soul.id)) throw new Error(`${soul.id} is no name for a rappter.`);
  const traits = traitsOf(home, soul.id, soul.traits), { limits = {} } = traits, name = traits.name ?? soul.name;
  if (traits.shut) throw new Error(`${name} was not loaded. ${traits.shut}`);
  // Only OpenRappter keeps these. Loaded without them, it could do what its owner said it may not.
  const held = [limits.without?.length && `without ${limits.without.join(', ')}`, limits.ask?.length && `asks first for ${limits.ask.join(', ')}`].filter(Boolean);
  if (held.length) throw new Error(`${name} was not loaded: it has limits (${held.join('; ')}) that a Brainstem does not keep. Ask it here instead: raptr estate ask ${soul.id} "…"`);
  const files = new Map<string, string>(), dir = soul.agentsDir;
  if (dir && existsSync(dir)) for (const file of readdirSync(dir).sort()) {
    if (/^[A-Za-z]\w*_agent\.py$/.test(file) && file !== 'basic_agent.py' && lstatSync(join(dir, file)).isFile()) files.set(`${front(soul.id)}${file}`, readFileSync(join(dir, file), 'utf8'));
  }
  const words = [`You are ${name}. ${soul.description}`, soul.systemPrompt, inWords({ ...traits, handoffs: [] })].filter(Boolean).join('\n\n');
  return files.set(`${front(soul.id)}soul_agent.py`, soulFile(soul.id, name, words));
}

function place(home: string): { folder: string; url: string } {
  const folder = brainAgents(home);
  if (!folder) throw new Error('There is no Brainstem on this computer yet. raptr keeper init sets one up.');
  const env = join(dirname(folder), '.env'), port = existsSync(env) ? parseEnv(readFileSync(env, 'utf8')).PORT : undefined;
  return { folder, url: `http://127.0.0.1:${/^\d{1,5}$/.test(port ?? '') ? port : 7071}` };
}

const agentsSchema = z.object({ files: z.object({ filename: z.string(), agents: z.string().array() }).array() });
const healthSchema = z.object({ quarantined: z.object({ file: z.string(), reason: z.string().nullish() }).array().default([]) });
async function look(url: string) {
  const get = async (path: string) => {
    const answer = await fetch(url + path, { redirect: 'error', signal: AbortSignal.timeout(120_000) }); // It may be fetching a package that an agent needs.
    if (!answer.ok) throw new Error(`it answered ${answer.status}`);
    return answer.json();
  };
  const { quarantined } = healthSchema.parse(await get('/health')), { files } = agentsSchema.parse(await get('/agents'));
  return { refused: new Map(quarantined.map(q => [q.file, q.reason ?? 'refused'])), files: new Map(files.map(f => [f.filename, f.agents])) };
}

const aside = (home: string, at: Date) => join(home, 'aside', `over-brainstem-${at.toISOString().replace(/\D/g, '')}`);
/** Takes exactly these files out. One that somebody changed since is moved aside, never lost. -> where those went. */
function takeOut(home: string, was: Pick<Loaded, 'folder' | 'files'>, at: Date): string[] {
  const kept: string[] = [];
  for (const { name, sha256 } of was.files) {
    const file = join(was.folder, name);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if (hash(readFileSync(file)) === sha256) { rmSync(file); continue; }
    const to = join(aside(home, at), name);
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 }); renameSync(file, to); kept.push(to);
  }
  return kept;
}

/** The plain Brainstem again, also while it is not running. */
export function unload(home = homeDir(), at = new Date()): { was?: Loaded; kept: string[] } {
  const was = loaded(home);
  if (!was) return { kept: [] };
  const kept = takeOut(home, was, at);
  rmSync(note(home), { force: true });
  return { was, kept };
}

export interface Took { name: string; took: string[]; /** Files of it that the Brainstem did not take, and why. */ left: { file: string; why: string }[]; before?: string; kept: string[] }

/** Load it in the place of the one before. The Brainstem is asked whether it took it; if not, everything is as it was. */
export async function load(soul: RappterSoulConfig, home = homeDir(), at = new Date()): Promise<Took> {
  const { folder, url } = place(home), files = layer(home, soul), before = loaded(home);
  let base: Awaited<ReturnType<typeof look>>;
  try { base = await look(url); } catch (error) { throw new Error(`Nothing was loaded: your Brainstem does not answer at ${url} (${(error as Error).message}). While the gateway runs, it starts it again within a minute.`); }
  const mine = [...files].map(([name, text]) => ({ name, sha256: hash(Buffer.from(text)), text }));
  const foreign = mine.find(({ name }) => existsSync(join(folder, name)) && !before?.files.some(f => f.name === name));
  if (foreign) throw new Error(`Nothing was loaded: ${join(folder, foreign.name)} is there already, and OpenRappter did not put it there.`);
  const old = (before?.folder === folder ? before.files : []).flatMap(({ name }) => existsSync(join(folder, name)) ? [{ name, text: readFileSync(join(folder, name), 'utf8') }] : []);
  // Written down before it is done: after a power cut in between, unload still knows every file.
  const says = (list: Loaded['files']): string => `${JSON.stringify({ rappter: soul.id, name: soul.name, at: at.toISOString(), folder, files: list.map(({ name, sha256 }) => ({ name, sha256 })) } satisfies Loaded, null, 1)}\n`;
  const kept = before ? takeOut(home, before, at) : [];
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    save(note(home), says(mine));
    for (const { name, text } of mine) save(join(folder, name), text);
    const now = await look(url), soulName = `${front(soul.id)}soul_agent.py`;
    if (!now.files.has(soulName)) throw new Error(`the Brainstem at ${url} reads its agents from another folder than ${folder}`);
    if (now.refused.has(soulName) || !now.files.get(soulName)!.length) throw new Error(`the Brainstem did not take who it is: ${now.refused.get(soulName) ?? 'the file did not load'}`);
    const lost = [...base.files].filter(([name, agents]) => !name.startsWith(OVER) && agents.length && !base.refused.has(name) && (now.refused.has(name) || !now.files.get(name)?.length)).map(([name]) => name);
    if (lost.length) throw new Error(`the Brainstem's own ${lost.join(', ')} stopped working beside it`);
    // What it did not take has no business in its folder: it would try it again at every message.
    const refused = mine.filter(({ name }) => now.refused.has(name) || !now.files.get(name)?.length);
    takeOut(home, { folder, files: refused }, at); save(note(home), says(mine.filter(file => !refused.includes(file))));
    const left: Took['left'] = refused.map(({ name }) => ({ file: name.slice(front(soul.id).length), why: now.refused.get(name) ?? 'it did not load' }));
    if (soul.skillsDir && existsSync(soul.skillsDir) && readdirSync(soul.skillsDir).length) left.push({ file: 'its skills', why: 'a Brainstem runs agent files only' });
    return { name: soul.name, took: mine.flatMap(({ name }) => name === soulName || now.refused.has(name) ? [] : now.files.get(name) ?? []), left, before: before && before.rappter !== soul.id ? before.name : undefined, kept };
  } catch (error) {
    takeOut(home, { folder, files: mine }, at);
    for (const { name, text } of old) save(join(folder, name), text);
    if (before) save(note(home), `${JSON.stringify(before, null, 1)}\n`); else rmSync(note(home), { force: true });
    throw new Error(`Nothing was loaded: ${(error as Error).message}. ${before ? `${before.name} is there again.` : 'Your Brainstem is as it was.'}`);
  }
}

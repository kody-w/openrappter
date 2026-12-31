import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import { brainKernel } from '../lan/holding-files.js';
import { save } from '../lan/peers.js';
import { hash } from '../lan/repos.js';
import { beBorn, identity, story, tell, type Frame } from '../story/index.js';

/**
 * The home of one AI: `rappters/<id>`. Its code is in `agents/`, and what it remembers is in its room beside the grail's own memory, in
 * the Brainstem's `rooms/<guid>/data/`: together they are its memory, and nobody else's. Its history is a chain of frames (`story/`): each entry holds the
 * whole of it at that moment, as fingerprints, and `kept/` holds the bytes to every one. So nothing it was is ever lost, and going back
 * is one more entry, never an edit. OpenRappter only loads it, unloads it and writes this down. After
 * https://kody-w.github.io/frame-chains/paper.html and https://kody-w.github.io/living-holograms/paper.html.
 */
export const homeOf = (home: string, id: string) => join(home, 'rappters', id);
/** Its guid, for good: who names it in a call to the Brainstem gets this AI and its memory. */
export function guidOf(ai: string): string {
  mkdirSync(ai, { recursive: true, mode: 0o700 });
  try { writeFileSync(join(ai, 'guid'), `${randomUUID()}\n`, { flag: 'wx', mode: 0o600 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const guid = readFileSync(join(ai, 'guid'), 'utf8').trim().toLowerCase();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(guid)) throw new Error(`rappters/${basename(ai)}/guid holds no guid. It is left as it is. Delete that file, and ${basename(ai)} gets a new one.`);
  return guid;
}
/** The room of this guid: all that its agents keep is in there. */
export const memoryOf = (home: string, id: string) => join(brainKernel(home), '.brainstem_data', 'rooms', guidOf(homeOf(home, id)), 'data');
/** Tells its file in the Brainstem where it lives. It stands beside the memory and not in the file, which is made to be handed on. */
export function tellsHome(home: string, soul: RappterSoulConfig, agents: string): void {
  const own = homeOf(home, soul.id), file = join(brainKernel(home), '.brainstem_data', 'rooms', guidOf(own), 'home.json'), now = JSON.stringify({ home: own, agents });
  if (!existsSync(file) || readFileSync(file, 'utf8') !== now) put(file, Buffer.from(now));
}
/** What there is of it now. Data by its path in its room. */
export type Self = { soul: string; code: Record<string, string>; data: Record<string, string> };
const most = 20 * 1024 * 1024;
const put = (file: string, bytes: Buffer) => { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); save(file, bytes); };
const sorted = (one: Record<string, string>) => Object.fromEntries(Object.entries(one).sort(([a], [b]) => a < b ? -1 : 1));

const keptAt = (ai: string, sha256: string) => join(ai, 'kept', `${sha256}.gz`);
const large = (ai: string, sha256: string) => existsSync(join(ai, 'kept', `${sha256}.large`));
/** Keeps these bytes for good. One that is very large is only named. */
export function keep(ai: string, bytes: Buffer): string {
  const sha256 = hash(bytes);
  if (bytes.length > most) { if (!large(ai, sha256)) put(join(ai, 'kept', `${sha256}.large`), Buffer.alloc(0)); } else if (!existsSync(keptAt(ai, sha256))) put(keptAt(ai, sha256), gzipSync(bytes));
  return sha256;
}
function kept(ai: string, sha256: string): Buffer {
  let bytes: Buffer | undefined;
  try { bytes = gunzipSync(readFileSync(keptAt(ai, sha256)), { maxOutputLength: most }); } catch { /* told below */ }
  if (!bytes || hash(bytes) !== sha256) throw new Error(`The bytes of ${sha256.slice(0, 12)} are not there any more. Nothing was changed.`);
  return bytes;
}

function dataIn(dir: string, at = ''): string[] {
  if (!existsSync(join(dir, at))) return [];
  return readdirSync(join(dir, at), { withFileTypes: true }).filter(one => !/^(\.|__pycache__$|node_modules$)/.test(one.name)).flatMap(one => one.isDirectory() ? dataIn(dir, `${at}${one.name}/`)
    : one.isFile() && !/\.(tmp|lock)$/.test(one.name) ? [`${at}${one.name}`] : []);
}
function selfNow(ai: string, dir: string | undefined, memory: string, words: string): Self {
  const code = dir && existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.py') && lstatSync(join(dir, name)).isFile()) : [];
  return { soul: keep(ai, Buffer.from(words)), code: sorted(Object.fromEntries(code.map(name => [name, keep(ai, readFileSync(join(dir!, name)))]))),
    data: sorted(Object.fromEntries(dataIn(memory).map(path => [path, keep(ai, readFileSync(join(memory, path)))]))) };
}
function between(was: Self | undefined, is: Self): string[] {
  if (!was) return ['born'];
  const plain = (one: string) => one.replace(/^memory\/[0-9a-f-]{36}\//, ''); // In its own room every memory is its own.
  const told = (kind: 'code' | 'data', first: string, again: string, gone: string) => [...Object.keys(is[kind]).filter(name => was[kind][name] !== is[kind][name]).map(name => `${Object.hasOwn(was[kind], name) ? again : first} ${plain(name)}`),
    ...Object.keys(was[kind]).filter(name => !Object.hasOwn(is[kind], name)).map(name => `${gone} ${plain(name)}`)];
  return [...(was.soul !== is.soul ? ['its soul changed'] : []), ...told('code', 'learned', 'learned more in', 'let go of'), ...told('data', 'remembered in', 'remembered in', 'forgot')];
}

/**
 * Writes down what became of it since the last look, and `event` when there is one. First each single thing that it remembered while it was
 * loaded (its soul file left those in `pending/`), so nothing in between is missed. -> why there is no history, or nothing.
 */
export function look(home: string, soul: RappterSoulConfig, words: string, event?: string, now = new Date()): string | undefined {
  const ai = homeOf(home, soul.id);
  if (!identity(ai)) {
    const owner = /^rappid:@([^/]+)\//.exec(identity(home)?.rappid ?? '')?.[1];
    if (!owner) return 'Its history begins when OpenRappter is signed in to GitHub and its gateway has run: every entry names whose AI it is.';
    const born = (id: string) => [homeOf(home, id), owner, now, id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-$/, '') || 'rappter'] as const;
    // In a room it is the same one as at home, and its guid there says which instance.
    beBorn(...born(soul.id), soul.of ? { rappid: beBorn(...born(soul.of)).rappid, instance: guidOf(ai) } : undefined);
  }
  const pending = join(ai, 'pending'), names = existsSync(pending) ? readdirSync(pending).filter(one => one.endsWith('.json')).sort() : []; // Before the look at the files, which then has all of it.
  const frames = story(ai), is = selfNow(ai, soul.agentsDir, memoryOf(home, soul.id), words), entries: { happened: string[]; is: Self; utc: string }[] = [], done: string[] = [];
  let was = frames.at(-1)?.payload.is as unknown as Self | undefined;
  const add = (next: Self, utc: string, also: string[] = []) => { const happened = [...between(was, next), ...also]; if (happened.length) entries.push({ happened, is: next, utc }); was = next; };
  for (const name of names) {
    done.push(join(pending, name));
    let one: { utc?: unknown; path?: unknown; sha256?: unknown } = {};
    try { one = JSON.parse(readFileSync(join(pending, name), 'utf8')) as typeof one; } catch { /* cut short; what it wrote is seen below */ }
    if (typeof one.path !== 'string' || typeof one.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(one.sha256) || typeof one.utc !== 'string' || !/^\d{4}(-\d\d){2}T\d\d(:\d\d){2}\.\d{3}Z$/.test(one.utc)) continue;
    const from = was ?? { ...is, data: {} };
    add({ ...from, data: sorted({ ...from.data, [one.path]: one.sha256 }) }, one.utc);
  }
  add(is, now.toISOString(), event ? [event] : []);
  if (tell(ai, frames, entries.map(({ happened, is: self, utc }) => ({ payload: { happened, is: self }, utc }))).length < entries.length) throw new Error('Somebody else wrote its history just now. The next look goes on from there.');
  for (const file of done) rmSync(file, { force: true });
  return undefined;
}

export const history = (home: string, id: string): Frame[] => story(homeOf(home, id));

/** As it was at that entry: its code and its data. The way there becomes the newest entry, and all that came after stays in its history. -> files too large to be kept, which are left as they are. */
export function backTo(home: string, soul: RappterSoulConfig, words: string, seq: number, now = new Date()): string[] {
  const ai = homeOf(home, soul.id), dir = soul.agentsDir, memory = memoryOf(home, soul.id);
  if (!dir || dirname(dir) !== ai) throw new Error('Its agents are not in its own home, so they are not changed.');
  const none = look(home, soul, words, undefined, now);
  if (none) throw new Error(none);
  const then = history(home, soul.id)[seq]?.payload.is as unknown as Self | undefined, is = selfNow(ai, dir, memory, words);
  if (!then) throw new Error(`Its history has no entry ${seq}.`);
  const left: string[] = [];
  const steps = (['code', 'data'] as const).flatMap(kind => {
    const at = kind === 'code' ? dir : memory, movable = (name: string) => { const some = [then[kind][name], is[kind][name]].some(one => one && large(ai, one)); if (some) left.push(name); return !some; };
    const changed = Object.entries(then[kind]).filter(([name, sha256]) => is[kind][name] !== sha256 && movable(name)), gone = Object.keys(is[kind]).filter(name => !Object.hasOwn(then[kind], name) && movable(name));
    for (const name of [...changed.map(([one]) => one), ...gone]) if (name.split('/').some(part => !part || part === '..' || basename(part) !== part)) throw new Error('Its history names a file outside its home. Nothing was changed.');
    for (const name of [...changed.map(([one]) => one), ...gone]) if (Object.hasOwn(is[kind], name)) kept(ai, is[kind][name]); // What is there now has to be kept before it goes.
    return [...changed.map(([name, sha256]) => ({ file: join(at, name), bytes: kept(ai, sha256) as Buffer | undefined })), ...gone.map(name => ({ file: join(at, name), bytes: undefined }))];
  });
  for (const { file, bytes } of steps) if (bytes) put(file, bytes); else rmSync(file, { force: true });
  look(home, soul, words, `went back to entry ${seq}`, now);
  return left;
}

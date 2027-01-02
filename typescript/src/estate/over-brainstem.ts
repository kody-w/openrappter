import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { parseEnv } from '../env.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import { isValidSoulId } from '../gateway/soul-store.js';
import { inWords, traitsOf } from '../gateway/traits.js';
import { brainAgents, brainKernel } from '../lan/holding-files.js';
import { homeDir, save } from '../lan/peers.js';
import { hash } from '../lan/repos.js';
import { backTo, guidOf, homeOf, look as write, tellsHome } from './homes.js';
import { NOBODY, RAPTR, raptrFile, SELF } from './raptr-file.js';

/**
 * Raptrs over the Brainstem. The Brainstem is the base and is never edited: it reads its agents folder anew for every message, so an AI is
 * loaded by putting its one file (raptr-file.ts) beside the Brainstem's own, and unloaded by taking it out. Several can be there at once,
 * and each call names one by its guid. The same rule as grail-layers: what is put over the Brainstem only adds, is checked at once, and
 * when it fails the plain Brainstem is what is left. The file is made from the AI's home (homes.ts), so taking it out loses nothing.
 */
const fileOf = (id: string) => `${RAPTR}${id.replace(/\W/g, '_')}_agent.py`; // Last in the folder: by then the Brainstem has fetched the packages that its own agents need.
const loadedSchema = z.object({ folder: z.string(), raptrs: z.record(z.string(), z.object({ name: z.string(), guid: z.string(), at: z.string(), sha256: z.string(), /** Set once the Brainstem said that it took it. */ checked: z.boolean() })) });
export type Loaded = z.infer<typeof loadedSchema>;
const note = (home: string) => join(home, 'over-brainstem.json');
const says = (home: string, what: Loaded) => save(note(home), `${JSON.stringify(what, null, 1)}\n`);
const isThere = (file: string) => !!lstatSync(file, { throwIfNoEntry: false }); // Also a link that leads nowhere.
const bytesOf = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file) : undefined;

export function loaded(home = homeDir()): Loaded | undefined {
  if (!existsSync(note(home))) return undefined;
  try { return loadedSchema.parse(JSON.parse(readFileSync(note(home), 'utf8'))); }
  catch { throw new Error(`The note of what is loaded cannot be read: ${note(home)}. raptr unload clears it all away.`); }
}

const BUSY = 'Another load or unload is at work right now. Try again in a moment.';
function held(lock: string): boolean {
  let pid = 0, age = 0; try { pid = Number(readFileSync(lock, 'utf8')); age = Date.now() - statSync(lock).mtimeMs; } catch { /* It is just being let go. */ }
  let runs = !pid && age < 5000; // Just made, and its number is not in it yet.
  if (pid > 0) try { process.kill(pid, 0); runs = true; } catch (gone) { runs = (gone as NodeJS.ErrnoException).code !== 'ESRCH'; }
  return runs && age < 20 * 60_000;
}
/** One at a time. A lock whose program is gone, or that is older than any load, holds nobody up. */
export function alone<T>(home: string, run: () => T, what = 'over-brainstem', busy = BUSY): T {
  const lock = join(home, `${what}.lock`);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  for (let again = false; ; again = true) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (held(lock) || again) throw new Error(busy);
      // One clears it away at a time and looks once more, or the second would take the new lock of the first.
      const clearing = `${lock}.clearing`;
      try { writeFileSync(clearing, String(process.pid), { flag: 'wx', mode: 0o600 }); } catch { if (!held(clearing)) rmSync(clearing, { force: true }); throw new Error(busy); }
      try { if (held(lock)) throw new Error(busy); rmSync(lock, { force: true }); } finally { rmSync(clearing, { force: true }); }
    }
  }
  const free = () => rmSync(lock, { force: true });
  let done: T; try { done = run(); } catch (error) { free(); throw error; }
  if (done instanceof Promise) return done.finally(free) as T;
  free(); return done;
}

export interface Left { file: string; why: string }

/** Throws when this rappter may not go over a Brainstem: only OpenRappter keeps such limits, and without them it could do what its owner said it may not. */
export function permitted(home: string, soul: RappterSoulConfig) {
  if (!isValidSoulId(soul.id)) throw new Error(`${soul.id} is no name for a rappter.`);
  const traits = traitsOf(home, soul.id, soul.traits), { limits = {} } = traits, name = traits.name ?? soul.name;
  if (traits.shut) throw new Error(`${name} cannot be loaded over a Brainstem. ${traits.shut}`);
  const held = [limits.without?.length && `without ${limits.without.join(', ')}`, limits.ask?.length && `asks first for ${limits.ask.join(', ')}`,
    !soul.agentsDir && soul.agents?.length && `only ${soul.agents.join(', ')}`, !soul.agentsDir && soul.excludeAgents?.length && `without ${soul.excludeAgents.join(', ')}`].filter(Boolean);
  if (held.length) throw new Error(`${name} cannot be loaded over a Brainstem: it has limits (${held.join('; ')}) that a Brainstem does not keep. Ask it here instead: raptr estate ask ${soul.id} "…"`);
  return { traits, name };
}

const layerDir = (home: string, soul: RappterSoulConfig) => soul.agentsDir ?? join(homeOf(home, soul.id), 'agents');
/** One AI as the one file that goes over any Brainstem, and what of it cannot go along. */
export function layer(home: string, soul: RappterSoulConfig): { name: string; words: string; guid: string; file: string; bytes: Buffer; left: Left[] } {
  const { traits, name } = permitted(home, soul), left: Left[] = [], seed: Record<string, string> = {}, dir = layerDir(home, soul), guid = guidOf(homeOf(home, soul.id));
  for (const file of existsSync(dir) ? readdirSync(dir).filter(one => one.endsWith('.py') && one !== 'basic_agent.py').sort() : []) {
    const bytes = bytesOf(join(dir, file)), text = bytes?.toString('utf8');
    if (bytes && Buffer.from(text!).equals(bytes)) seed[file] = text!; else left.push({ file, why: 'it is a link or not written in UTF-8, so it works on this computer and does not travel with the file' });
  }
  if (soul.skillsDir && existsSync(soul.skillsDir) && readdirSync(soul.skillsDir).length) left.push({ file: 'its skills', why: 'a Brainstem runs agent files only' });
  if (!soul.agentsDir) left.push({ file: 'the built-in agents', why: 'they are part of OpenRappter' });
  if (traits.handoffs?.length) left.push({ file: 'its handoffs', why: 'the other rappters are not there' });
  if (traits.voice || traits.senses?.length) left.push({ file: 'its voice mode and senses', why: 'the Brainstem has its own' });
  const words = [`You are ${name}. ${soul.description}`, soul.systemPrompt, inWords({ ...traits, handoffs: [] })].filter(Boolean).join('\n\n');
  return { name, words, guid, file: fileOf(soul.id), left, bytes: Buffer.from(raptrFile({ id: soul.id, guid, name, words, seed, rulesOnly: soul.learns === 'rules' })) };
}

function place(home: string): { folder: string; url: string } {
  const folder = brainAgents(home);
  if (!folder) throw new Error('There is no Brainstem on this computer yet. raptr keeper init sets one up.');
  const env = join(brainKernel(home), '.env'), port = existsSync(env) ? parseEnv(readFileSync(env, 'utf8')).PORT : undefined;
  return { folder, url: `http://127.0.0.1:${/^\d{1,5}$/.test(port ?? '') ? port : 7071}` };
}

const agentsSchema = z.object({ files: z.object({ filename: z.string(), agents: z.string().array() }).array() });
const healthSchema = z.object({ agents: z.string().array().optional(), quarantined: z.object({ file: z.string(), reason: z.string().nullish() }).array().default([]) });
async function get(url: string) {
  const answer = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) }); // It may be fetching a package that an agent needs.
  if (!answer.ok) throw new Error(`it answered ${answer.status}`);
  return answer.json();
}
/** What the Brainstem has for a call that names this guid. */
async function look(url: string, guid: string) {
  const { quarantined, agents } = healthSchema.parse(await get(`${url}/health?user_guid=${guid}`)), { files } = agentsSchema.parse(await get(`${url}/agents?user_guid=${guid}`));
  const refused = (name: string) => quarantined.filter(q => q.file === name).map(q => q.reason ?? 'refused');
  return { files, refused, all: agents, works: files.filter(f => f.agents.length && !refused(f.filename).length && !f.filename.startsWith(RAPTR)).map(f => f.filename) };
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
/** Takes this file out. One that is not as OpenRappter wrote it is moved aside. -> where to. */
function takeOut(home: string, folder: string, name: string, sha256: string | undefined, at: Date): string[] {
  const file = join(folder, name), bytes = bytesOf(file);
  if (!isThere(file)) return [];
  if (!bytes || hash(bytes) !== sha256) return [aside(home, file, name, at)];
  rmSync(file); return [];
}

export const soulOf = (home: string, id: string) => JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as RappterSoulConfig;
/** What it is called to the owner: Maker at home and Maker in a room are two. */
const called = (soul: RappterSoulConfig, name: string) => soul.of ? `${name} (${soul.id})` : name;
/** This one, and when it is a room all that are in it. */
export function within(home: string, id: string): string[] {
  let room: string[] = []; try { room = soulOf(home, id).room ?? []; } catch { /* It is no rappter any more. */ }
  return [id, ...room.flatMap(one => one.startsWith(`${id}.`) ? within(home, one) : [])];
}
function wordsOf(home: string, soul: RappterSoulConfig) { try { return layer(home, soul).words; } catch { return `${soul.name}. ${soul.description}`; } } // Also of one that may not be loaded.
/** Its history can never hold up a load or an unload. -> why there is none, or nothing. */
function remembers(home: string, soul: RappterSoulConfig, event?: string, at?: Date): string | undefined {
  try { return write(home, soul, wordsOf(home, soul), event, at); } catch (error) { return `Its history was not written: ${(error as Error).message}`; }
}
/** As it was at an entry of its history, also while it is loaded: its code and its memory are read anew for each call. */
export const goBack = (soul: RappterSoulConfig, seq: number, home = homeDir()) => alone(home, () => backTo(home, soul, wordsOf(home, soul), seq));

/** The plain Brainstem again, or only without this one. Also while it is not running, and when the note of what is loaded is gone or spoiled. */
export function unload(home = homeDir(), id?: string, at = new Date()): { was: string[]; kept: string[] } {
  return alone(home, () => {
    let now: Loaded | undefined, spoiled = false;
    try { now = loaded(home); } catch { spoiled = true; }
    if (id && spoiled) throw new Error('The note of what is loaded cannot be read. raptr unload, without a name, clears it all away.');
    if (id && !now?.raptrs[id]) throw new Error(`${id} is not loaded.`);
    const ids = id ? within(home, id) : [], out = Object.entries(now?.raptrs ?? {}).filter(([one]) => !id || ids.includes(one)), folder = brainAgents(home), kept = out.flatMap(([one, it]) => takeOut(home, now!.folder, fileOf(one), it.sha256, at));
    // Whatever else is there by our name was left by a load that did not end, or was copied there by hand.
    if (!id && folder) for (const name of readdirSync(folder)) if (name.startsWith(RAPTR)) kept.push(aside(home, join(folder, name), name, at));
    const compiled = folder && join(folder, '__pycache__'), ours = id ? ids.map(one => fileOf(one).slice(0, -2)) : [RAPTR]; // `x_agent.` cpython-312.pyc
    if (compiled && existsSync(compiled)) for (const name of readdirSync(compiled)) if (ours.some(one => name.startsWith(one))) rmSync(join(compiled, name), { force: true });
    const others = Object.fromEntries(Object.entries(now?.raptrs ?? {}).filter(([one]) => id && !ids.includes(one)));
    if (Object.keys(others).length) says(home, { ...now!, raptrs: others }); else rmSync(note(home), { force: true });
    for (const [one] of out) try { remembers(home, soulOf(home, one), 'was taken out of the Brainstem', at); } catch { /* It is no rappter any more. */ }
    return { was: out.map(([, it]) => it.name), kept };
  });
}

export interface Took { name: string; guid: string; took: string[]; /** What of it did not go there, and why. */ left: Left[]; kept: string[]; others: string[]; history?: string }

/** Load it beside those that are there. The Brainstem is asked whether it took it; if not, everything is as it was. */
export async function load(soul: RappterSoulConfig, home = homeDir(), at = new Date()): Promise<Took> {
  recheck(home); // One that is loaded may have got limits in some other way than through here.
  let took: Took;
  try { took = await alone(home, () => put(soul, home, at)); }
  catch (error) { let said: string | undefined; if ((error as Error).message !== BUSY) try { said = recheck(home); } catch { /* What went wrong first is what helps. */ } throw said ? new Error(`${(error as Error).message} ${said}`) : error; }
  const said = recheck(home); // A limit that was set while it was at work.
  if (!loaded(home)?.raptrs[soul.id]) throw new Error(said ?? `${soul.name} is not there any more.`);
  return took;
}
async function put(soul: RappterSoulConfig, home: string, at: Date): Promise<Took> {
  const { folder, url } = place(home), before = loaded(home), { name, guid, file, bytes, left } = layer(home, soul), path = join(folder, file), sha256 = hash(bytes);
  if (before && before.folder !== folder) throw new Error(`Your Brainstem reads its agents from another folder than before (${before.folder}). First: raptr unload`);
  const twin = Object.keys(before?.raptrs ?? {}).find(one => one !== soul.id && fileOf(one) === file);
  if (twin) throw new Error(`${twin} is loaded, and its file has the same name. First: raptr unload ${twin}`);
  try { await get(`${url}/health?user_guid=${NOBODY}`); } catch (error) { throw new Error(`Nothing was loaded: your Brainstem does not answer at ${url} (${(error as Error).message}). While the gateway runs, it starts it again within a minute.`); }
  const was = before?.raptrs[soul.id], old = was && bytesOf(path), others = Object.entries(before?.raptrs ?? {}).filter(([one]) => one !== soul.id);
  const next = (checked: boolean): Loaded => ({ folder, raptrs: { ...before?.raptrs, [soul.id]: { name: called(soul, name), guid, at: at.toISOString(), sha256, checked } } });
  try {
    const base = await look(url, NOBODY);
    // Written down before it is done: after a power cut in between, the next look takes it out.
    says(home, next(false));
    // The one before is replaced in one step: a call in between still finds it.
    const kept = old && hash(old) === was!.sha256 ? [] : takeOut(home, folder, file, undefined, at);
    tellsHome(home, soul, layerDir(home, soul)); save(path, bytes);
    const now = await look(url, guid).catch((error: Error) => { throw new Error(`the Brainstem gave no answer for it (${error.message}). Its log says why`); }), its = now.files.find(f => f.filename === file);
    if (!its) throw new Error(`the Brainstem at ${url} reads its agents from another folder than ${folder}`);
    if (its.agents.includes(`${SELF}Closed`)) throw new Error('its room did not open. The log of the Brainstem says why');
    if (!its.agents.includes(SELF)) throw new Error(`the Brainstem did not take it: ${now.refused(file)[0] ?? 'it did not load'}`);
    if (now.all && !now.all.includes(SELF)) throw new Error('this Brainstem answers in its place');
    const plain = await look(url, NOBODY), lost = base.works.filter(one => !now.works.includes(one) || !plain.works.includes(one));
    if (lost.length) throw new Error(`the Brainstem's own ${lost.join(', ')} stopped working beside it`);
    if (plain.files.some(f => f.filename === file && f.agents.some(one => !one.startsWith(`${SELF}_`)))) throw new Error('it answered a call that was not for it');
    let out: Record<string, string> = {}; try { out = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(join(homeOf(home, soul.id), 'left-out.json'), 'utf8'))); } catch { /* none */ }
    permitted(home, soul); // Its owner may have set a limit meanwhile.
    says(home, next(true));
    return { name, guid, took: its.agents.filter(one => one !== SELF), kept, others: others.map(([, it]) => it.name),
      left: [...Object.entries(out).map(([one, why]) => ({ file: one, why })), ...now.refused(file).map(why => ({ file: 'one of its agents', why })), ...left], history: remembers(home, soul, 'was loaded over the Brainstem', at) };
  } catch (error) {
    try {
      if (!old || !bytesOf(path)?.equals(old)) takeOut(home, folder, file, sha256, at); // Changed by somebody meanwhile: aside, not lost.
      if (old && !isThere(path)) save(path, old);
      if (before) says(home, before); else rmSync(note(home), { force: true });
    } catch (stuck) { throw new Error(`Nothing was loaded: ${(error as Error).message}. It could not be put right (${(stuck as Error).message}). raptr unload tries again.`); }
    throw new Error(`Nothing was loaded: ${(error as Error).message}. ${old ? `${was!.name} is there as before.` : 'Your Brainstem is as it was.'}`);
  }
}

/**
 * Whether those that are loaded may still be there. Called whenever traits change, before they are shown, and by the gateway from time to
 * time: one that got a limit only OpenRappter keeps comes out at once, and so does one whose check was cut short. The file of one that
 * learned something or got other traits is written anew. With `history`, what became of each goes into it. -> what to tell the owner.
 */
export function recheck(home = homeDir(), history = false): string | undefined {
  try {
    let now: Loaded | undefined;
    try { now = loaded(home); } catch { unload(home); return 'All that was loaded was taken out of your Brainstem: the note of it could not be read.'; }
    const told: string[] = [];
    for (const [id, it] of Object.entries(now?.raptrs ?? {})) {
      const out = (why: string) => { unload(home, id); told.push(`${it.name} was taken out of your Brainstem: ${why}`); };
      if (existsSync(join(home, 'over-brainstem.lock'))) alone(home, () => undefined); // One that is at work looks for itself when it is done.
      if (!loaded(home)?.raptrs[id]) continue; // It went with the room it was in.
      if (!it.checked) { out('loading it was cut short.'); continue; }
      let soul: RappterSoulConfig = { id, name: it.name, description: '', agentsDir: now!.folder }, known = false; // Its file can be gone; what its owner set for it still holds.
      try { soul = soulOf(home, id); known = true; } catch { /* as above */ }
      try { permitted(home, soul); } catch (error) { out((error as Error).message); continue; }
      if (!known) continue;
      alone(home, () => {
        const here = loaded(home), mine = here?.raptrs[id], path = join(now!.folder, fileOf(id)), { bytes, name } = layer(home, soul), there = bytesOf(path);
        if (mine && there && hash(there) === mine.sha256 && !there.equals(bytes)) { save(path, bytes); says(home, { ...here!, raptrs: { ...here!.raptrs, [id]: { ...mine, name: called(soul, name), sha256: hash(bytes) } } }); }
        if (mine) tellsHome(home, soul, layerDir(home, soul));
        const none = history ? remembers(home, soul) : undefined; if (none?.startsWith('Its history was not')) told.push(none);
      });
    }
    // One that was copied there by hand is held to the same limits, whatever its name.
    const folder = brainAgents(home), strange = folder ? readdirSync(folder).filter(name => name.endsWith('_agent.py') && !Object.keys(loaded(home)?.raptrs ?? {}).some(id => fileOf(id) === name)) : [];
    for (const file of strange) {
      const text = bytesOf(join(folder!, file))?.toString('utf8') ?? '', homes = join(home, 'rappters');
      const id = (existsSync(homes) ? readdirSync(homes) : []).find(one => existsSync(join(homes, one, 'guid')) && text.includes(`GUID = "${readFileSync(join(homes, one, 'guid'), 'utf8').trim().toLowerCase()}"`));
      if (!id) continue;
      let soul: RappterSoulConfig = { id, name: id, description: '', agentsDir: folder }; try { soul = soulOf(home, id); } catch { /* its limits still hold */ }
      try { permitted(home, soul); } catch (error) { told.push(`${soul.name} was taken out of your Brainstem: ${(error as Error).message} The copy is here: ${alone(home, () => aside(home, join(folder!, file), file, new Date()))}`); }
    }
    return told.join('\n') || undefined;
  } catch (error) { if ((error as Error).message === BUSY) return history ? undefined : 'A load or unload is at work right now; it looks at the limits again when it is done.'; throw error; }
}

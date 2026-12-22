import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { save } from '../lan/peers.js';
import { join } from 'node:path';

/**
 * Who this copy is, and what has happened to it: a rappid and a body stream by RAPP/1 (docs/canon.md; sections 4 to 7 and 9.4 of
 * https://github.com/kody-w/rapp-1/blob/main/SPEC.md). Both stay in the home folder: nothing here
 * sends them anywhere, and what lies there is not offered as work on the source (lan/repos.ts).
 */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface Frame {
  spec: 'rapp/1'; kind: string; stream_id: string; seq: number; utc: string; payload: { [key: string]: Json };
  payload_hash: string; frame_hash: string; prev: string | null; prev_wave: null; sig: null;
}
export interface Identity { rappid: string; grown_from: null; born: string }
/** What there is of it now, as far as its story goes: names and fingerprints, never the words of the person. */
export interface Being { build: string; learned: Record<string, string> }

/** RFC 8785. JavaScript writes numbers and texts as it asks; what is left is the order of the names, by UTF-16. */
export function canonical(value: Json): string {
  if (typeof value === 'number' && !Number.isFinite(value) || typeof value === 'string' && /[\p{Surrogate}\p{Noncharacter_Code_Point}]/u.test(value)) throw new Error('This cannot be written as RAPP/1.');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${canonical(key)}:${canonical(value[key])}`).join(',')}}`;
}
const hash = (space: string, bytes: string | Buffer) => createHash('sha256').update(`rapp/1:${space}\n`).update(bytes).digest('hex');
const waveOf = ({ frame_hash: _, sig: __, ...rest }: Frame) => hash('wave', canonical(rest as unknown as Json));

const label = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const rappid = /^rappid:@[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*:[0-9a-f]{64}$/;
/** From chance alone, never from a name or a machine. */
export function mint(owner: string, uuid: string = randomUUID()): string {
  owner = owner.toLowerCase();
  if (owner.length > 39 || !label.test(owner)) throw new Error('RAPP/1 has no place for this owner name.');
  return `rappid:@${owner}/openrappter:${hash('rappid', Buffer.from(uuid.replaceAll('-', ''), 'hex'))}`;
}

const idFile = (home: string) => join(home, 'rappid.json'), storyFile = (home: string) => join(home, 'story.jsonl');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const most = 20 * 1024 * 1024;
/** Undefined when it is not there. What it says about a broken one is its own words: those of Node quote what is in the file. */
function read(file: string): string | undefined {
  try {
    if (statSync(file).size > most) throw new Error(`${file} is far too large to be right. It is left as it is.`);
    return readFileSync(file, 'utf8');
  } catch (error) { if (missing(error)) return undefined; throw error; }
}
function parsed(text: string, file: string): Json {
  try { return JSON.parse(text) as Json; } catch { throw new Error(`${file} cannot be read. It is left as it is.`); }
}
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** One at a time, also among processes: two that write at once would break the story for good. Undefined: somebody else is at it. */
function alone<T>(home: string, work: () => T): T | undefined {
  const lock = join(home, 'story.lock');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // It is held for milliseconds. One that is a minute old was left by a process that ended in between.
  try { if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { force: true }); } catch { /* None there. */ }
  try { writeFileSync(lock, String(process.pid), { mode: 0o600, flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return undefined; throw error; }
  try { return work(); } finally { rmSync(lock, { force: true }); }
}

/** Who it is, or nothing before its birth. One that cannot be read is an error: a second identity must never take its place. */
export function identity(home: string): Identity | undefined {
  const text = read(idFile(home));
  if (text === undefined) return undefined;
  const known = parsed(text, idFile(home));
  if (!isObject(known) || typeof known.rappid !== 'string' || !rappid.test(known.rappid)) throw new Error(`${idFile(home)} has no rappid of RAPP/1. It is left as it is.`);
  return known as unknown as Identity;
}

/** Once, at the first start with a known owner. Undefined while somebody else is at it. */
export function beBorn(home: string, owner: string, now = new Date()): Identity | undefined {
  return identity(home) ?? alone(home, () => {
    const known = identity(home);
    if (known) return known;
    // Whose story would it be? Every line of it names who was born before.
    if (read(storyFile(home)) !== undefined) throw new Error(`${storyFile(home)} is there, and ${idFile(home)}, which says whose it is, is not. Nobody is born beside it.`);
    // It does not come from an egg, and says so instead of making a parent up (section 9.4).
    const born: Identity = { rappid: mint(owner), grown_from: null, born: now.toISOString() };
    save(idFile(home), JSON.stringify(born, null, 2) + '\n');
    return born;
  });
}

/** Its story from the first day, each frame checked as section 7.5 asks. A story that does not hold is an error, not mended. */
export function story(home: string): Frame[] {
  const who = identity(home), text = read(storyFile(home));
  if (!who || text === undefined) return [];
  // The first is written whole or not at all, so only what follows can be a last line that was never finished: it never was a frame.
  const lines = text.split('\n').slice(0, -1);
  if (!lines.length) throw new Error(`${storyFile(home)} has no story in it. It is left as it is.`);
  const frames = lines.map(line => parsed(line, storyFile(home)) as unknown as Frame);
  frames.forEach((frame, at) => {
    const last = frames[at - 1];
    const wrong = !isObject(frame) || !isObject(frame.payload) || frame.spec !== 'rapp/1' || frame.stream_id !== who.rappid || frame.seq !== at || frame.prev !== (last?.payload_hash ?? null) ||
      frame.prev_wave !== null || frame.sig !== null || Object.keys(frame).length !== 11 || last && frame.utc < last.utc ||
      frame.payload_hash !== hash('particle', canonical(frame.payload)) || frame.frame_hash !== waveOf(frame);
    if (wrong) throw new Error(`Its story does not hold together from entry ${at} on (${storyFile(home)}). It is left as it is.`);
  });
  return frames;
}

/** What happened between two looks, in plain words. */
export function between(was: Being | undefined, is: Being): string[] {
  if (!was) return ['born', ...Object.keys(is.learned).map(name => `had learned ${name}`)];
  return [
    ...(was.build !== is.build ? [`moved from build ${was.build} to ${is.build}`] : []),
    ...Object.keys(is.learned).filter(name => !Object.hasOwn(was.learned, name)).map(name => `learned ${name}`),
    ...Object.keys(is.learned).filter(name => Object.hasOwn(was.learned, name) && was.learned[name] !== is.learned[name]).map(name => `wrote ${name} anew`),
    ...Object.keys(was.learned).filter(name => !Object.hasOwn(is.learned, name)).map(name => `let go of ${name}`),
  ];
}

/**
 * One entry when something happened since the last, null when nothing did, undefined when it could not look now. `build` is given at the start of a gateway and not later:
 * two that run side by side would tell the story of moving to and fro.
 */
export function pulse(home: string, learned: Being['learned'], build?: string, now = new Date()): Frame | null | undefined {
  const who = identity(home);
  if (!who) return undefined;
  return alone(home, () => {
    const told = story(home), last = told.at(-1), was = last?.payload.is as unknown as Being | undefined;
    const is: Being = { build: build ?? was?.build ?? 'unknown', learned };
    const happened = between(was, is);
    if (!happened.length) return null;
    const payload = { happened, is: { build: is.build, learned } };
    const utc = now.toISOString();
    const frame: Frame = {
      spec: 'rapp/1', kind: 'body.pulse', stream_id: who.rappid, seq: told.length, utc: last && last.utc > utc ? last.utc : utc, payload,
      payload_hash: hash('particle', canonical(payload)), frame_hash: '', prev: last?.payload_hash ?? null, prev_wave: null, sig: null,
    };
    frame.frame_hash = waveOf(frame);
    const line = (one: Frame) => canonical(one as unknown as Json) + '\n';
    // The first, and after a line that was never finished, the whole at once; else only the new one.
    if (!last || !read(storyFile(home))!.endsWith('\n')) save(storyFile(home), [...told, frame].map(line).join(''));
    else appendFileSync(storyFile(home), line(frame));
    return frame;
  });
}

/**
 * The abilities that lie here as files of their own (agents/<name>_agent.js), as LearnNew and the person put them there, by name and
 * fingerprint. What came from another machine lies in a folder and is not among them.
 */
export function learnedNow(home: string): Being['learned'] {
  const dir = join(home, 'agents');
  let names: string[];
  try { names = readdirSync(dir, { withFileTypes: true }).filter(one => one.isFile() && one.name.endsWith('_agent.js')).map(one => one.name).sort(); }
  catch (error) { if (missing(error)) return {}; throw error; }
  return Object.fromEntries(names.flatMap(name => { const code = read(join(dir, name)); return code === undefined ? [] : [[name.slice(0, -'_agent.js'.length), createHash('sha256').update(code).digest('hex')]]; }));
}

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { log } from '../lan/fold.js';
import { git } from '../lan/repos.js';
import { dirname, join } from 'node:path';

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
export interface Identity { rappid: string; grown_from: null; born: string; /** One of several places where this same one lives, such as a room. */ instance?: string }
/** The stream its story is: its biography, or the memory of this one instance of it (RAPP/1, section 6.1.1). So one AI in two places is one identity and never one chain with two ends. */
export const streamOf = (who: Identity) => who.instance ? `${who.rappid}:${who.instance}` : who.rappid;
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
export function mint(owner: string, uuid: string = randomUUID(), slug = 'openrappter'): string {
  owner = owner.toLowerCase();
  if (owner.length > 39 || !label.test(owner) || slug.length > 100 || !label.test(slug)) throw new Error('RAPP/1 has no place for this owner name.');
  return `rappid:@${owner}/${slug}:${hash('rappid', Buffer.from(uuid.replaceAll('-', ''), 'hex'))}`;
}

const idFile = (home: string) => join(home, 'rappid.json'), storyDir = (home: string) => join(home, 'story');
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

/**
 * Put a file there whole, and only when none is there: nothing is ever written over, whoever else writes, stops, sleeps or is cut
 * off in between. So nobody needs a lock, and two writers can make no fork. False when somebody was first.
 */
function putOnce(file: string, text: string): boolean {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${randomUUID()}.tmp`;
  try {
    const at = openSync(next, 'wx', 0o600);
    try { writeSync(at, text); fsyncSync(at); } finally { closeSync(at); } // On the disk before it has its name.
    linkSync(next, file);
    return true;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
  finally { rmSync(next, { force: true }); }
}

/** Who it is, or nothing before its birth. One that cannot be read is an error: a second identity must never take its place. */
export function identity(home: string): Identity | undefined {
  const text = read(idFile(home));
  if (text === undefined) return undefined;
  const known = parsed(text, idFile(home));
  if (!isObject(known) || typeof known.rappid !== 'string' || !rappid.test(known.rappid)) throw new Error(`${idFile(home)} has no rappid of RAPP/1. It is left as it is.`);
  if (known.instance !== undefined && !(typeof known.instance === 'string' && known.instance.length <= 64 && label.test(known.instance))) throw new Error(`${idFile(home)} names an instance that RAPP/1 has no place for. It is left as it is.`);
  return known as unknown as Identity;
}

/** Once, at the first start with a known owner. Whoever comes second gets the one that is there. */
export function beBorn(home: string, owner: string, now = new Date(), slug?: string, same?: { rappid: string; instance: string }): Identity {
  const known = identity(home);
  if (known) return known;
  // Whose story would it be? Every entry of it names who was born before.
  if (entries(home).length) throw new Error(`${storyDir(home)} has a story, and ${idFile(home)}, which says whose it is, is not there. Nobody is born beside it.`);
  // It does not come from an egg, and says so instead of making a parent up (section 9.4).
  putOnce(idFile(home), JSON.stringify({ ...same ?? { rappid: mint(owner, undefined, slug) }, grown_from: null, born: now.toISOString() } satisfies Identity, null, 2) + '\n');
  return identity(home)!;
}

const nameOf = (seq: number) => `${String(seq).padStart(9, '0')}.json`;
/** One file for each entry, named by its number. */
function entries(home: string): string[] {
  let names: string[];
  try { names = readdirSync(storyDir(home)).filter(name => /^\d{9}\.json$/.test(name)).sort(); } catch (error) { if (missing(error)) return []; throw error; }
  if (names.some((name, seq) => name !== nameOf(seq))) throw new Error(`An entry is missing in ${storyDir(home)}. It is left as it is.`);
  return names;
}
/** One entry, checked as section 7.5 asks: by itself, and against the one before when that is given. */
function frameAt(home: string, who: Identity, seq: number, last?: Frame): Frame {
  const file = join(storyDir(home), nameOf(seq)), frame = parsed(read(file) ?? '', file) as unknown as Frame;
  const right = isObject(frame) && isObject(frame.payload) && frame.spec === 'rapp/1' && frame.stream_id === streamOf(who) && frame.seq === seq &&
    frame.prev_wave === null && frame.sig === null && Object.keys(frame).length === 11 && (seq > 0 ? typeof frame.prev === 'string' : frame.prev === null) &&
    (!last || frame.prev === last.payload_hash && frame.utc >= last.utc) &&
    frame.payload_hash === hash('particle', canonical(frame.payload)) && frame.frame_hash === waveOf(frame);
  if (!right) throw new Error(`Its story does not hold together at entry ${seq} (${file}). It is left as it is.`);
  return frame;
}
/** Its story from the first day. One that does not hold is an error, not mended. */
export function story(home: string): Frame[] {
  const who = identity(home), frames: Frame[] = [];
  if (who) for (const seq of entries(home).keys()) frames.push(frameAt(home, who, seq, frames.at(-1)));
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
 * One entry when something happened since the last, null when nothing did, undefined when it is not born or somebody else wrote
 * first. `build` is given at the start of a gateway and not later: two side by side would tell of moving to and fro.
 */
export function pulse(home: string, learned: Being['learned'], build?: string, now = new Date()): Frame | null | undefined {
  const who = identity(home);
  if (!who) return undefined;
  const seq = entries(home).length, newest = seq ? frameAt(home, who, seq - 1) : undefined;
  const was = newest?.payload.is as unknown as Being | undefined, is: Being = { build: build ?? was?.build ?? 'unknown', learned };
  const happened = between(was, is);
  if (!happened.length) return null;
  return tell(home, story(home), [{ payload: { happened, is: { build: is.build, learned } }, utc: now.toISOString() }]).at(0); // The whole of it has to hold before anything is added.
}

/** Puts these at the end of a story that was just read whole. -> those that were written: none from where somebody else was first. */
export function tell(home: string, told: Frame[], entries: { payload: Frame['payload']; utc: string }[]): Frame[] {
  const who = identity(home), written: Frame[] = [];
  if (!who) return written;
  for (const { payload, utc } of entries) {
    const last: Frame | undefined = written.at(-1) ?? told.at(-1), seq = told.length + written.length;
    const frame: Frame = {
      spec: 'rapp/1', kind: who.instance ? 'memory.save' : 'body.pulse', stream_id: streamOf(who), seq, utc: last && last.utc > utc ? last.utc : utc, payload,
      payload_hash: hash('particle', canonical(payload)), frame_hash: '', prev: last?.payload_hash ?? null, prev_wave: null, sig: null,
    };
    frame.frame_hash = waveOf(frame);
    const text = canonical(frame as unknown as Json);
    if (Buffer.byteLength(text) > 1024 * 1024) throw new Error('This entry is larger than RAPP/1 allows (1 MiB).');
    if (!putOnce(join(storyDir(home), nameOf(seq)), `${text}\n`)) break;
    written.push(frame);
  }
  return written;
}

/**
 * The abilities it has of its own, by name and fingerprint: files `agents/<name>_agent.js` that LearnNew or the person put there. Not
 * those that came with the source, where the home folder is the checkout, nor those that came from another machine.
 */
export function learnedNow(home: string): Being['learned'] {
  const dir = join(home, 'agents');
  let names: string[];
  try { names = readdirSync(dir, { withFileTypes: true }).filter(one => one.isFile() && one.name.endsWith('_agent.js')).map(one => one.name).sort(); }
  catch (error) { if (missing(error)) return {}; throw error; }
  if (!names.length) return {};
  const notOwn = new Set([...log(home).filter(entry => !entry.restored).flatMap(entry => entry.files.map(one => one.path)),
    ...(existsSync(join(home, '.git')) ? git(home, 'ls-files', '-z', '--', 'agents').split('\0') : [])]);
  return Object.fromEntries(names.filter(name => !notOwn.has(`agents/${name}`) && name === name.normalize('NFC') && statSync(join(dir, name)).size <= most)
    .map(name => [name.slice(0, -'_agent.js'.length), createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')]));
}

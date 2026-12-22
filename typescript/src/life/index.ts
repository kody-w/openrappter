import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { save } from '../lan/peers.js';
import { join } from 'node:path';

/**
 * Who this copy is, and what has happened to it: a rappid and a body stream by RAPP/1 (docs/canon.md; sections 4 to 7 and 9.4 of
 * https://github.com/kody-w/rapp-1/blob/main/SPEC.md). Both stay in the home folder. Nothing here sends them anywhere.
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
  if (typeof value === 'number' && !Number.isFinite(value) || typeof value === 'string' && /\p{Surrogate}/u.test(value)) throw new Error('This cannot be written as RAPP/1.');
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

const idFile = (home: string) => join(home, 'rappid.json'), lifeFile = (home: string) => join(home, 'life.jsonl');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Who it is, or nothing before its birth. One that cannot be read is an error: a second identity must never take its place. */
export function identity(home: string): Identity | undefined {
  let text: string;
  try { text = readFileSync(idFile(home), 'utf8'); } catch (error) { if (missing(error)) return undefined; throw error; }
  const known = JSON.parse(text) as Identity;
  if (!rappid.test(known.rappid)) throw new Error(`${idFile(home)} has no rappid of RAPP/1. It is left as it is.`);
  return known;
}

/** Once, at the first start with a known owner. Whoever comes second gets the one that is there. */
export function beBorn(home: string, owner: string, now = new Date()): Identity {
  const known = identity(home);
  if (known) return known;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // It does not come from an egg, and says so instead of making a parent up (section 9.4).
  const born: Identity = { rappid: mint(owner), grown_from: null, born: now.toISOString() };
  try { writeFileSync(idFile(home), JSON.stringify(born, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  return identity(home)!;
}

/** Its story from the first day, each frame checked as section 7.5 asks. A story that does not hold is an error, not mended. */
export function life(home: string): Frame[] {
  const who = identity(home);
  if (!who) return [];
  let text: string;
  try { text = readFileSync(lifeFile(home), 'utf8'); } catch (error) { if (missing(error)) return []; throw error; }
  // A last line without an end was never finished, so it never was a frame.
  const frames = text.split('\n').slice(0, -1).map(line => JSON.parse(line) as Frame);
  frames.forEach((frame, at) => {
    const last = frames[at - 1];
    const wrong = frame.spec !== 'rapp/1' || frame.stream_id !== who.rappid || frame.seq !== at || frame.prev !== (last?.payload_hash ?? null) ||
      frame.prev_wave !== null || frame.sig !== null || Object.keys(frame).length !== 11 || last && frame.utc < last.utc ||
      frame.payload_hash !== hash('particle', canonical(frame.payload)) || frame.frame_hash !== waveOf(frame);
    if (wrong) throw new Error(`Its story does not hold together from entry ${at} on (${lifeFile(home)}). It is left as it is.`);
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

/** One entry when something happened since the last, and none when not. Only the gateway calls this: two writers make a fork. */
export function pulse(home: string, is: Being, now = new Date()): Frame | undefined {
  const who = identity(home);
  if (!who) return undefined;
  const story = life(home), last = story.at(-1);
  const happened = between(last?.payload.is as unknown as Being | undefined, is);
  if (!happened.length) return undefined;
  const payload = { happened, is: { build: is.build, learned: is.learned } };
  const utc = now.toISOString();
  const frame: Frame = {
    spec: 'rapp/1', kind: 'body.pulse', stream_id: who.rappid, seq: story.length, utc: last && last.utc > utc ? last.utc : utc, payload,
    payload_hash: hash('particle', canonical(payload)), frame_hash: '', prev: last?.payload_hash ?? null, prev_wave: null, sig: null,
  };
  frame.frame_hash = waveOf(frame);
  // Without an unfinished last line, which would swallow this one.
  if (story.length === 0 || !readFileSync(lifeFile(home), 'utf8').endsWith('\n')) save(lifeFile(home), story.map(one => canonical(one as unknown as Json) + '\n').join(''));
  appendFileSync(lifeFile(home), canonical(frame as unknown as Json) + '\n');
  return frame;
}

/** What it is now, from what is there: the build, and what it learned here (agents/.learned.json). */
export function being(home: string, build: string): Being {
  let list: Record<string, { name?: unknown; code?: unknown } | null> = {};
  try { list = JSON.parse(readFileSync(join(home, 'agents', '.learned.json'), 'utf8')) as typeof list; } catch (error) { if (!missing(error)) throw error; }
  return { build, learned: Object.fromEntries(Object.values(list ?? {}).flatMap(one => typeof one?.name === 'string' && typeof one.code === 'string' ? [[one.name, one.code]] : [])) };
}

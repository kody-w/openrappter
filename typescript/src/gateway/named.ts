/**
 * A call names the AI it is for, and that AI answers: its own agents, its own memory, and nothing else is loaded. By the rule of the RAPP
 * grail (`rapp_swarm/function_app.py`), the same as in a Brainstem (estate/raptr-file.ts): a guid as `user_guid`, as the first message of the
 * transcript, or as a message that is only the guid. A session goes on with whom it named. Which AIs there are is what lies in `rappters/`
 * at that moment: a folder that is put there is there, and one that is taken away is gone. A guid says who is meant, and is no password.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Room } from '../agents/room.js';
import { guidOf, homeOf, memoryOf } from '../estate/homes.js';
import { guidWith } from './whose-memory.js';
import { brainKernel } from '../lan/holding-files.js';
import type { RappterSoulConfig } from './rappter-manager.js';

const GUID = /^(?:guid[:=\s]+)?([0-9a-z]{8}(?:-[0-9a-z]{4}){3}-[0-9a-z]{12})$/i;
const guidIn = (text: unknown) => typeof text === 'string' ? GUID.exec(text.trim())?.[1].toLowerCase() : undefined;
const roomsOf = (home: string) => join(brainKernel(home), '.brainstem_data', 'rooms');

/** Those with this guid, by their names here. A copy of a folder that nothing describes is nobody as long as there is another. */
function all(home: string, guid: string): string[] {
  let ids: string[] = []; try { ids = readdirSync(join(home, 'rappters')).sort(); } catch { /* None yet. */ }
  const mine = ids.filter(id => { try { return readFileSync(join(homeOf(home, id), 'guid'), 'utf8').trim().toLowerCase() === guid; } catch { return false; } });
  const known = mine.filter(id => existsSync(join(home, 'souls', `${id}.json`)));
  return known.length ? known : mine;
}
const whose = (home: string, guid: string): string | undefined => all(home, guid)[0];

/** Whom this call names -> its name here. Nobody, or somebody who is not here: OpenRappter itself answers, as the plain Brainstem would. */
export function namedBy(home: string, asked: object): string | undefined {
  const { user_guid, conversation_history: told, session_id: session, user_input, message, query } = asked as Record<string, unknown>;
  if (user_guid) { const guid = guidIn(user_guid); return guid && whose(home, guid); } // One that is no guid names somebody else, not nobody.
  const first = Array.isArray(told) ? told[0] as { role?: unknown; content?: unknown } | undefined : undefined;
  const guid = (first?.role === 'user' ? guidIn(first.content) : undefined) ?? guidIn(user_input ?? message ?? query);
  if (typeof session !== 'string' || !session) return guid && whose(home, guid);
  // A window sends only the newest messages, so the first one falls out of a long conversation: who it named is kept with its session.
  const note = join(roomsOf(home), 'sessions', createHash('sha256').update(session).digest('hex'));
  let was: string | undefined; try { was = guidIn(readFileSync(note, 'utf8')); } catch { /* It named nobody yet. */ }
  const now = guid ?? was, ai = now && whose(home, now);
  if (guid && guid !== was && (was || ai)) try {
    mkdirSync(join(note, '..'), { recursive: true, mode: 0o700 });
    const part = `${note}.${randomUUID()}.tmp`; writeFileSync(part, guid, { mode: 0o600 }); renameSync(part, note);
  } catch (error) { console.warn(`Whose conversation this is could not be kept: ${(error as Error).message}`); } // This call still goes to the one it names.
  return ai;
}

const twins = (home: string, guid: string) => { const same = all(home, guid.toLowerCase()); if (same.length > 1) return `${same.join(' and ')} have the same guid, so nobody can tell which one is meant. Delete the file "guid" in the folder of the copy, and it gets one of its own.`; };
/** The room of this AI, made when it is not there yet. Somebody else, in a chat app, has a room of their own with it, and hears nothing of this one. */
export function roomOf(home: string, id: string): Room {
  const own = guidOf(homeOf(home, id)), two = twins(home, own), other = guidWith(own); if (two) throw new Error(two);
  const data = other ? join(brainKernel(home), '.brainstem_data', 'rooms', other, 'data') : memoryOf(home, id);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  return { guid: other ?? own, data, shared: other ? '' : join(brainKernel(home), '.brainstem_data', 'shared_memories', 'memory.json') };
}

/** Why this one cannot answer here, or nothing. It is said, and nobody else answers in its name. */
export function closed(home: string, id: string): string | undefined {
  let soul: RappterSoulConfig & { room?: string[] };
  try { soul = JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as typeof soul; } catch { return `${id} cannot answer: there is no readable description of it.`; }
  const two = twins(home, guidOf(homeOf(home, id))); if (two) return two;
  if (soul.room) return `${soul.name ?? id} is a room of several AIs, and those answer over the Brainstem. Here you can name the guid of one of them.`;
  if (!soul.agentsDir && !soul.skillsDir) return `${soul.name ?? id} has no agents of its own to load.`;
}

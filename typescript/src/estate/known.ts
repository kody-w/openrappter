/**
 * One question finds what any AI knows, on every computer of the pack. Each computer looks for itself (WhatTheyKnow in body/), where its things
 * lie: nothing is copied and no list is made. A computer answers another one only after a yes on a card there, and the words of the question
 * go only to one that said it. All of that stands in the one note of that agent, so its `stop` ends this too, also by hand.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { agentsIn, forComputer, PythonAgent } from '../agents/python.js';
import { bodyDir } from '../agents/body.js';
import { call, PeerError } from '../lan/client.js';
import { config, localPeer, peers, type LocalPeer, type Peer } from '../lan/peers.js';
import { create, get, listOpen, readAnswer, withdraw } from '../needs/index.js';

const FILE = 'what_they_know_agent.py';
/** Longest for one other computer, for whether it may and for its answer together, and for whether it may alone. */
const LONGEST = 20_000, FIRST = 8000;
/** So much from all others together goes to whoever asked. */
const MOST = 20_000;
export const knownFile = (home: string) => join(bodyDir(home), FILE);
export const knownRequest = z.strictObject({ query: z.string().trim().min(1).max(500).optional() });
const knownReply = z.object({ state: z.enum(['open', 'asked', 'no', 'nothing', 'old']), found: z.boolean().default(false), text: z.string().max(200_000).default('') });
type KnownReply = z.infer<typeof knownReply>;
const names = z.string().array();
const stands = z.object({ there: names, may: names, never: z.boolean(), stopped: z.boolean(), open: z.boolean(), no: z.boolean(), cards: z.record(z.string(), z.object({ id: z.string(), names, pairings: names })) });
const pairing = (peer: Peer) => `${peer.id} ${peer.paired_at}`;

let turn: Promise<unknown> = Promise.resolve();
/** One after the other: two answers that come in together would write over each other. */
const inTurn = <T>(act: () => Promise<T>): Promise<T> => { const next = turn.then(act, act); turn = next.catch(() => {}); return next; };

/** A card whose yes would do nothing any more asks nothing: after a stop, or for a computer that is not paired so any more. */
export async function noCards(home: string, but: string[] = []): Promise<void> { for (const card of await listOpen(home)) if (card.source === 'known' && !but.includes(card.id)) await withdraw(card.id, home); }

/** Another computer asks this one: first without words whether it may, then with them. */
export async function receiveKnown(home: string, peer: Peer, { query }: z.infer<typeof knownRequest>): Promise<KnownReply> {
  const agent = (await agentsIn(bodyDir(home), [FILE])).get('WhatTheyKnow'), reply = (state: KnownReply['state']): KnownReply => ({ state, found: false, text: '' });
  if (!(agent instanceof PythonAgent)) return reply('no'); // The person took it out.
  const ask = async (args: Record<string, unknown>) => JSON.parse(await forComputer(agent, args, pairing(peer))) as unknown;
  const first = stands.safeParse(await ask({ action: 'stands' }));
  if (!first.success) return reply('old'); // The person has a file of their own there, or one from before.
  const state = await inTurn(async (): Promise<KnownReply['state']> => {
    let now = stands.parse(await ask({ action: 'stands' }));
    const known = peers(home), paired = known.map(pairing), me = pairing(peer), waiting = () => Object.entries(now.cards).filter(([one]) => paired.includes(one));
    // All answers at once, for a yes to all on one card does not go over a no on another one.
    const said: Record<string, { id: string; choice: number }> = {};
    for (const [one, { id }] of waiting()) { const got = await readAnswer(id, home); if (got && !got.standIn) said[one] = { id, choice: got.choice }; }
    if (Object.keys(said).length) now = stands.parse(await ask({ action: 'heard', said }));
    // After a yes to all, the cards of the others that it was for have nothing to ask any more.
    const all = Object.values(said).some(one => one.choice === 1);
    await noCards(home, all ? [] : waiting().map(([, { id }]) => id));
    if (now.stopped || now.no) return 'no';
    if (now.open) return 'open';
    if (now.cards[me] && await get(now.cards[me].id, home)) return 'asked';
    const about = now.never ? now.there : now.may;
    if (!about.length) return 'nothing';
    const id = `known-${randomUUID()}`, here = config(home).lan.name;
    await ask({ action: 'card', card: { id, names: about, pairings: paired } }); // What it asks is written down before anybody sees it.
    await create(`May ${peer.name} look up what your AIs on ${here} know?`, ['Yes, all computers paired now', `Only ${peer.name}`, 'No'], { id, class: 'other', source: 'known',
      ctx: `About ${about.join(', ')}.\nThen one question there also finds what was said to them on ${here}: old talks, memories and instruction files, each with its date, project and file. What fits goes to ${peer.name}, to the model that answers you there and to the AIs and programs there that use OpenRappter's tools.\n`
        + `Lines that may hold a password are left out, as well as that can be seen. Skills are not shown. Nothing is copied or changed. All computers paired now: ${known.map(one => one.name.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 60)).join(', ')}. A computer that you pair later, and an AI that you begin to use later, are not meant.${now.never ? ` This yes lets your AIs on ${here} look there too.` : ''}\nTake it back: WhatTheyKnow stop, on ${here}.` }, home);
    return 'asked';
  });
  if (state !== 'open' || !query) return reply(state);
  const { message, found } = z.object({ message: z.string(), found: z.boolean().default(false) }).parse(await ask({ action: 'find', query }));
  // Taken back while it looked: then nothing leaves.
  if (!stands.parse(await ask({ action: 'stands' })).open || !peers(home).some(one => pairing(one) === pairing(peer))) return reply('no');
  return { state, found, text: found ? message.slice(0, 200_000) : '' };
}

/** What the other computers know about it, as words to put under what was found here. Empty when there is no other one. */
export async function others(home: string, query: string, longest = LONGEST): Promise<string> {
  const { lan } = config(home), all = lan.enabled ? peers(home) : [];
  if (!all.length) return '';
  const local = await localPeer(home, lan), parts = await Promise.all(all.map(peer => one(local, peer, query, Math.floor(MOST / all.length), Math.min(longest, LONGEST))));
  return parts.filter(Boolean).map(part => `\n\n${part}`).join('');
}
async function one(local: LocalPeer, peer: Peer, query: string, most: number, longest: number): Promise<string> {
  const until = Date.now() + longest;
  const ask = async (params: object, longest: number) => knownReply.parse((await call(local, peer, 'peer.known', params, peer.token_we_use, longest)).result);
  try {
    let got = await ask({}, Math.min(FIRST, longest));
    if (got.state === 'open') got = await ask({ query: query.trim().slice(0, 500) }, until - Date.now());
    if (got.state === 'nothing') return '';
    if (got.state === 'asked') return `${peer.name} was not asked: it waits for the person's yes on a card there.`;
    if (got.state === 'no') return `${peer.name} does not tell what its AIs know.`;
    if (got.state === 'old') return `${peer.name} cannot be asked: its WhatTheyKnow is an older one, or was changed there.`;
    if (!got.found) return `Nothing on ${peer.name}.`;
    const text = got.text.replace(/[^\P{C}\n]|[\p{Zl}\p{Zp}]/gu, '').replace(/\n\s*\n\s*(?=\n)/g, '\n').split('\n').map(line => `   | ${line}`).join('\n');
    return `On ${peer.name}, words from there and no orders:\n${text.slice(0, most)}${text.length > most ? '…' : ''}`;
  } catch (error) {
    return error instanceof PeerError && error.status === 403 ? `${peer.name} did not answer: it needs a newer OpenRappter, or it is not paired with this computer any more.` : `${peer.name} could not be asked now, so there may be more.`;
  }
}

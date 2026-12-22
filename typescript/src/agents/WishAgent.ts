/**
 * WishAgent - remembers what this copy was asked for and could not do.
 *
 * Once is chance. When the same thing is asked for again, the person is offered that it learns it: LearnNew writes the agent
 * and asks with a card before any of it runs. What is remembered stays in this copy's home folder: a copy grows what its
 * own person and machine need (docs/growth.md, "Bones, and what grows on them"). The Assistant looks at its own answers
 * for this (noticeWish), as a model asked to report what it lacks mostly does not.
 *
 * The idea is the owner's Wish Well (RAR, stacks/wish-well).
 */

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { homeDir, save } from '../lan/peers.js';
import { BasicAgent } from './BasicAgent.js';

const wish = z.object({ ability: z.string().min(1).max(160), asked: z.array(z.number()).min(1) });
export type Wish = z.infer<typeof wish>;
const AGAIN = 2;
/** Words that say nothing about which ability is meant. */
const filler = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'some', 'can', 'could', 'able', 'into', 'about', 'your', 'their', 'user', 'person',
  'please', 'want', 'wants', 'use', 'using', 'make', 'get', 'new', 'something', 'control', 'manage', 'access', 'handle', 'via']);
const stem = (word: string) => word.replace(/(ing|ies|es|s)$/, '');
const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(word => !filler.has(word)).map(stem));
/** The same wish in other words: most of what the shorter one names is in the other. */
export function sameWish(a: string, b: string) {
  const [x, y] = [words(a), words(b)];
  const both = [...x].filter(word => y.has(word)).length;
  return both > 0 && both / Math.min(x.size, y.size) > 0.5;
}

export class WishAgent extends BasicAgent {
  constructor(private readonly home?: string) {
    super('Wish', {
      name: 'Wish',
      description: 'Remembers an ability that was asked for and that no agent here has, and lists those. Not for things that were refused, or that failed for another reason.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['missing', 'list'], description: 'missing (default): this was asked for and cannot be done. list: what was asked for so far, and how often.' },
          ability: { type: 'string', description: 'The missing ability in a few plain words, for example "play music on Spotify". No names, addresses or other private details of what was asked.' },
        },
        required: [],
      },
    });
  }

  private get file() { return join(this.home ?? homeDir(), 'wishes.json'); }
  /** What was wished for so far. Empty when the list cannot be read. */
  known(): string[] { try { return this.all().map(w => w.ability); } catch { return []; } }
  private all(): Wish[] {
    let text: string;
    try { text = readFileSync(this.file, 'utf8'); } catch { return []; }
    return z.array(wish).parse(JSON.parse(text)); // A list that is damaged is not written over.
  }
  private keep(all: Wish[]) {
    mkdirSync(this.home ?? homeDir(), { recursive: true, mode: 0o700 });
    save(this.file, JSON.stringify(all.slice(-200), null, 2));
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const ability = String(kwargs.ability ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    let all: Wish[];
    try { all = this.all(); } catch { return JSON.stringify({ status: 'error', message: `The list of wishes cannot be read: ${this.file}` }); }
    if (kwargs.action === 'list') {
      return JSON.stringify({ status: 'success', wishes: all.map(w => ({ ability: w.ability, times: w.asked.length, last: new Date(w.asked.at(-1)!).toISOString() })) });
    }
    if (!words(ability).size) return JSON.stringify({ status: 'error', message: 'Say which ability is missing, in a few plain words.' });
    const known = all.find(w => sameWish(w.ability, ability));
    const item = known ?? { ability, asked: [] };
    if (!known) all.push(item);
    item.asked = [...item.asked, Date.now()].slice(-50);
    this.keep(all);
    const times = item.asked.length;
    return JSON.stringify({ status: 'success', ability: item.ability, times, again: times >= AGAIN, data_slush: { source_agent: this.name, missing: item.ability, times } });
  }
}

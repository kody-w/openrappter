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
      description: 'Remembers an ability that was asked for and that no agent here has. Not for things that were refused, or that failed for another reason.',
      parameters: {
        type: 'object',
        properties: {
          ability: { type: 'string', description: 'The missing ability in two to six plain words, for example "play music on Spotify". Never for whom, about whom or what about.' },
        },
        required: [],
      },
    });
  }

  private get file() { return join(this.home ?? homeDir(), 'wishes.json'); }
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
    // The first words name the ability; what comes after tends to be about whom and what.
    const ability = String(kwargs.ability ?? '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ').slice(0, 60);
    let all: Wish[];
    try { all = this.all(); } catch { return JSON.stringify({ status: 'error', message: `The list of wishes cannot be read: ${this.file}` }); }
    if (!words(ability).size) return JSON.stringify({ status: 'error', message: 'Say which ability is missing, in a few plain words.' });
    const known = all.find(w => sameWish(w.ability, ability));
    const item = known ?? { ability, asked: [] };
    if (!known) all.push(item);
    item.asked = [...item.asked, Date.now()].slice(-50);
    this.keep(all);
    const times = item.asked.length;
    // Its own words and not the ones kept: those can come from another conversation, with somebody else.
    return JSON.stringify({ status: 'success', ability, times, again: times >= AGAIN, data_slush: { source_agent: this.name, missing: ability, times } });
  }
}

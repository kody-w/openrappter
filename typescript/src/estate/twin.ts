import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bodyDir } from '../agents/body.js';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import { save } from '../lan/peers.js';
import { hash } from '../lan/repos.js';
import { guidOf, homeOf } from './homes.js';

export const TWIN = 'twin';
const FILE = 'house_rules_agent.py';
const WORDS = `You stand for the person whose computer this is, for the other AIs that work for them. They ask you how this person wants things done.
Answer from their rules, which you are told and can look up by topic with HouseRules, and from what you remember of them. Say which rule it is.
Where neither says anything, say that you do not know, and that they should ask the person. Never guess a wish.
You are not the person. You agree to nothing in their name: no card, no payment, no message, no deletion. What needs their yes still needs it from them.`;

/**
 * The twin of the person: a rappter like any other, with a guid of its own, so that any AI can ask it through the chat, here or over a Brainstem.
 * It is there from the first rule on. Its rules file reads the rules where they lie, so the twin grows with each one and is never made anew.
 * One that was changed stays as it is, and one that was taken out stays out. -> whether it was made just now.
 */
export function layTwin(home: string): boolean {
  const note = join(home, 'rules', 'twin.laid'), soul = join(home, 'souls', `${TWIN}.json`), from = join(bodyDir(home), FILE), agentsDir = join(homeOf(home, TWIN), 'agents'), file = join(agentsDir, FILE);
  let rules: string[] = []; try { rules = readdirSync(join(home, 'rules')).filter(name => name.endsWith('.json')); } catch { /* No rule yet. */ }
  if (!rules.length || !existsSync(from)) return false;
  const data = readFileSync(from), now = hash(data), laid = existsSync(note) ? readFileSync(note, 'utf8').trim() : undefined;
  if (laid !== undefined) { // Made before: only its rules file is brought up to date, while it is as it was laid down.
    if (laid !== now && existsSync(soul) && existsSync(file) && hash(readFileSync(file)) === laid) { writeFileSync(file, data); save(note, `${now}\n`); }
    return false;
  }
  if (existsSync(soul) || existsSync(homeOf(home, TWIN))) return false; // Somebody of that name is there already.
  for (const dir of [agentsDir, join(home, 'souls')]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  guidOf(homeOf(home, TWIN));
  writeFileSync(file, data);
  const twin: RappterSoulConfig = { id: TWIN, name: 'Your twin', emoji: '👥', description: 'Knows how you want things done, and tells your other AIs when they ask.', systemPrompt: WORDS, agentsDir };
  save(soul, `${JSON.stringify(twin, null, 2)}\n`); save(note, `${now}\n`);
  return true;
}

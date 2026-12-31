// The skills the person wrote or got for their other AIs, read where they lie. Nothing is copied, so there is one of each.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { staysHome } from '../estate/keys.js';
import { byItself, elsewhere, fromOutside } from '../gateway/elsewhere.js';
import { askedIn } from '../gateway/reminders.js';
import { readRegular } from '../lan/holding-files.js';
import { homeDir } from '../lan/peers.js';
import { forMember } from '../security/ask-first.js';
import { LARGEST, listBundledSkills, type MySkill } from './bundled.js';

/** Each has them in a folder of its own beside what it knows, one folder for each skill. */
const folders = (): Record<string, string> => ({
  'Claude Code': process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), Codex: process.env.CODEX_HOME || join(homedir(), '.codex'),
  Copilot: process.env.COPILOT_HOME || join(homedir(), '.copilot'), Gemini: join(homedir(), '.gemini'),
});
/** The one yes of WhatTheyKnow (organs/body/what_they_know_agent.py) is for the instruction files of these AIs, and it names them. */
function allowed(): string[] {
  try { const { may } = JSON.parse(readFileSync(join(homeDir(), 'what-they-know.json'), 'utf8')) as { may?: unknown }; return Array.isArray(may) ? may as string[] : []; } catch { return []; }
}

export type TheirSkill = MySkill & { ai: string; folder: string };
/** Not for a chat such as Telegram, a job or another computer: the yes says so. What may hold a password stays where it is. */
export async function theirSkills(): Promise<TheirSkill[]> {
  const otherAi = askedIn.getStore()?.channel === 'mcp' && !fromOutside.getStore(); // On this computer, through mcp/door.ts: it is named in that yes, and has one of its own.
  if (elsewhere() && !otherAi || byItself.getStore() || forMember()) return [];
  const may = allowed(), found: TheirSkill[] = [];
  for (const [ai, home] of Object.entries(folders()).filter(([ai]) => may.includes(ai))) {
    const dir = join(home, 'skills');
    let names: string[] = []; try { names = readdirSync(dir).filter(name => !name.startsWith('.')).sort(); } catch { /* It has none. */ }
    const good = names.filter(name => { try { const text = readRegular(join(dir, name, 'SKILL.md'), LARGEST)?.toString(); return !!text && !staysHome(text); } catch { return false; } });
    for (const skill of await listBundledSkills(dir, {}, good)) found.push({ ...skill, own: true, member: false, ai, folder: join(skill.path, '..') });
  }
  return found;
}

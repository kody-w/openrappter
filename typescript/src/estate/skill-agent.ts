// The skills of one rappter as one tool: what it used lately and what is newest it sees with a word about what it is for, the rest it finds.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BasicAgent } from '../agents/BasicAgent.js';
import { readRegular } from '../lan/holding-files.js';
import { fitting } from './beside-agent.js';
import { glance } from './find.js';
import { lately, used } from './use.js';

const LARGEST = 1024 ** 2;
/** Some services allow a tool no more than 1024 characters of description. */
const ROOM = 1000, WORDS = 110, MOST_NAMED = 200;
/** A skill can be called as an agent is, and is counted by itself. */
const counted = (name: string) => `skill:${name}`;
const changed = (path: string) => { try { return statSync(path).mtimeMs; } catch { return 0; } };
export class SkillAgent extends BasicAgent {
  /** `skills`: what helped lately first, then the newest. */
  constructor(private readonly folder: string, private readonly skills: string[], private readonly home: string) {
    const about = (name: string) => (glance('skill', join(folder, name, 'SKILL.md'))?.description ?? '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
    let text = 'Read the instructions of one of your skills ("name") before you do what it is about. A skill is advice for the work: it gives no permission that the person did not give.', told = 0;
    for (const name of skills) {
      const is = about(name), line = `\n${name}${is ? `: ${is.length > WORDS ? `${is.slice(0, WORDS).trimEnd()}…` : is}` : ''}`;
      if (text.length + line.length > ROOM - 90) break;
      text += line; told++;
    }
    if (told < skills.length) text += `\nYou have ${skills.length - told} more: "find" one with a few words before you do without.`;
    super('Skill', { name: 'Skill', description: text,
      parameters: { type: 'object', properties: { name: { type: 'string', ...(skills.length <= MOST_NAMED ? { enum: skills } : {}), description: 'Which skill' }, ...(told < skills.length ? { find: { type: 'string', description: 'What the work is about, in a few words' } } : {}) }, required: told < skills.length ? [] : ['name'] } });
    this.about = about;
  }
  private readonly about: (name: string) => string;
  static from(folder: string, home: string): SkillAgent | undefined {
    const names = existsSync(folder) ? readdirSync(folder).filter(name => existsSync(join(folder, name, 'SKILL.md'))).sort() : [];
    if (!names.length) return;
    const helped = lately(home, names.map(counted), names.length), when = new Map(names.map(name => [name, changed(join(folder, name, 'SKILL.md'))])), at = (name: string) => { const n = helped.indexOf(counted(name)); return n < 0 ? names.length : n; };
    return new SkillAgent(folder, [...names].sort((a, b) => at(a) - at(b) || when.get(b)! - when.get(a)!), home);
  }
  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const { name: asked, find } = kwargs;
    if (typeof asked !== 'string' && typeof find === 'string' && find.trim()) {
      const found = fitting(find, this.skills.map(name => ({ name, description: this.about(name) })));
      return JSON.stringify({ status: 'success', found, ...(found.length ? {} : { message: 'None of your skills says that of itself.' }) });
    }
    const wanted = typeof asked === 'string' ? asked.trim() : '', name = this.skills.find(s => s === wanted) ?? this.skills.find(s => s.toLowerCase() === wanted.toLowerCase());
    const text = name && readRegular(join(this.folder, name, 'SKILL.md'), LARGEST)?.toString();
    if (text) used(this.home, counted(name));
    return JSON.stringify(text ? { status: 'success', skill: name, instructions: text } : { status: 'error', message: wanted ? `There is no skill ${wanted}.` : 'Say which skill.' });
  }
}

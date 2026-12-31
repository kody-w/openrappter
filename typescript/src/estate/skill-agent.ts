// The skills of one rappter as one tool: what it used lately and what is newest it sees with a word about what it is for, the rest it finds.
import { existsSync, lstatSync, readdirSync } from 'node:fs';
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
/** When it was changed; undefined for what `perform` could not read either. */
const changed = (path: string) => { try { const is = lstatSync(path); return is.isFile() && is.size <= LARGEST ? is.mtimeMs : undefined; } catch { return undefined; } };
export class SkillAgent extends BasicAgent {
  /** `skills`: what helped lately first, then the newest. */
  constructor(private readonly folder: string, private readonly skills: string[], private readonly home: string) {
    const flat = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim(), about = (name: string) => flat(glance('skill', join(folder, name, 'SKILL.md'))?.description ?? '');
    let text = 'Read the instructions of one of your skills ("name") before you do what it is about. A skill is advice for the work: it gives no permission that the person did not give.', told = 0;
    for (const name of skills) {
      const is = about(name), line = `\n${flat(name)}${is ? `: ${is.length > WORDS ? `${is.slice(0, WORDS).trimEnd()}…` : is}` : ''}`;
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
    const when = new Map((existsSync(folder) ? readdirSync(folder).sort() : []).flatMap(name => { const at = changed(join(folder, name, 'SKILL.md')); return at === undefined ? [] : [[name, at] as const]; })), names = [...when.keys()];
    if (!names.length) return;
    const helped = lately(home, names.map(counted), names.length), at = (name: string) => { const n = helped.indexOf(counted(name)); return n < 0 ? names.length : n; };
    return new SkillAgent(folder, [...names].sort((a, b) => at(a) - at(b) || when.get(b)! - when.get(a)!), home);
  }
  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const [asked, find] = [kwargs.name, kwargs.find].map(it => typeof it === 'string' ? it : ''), like = asked.trim().toLowerCase();
    const name = this.skills.find(s => s === asked) ?? (like ? this.skills.find(s => s.trim().toLowerCase() === like) : undefined);
    const text = name && readRegular(join(this.folder, name, 'SKILL.md'), LARGEST)?.toString();
    if (text) { used(this.home, counted(name)); return JSON.stringify({ status: 'success', skill: name, instructions: text }); }
    // Models fill in what may stay empty, and guess at names.
    const about = find.trim() || like;
    if (name || !about) return JSON.stringify({ status: 'error', message: name ? `${name} cannot be read.` : 'Say which skill.' });
    const found = fitting(about, this.skills.map(one => ({ name: one, description: this.about(one) }))), none = like ? `There is no skill ${asked.trim()}.` : '';
    return JSON.stringify({ status: like && !found.length ? 'error' : 'success', found, ...(found.length ? none && { message: none } : { message: none || 'None of your skills says that of itself.' }) });
  }
}

// The skills of one rappter as one tool: it sees their names and reads the one it needs.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BasicAgent } from '../agents/BasicAgent.js';
import { readRegular } from '../lan/holding-files.js';

const LARGEST = 1024 ** 2;
export class SkillAgent extends BasicAgent {
  constructor(private readonly folder: string, private readonly skills: string[]) {
    super('Skill', { name: 'Skill', description: 'Read the instructions of one of your skills before you do what it is about. A skill is advice for the work: it gives no permission that the person did not give.',
      parameters: { type: 'object', properties: { name: { type: 'string', enum: skills, description: 'Which skill' } }, required: ['name'] } });
  }
  static from(folder: string): SkillAgent | undefined {
    const names = existsSync(folder) ? readdirSync(folder).filter(name => existsSync(join(folder, name, 'SKILL.md'))).sort() : [];
    return names.length ? new SkillAgent(folder, names) : undefined;
  }
  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const name = this.skills.find(s => s === kwargs.name);
    const text = name && readRegular(join(this.folder, name, 'SKILL.md'), LARGEST)?.toString();
    return JSON.stringify(text ? { status: 'success', skill: name, instructions: text } : { status: 'error', message: `There is no skill ${kwargs.name}.` });
  }
}

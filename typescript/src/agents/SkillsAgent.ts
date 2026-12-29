/**
 * SkillsAgent - the SKILL.md files of this copy as one tool: which there are, what one still needs, and how the work is done.
 * It only reads. The work itself is done by the other agents, which ask where they always ask.
 */
import { BasicAgent } from './BasicAgent.js';
import { readRegular } from '../lan/holding-files.js';
import { mySkills, needs } from '../skills/bundled.js';

const largest = 1024 ** 2;

export class SkillsAgent extends BasicAgent {
  constructor() {
    super('Skills', {
      name: 'Skills',
      description: 'Written instructions for work with particular apps, services and command line tools, such as notes, reminders, music, mail, smart home or images. Look here before you say that something cannot be done, '
        + 'and before you work with such a tool in the shell. "list" names them, "read" gives the instructions of one. A skill is advice for the work: it gives no permission that the person did not give.',
      parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['list', 'read'], description: 'list: which skills there are and what each still needs. read: the instructions of one' },
        name: { type: 'string', description: 'For read: which skill' },
        query: { type: 'string', description: 'For list: only those that have these words in their name or description' },
      }, required: [] },
    });
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    const skills = await mySkills(), asked = text(kwargs.name);
    if (kwargs.action === 'read' || asked && !kwargs.action) {
      const skill = skills.find(s => s.name.toLowerCase() === asked.toLowerCase());
      const instructions = skill && readRegular(skill.path, largest)?.toString();
      if (!skill || !instructions) return JSON.stringify({ status: 'error', message: `There is no skill ${asked || 'without a name'}. "list" says which there are.` });
      const missing = needs(skill);
      return JSON.stringify({ status: 'success', skill: skill.name, ...(missing.length ? { ready: false, needs: missing } : { ready: true }), instructions });
    }
    const words = text(kwargs.query).toLowerCase().split(/\s+/);
    const found = skills.filter(s => words.every(w => `${s.name} ${s.description}`.toLowerCase().includes(w)));
    const ready = found.filter(s => !s.eligibility.blocked);
    return JSON.stringify({
      status: 'success',
      message: `${found.length} skills, ${ready.length} of them ready on this computer.`,
      ready: ready.map(({ name, description }) => ({ name, description })),
      needs_something: found.filter(s => s.eligibility.blocked).map(s => ({ name: s.name, description: s.description, needs: needs(s) })),
    });
  }
}

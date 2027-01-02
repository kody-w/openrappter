import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { bodyDir } from '../agents/body.js';
import { agentsIn } from '../agents/python.js';
import { forMember } from '../security/ask-first.js';
import { may } from './chat-may.js';

const FILE = 'house_rules_agent.py';
/** The owner's standing rules for a rappter: those for always, and those for what it is asked (organs/body/house_rules_agent.py). It has only its own
 * agents, so it cannot ask for them. The twin, whom others ask about anything, is told all. Somebody else's question gets none, and where no rule is, nothing is started. */
export async function houseRules(home: string, question: string, all = false): Promise<string> {
  try {
    if (!may() || forMember() || !readdirSync(join(home, 'rules')).some(name => name.endsWith('.json'))) return '';
    const agent = (await agentsIn(bodyDir(home), [FILE])).get('HouseRules');
    const { status, message } = JSON.parse(await agent?.perform({ action: all ? 'all' : 'for', topic: question.slice(0, 2000) }) ?? '{}') as { status?: string; message?: string };
    return status === 'success' && typeof message === 'string' && message.startsWith('How this person') ? message : '';
  } catch { return ''; } // No such folder, or the file does not answer: the question is answered all the same.
}

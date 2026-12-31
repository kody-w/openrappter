/**
 * WeekNoteAgent - what OpenRappter did in the last seven days, and the one note a week that tells it. It needs no AI.
 */
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import { elsewhere } from '../gateway/elsewhere.js';
import { homeDir } from '../lan/peers.js';
import { forMember } from '../security/ask-first.js';
import { needsYou, setWeekly, week, weekly } from '../story/week.js';

export class WeekNoteAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'WeekNote',
      description: 'What OpenRappter itself did on this computer in the last seven days: what it sorted, mended and learned, and what waits for the person. Actions: tell, waiting (only what waits for the person), on, off. on and off are for the short note it sends by itself once a week. Not for the calendar or the work of the person.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['tell', 'waiting', 'on', 'off'], description: 'What to do.' } }, required: [] },
    };
    super('WeekNote', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const { action = 'tell' } = kwargs, home = homeDir(), say = (status: 'success' | 'error', message: string) => JSON.stringify({ status, message });
    if (forMember()) return say('error', 'What happened on a computer is told to its own person only.');
    // Others can write in a chat such as Telegram, and what waits here is not for them.
    if (elsewhere()) return say('error', 'This is told only on the computer itself: in the terminal or on its page.');
    if (action === 'on' || action === 'off') {
      const was = weekly(home);
      setWeekly(home, action === 'on');
      return say('success', action === 'on' ? `${was ? 'It is on already' : 'It is on again'}: one short note a week, and none when nothing happened.` : 'No more weekly notes. To have them again, say: weekly note on');
    }
    if (action === 'waiting') return say('success', await needsYou(home));
    return action === 'tell' ? say('success', (await week(home)).text) : say('error', `Unknown action: ${String(action)}. Use tell, waiting, on or off`);
  }
}

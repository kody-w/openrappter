/** The list of steps the person sees while the AI works at the terminal. It is what the AI last said, and is kept nowhere. */
import { BasicAgent } from './BasicAgent.js';

export interface Step { text: string; state: 'open' | 'doing' | 'done' }
export function steps(args: Record<string, unknown>): Step[] {
  return (Array.isArray(args.steps) ? args.steps : []).flatMap((one: unknown): Step[] => {
    const { text, state } = (one ?? {}) as Record<string, unknown>;
    return typeof text === 'string' && text.trim() ? [{ text: text.trim().slice(0, 300), state: state === 'doing' || state === 'done' ? state : 'open' }] : [];
  }).slice(0, 50);
}
export class TodoAgent extends BasicAgent {
  constructor() {
    super('Todo', { name: 'Todo', description: 'Shows the person your list of steps for work that takes three or more. Give the whole list each time: when you begin, and whenever a step is begun or done. One step is "doing" at a time.',
      parameters: { type: 'object', properties: { steps: { type: 'array', description: 'All steps, in order', items: { type: 'object', properties: { text: { type: 'string', description: 'The step in a few words' }, state: { type: 'string', enum: ['open', 'doing', 'done'] } }, required: ['text', 'state'] } as { type: string } } }, required: ['steps'] } });
  }
  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const all = steps(kwargs);
    return JSON.stringify(all.length ? { status: 'success', message: `The person sees it: ${all.filter(one => one.state === 'done').length} of ${all.length} done.` } : { status: 'error', message: 'Give steps: [{ "text": "…", "state": "open" }].' });
  }
}

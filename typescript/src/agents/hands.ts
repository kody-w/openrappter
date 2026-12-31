// absorbed: a Brainstem's agents run where it runs, and `needed.ts` picks among those; new is an ability that only the asking program has
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Tool, ToolCall } from '../providers/types.js';

/** What the program that asks can do itself, as the window can look into the calendar, and this computer's gateway cannot. */
export interface Hand { name: string; description: string }

/** Those that can be offered. One that is not right is left out, and does not cost the person their answer. */
export const fit = (list: unknown[]): Hand[] => list.flatMap(one => {
  const { name, description } = (one ?? {}) as Partial<Record<keyof Hand, unknown>>;
  return typeof name === 'string' && /^[A-Za-z][\w-]{0,63}$/.test(name) && typeof description === 'string' && description.trim() ? [{ name, description: description.trim().slice(0, 400) }] : [];
}).slice(0, 60);

/** For the question being answered now. Nobody else's question knows of them. */
export const offering = new AsyncLocalStorage<Hand[]>();

/** The question goes back to who asked it, unanswered: it does it with `hand`. Nothing was done here, and nothing of it is kept. */
export class HandedBack extends Error {
  constructor(readonly hand: string) { super(`This is done where it was asked, with ${hand}.`); }
}

const TOOL = 'HandBack';
export const handTool = (hands: Hand[]): Tool => ({ type: 'function', function: { name: TOOL,
  description: 'Give this question back to the program the person asks from. That program then answers it whole, with an ability only it has; you say nothing. ' +
    'Call this first and alone, before any other tool, whenever the question needs one of these, in whole or in part, or goes on from something answered there, also when one of your own tools could do something like it: ' +
    `there the person sees what came of it, presses it and can take it back.\n${hands.map(h => `- ${h.name}: ${h.description}`).join('\n')}`,
  parameters: { type: 'object', properties: { ability: { type: 'string', enum: hands.map(h => h.name), description: 'The one it needs first.' } }, required: ['ability'] } } });

/** Which of them this reply asks for, if any. */
export function handed(calls: ToolCall[], hands: Hand[]): Hand | undefined {
  const call = calls.find(tc => tc.function.name === TOOL);
  if (!call) return;
  let ability: unknown;
  try { ability = (JSON.parse(call.function.arguments) as { ability?: unknown } | null)?.ability; } catch { /* It did ask. */ }
  return hands.find(h => h.name === ability) ?? hands[0];
}

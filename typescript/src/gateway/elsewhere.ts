import { AsyncLocalStorage } from 'node:async_hooks';
import { askedIn } from './reminders.js';

/** Set around a question from a way in that has no `askedIn`. */
export const fromOutside = new AsyncLocalStorage<true>();
/** Asked in a chat such as Telegram, where others than this computer's person can write. What lies here is not for them. */
export const elsewhere = () => !!fromOutside.getStore() || (askedIn.getStore()?.channel ?? 'webchat') !== 'webchat';
/** Set around a job: nobody asked just now, and its answer may go anywhere. */
export const byItself = new AsyncLocalStorage<true>();

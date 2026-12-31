import { AsyncLocalStorage } from 'node:async_hooks';
import { typed } from '../security/ask-first.js';
import { askedIn } from './reminders.js';

/** Set around a question from a way in that has no `askedIn`, such as iMessage. */
export const fromOutside = new AsyncLocalStorage<true>();
/** Asked in a chat such as Telegram, where others than this computer's person can write. What lies here is not for them. */
export const elsewhere = () => !!fromOutside.getStore() || (askedIn.getStore()?.channel ?? 'webchat') !== 'webchat';
/** Nobody asked just now: it is a job or a reminder, and its answer may go anywhere. */
export const byItself = () => typed.getStore() === '';

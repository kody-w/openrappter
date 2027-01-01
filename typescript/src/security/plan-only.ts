/** The person wants a plan and no changes. It holds in the code, and not because the AI was asked to behave. */
import { AsyncLocalStorage } from 'node:async_hooks';

/** Set around a turn at the terminal. `on` can be switched while it runs. */
export const planOnly = new AsyncLocalStorage<{ on: boolean }>();
export const onlyPlans = () => !!planOnly.getStore()?.on;
export const PLAN = '<plan_only>The person wants a plan first. Look at what you need, change nothing, and end with the plan: short steps, and which files. Tools that change something do not run now.</plan_only>';
export const LOOK = '<only_look>Only look, and change nothing: tools that change something do not run now. Answer with what you found, and say what you could not find out.</only_look>';
export const notNow = (what: string) => JSON.stringify({ status: 'error', message: `Only a plan is asked for, so ${what} did not run. Read, search and look, then answer with the plan.`, plan_only: true });

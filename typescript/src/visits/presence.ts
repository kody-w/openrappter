import { create, readAnswer } from '../needs/index.js';
import { deliverVisit } from '../lan/visits.js';
import { atMachine, checklist, finishVisit, idleSeconds, listVisits, thisMachine } from './index.js';

const AWAY = 30 * 60;   // idle this long counts as away
const BACK = 2 * 60;    // input this recent counts as someone at the machine

/** When someone sits down at this machine after being away and visits are queued for it, raise one card listing
 * them all (which reaches the owner's phone through needs.notify too). "Done" closes them; "Later" keeps them. */
export function watchPresence({ every = 60_000, idle = idleSeconds, machine: override = '' }:
  { every?: number; idle?: () => number | null | Promise<number | null>; machine?: string } = {}):
  (() => void) & { tick: () => Promise<void> } {
  let away = true;
  const tick = async () => {
    const seconds = await idle();
    if (seconds == null) return;
    if (seconds >= AWAY) { away = true; return; }
    if (!away || seconds > BACK) return;
    away = false;
    try {
      const machine = override || thisMachine();
      const open = listVisits().filter(v => atMachine(v, machine));
      if (!open.length) return;
      const card = await create(`You're at ${machine}: ${open.length} thing${open.length > 1 ? 's' : ''} need your hands here`,
        ['Done, all of them', 'Later'], { class: 'other', ctx: checklist(open), ttl: 4 * 3600, source: 'visits' });
      const poll = setInterval(async () => {
        const reply = await readAnswer(card.id).catch(() => null);
        if (!reply) return;
        clearInterval(poll);
        if (reply.choice === 1) {
          for (const v of open) {
            const done = finishVisit(v.id);
            if (done) await deliverVisit(done);
          }
        }
      }, 30_000);
      poll.unref?.();
      setTimeout(() => clearInterval(poll), 4 * 3600_000).unref?.();
    } catch {
      // A reminder never breaks the gateway.
    }
  };
  const timer = setInterval(() => { void tick(); }, every);
  timer.unref?.();
  return Object.assign(() => clearInterval(timer), { tick });
}

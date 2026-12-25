import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { homeDir, save } from '../lan/peers.js';
import { create, get, readAnswer } from '../needs/index.js';
import { deliverVisit } from '../lan/visits.js';
import { atMachine, checklist, finishVisit, idleSeconds, listVisits, thisMachine } from './index.js';

const AWAY = 30 * 60;   // idle this long counts as away
const BACK = 2 * 60;    // input this recent counts as someone at the machine

/** The card that is out and what it lists. In a file, so that a gateway that starts anew still hears the answer: a reminder
 * must not keep an update waiting until somebody has read it. */
const asked = z.object({ card: z.string(), visits: z.string().array() });
const file = () => join(homeDir(), 'visits-card.json');

/** Act on the card that is out. -> whether one still waits for its answer. */
async function settle(): Promise<boolean> {
  if (!existsSync(file())) return false;
  let out: z.infer<typeof asked>;
  try { out = asked.parse(JSON.parse(readFileSync(file(), 'utf8'))); } catch { rmSync(file(), { force: true }); return false; }
  const reply = await readAnswer(out.card);
  if (!reply) {
    const card = await get(out.card);
    if (card && (card.expires == null || card.expires > Date.now() / 1000)) return true;
  } else if (reply.choice === 1) {
    for (const id of out.visits) {
      const done = finishVisit(id);
      if (done) await deliverVisit(done);
    }
  }
  rmSync(file(), { force: true });
  return false;
}

/** When someone sits down at this machine after being away and visits are queued for it, raise one card listing
 * them all (which reaches the owner's phone through needs.notify too). "Done" closes them; "Later" keeps them. */
export function watchPresence({ every = 60_000, idle = idleSeconds, machine: override = '' }:
  { every?: number; idle?: () => number | null | Promise<number | null>; machine?: string } = {}):
  (() => void) & { tick: () => Promise<void> } {
  let away = true;
  const tick = async () => {
    const waiting = await settle().catch(() => true); // A reminder never breaks the gateway, and one is enough.
    const seconds = await idle();
    if (seconds == null) return;
    if (seconds >= AWAY) { away = true; return; }
    if (!away || seconds > BACK) return;
    away = false;
    if (waiting) return;
    try {
      const machine = override || thisMachine();
      const open = listVisits().filter(v => atMachine(v, machine));
      if (!open.length) return;
      const card = await create(`You're at ${machine}: ${open.length} thing${open.length > 1 ? 's' : ''} need your hands here`,
        ['Done, all of them', 'Later'], { class: 'other', ctx: checklist(open), ttl: 4 * 3600, source: 'visits', gateway: false });
      save(file(), JSON.stringify({ card: card.id, visits: open.map(v => v.id) }));
    } catch {
      // A reminder never breaks the gateway.
    }
  };
  const timer = setInterval(() => { void tick(); }, every);
  timer.unref?.();
  return Object.assign(() => clearInterval(timer), { tick });
}

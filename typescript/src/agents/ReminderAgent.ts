/**
 * ReminderAgent - reminds a person at a time they name, once or on set days of the week, in the chat where they asked. It needs no AI and no approval: nobody else hears of it.
 */
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import { forMember } from '../security/ask-first.js';
import { scheduler } from './CronAgent.js';
import { runningJobs } from '../gateway/running-jobs.js';
import { MOST, OWN, alarmFrom, askedIn, cancels, dropReminder, everyFrom, againAt, lastSaid, movedTo, afterRest, isPaused, moves, nextOf, onDay, redate, rests, snoozes, reminderFrom, reminders, setReminder, spanOf, spoken, spokenOf, taskOf, timeOrHalf, timerFrom } from '../gateway/reminders.js';

const example = 'For example: remind me tomorrow at 9 to call the bank';

export class ReminderAgent extends BasicAgent {
  constructor() {
    const metadata: AgentMetadata = {
      name: 'Reminder',
      description: 'Remind the person in this chat at a set time, once or every day or on set days of the week. Actions: set (what, when), move (id, when), snooze (when: the one that came last here), pause (id, when: today, once, until Monday, for 3 days; only one that comes again), resume (id), list, remove (id). For work that is done again and again, use Cron. Look at the clock with ThisComputer before you work out a date.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['set', 'move', 'snooze', 'pause', 'resume', 'list', 'remove'], description: 'What to do.' },
          what: { type: 'string', description: "What to remind of (for 'set'), such as 'call the bank'." },
          when: { type: 'string', description: "When (for 'set', 'move' and 'snooze'; for 'list' today or tomorrow), by this computer's clock: '2026-05-04 15:00', 'in 20 minutes', 'tomorrow at 9', 'Friday at 3 pm', 'every day at 8 am', 'every Monday and Thursday at 9 am'." },
          id: { type: 'string', description: "Which one (for 'move', 'pause', 'resume' and 'remove'), as 'list' shows it." },
        },
        required: [],
      },
    };
    super('Reminder', metadata);
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const { action = 'list', what, when, id, query } = kwargs as Record<string, string | undefined>;
    const say = (status: 'success' | 'error', more: object) => JSON.stringify({ status, ...more });
    // What a person wants to be reminded of is theirs. And a chat sees only its own; all of them only who sits at the command line.
    if (forMember()) return say('error', { message: 'Reminders stay on their own computer: another member of the pack neither sees nor sets them.' });
    const here = reminders(askedIn.getStore() ?? (scheduler.jobs ? OWN : undefined));
    const day = action === 'list' && /^\s*(today|tomorrow)\s*$/i.exec(when ?? '')?.[1].toLowerCase();
    if (day) {
      const those = onDay(here, day === 'today' ? 0 : 1), [first] = here.filter(one => !those.some(it => it.one.id === one.id)); // Sorted by when they come.
      const time = (at: Date) => at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      return say('success', { message: those.length ? `${day === 'today' ? 'Today' : 'Tomorrow'} I will remind you:\n${those.map(({ one, when: at }) => `- ${at.getTime() <= Date.now() ? `was due ${spoken(at)}, not said yet` : `at ${time(at)}`}: ${one.what} (${one.id})`).join('\n')}`
        : `No reminder is set for ${day === 'today' ? 'the rest of today' : 'tomorrow'}.${first ? ` The next one: ${spoken(new Date(first.due))}, ${first.what}` : ''}` });
    }
    if (action === 'list' && (what === 'timer' || what === 'alarm')) { // How long is left.
      const those = here.filter(one => one.kind === what);
      return say('success', { message: those.length ? those.map(one => `${one.what}: ${spokenOf(one)}${Date.parse(one.due) > Date.now() ? `, in ${spanOf(Date.parse(one.due) - Date.now())}` : ''} (${one.id})`).join('\n') : `No ${what} is set.` });
    }
    if (action === 'list') return say('success', here.length ? { message: `I will remind you:\n${here.map(it => `- ${spokenOf(it)}${it.kind === 'timer' && Date.parse(it.due) > Date.now() ? `, in ${spanOf(Date.parse(it.due) - Date.now())}` : ''}: ${it.what} (${it.id})`).join('\n')}\n\nTo take one away: Reminder remove ${here[0].id}` } : { message: 'No reminders are set.' });
    if (action === 'remove') {
      const named = !id && query ? cancels(query, here) : undefined, meant = named?.meant ?? [];
      if (named && !meant.length) return say('error', { message: `There is no such ${named.kind}.${here.length ? ` There are: ${here.map(one => `${one.id} (${one.what})`).join(', ')}` : ''}` });
      if (named?.every) {
        // The command line sees those of every chat, and somebody else may wait for one of them.
        const mine = askedIn.getStore() || scheduler.jobs ? meant : meant.filter(one => one.channel === OWN.channel && one.conversationId === OWN.conversationId && one.sessionId === OWN.sessionId), others = meant.length - mine.length;
        for (const one of mine) dropReminder(one.id);
        const stay = others ? `${others === 1 ? 'One was' : `${others} were`} set in another chat and ${others === 1 ? 'stays' : 'stay'}. To see ${others === 1 ? 'it' : 'them'}: Reminder list` : '';
        return say(mine.length ? 'success' : 'error', { message: [mine.length ? `I will not remind you of ${mine.length === 1 ? `that: ${mine[0].what}` : `these:\n${mine.map(one => `- ${spokenOf(one)}: ${one.what}`).join('\n')}`}` : 'Nothing was taken away.', stay].filter(Boolean).join('\n') });
      }
      if (meant.length > 1) return say('error', { message: `Which one? Nothing was taken away yet:\n${meant.map(one => `- ${spokenOf(one)}: ${one.what} (${one.id})`).join('\n')}\nSay: Reminder remove ${meant[0].id}` });
      const it = meant[0] ?? here.find(one => one.id === id?.trim().toLowerCase());
      if (!it) return say('error', { message: `${id ? `There is no reminder ${id}` : 'Which one?'}${here.length ? `. There are: ${here.map(one => `${one.id} (${one.what})`).join(', ')}` : '. None is set.'}` });
      dropReminder(it.id);
      return say('success', { message: `I will not remind you of that: ${it.what}` });
    }
    if (action === 'move') {
      const named = !id && query ? moves(query, here) : undefined, meant = named?.meant ?? here.filter(one => one.id === id?.trim().toLowerCase());
      if (!meant.length) return say('error', { message: `There is no such reminder.${here.length ? ` There are: ${here.map(one => `${one.id} (${one.what})`).join(', ')}` : ''}` });
      if (meant.length > 1) return say('error', { message: `Which one? Nothing was moved yet:\n${meant.map(one => `- ${spokenOf(one)}: ${one.what} (${one.id})`).join('\n')}` });
      const [one] = meant, to = movedTo(one, named?.to ?? when ?? '');
      if (to === 'half') return say('error', { message: 'Morning or evening? Nothing was moved yet. Say it once more with am or pm, such as: to 6:30 am' });
      if (!to) return say('error', { message: `I did not understand the new time, so it stays as it was: ${spokenOf(one)}. For example: ${one.every ? 'to 9 am' : 'to tomorrow at 9'}` });
      if (to.when.getTime() <= Date.now()) return say('error', { message: `That time is over (${spoken(to.when)}), so it stays as it was: ${spokenOf(one)}.` });
      return say('success', { message: `I will remind you ${spokenOf(redate(one, to.when, to.every))} instead: ${one.what}`, id: one.id });
    }
    if (action === 'pause' || action === 'resume') {
      const named = !id && query ? rests(query, here) : undefined, meant = named?.meant ?? here.filter(one => one.id === id?.trim().toLowerCase());
      if (!meant.length) return say('error', { message: `There is no such reminder.${here.length ? ` There are: ${here.map(one => `${one.id} (${one.what})`).join(', ')}` : ''}` });
      if (meant.length > 1) return say('error', { message: `Which one? Nothing was changed yet:\n${meant.map(one => `- ${spokenOf(one)}: ${one.what} (${one.id})`).join('\n')}` });
      const one = meant[0], { every } = one;
      if (!every) return say('error', { message: `This one comes only once, ${spokenOf(one)}: ${one.what}. Nothing was changed. It can be moved or taken away.` });
      // Not touched when it is not paused: one that is due just now would never be said.
      if (action === 'resume' && !isPaused(one)) return say('success', { message: `It is not paused. I will remind you ${spokenOf(one)}: ${one.what}`, id: one.id });
      if (action === 'resume') return say('success', { message: `I will remind you ${spokenOf(redate(one, nextOf(every), undefined, false))} again: ${one.what}\nThe next time is ${spoken(nextOf(every))}.`, id: one.id });
      const how = named?.how ?? when ?? '';
      if (!how) return say('error', { message: `Until when? Nothing was changed yet. For example: pause my reminder until Monday, or for 3 days. To take it away for good: Reminder remove ${one.id}` });
      const next = afterRest({ ...one, every }, how);
      if (next === 'before') return say('error', { message: `It comes before that, ${spoken(new Date(one.due))}, and I can only leave out the next one. Nothing was changed.` });
      if (next === 'half') return say('error', { message: 'Morning or evening? Nothing was changed yet. Say it once more with am or pm, such as: until 6:30 am' });
      if (!next) return say('error', { message: `I did not understand until when, so it stays as it was: ${spokenOf(one)}. For example: until Monday, or for 3 days` });
      if (next.getTime() <= Date.parse(one.due)) return say('success', { message: `It does not come before ${spoken(new Date(one.due))} anyway: ${one.what}`, id: one.id });
      // "Until December 29", said on that day, is a year. So long, a pill is better taken off the list by name.
      if (next.getTime() > Date.now() + 70 * 86_400_000) return say('error', { message: `That would be a long time, until ${spoken(next)}, so nothing was changed. I pause for two months at most. To take it away for good: Reminder remove ${one.id}` });
      redate(one, next, undefined, true);
      return say('success', { message: `The next time I will remind you is ${spoken(next)}: ${one.what}${Date.parse(one.due) <= Date.now() ? `\nThe one of ${spoken(new Date(one.due))} was not said yet, and is left out too.` : ''}`, id: one.id });
    }
    if (action === 'snooze') {
      const last = lastSaid(askedIn.getStore() ?? OWN), again = (query ? snoozes(query) : undefined) ?? againAt(when ?? '10');
      if (!last) return say('error', { message: 'No reminder came here since I was started, so there is none to say again.' });
      if (again === 'half') return say('error', { message: 'Morning or evening? Nothing was set yet. Say it once more with am or pm, such as: snooze until 6:30 am' });
      if (!again || again.getTime() <= Date.now()) return say('error', { message: 'I did not understand for how long, so nothing was set. For example: snooze for 20 minutes' });
      if (here.length >= MOST) return say('error', { message: `${MOST} reminders are set already, and that is the most I keep. Remove one first.` });
      const it = setReminder(last.what, again, last.text, last.kind);
      return say('success', { message: `I will remind you again ${spoken(again)}: ${it.what}`, id: it.id });
    }
    if (action !== 'set') return say('error', { message: `Unknown action: ${action}. Use set, move, snooze, pause, resume, list or remove` });
    const time = what && when ? timeOrHalf(when) : undefined;
    const timer = !what && query ? timerFrom(query) : undefined;
    if (timer === 'when') return say('error', { message: 'For how long, or for when? Nothing was set yet. Say it in one sentence: set a timer for 5 minutes' });
    if (timer === 'short') return say('error', { message: 'I look at the clock only every few seconds, so a minute is the shortest. Nothing was set.' });
    const first = timer ?? (what && when ? /\b(?:every|each|daily|weekly|monthly)\b/i.test(when) ? 'again' : time === 'half' ? time : { what, when: time } : query ? reminderFrom(query) : undefined);
    const often = timer === 'again' ? everyFrom(query!, undefined, alarmFrom) : timer || first && typeof first === 'object' && first.when ? undefined : what && when ? everyFrom(`remind me ${when} to do it`) : everyFrom(query ?? '');
    const it = typeof often === 'object' && what && when ? { ...often, what } : often ?? first, every = typeof often === 'object' ? often.every : undefined;
    if (it === 'unclear') return say('error', { message: `I am not sure which time you mean, so nothing was set. Say the time first. ${example}` });
    if (it === 'half') return say('error', { message: 'Morning or evening? Nothing was set yet. Say it once more with am or pm, such as: at 6:30 am' });
    if (it === 'again') return say('error', { message: 'I can remind you once, every day, or on set days of the week, but not in this way, so nothing was set. For example: remind me every Monday at 9 am to water the plants. For anything else there are scheduled jobs: see Scheduled jobs on the web page.' });
    const bare = query && !it ? taskOf(query) : undefined;
    if (bare) return say('error', { message: `When? Nothing was set yet. Say it in one sentence: remind me tomorrow at 9 to ${bare}` });
    if (!it?.when || !it.what.trim()) return say('error', { message: `I did not understand ${it ? 'when' : 'what or when'}, so nothing was set. ${example}` });
    const now = Date.now(), at = it.when.getTime();
    if (at <= now) return say('error', { message: `That time is over (${spoken(it.when)}), so nothing was set.` });
    if (at > now + 5 * 366 * 86_400_000) return say('error', { message: 'That is more than five years away, so nothing was set.' });
    if (here.length >= MOST) return say('error', { message: `${MOST} reminders are set already, and that is the most I keep. Remove one first.` });
    const kind = timer && typeof timer === 'object' ? timer.kind : timer ? 'alarm' : undefined, kept = setReminder(it.what.trim(), it.when, query ?? it.what, kind, every);
    // The running gateway says it. From another process: is there one?
    const off = !scheduler.jobs && await runningJobs().list().then(() => false, () => true);
    return say('success', { message: `I will remind you ${spokenOf(kept)}: ${kept.what}${every ? `\nThe first time is ${spoken(it.when)}. To stop it: Reminder remove ${kept.id}` : ''}${kind === 'alarm' ? '\nIt is one message and no alarm clock. Do not count on it to wake you.' : ''}${process.platform === 'win32' && kept.channel === 'webchat' ? `\nWindows shows no notice of it. You find it on OpenRappter's web page, in the chat${kept.sessionId === OWN.sessionId ? ' "reminders"' : ' where you asked'}.` : ''}${off ? '\nOpenRappter\'s background service is not running, and only it can remind you. Start it with: raptr gateway start' : ''}`, id: kept.id });
  }
}

/**
 * Everything on a gateway shares one AI, and that AI closes for hours when it is asked too much. One program that asked
 * 191 times in an hour left nobody else an answer for the rest of the day. So a program gets its share an hour and is
 * told when it may go on. A person at the chat window or in a channel is not counted.
 */
const hour = 3600_000;

export class ShareUsed extends Error {
  constructor(readonly until: number, limit: number) {
    // Rounded up, so that asking at the time shown is not refused again.
    const time = new Date(Math.ceil(until / 60_000) * 60_000).toLocaleTimeString([], { timeStyle: 'short' });
    super(`This program asked ${limit} questions in an hour. The AI is shared, so it takes the next one from it at ${time}.`);
    this.name = 'ShareUsed';
  }
}

export class Shares {
  private readonly asked = new Map<string, number[]>();

  /** Counts a question before it is asked, so that many at once count as well. Returns how to take it back when nothing reached the AI. */
  take(who: string, limit: number, now = Date.now()): () => void {
    for (const [one, times] of this.asked) {
      const recent = times.filter(at => now - at < hour);
      if (recent.length) this.asked.set(one, recent); else this.asked.delete(one);
    }
    const times = this.asked.get(who) ?? [];
    if (times.length >= limit) throw new ShareUsed(times[0] + hour, limit);
    this.asked.set(who, [...times, now]);
    return () => {
      const left = this.asked.get(who) ?? [], at = left.indexOf(now);
      if (at >= 0) this.asked.set(who, left.filter((_, i) => i !== at));
    };
  }
}

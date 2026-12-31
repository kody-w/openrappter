/**
 * A question that carries a key is answered once. The same send again (a lost connection, a second tap) gets the first
 * answer, and whoever knows the key can call the question off while it is being answered.
 */
import { createHash } from 'node:crypto';

export interface Answer { status: number; answer: object }

const KEPT_FOR = 10 * 60_000;
const MOST = 200;

export class Once {
  private all = new Map<string, { asked: string; at: number; done: boolean; halt: AbortController; answer: Promise<Answer> }>();

  /** `question`: only its mark is kept, for it can be large. */
  ask(key: string, question: string, think: (signal: AbortSignal) => Promise<Answer>, now = Date.now()): Promise<Answer> {
    const asked = createHash('sha256').update(question).digest('base64url');
    for (const [k, one] of this.all) if (one.done && now - one.at > KEPT_FOR) this.all.delete(k);
    const before = this.all.get(key);
    if (before) {
      return before.asked === asked ? before.answer : Promise.resolve({ status: 409, answer: { error: 'That key was already used for another question.' } });
    }
    if (this.all.size >= MOST) {
      const old = [...this.all].find(([, one]) => one.done);
      if (old) this.all.delete(old[0]);
    }
    const halt = new AbortController();
    const off = new Promise<Answer>(resolve => halt.signal.addEventListener('abort', () => resolve({ status: 499, answer: { error: 'It was called off.' } }), { once: true }));
    const one = { asked, at: now, done: false, halt, answer: Promise.race([think(halt.signal), off]) };
    this.all.set(key, one);
    const end = (kept: boolean) => {
      one.done = true;
      // A failure is no answer: the next try may ask again.
      if (!kept && this.all.get(key) === one) this.all.delete(key);
    };
    one.answer.then(a => end(a.status === 200), () => end(false));
    return one.answer;
  }

  /** What its tools did before stays done. */
  stop(key: string): boolean {
    const one = this.all.get(key);
    if (!one || one.done || one.halt.signal.aborted) return false;
    one.halt.abort();
    return true;
  }
}

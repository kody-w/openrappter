/**
 * Waiting for you: the open approval cards (docs/needs.md), with their buttons.
 * Nothing moves under the pointer: a question that is over stays where it was, and a new one comes last.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { gateway } from '../services/gateway.js';

export interface Card {
  id: string;
  title: string;
  ctx?: string | null;
  opts: { label: string; rec?: boolean }[];
  created: number;
  expires?: number | null;
}
interface Shown { key: number; card: Card; over?: string; answered?: boolean; busy?: boolean; note?: string }

/** What the person reads and presses. When this differs, it is another question, also under the same id. */
const same = (a: Card, b: Card) => a.id === b.id && a.created === b.created && a.title === b.title && (a.ctx ?? '') === (b.ctx ?? '')
  && JSON.stringify(a.opts) === JSON.stringify(b.opts);

const CLOSED = 'Closed: answered elsewhere, taken back or out of time.';

export const listCards = async (): Promise<Card[]> =>
  [...(await gateway.call<{ needs?: Card[] }>('needs.list')).needs ?? []].sort((a, b) => a.created - b.created);

@customElement('openrappter-waiting')
export class OpenRappterWaiting extends LitElement {
  static styles = css`
    :host { display: block; padding: 1.5rem; max-width: 48rem; }
    h2 { font-size: 1.0625rem; font-weight: 600; margin: 0 0 0.25rem; overflow-wrap: anywhere; }
    p { margin: 0 0 1rem; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; }
    article { border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-secondary); padding: 1rem; margin-bottom: 1rem; }
    pre {
      margin: 0.5rem 0; font: inherit; font-size: 0.875rem; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere;
      max-height: 16rem; overflow: auto;
    }
    /* What is said here changes while the person aims at a button further down: two lines, whatever it says. */
    .said { height: 3em; overflow: auto; font-size: 0.8125rem; line-height: 1.5; color: var(--text-secondary); overflow-wrap: anywhere; }
    p.said { font-size: 0.875rem; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.75rem 0 0.5rem; }
    button {
      font: inherit; font-size: 0.875rem; padding: 0.5rem 0.875rem; cursor: pointer; border-radius: 0.375rem;
      color: var(--text-primary); background: var(--bg-tertiary); border: 1px solid var(--border);
    }
    button:hover:enabled { border-color: var(--accent); }
    button:disabled { cursor: default; opacity: 0.55; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .said.wrong { color: var(--error); }
  `;

  /** The open questions, oldest first; undefined until OpenRappter has said. */
  @property({ attribute: false }) cards?: Card[];
  /** Without a connection nothing can be answered, and the line that says so above moves the page. */
  @property({ type: Boolean }) connected = false;
  /** Connected, and for a moment already: the page stands still again. */
  @state() private ready = false;
  private settling?: ReturnType<typeof setTimeout>;
  /** When the page last changed its shape, whatever the reason: a wrapped line, a scrollbar, a window made smaller. */
  private moved = -Infinity;
  private watch?: ResizeObserver;

  connectedCallback() {
    super.connectedCallback();
    if (typeof ResizeObserver === 'undefined') return;
    this.watch = new ResizeObserver(() => { this.moved = performance.now(); });
    this.watch.observe(this);
    if (this.parentElement) this.watch.observe(this.parentElement);
  }
  @state() private shown: Shown[] = [];
  private keys = 0;

  protected willUpdate(changed: Map<string, unknown>) {
    if (changed.has('cards') && this.cards) this.take(this.cards);
    if (changed.has('connected')) {
      clearTimeout(this.settling);
      if (!this.connected || !this.shown.length) this.ready = this.connected;
      else this.settling = setTimeout(() => { this.ready = true; }, 800);
    }
  }

  disconnectedCallback() {
    clearTimeout(this.settling);
    this.watch?.disconnect();
    super.disconnectedCallback();
  }

  private take(cards: Card[]) {
    const left = [...cards];
    const kept = this.shown.map(row => {
      const at = left.findIndex(card => same(card, row.card));
      const card = at >= 0 ? left.splice(at, 1)[0] : undefined;
      if (row.answered) return row; // Also when an older list, that came late, still has it.
      if (card) return { ...row, card, over: undefined };
      return row.busy || row.over ? row : { ...row, over: CLOSED, note: undefined };
    });
    this.shown = [...kept, ...left.map(card => ({ key: ++this.keys, card }))];
  }

  private set({ key }: Shown, change: Partial<Shown>) {
    this.shown = this.shown.map(r => r.key === key ? { ...r, ...change } : r);
  }

  private async press({ key }: Shown, choice: number, event: MouseEvent) {
    // A pointer aimed before the page moved may be on another button now. The keyboard (detail 0) goes with its button.
    if (event.detail && performance.now() - this.moved < 500) return;
    const row = this.shown.find(r => r.key === key); // As it is now, not as it was when the button was drawn.
    if (!row || row.busy || row.over || !this.ready) return;
    this.set(row, { busy: true, note: undefined });
    let sent = false;
    try {
      // The answer goes by the id alone. Look once more, so that it never lands on a question nobody read.
      const now = await listCards();
      if (now.some(card => same(card, row.card))) {
        sent = true;
        const { label } = await gateway.call<{ label: string }>('needs.answer', { id: row.card.id, choice });
        this.set(row, { busy: false, answered: true, over: `You answered: ${label}` });
      } else {
        this.set(row, { busy: false });
        this.take(now);
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.set(row, { busy: false, note: /already answered/i.test(why) ? undefined
        : sent ? `Not confirmed. Press again if it is still open. (${why})`
          : `Nothing was sent: ${why}` });
      await listCards().then(now => this.take(now), () => { /* The list comes again with the connection. */ });
    }
    this.dispatchEvent(new CustomEvent('answered', { bubbles: true, composed: true }));
  }

  private until({ expires }: Card) {
    if (!expires) return '';
    const end = new Date(expires * 1000), today = end.toDateString() === new Date().toDateString();
    return `Open until ${end.toLocaleString([], today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' })}`;
  }

  render() {
    if (!this.cards) return html`<p>Looking for questions…</p>`;
    const open = this.shown.filter(row => !row.over).length;
    return html`
      <p class="said" role="status">${open ? `${open === 1 ? 'One open question' : `${open} open questions`}. The first answer counts, here or on your phone.`
        : 'Nothing waits for you. A new question comes here.'}</p>
      ${this.shown.map(row => html`<article>
        <h2>${row.card.title}</h2>
        ${row.card.ctx ? html`<pre>${row.card.ctx}</pre>` : nothing}
        <div class="row">${row.card.opts.map((opt, i) => html`<button ?disabled=${row.busy || !!row.over || !this.ready}
          @click=${(event: MouseEvent) => this.press(row, i + 1, event)}>${opt.label}${opt.rec ? ' (suggested)' : ''}</button>`)}</div>
        <div class="said ${row.note ? 'wrong' : ''}" role=${row.note ? 'alert' : 'note'}>${row.note ?? row.over ?? this.until(row.card)}</div>
      </article>`)}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-waiting': OpenRappterWaiting;
  }
}

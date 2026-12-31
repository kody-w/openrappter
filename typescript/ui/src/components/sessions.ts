/**
 * Past chats: each by what was said first, newest on top. Open one to read it and go on with it.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateway } from '../services/gateway.js';
import type { ChatSessionSummary } from '../types.js';

const day = 86_400_000;

@customElement('openrappter-sessions')
export class OpenRappterSessions extends LitElement {
  static styles = [css`
    :host { display: block; padding: 1.5rem; max-width: 60rem; }
    p { margin: 0 0 1rem; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; }
    input {
      width: 100%; box-sizing: border-box; margin-bottom: 1rem; padding: 0.625rem 0.75rem; font: inherit; font-size: 0.875rem;
      color: var(--text-primary); background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 0.375rem;
    }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem; border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-secondary); }
    li:hover { border-color: var(--accent); }
    button { font: inherit; color: var(--text-primary); cursor: pointer; background: none; border: 0; border-radius: 0.375rem; }
    .open { flex: 1; min-width: 0; padding: 0.75rem 1rem; text-align: left; line-height: 1.5; }
    .open strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .open span { color: var(--text-secondary); font-size: 0.8125rem; }
    .small { flex-shrink: 0; margin-right: 0.75rem; padding: 0.375rem 0.75rem; font-size: 0.8125rem; background: var(--bg-tertiary); border: 1px solid var(--border); }
    .small:hover { border-color: var(--accent); }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .wrong { color: var(--error); }
  `, fields];

  @state() private chats: ChatSessionSummary[] = [];
  @state() private loading = true;
  @state() private error = '';
  @state() private words = '';
  /** The one that is about to be deleted. A second click does it. */
  @state() private sure = '';
  private asked = 0;

  private readonly load = async () => {
    try { this.chats = (await gateway.call<ChatSessionSummary[]>('chat.list') ?? []).filter(c => c.messageCount).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); this.error = ''; }
    catch (e) { this.error = `The chats could not be read: ${e instanceof Error ? e.message : String(e)}`; }
    this.loading = false;
  };

  connectedCallback() {
    super.connectedCallback();
    gateway.on('connected', this.load);
    void this.load();
  }

  disconnectedCallback() {
    gateway.off('connected', this.load);
    super.disconnectedCallback();
  }

  private open(sessionId: string) {
    this.dispatchEvent(new CustomEvent('navigate', { detail: { view: 'chat', sessionId }, bubbles: true, composed: true }));
  }

  private async forget(id: string) {
    if (this.sure !== id) { this.sure = id; this.asked = Date.now(); return; }
    if (Date.now() - this.asked < 500) return; // A double click is one click.
    this.sure = '';
    try { await gateway.call('chat.delete', { sessionId: id }); this.chats = this.chats.filter(c => c.id !== id); this.error = ''; }
    catch (e) { this.error = `It was not deleted: ${e instanceof Error ? e.message : String(e)}`; }
  }

  private when(at: string) {
    const then = new Date(at), today = new Date().setHours(0, 0, 0, 0);
    const time = then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return then.getTime() >= today ? `Today, ${time}` : then.getTime() >= today - day ? `Yesterday, ${time}` : then.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  render() {
    const words = this.words.trim().toLowerCase(), found = this.chats.filter(c => `${c.label ?? ''} ${c.id}`.toLowerCase().includes(words));
    return html`
      <p>Open one to read it and go on with it. They are kept on this computer.</p>
      ${this.error ? html`<p role="alert" class="wrong">${this.error}</p>` : nothing}
      ${this.chats.length > 5 ? html`<input type="search" aria-label="Search past chats" placeholder="Search by what you said first" .value=${this.words} @input=${(e: Event) => { this.words = (e.target as HTMLInputElement).value; }}>` : nothing}
      <ul>${found.map(c => html`
        <li>
          <button class="open" @click=${() => this.open(c.id)}><strong>${c.label ?? c.id}</strong><span>${this.when(c.updatedAt)} · ${c.messageCount} ${c.messageCount === 1 ? 'message' : 'messages'}</span></button>
          <button class="small ${this.sure === c.id ? 'wrong' : ''}" aria-label=${`${this.sure === c.id ? 'Delete for good?' : 'Delete'} ${c.label ?? c.id}`} @click=${() => this.forget(c.id)} @blur=${() => { if (this.sure === c.id) this.sure = ''; }}>${this.sure === c.id ? 'Delete for good?' : 'Delete'}</button>
        </li>`)}</ul>
      ${found.length || this.error ? nothing : html`<p>${this.loading ? 'Looking…' : this.chats.length ? 'No chat begins like that.' : 'No chats yet. What you write under Chat is kept here.'}</p>`}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-sessions': OpenRappterSessions;
  }
}

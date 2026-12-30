/**
 * Health: is everything working on this computer, and if not, what to do about it.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { gateway } from '../services/gateway.js';
import type { GatewayStatus, HealthResponse } from '../types.js';

type Said = [name: string, good: string, bad: string, view?: string];
/** What the gateway checks, in the order a person would ask. `null` is not known yet; `busy` is no fault and not shown. */
const CHECKS: Record<string, Said> = {
  gateway: ['OpenRappter itself', 'Running', 'It is not taking connections. The log says why.'],
  copilot: ['AI model', 'It answered the last time it was asked', 'It cannot answer right now. Scheduled jobs and agents go on without it, and questions you ask are kept for later.', 'chat'],
  storage: ['Room on the disk', 'Enough', 'Almost full, or the folder ~/.openrappter cannot be written. In the chat, say: CleanUp'],
  channels: ['Channels', 'Nothing wrong', 'One that you set up could not connect', 'channels'],
  agents: ['Agents', 'Loaded', 'They could not be loaded. The log says why.', 'logs'],
};

@customElement('openrappter-presence')
export class OpenRappterPresence extends LitElement {
  static styles = css`
    :host { display: block; padding: 1.5rem; max-width: 48rem; }
    h2 { font-size: 1.25rem; font-weight: 600; margin: 0 0 0.25rem; }
    p { margin: 0 0 1rem; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; }
    ul { list-style: none; margin: 0 0 1rem; padding: 0; border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-secondary); }
    li { display: flex; gap: 0.75rem; align-items: baseline; padding: 0.75rem 1rem; line-height: 1.5; }
    li + li { border-top: 1px solid var(--border); }
    li strong { width: 1.5rem; text-align: center; }
    li div { flex: 1; }
    li span { display: block; color: var(--text-secondary); font-size: 0.875rem; }
    button {
      font: inherit; font-size: 0.8125rem; padding: 0.375rem 0.75rem; cursor: pointer; border-radius: 0.375rem;
      color: var(--text-primary); background: var(--bg-tertiary); border: 1px solid var(--border);
    }
    button:hover { border-color: var(--accent); }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .wrong { color: var(--error); }
  `;

  @state() private status: GatewayStatus | null = null;
  @state() private health: HealthResponse | null = null;
  @state() private error = '';
  private timer?: ReturnType<typeof setInterval>;

  private readonly load = async () => {
    try {
      [this.status, this.health] = await Promise.all([gateway.call<GatewayStatus>('status'), gateway.call<HealthResponse>('health')]);
      this.error = '';
    } catch (e) { this.error = `OpenRappter does not answer: ${e instanceof Error ? e.message : String(e)}`; }
  };

  connectedCallback() {
    super.connectedCallback();
    gateway.on('connected', this.load);
    this.timer = setInterval(() => { if (!document.hidden) void this.load(); }, 10_000);
    void this.load();
  }

  disconnectedCallback() {
    clearInterval(this.timer);
    gateway.off('connected', this.load);
    super.disconnectedCallback();
  }

  private go(view: string) {
    this.dispatchEvent(new CustomEvent('navigate', { detail: { view }, bubbles: true, composed: true }));
  }

  render() {
    const checks = (this.health?.checks ?? {}) as Record<string, unknown>;
    const wrong = Object.keys(CHECKS).filter(name => checks[name] === false).length;
    return html`
      <h2>${this.error ? 'No answer' : !this.health ? 'Looking…' : wrong ? wrong === 1 ? 'One thing needs a look' : `${wrong} things need a look` : 'Everything is working'}</h2>
      ${this.error ? html`<p role="alert" class="wrong">${this.error}</p>` : this.health ? html`
        <p>Looked at ${new Date(this.health.timestamp).toLocaleTimeString()}. This is about OpenRappter. For the computer itself, <button @click=${() => this.dispatchEvent(new CustomEvent('navigate', { detail: { view: 'chat', text: 'Health' }, bubbles: true, composed: true }))}>ask the Health agent</button></p>
        <ul>${Object.entries(CHECKS).filter(([name]) => name in checks).map(([name, [title, good, bad, view]]) => html`
          <li>
            <strong aria-hidden="true">${checks[name] === false ? '⚠️' : checks[name] === true ? '✅' : '•'}</strong>
            <div>${title}<span class=${checks[name] === false ? 'wrong' : ''}>${checks[name] === false ? bad : checks[name] === true ? good : 'Not asked anything yet since the start'}</span></div>
            ${checks[name] === false && view ? html`<button @click=${() => this.go(view)}>Open</button>` : nothing}
          </li>`)}</ul>` : nothing}
      ${this.status ? html`<p>Version ${this.status.version ?? 'not known'} · port ${this.status.port} · ${this.status.connections} open ${this.status.connections === 1 ? 'connection' : 'connections'}</p>` : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-presence': OpenRappterPresence;
  }
}

/**
 * What OpenRappter can do: every agent with what it is for, what it can be asked, and when it asks first.
 * Only what an agent says of itself (`agents.list`) is shown.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateway } from '../services/gateway.js';

interface Agent {
  id: string;
  description?: string;
  parameters?: { properties?: Record<string, { type?: string; description?: string; enum?: unknown[] }>; required?: string[] };
  /** The actions that put a card to the owner before anything is done. */
  asks_first?: string[];
}

const first = (text = '') => /^.*?[.!?](?=\s|$)/s.exec(text)?.[0] ?? text;

@customElement('openrappter-agents')
export class OpenRappterAgents extends LitElement {
  static styles = [css`
    :host { display: block; padding: 1.5rem; max-width: 60rem; }
    h2 { font-size: 1.25rem; font-weight: 600; margin: 0 0 0.25rem; }
    p { margin: 0 0 1rem; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; }
    input {
      width: 100%; box-sizing: border-box; margin-bottom: 1rem; padding: 0.625rem 0.75rem; font: inherit; font-size: 0.875rem;
      color: var(--text-primary); background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 0.375rem;
    }
    details { border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-secondary); margin-bottom: 0.5rem; }
    summary { cursor: pointer; padding: 0.75rem 1rem; line-height: 1.5; }
    summary span { color: var(--text-secondary); font-size: 0.875rem; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .more { padding: 0 1rem 1rem; }
    h3 { font-size: 0.8125rem; font-weight: 600; margin: 1rem 0 0.5rem; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    button {
      font: inherit; font-size: 0.8125rem; padding: 0.375rem 0.75rem; cursor: pointer; border-radius: 999px;
      color: var(--text-primary); background: var(--bg-tertiary); border: 1px solid var(--border);
    }
    button:hover { border-color: var(--accent); }
    dl { margin: 0; font-size: 0.8125rem; line-height: 1.5; }
    dt { font-weight: 600; }
    dd { margin: 0 0 0.5rem; color: var(--text-secondary); }
    code { display: block; overflow-wrap: anywhere; padding: 0.5rem 0.75rem; border-radius: 0.375rem; background: var(--bg-primary); font-size: 0.8125rem; user-select: all; }
    .wrong { color: var(--error); }
  `, fields];

  @state() private agents: Agent[] = [];
  @state() private loading = true;
  @state() private error = '';
  @state() private words = '';

  private readonly load = async () => {
    try { this.agents = (await gateway.call<Agent[]>('agents.list') ?? []).sort((a, b) => a.id.localeCompare(b.id)); this.error = ''; }
    catch (e) { this.error = `The agents could not be read: ${e instanceof Error ? e.message : String(e)}`; }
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

  /** Into the chat box, for the person to finish and send. Nothing runs from here. */
  private use(text: string) {
    this.dispatchEvent(new CustomEvent('navigate', { detail: { view: 'chat', text }, bubbles: true, composed: true }));
  }

  render() {
    const words = this.words.trim().toLowerCase().split(/\s+/), found = this.agents.filter(a => words.every(w => `${a.id} ${a.description}`.toLowerCase().includes(w)));
    return html`
      <h2>What OpenRappter can do</h2>
      <p>Each agent does one kind of work. In the chat you just say what you want, and the right one is used. You can also name one yourself.</p>
      ${this.error ? html`<p role="alert" class="wrong">${this.error}</p>` : nothing}
      <input type="search" aria-label="Search agents" placeholder="Search ${this.agents.length || ''} agents" .value=${this.words} @input=${(e: Event) => { this.words = (e.target as HTMLInputElement).value; }}>
      ${found.map(agent => this.renderAgent(agent))}
      ${found.length || this.error ? nothing : html`<p>${this.loading ? 'Looking…' : this.agents.length ? 'None of them says that of itself. Ask in the chat: it may find a way.' : 'No agents here yet.'}</p>`}
    `;
  }

  private renderAgent({ id, description = '', parameters: { properties = {}, required = [] } = {}, asks_first: asks = [] }: Agent) {
    const short = first(description), rest = description.slice(short.length).trim();
    const actions = (properties.action?.enum ?? []).filter((a): a is string => typeof a === 'string'), takes = Object.entries(properties).filter(([name]) => !['action', 'approved', 'approval_id'].includes(name));
    return html`
      <details>
        <summary><strong>${id}</strong> <span>${short}</span></summary>
        <div class="more">
          ${rest ? html`<p>${rest}</p>` : nothing}
          <h3>Use it in the chat</h3>
          <div class="row">${(actions.length ? actions : ['']).map(a => html`<button @click=${() => this.use(`${id} ${a}`.trim())}>${a.replace(/_/g, ' ') || id}${asks.includes(a) ? ' · asks you first' : ''}</button>`)}</div>
          ${takes.length ? html`<h3>What you can tell it</h3><dl>${takes.map(([name, p]) => html`<dt>${name.replace(/_/g, ' ')}${required.includes(name) ? ' (needed)' : ''}</dt><dd>${p.description ?? ''}</dd>`)}</dl>` : nothing}
          <h3>From a terminal, a script or another AI</h3>
          <code>raptr tools show ${id}</code>
        </div>
      </details>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-agents': OpenRappterAgents;
  }
}

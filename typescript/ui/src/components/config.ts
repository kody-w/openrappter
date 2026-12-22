/**
 * Settings: what this copy runs with. They are shown, not changed: they say who may approve and what runs by itself.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { gateway } from '../services/gateway.js';
import { loadConfig, type ConfigView } from '../services/config.js';

const about: Record<string, string> = {
  callsign: 'The name of this machine in the pack',
  lan: 'The pack on your own network: who is paired and what this machine shares',
  channels: 'Where it can be reached: Telegram, Slack, iMessage and others',
  builder: 'Whether it fixes its own faults, and how far it goes by itself',
  update: 'How it takes new builds',
  approvals: 'What it asks you before doing',
  cron: 'What it does at set times',
  models: 'Which AI answers',
  agents: 'What it can do',
};

@customElement('openrappter-config')
export class OpenRappterConfig extends LitElement {
  static styles = css`
    :host { display: block; padding: 1.5rem 2rem; }
    h2 { font-size: 1.25rem; font-weight: 600; margin: 0 0 0.25rem; }
    p { font-size: 0.875rem; color: var(--text-secondary); margin: 0 0 1rem; }
    .toolbar { display: flex; gap: 0.5rem; margin-bottom: 1rem; }
    button {
      padding: 0.375rem 0.75rem; border: 1px solid var(--border); border-radius: 0.375rem;
      background: var(--bg-tertiary); color: var(--text-primary); font-size: 0.8125rem; cursor: pointer;
    }
    button[aria-pressed='true'] { background: var(--accent); border-color: var(--accent); color: white; }
    section { border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-secondary); padding: 0.75rem 1rem; margin-bottom: 0.75rem; }
    h3 { font-size: 0.875rem; font-weight: 600; margin: 0; }
    section p { font-size: 0.75rem; margin: 0.125rem 0 0.5rem; }
    pre { margin: 0; font-size: 0.75rem; line-height: 1.5; overflow-x: auto; font-family: 'SF Mono', 'Fira Code', monospace; }
    .error { color: #ef4444; }
  `;

  @state() private view?: ConfigView;
  @state() private error = '';
  @state() private raw = false;

  connectedCallback() {
    super.connectedCallback();
    void this.load();
  }

  private async load() {
    try {
      this.view = await loadConfig(gateway);
      this.error = '';
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    }
  }

  render() {
    const { view } = this;
    return html`
      <h2>Settings</h2>
      <p>What this copy runs with. Words that could be private are not shown, only that they are set. To change something, ask OpenRappter in the chat, use its
        commands, or edit <code>${view?.path || 'config.json'}</code>.</p>
      ${this.error ? html`<p class="error">Could not load the settings: ${this.error}</p>` : nothing}
      <div class="toolbar">
        <button aria-pressed=${!this.raw} @click=${() => { this.raw = false; }}>By topic</button>
        <button aria-pressed=${this.raw} @click=${() => { this.raw = true; }}>As a file</button>
        <button @click=${() => this.load()}>Refresh</button>
      </div>
      ${!view ? nothing : this.raw ? html`<section><pre>${view.raw}</pre></section>`
        : view.sections.length === 0 ? html`<p>Everything is as it comes. Nothing has been set.</p>`
        : view.sections.map(([name, value]) => html`
          <section>
            <h3>${name}</h3>
            ${about[name] ? html`<p>${about[name]}</p>` : nothing}
            <pre>${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
          </section>`)}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-config': OpenRappterConfig;
  }
}

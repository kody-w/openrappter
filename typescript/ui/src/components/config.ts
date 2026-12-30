/**
 * Settings: what this copy runs with. They are shown, not changed: they say who may approve and what runs by itself.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { gateway } from '../services/gateway.js';
import { loadConfig, type ConfigView } from '../services/config.js';

@customElement('openrappter-config')
export class OpenRappterConfig extends LitElement {
  static styles = css`
    :host { display: block; padding: 1.5rem 2rem; }
    p { font-size: 0.875rem; color: var(--text-secondary); margin: 0 0 1rem; }
    .toolbar { margin-top: 1rem; }
    button {
      padding: 0.375rem 0.75rem; border: 1px solid var(--border); border-radius: 0.375rem;
      background: var(--bg-tertiary); color: var(--text-primary); font-size: 0.8125rem; cursor: pointer;
    }
    section { border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-secondary); padding: 0.75rem 1rem; margin-bottom: 0.75rem; }
    h3 { font-size: 0.875rem; font-weight: 600; margin: 0; }
    section p { font-size: 0.875rem; margin: 0.125rem 0 0; }
    section small { display: block; margin-top: 0.375rem; font-size: 0.75rem; color: var(--text-secondary); }
    code { overflow-wrap: anywhere; }
    summary { cursor: pointer; font-size: 0.875rem; color: var(--text-secondary); margin: 1rem 0 0.75rem; }
    pre { margin: 0; font-size: 0.75rem; line-height: 1.5; overflow-x: auto; font-family: 'SF Mono', 'Fira Code', monospace; }
    .error { color: #ef4444; }
  `;

  @state() private view?: ConfigView;
  @state() private error = '';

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
      <p>How it is set now. No window changes these, because they say what runs by itself and who may allow it. The command under each one does, or ask in the chat.</p>
      ${this.error ? html`<p class="error">Could not load the settings: ${this.error}</p>` : nothing}
      ${view?.plain.map(one => html`
        <section>
          <h3>${one.name}</h3>
          <p>${one.now}</p>
          <small>To change it: <code>${one.change}</code></small>
        </section>`)}
      ${!view ? nothing : html`
        <details ?open=${!view.plain.length}>
          <summary>Everything that is set, as it stands in the file</summary>
          <p><code>${view.path || 'config.json'}</code>. Words that could be private are not shown, only that they are set.</p>
          ${view.sections.length ? html`<section><pre>${view.raw}</pre></section>` : html`<p>Nothing has been set. Everything is as it comes.</p>`}
        </details>`}
      <div class="toolbar"><button @click=${() => this.load()}>Refresh</button></div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-config': OpenRappterConfig;
  }
}

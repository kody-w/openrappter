/**
 * Logs: what the gateway said lately, as it says it. For finding out why something went wrong, and for passing that on.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateway } from '../services/gateway.js';

interface Line { id: number; at: string; level: 'info' | 'warn' | 'error'; text: string }

@customElement('openrappter-logs')
export class OpenRappterLogs extends LitElement {
  static styles = [css`
    :host { display: flex; flex-direction: column; height: 100%; box-sizing: border-box; padding: 1.5rem; }
    p { margin: 0 0 1rem; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; }
    .bar { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-bottom: 0.75rem; font-size: 0.875rem; }
    input[type=search] {
      flex: 1; min-width: 10rem; box-sizing: border-box; padding: 0.5rem 0.75rem; font: inherit;
      color: var(--text-primary); background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 0.375rem;
    }
    button {
      font: inherit; padding: 0.5rem 0.875rem; cursor: pointer; border-radius: 0.375rem;
      color: var(--text-primary); background: var(--bg-tertiary); border: 1px solid var(--border);
    }
    button:hover { border-color: var(--accent); }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .lines {
      flex: 1; min-height: 12rem; overflow: auto; padding: 0.75rem; border: 1px solid var(--border); border-radius: 0.5rem; background: var(--bg-primary);
      font: 0.8125rem/1.5 'SF Mono', Menlo, Consolas, monospace;
    }
    .line { display: flex; gap: 0.75rem; white-space: pre-wrap; overflow-wrap: anywhere; }
    time { flex-shrink: 0; color: var(--text-secondary); }
    .warn { color: var(--warning, #f59e0b); }
    .error, .wrong { color: var(--error); }
  `, fields];

  @state() private lines: Line[] = [];
  @state() private words = '';
  @state() private problems = false;
  @state() private error = '';
  @state() private copied = '';
  private timer?: ReturnType<typeof setInterval>;
  private asking = false;
  private run = 0;

  /** Started anew, the gateway counts from one again. */
  private readonly again = () => { this.run++; this.asking = false; this.lines = []; void this.load(); };

  private async load() {
    if (this.asking) return;
    this.asking = true;
    const { run, lines: before } = this;
    try {
      const more = await gateway.call<Line[]>('logs.recent', { after: before.at(-1)?.id ?? 0 });
      if (run !== this.run) return;
      if (more.length) {
        const box = this.renderRoot.querySelector('.lines'), atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        this.lines = [...before, ...more].slice(-1000);
        // Whoever has scrolled up to read something stays there.
        if (atEnd) { await this.updateComplete; const now = this.renderRoot.querySelector('.lines'); if (now) now.scrollTop = now.scrollHeight; }
      }
      this.error = '';
    } catch (e) { if (run === this.run) this.error = `The log could not be read: ${e instanceof Error ? e.message : String(e)}`; }
    if (run === this.run) this.asking = false;
  }

  connectedCallback() {
    super.connectedCallback();
    gateway.on('connected', this.again);
    this.timer = setInterval(() => { if (!document.hidden) void this.load(); }, 2000);
    void this.load();
  }

  disconnectedCallback() {
    clearInterval(this.timer);
    gateway.off('connected', this.again);
    super.disconnectedCallback();
  }

  private shown() {
    const words = this.words.trim().toLowerCase();
    return this.lines.filter(l => (!this.problems || l.level !== 'info') && l.text.toLowerCase().includes(words));
  }

  private async copy() {
    try { await navigator.clipboard.writeText(this.shown().map(l => `${l.at} ${l.level} ${l.text}`).join('\n')); this.copied = 'Copied'; }
    catch { this.copied = 'Not copied: this browser does not allow it here'; }
    setTimeout(() => { this.copied = ''; }, 3000);
  }

  render() {
    const shown = this.shown();
    return html`
      <p>What OpenRappter said since it started, up to the last 500 lines. Passwords and tokens it can recognize are left out, but names and messages can be in it: look before you pass it on.</p>
      ${this.error ? html`<p role="alert" class="wrong">${this.error}</p>` : nothing}
      <div class="bar">
        <input type="search" aria-label="Search the log" placeholder="Search" .value=${this.words} @input=${(e: Event) => { this.words = (e.target as HTMLInputElement).value; }}>
        <label><input type="checkbox" .checked=${this.problems} @change=${(e: Event) => { this.problems = (e.target as HTMLInputElement).checked; }}> Only problems</label>
        <button ?disabled=${!shown.length} @click=${() => this.copy()}>Copy</button>
        <span role="status">${this.copied}</span>
      </div>
      <div class="lines" tabindex="0" aria-label="Log lines">
        ${shown.length ? shown.map(l => html`<div class="line ${l.level}"><time datetime=${l.at}>${new Date(l.at).toLocaleTimeString()}</time><span>${l.text}</span></div>`)
          : html`<p>${this.lines.length ? this.problems && !this.words ? 'No problems since it started.' : 'No line has these words.' : 'Nothing said yet.'}</p>`}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-logs': OpenRappterLogs;
  }
}

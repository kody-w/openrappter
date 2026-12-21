import { LitElement, css, html, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { gateLabel, holds, type FindResults, type Gate, type PackStatus } from '../../../src/lan/pack-types.js';
import { gateway } from '../services/gateway.js';

@customElement('openrappter-pack')
export class OpenRappterPack extends LitElement {
  static styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      max-width: 480px;
      margin: auto;
      padding: 1rem;
      overflow-wrap: anywhere;
      color: #ecfff3;
      background: #071c16;
      font: 1rem/1.5 system-ui, sans-serif;
    }
    header {
      padding: 0.75rem 0;
      border-block: 8px solid;
      border-image: repeating-linear-gradient(120deg, #ffc957 0 12px, #111 12px 24px) 8;
    }
    section {
      margin-top: 1rem;
      padding: 1rem;
      border: 1px solid #497b64;
      border-radius: 8px;
      background: linear-gradient(120deg, #174633, #0b2b22);
      box-shadow: inset 0 2px #ffffff18, 0 3px 5px #0006;
    }
    h2, h3 { margin: 0; color: #ffd479; letter-spacing: 0.08em; text-transform: uppercase; }
    h2 { font-size: 1.2rem; }
    h3 { font: bold 1rem monospace; }
    article { border-top: 1px solid #497b64; margin-top: 0.75rem; padding-top: 0.75rem; }
    small, code { display: block; font: 0.9rem/1.5 monospace; color: #c2e7d4; white-space: pre-line; }
    code { padding: 0.6rem; background: #061b15; user-select: all; }
    .lamp { display: flex; align-items: center; gap: 0.7rem; font-weight: bold; }
    .lamp::before {
      content: '';
      flex: 0 0 1.15rem;
      height: 1.15rem;
      border-radius: 50%;
      background: currentColor;
      box-shadow: 0 0 0 3px #061b15, 0 0 10px currentColor;
    }
    .inbound { color: #83ffb3; }
    .pull-only { color: #ffd479; }
    .offline { color: #ffa69b; }
    form { display: flex; gap: 0.5rem; margin-top: 0.5rem; }
    input { min-width: 0; flex: 1; }
    input, button { font: inherit; padding: 0.5rem; }
  `;

  @property({ type: Boolean }) connected = false;
  @state() private pack?: PackStatus;
  @state() private failed = false;
  @state() private results?: FindResults;
  @state() private finding = false;
  @state() private findFailed = false;
  private timer?: number;
  private loading = false;

  connectedCallback() {
    super.connectedCallback();
    this.timer = window.setInterval(() => this.refresh(), 15_000);
  }

  disconnectedCallback() {
    window.clearInterval(this.timer);
    super.disconnectedCallback();
  }

  protected updated(changed: PropertyValues) {
    if (changed.has('connected') && this.connected) void this.refresh();
  }

  private async refresh() {
    if (!this.connected || this.loading) return;
    this.loading = true;
    try {
      this.pack = await gateway.call<PackStatus>('pack.status');
      this.failed = false;
      if (this.results?.unreached.length && !this.finding) void this.find({ answers: this.results.id });
    } catch {
      this.failed = true;
    } finally {
      this.loading = false;
    }
  }

  private lamp(status: Gate, text: string) {
    return html`<div class="lamp ${status}">${text}</div>`;
  }

  private async find(params: { words: string } | { answers: string }) {
    this.finding = true;
    this.findFailed = false;
    if ('words' in params) this.results = undefined;
    try {
      this.results = await gateway.call<FindResults>('pack.find', params);
    } catch {
      this.findFailed = true;
    } finally {
      this.finding = false;
    }
  }

  render() {
    const pack = this.pack;
    const stale = !this.connected || this.failed;
    return html`
      <header>
        <h2>🦖 Pack control</h2>
        <small role="status">${stale ? (pack ? 'Update unavailable · last snapshot' : 'Waiting for gateway')
          : pack ? 'Monitoring · 15 s refresh' : 'Checking paddocks…'}</small>
      </header>
      <section>
        <h3>Find</h3>
        <form @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          const words = new FormData(event.currentTarget as HTMLFormElement).get('words');
          if (typeof words === 'string' && words.trim()) void this.find({ words });
        }}>
          <input type="search" name="words" aria-label="Find holdings" required maxlength="512" placeholder="Name or origin">
          <button ?disabled=${!this.connected || this.finding}>Find</button>
        </form>
        <div aria-live="polite">
          ${this.findFailed ? html`<small>Find unavailable. Check the gateway.</small>` : ''}
          ${this.results?.hits.map(hit => html`<article>${hit}</article>`)}
          ${this.results?.unreached.map(reason => html`<article class="offline">${reason}</article>`)}
          ${this.results && !this.results.hits.length ? html`<small>No matches in replies so far.</small>` : ''}
        </div>
      </section>
      ${pack ? this.panels(pack) : ''}
    `;
  }

  private panels({ local, peers, versions = [], benches = [], visits, unavailable, openCards, hatchery, resting }: PackStatus) {
    return html`
      ${resting ? html`<section>
        <h3>Resting</h3>
        ${resting.members.map(m => html`<article>${m.name}: ${m.time
          ? html`${m.level}, ${m.reason}<small>Last pulse: ${new Date(m.time).toLocaleString()}</small>` : 'no pulse yet'}</article>`)}
        <small>${resting.changes} changes today</small>
        <details><summary>Waiting (${resting.waiting.length})</summary>
          ${resting.waiting.map(w => html`<article>${w.text}</article>`)}
        </details>
        <details><summary>Harvest (${resting.harvest.length})</summary>
          ${resting.harvest.map(j => html`<article>${j.name}: ${j.code ? 'failed' : 'draft ready'}
            <small>${new Date(j.finished).toLocaleString()}</small></article>`)}
        </details>
      </section>` : ''}
      <section>
        <h3>Paddocks</h3>
        <article>
          ${this.lamp(local.lan ? 'inbound' : 'offline', `${local.name} · here · LAN ${local.lan ? 'on' : 'off'}`)}
          <small>${local.os} · ${local.version}</small>
          <small>${holds(local.holds)}</small>
          <small>${local.abilities?.join(' ')}</small>
          ${versions.map(v => html`<small>${v}</small>`)}
          Gateway autostart: ${local.autostart === null ? 'unknown' : local.autostart ? 'on' : 'off'}
        </article>
        ${peers.map(p => html`<article>
          ${this.lamp(p.status, `${p.name} · ${p.wide ?? (p.status === 'inbound' ? 'online' : p.status)}`)}
          <small>${[p.fingerprint, p.os, p.version].filter(Boolean).join(' · ')}</small>
          <small>${holds(p.holds)}</small>
          <small>${p.abilities?.join(' ')} ${p.budget}</small>
          ${p.absorb ? html`<small>new to you: ${p.newToYou} · ${p.absorb}</small>` : ''}
          Last seen: ${p.lastSeen ? new Date(p.lastSeen).toLocaleString() : 'unknown'}
        </article>`)}
      </section>
      <section>
        <h3>Workbenches · ${benches.length}</h3>
        ${benches.map(lines => html`<article>${lines.map(text => html`<div>${text}</div>`)}</article>`)}
      </section>
      <section>
        <h3>Gates</h3>
        ${peers.length ? peers.map(p => html`<article>
          ${this.lamp(p.status, `${p.name} · ${p.wide ?? gateLabel[p.status]}`)}
        </article>`) : 'No paired machines'}
      </section>
      <section>
        <h3>Ranger visits · ${visits.length}</h3>
        ${visits.map(v => html`<article>
          <strong>${v.waiting ? 'Waiting to reach ' : ''}${v.machine}</strong>
          <div>${v.what}</div><small>${v.why}</small>
        </article>`)}
        ${unavailable.map(name => html`<div>${name}: visits unavailable</div>`)}
      </section>
      <section><h3>Radio</h3>${openCards} open approval cards here</section>
      <section>
        <h3>Hatchery</h3>
        Run one on the new machine. Compare both fingerprints before allowing the join.
        ${Object.entries(hatchery).map(([os, command]) => html`<article>${os}<code>${command}</code></article>`)}
      </section>
    `;
  }
}

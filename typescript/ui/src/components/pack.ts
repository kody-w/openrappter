import { LitElement, css, html, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateLabel, holds, type FindResults, type Gate, type PackStatus } from '../../../src/lan/pack-types.js';
import { gateway } from '../services/gateway.js';

/** What a computer reports about itself (ladder() in lan/homeostasis.ts), for a person. */
const doing: Record<string, string> = {
  'owner active': 'in use right now, so its own work waits',
  'short of memory': 'little memory is free, so its own work waits',
  'short of disk': 'its disk is nearly full, so its own work waits',
  'gateway down': 'OpenRappter does not run there',
  'safekeeping needs attention': 'something about its copies needs a look',
  'no live pairing': 'does not reach all the others right now',
  'inventory due': 'well, about to look at what it has',
  'digest due': 'well, about to tell the others what is new',
  ready: 'well',
  harvesting: 'well, and doing a job of its own',
};

@customElement('openrappter-pack')
export class OpenRappterPack extends LitElement {
  static styles = [css`
    :host {
      display: block;
      box-sizing: border-box;
      max-width: 760px;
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
  `, fields];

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
        <h2>🦖 Your computers</h2>
        <small role="status">${stale ? (pack ? 'Update unavailable · last snapshot' : 'Waiting for OpenRappter')
          : pack ? 'Looks again every 15 seconds' : 'Looking…'}</small>
      </header>
      <section>
        <h3>Find something on any of them</h3>
        <form @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          const words = new FormData(event.currentTarget as HTMLFormElement).get('words');
          if (typeof words === 'string' && words.trim()) void this.find({ words });
        }}>
          <input type="search" name="words" aria-label="Find holdings" required maxlength="512" placeholder="A repository, agent or skill">
          <button ?disabled=${!this.connected || this.finding}>Find</button>
        </form>
        <div aria-live="polite">
          ${this.findFailed ? html`<small>Could not search. Is OpenRappter running?</small>` : ''}
          ${this.results?.hits.map(hit => html`<article>${hit}</article>`)}
          ${this.results?.unreached.map(reason => html`<article class="offline">${reason}</article>`)}
          ${this.results && !this.results.hits.length ? html`<small>Nothing found so far.</small>` : ''}
        </div>
      </section>
      ${pack ? this.panels(pack) : ''}
    `;
  }

  private panels({ local, peers, versions = [], benches = [], visits, unavailable, openCards, hatchery, resting }: PackStatus) {
    const waits = openCards + visits.length;
    // Open cards and visits have their own lines above.
    const noticed = resting?.waiting.filter(w => !/^Review (absorb )?approval in needs$/.test(w.text) && !visits.some(v => w.text === `${v.machine}: ${v.what}`)) ?? [];
    return html`
      <section>
        <h3>Waiting for you · ${waits}</h3>
        ${openCards ? html`<article><strong>${openCards} open approval ${openCards === 1 ? 'card' : 'cards'}</strong>
          <small>Read and answer them with: raptr needs list</small></article>` : ''}
        ${visits.map(v => html`<article>
          <strong>At ${v.machine}${v.waiting ? ' (it does not know yet)' : ''}</strong>
          <div>${v.what}</div>${v.why ? html`<small>${v.why}</small>` : ''}
        </article>`)}
        ${waits ? '' : noticed.length ? 'No question for you. Further down is what it noticed.' : 'Nothing. All goes on without you.'}
        ${unavailable.map(name => html`<small>${name} could not be asked what waits there.</small>`)}
      </section>
      <section>
        <h3>Computers · ${peers.length + 1}</h3>
        <article>
          ${this.lamp(local.lan ? 'inbound' : 'pull-only', `${local.name} · this one`)}
          <small>${local.lan ? 'Shares with the others' : 'Not shared with others: the network part is off'}${local.autostart ? '' : local.autostart === null ? '' : ' · does not start by itself after a restart'}</small>
          ${this.more([`${local.os} · ${local.version}`, holds(local.holds), local.abilities?.filter(a => !a.startsWith('net:')).join(', '), ...versions])}
        </article>
        ${peers.map(p => html`<article>
          ${this.lamp(p.status, `${p.name} · ${p.wide ?? gateLabel[p.status]}`)}
          <small>Last seen: ${p.lastSeen ? new Date(p.lastSeen).toLocaleString() : 'never'}${p.newToYou ? ` · ${p.newToYou} things you do not have here` : ''}</small>
          ${this.more([[p.os, p.version, p.fingerprint].filter(Boolean).join(' · '), holds(p.holds), p.abilities?.filter(a => !a.startsWith('net:')).join(', '), p.budget, p.absorb])}
        </article>`)}
      </section>
      ${resting ? html`<section>
        <h3>What they do by themselves</h3>
        ${resting.members.map(m => html`<article>${m.name}: ${m.time
          ? html`${m.reason === 'no live pairing' && !peers.length ? 'looks after itself' : doing[m.reason ?? ''] ?? `${m.level}, ${m.reason}`}<small>${new Date(m.time).toLocaleString()}</small>` : 'nothing reported yet'}</article>`)}
        <small>${resting.changes} ${resting.changes === 1 ? 'change' : 'changes'} today</small>
        ${noticed.length ? html`<details ?open=${noticed.length < 6}><summary>What it noticed (${noticed.length})</summary>
          ${noticed.map(w => html`<article>${w.text}</article>`)}
        </details>` : ''}
        ${resting.harvest.length ? html`<details><summary>Finished jobs (${resting.harvest.length})</summary>
          ${resting.harvest.map(j => html`<article>${j.name}: ${j.code ? 'failed' : 'draft ready'}
            <small>${new Date(j.finished).toLocaleString()}</small></article>`)}
        </details>` : ''}
      </section>` : ''}
      ${benches.length ? html`<section>
        <h3>Being worked on · ${benches.length}</h3>
        ${benches.map(lines => html`<article>${lines.map(text => html`<div>${text}</div>`)}</article>`)}
      </section>` : ''}
      <section>
        <h3>Add a computer</h3>
        Run one of these on the new computer. Both screens then show a code: let it in only when the two are the same.
        ${Object.entries(hatchery).map(([os, command]) => html`<article>${os}<code>${command}</code></article>`)}
      </section>
    `;
  }

  private more(lines: (string | undefined)[]) {
    return html`<details><summary>Details</summary>${lines.filter(Boolean).map(line => html`<small>${line}</small>`)}</details>`;
  }
}

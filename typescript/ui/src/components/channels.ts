/**
 * Where else the assistant can be reached. Telegram is set up here, one step after the other; iMessage is set up on the
 * Mac and only shown. Discord and Slack can send, and nothing there is answered yet, so the page says that.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateway } from '../services/gateway.js';

interface Channel {
  type: string;
  connected: boolean;
  configured?: boolean;
  /** Telegram only: who may talk to it, and the link that lets one more in. */
  access?: { link?: string; people: number };
}

const SENDS: Record<string, { label: string; fields: [key: string, label: string][] }> = {
  discord: { label: 'Discord', fields: [['botToken', 'Bot token']] },
  slack: { label: 'Slack', fields: [['botToken', 'Bot token (xoxb-…)'], ['appToken', 'App token (xapp-…)']] },
};

@customElement('openrappter-channels')
export class OpenRappterChannels extends LitElement {
  static styles = [css`
    :host { display: block; padding: 1.5rem; max-width: 45rem; }
    h2 { font-size: 1.25rem; font-weight: 600; margin: 0 0 0.25rem; }
    h3 { font-size: 1rem; font-weight: 600; margin: 0 0 0.5rem; }
    p, li { color: var(--text-secondary); font-size: 0.875rem; line-height: 1.6; margin: 0 0 0.75rem; }
    ol { padding-left: 1.25rem; margin: 0; }
    section, details { background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 0.5rem; padding: 1.25rem; margin-top: 1rem; }
    summary { cursor: pointer; font-size: 0.875rem; font-weight: 600; }
    summary + * { margin-top: 1rem; }
    .on { color: var(--accent); font-size: 0.8125rem; font-weight: 400; }
    .row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    input { flex: 1 1 14rem; min-width: 0; padding: 0.5rem 0.75rem; font: inherit; font-size: 0.875rem; color: var(--text-primary); background: var(--bg-primary); border: 1px solid var(--border); border-radius: 0.375rem; }
    button, .go { font: inherit; font-size: 0.8125rem; padding: 0.5rem 0.875rem; cursor: pointer; border-radius: 0.375rem; color: var(--text-primary); background: var(--bg-tertiary); border: 1px solid var(--border); text-decoration: none; }
    .go { background: var(--accent); border-color: var(--accent); color: #06281c; font-weight: 600; }
    button:disabled { opacity: 0.6; cursor: default; }
    a:not(.go) { color: var(--accent); }
    code { overflow-wrap: anywhere; }
    .wrong { color: var(--error); }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  `, fields];

  @state() private channels = new Map<string, Channel>();
  @state() private loading = true;
  @state() private busy = '';
  @state() private wrong: Record<string, string> = {};

  private look?: ReturnType<typeof setInterval>;

  private readonly load = async () => {
    try {
      this.channels = new Map((await gateway.call<Channel[]>('channels.list') ?? []).map(c => [c.type, c]));
      this.wrong = { ...this.wrong, page: '' };
    } catch (e) { this.wrong = { ...this.wrong, page: `This could not be read: ${(e as Error).message}` }; }
    this.loading = false;
  };

  connectedCallback() {
    super.connectedCallback();
    gateway.on('connected', this.load);
    void this.load();
    // Somebody who opened the link on the phone looks here for whether it worked.
    this.look = setInterval(() => { if (!this.busy && !document.hidden) void this.load(); }, 5000);
  }

  disconnectedCallback() {
    gateway.off('connected', this.load);
    clearInterval(this.look);
    super.disconnectedCallback();
  }

  private async act(type: string, ...calls: [method: string, params?: object][]) {
    if (this.busy) return;
    this.busy = type;
    this.wrong = { ...this.wrong, [type]: '' };
    try { for (const [method, params] of calls) await gateway.call(method, { type, ...params }); }
    catch (e) { this.wrong = { ...this.wrong, [type]: `It did not work: ${(e as Error).message}` }; }
    await this.load();
    this.busy = '';
  }

  /** What was typed is saved and tried at once, and does not stay in the page. */
  private connect(type: string, e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement, config = Object.fromEntries([...new FormData(form)].filter(([, v]) => String(v).trim()));
    void this.act(type, ...(Object.keys(config).length ? [['channels.configure', { config }] as [string, object]] : []), ['channels.connect']).then(() => form.reset());
  }

  private form(type: string, fields: [string, string][], configured?: boolean) {
    return html`<form class="row" @submit=${(e: Event) => this.connect(type, e)}>
      ${fields.map(([key, label]) => html`<input type="password" name=${key} autocomplete="off" aria-label=${label} placeholder=${configured ? `${label}: saved. Type here to change it` : label} ?required=${!configured}>`)}
      <button class="go" ?disabled=${!!this.busy}>${this.busy === type ? 'Connecting…' : 'Connect'}</button>
    </form>`;
  }

  private said(type: string) { return this.wrong[type] ? html`<p role="alert" class="wrong">${this.wrong[type]}</p>` : nothing; }

  private telegram() {
    const { connected = false, configured, access: { link, people } = { people: 0 } } = this.channels.get('telegram') ?? {};
    return html`<section>
      <h3>Telegram ${connected ? html`<span class="on">connected</span>` : nothing}</h3>
      ${this.said('telegram')}
      ${connected ? html`
        <p>${people ? `${people === 1 ? 'One person or chat' : `${people} people or chats`} may talk to it. Nobody else gets an answer.` : 'One step is left: tell it who you are. Until then it answers nobody.'}</p>
        <div class="row">
          ${link ? html`<a class=${people ? '' : 'go'} href=${link} target="_blank" rel="noopener noreferrer">${people ? 'Let one more in' : 'Open it in Telegram and press Start'}</a>` : nothing}
          ${people ? html`<button ?disabled=${!!this.busy} @click=${() => this.act('telegram', ['channels.configure', { config: { allowedChatIds: [] } }])}>Forget everybody</button>` : nothing}
          <button ?disabled=${!!this.busy} @click=${() => this.act('telegram', ['channels.disconnect'])}>Disconnect</button>
        </div>
        ${link ? html`<p style="margin:0.75rem 0 0">On another device: <code>${link}</code><br>The link works once. Whoever opens it can give this computer work, so do not pass it on.</p>` : nothing}`
      : html`<ol>
          <li>In Telegram, write to <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a>, send <code>/newbot</code> and choose a name. It answers with a token.</li>
          <li>Paste the token here.${this.form('telegram', [['token', 'Token, such as 123456:ABC…']], configured)}</li>
          <li>Then a link appears here that tells it who you are.</li>
        </ol>`}
    </section>`;
  }

  render() {
    if (this.loading) return html`<p>Looking…</p>`;
    const imessage = this.channels.get('imessage');
    return html`
      <h2>Reach it from elsewhere</h2>
      <p>Write to your assistant from your phone. It answers only the people you let in.</p>
      ${this.said('page')}
      ${this.telegram()}
      <section>
        <h3>iMessage ${imessage?.connected ? html`<span class="on">connected</span>` : nothing}</h3>
        <p style="margin:0">${imessage?.connected ? 'It answers your messages.' : imessage?.configured ? 'It is set up, and not running now. raptr doctor says why.' : html`On a Mac: <code>raptr onboard --more</code> sets it up in a terminal.`}</p>
      </section>
      <details>
        <summary>Discord and Slack: for sending only</summary>
        <p>Your assistant can post there when you ask it to. It does not answer what others write there.</p>
        ${Object.entries(SENDS).map(([type, { label, fields }]) => {
          const it = this.channels.get(type);
          return html`<h3>${label} ${it?.connected ? html`<span class="on">connected</span>` : nothing}</h3>${this.said(type)}
            ${it?.connected ? html`<button ?disabled=${!!this.busy} @click=${() => this.act(type, ['channels.disconnect'])}>Disconnect</button>` : this.form(type, fields, it?.configured)}<br>`;
        })}
      </details>
      <p style="margin-top:1rem"><button @click=${this.load}>Refresh</button></p>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-channels': OpenRappterChannels;
  }
}

/**
 * Main App Component
 */

import { LitElement, html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { gateway } from '../services/gateway.js';
import { address, type View } from './sidebar.js';
import { listCards, type Card } from './waiting.js';

const TITLES: Record<View, string> = {
  chat: 'Chat', pack: 'Pack', channels: 'Channels', sessions: 'Past chats', cron: 'Scheduled jobs', config: 'Settings', logs: 'Logs',
  agents: 'Agents', skills: 'Skills', devices: 'Connections', presence: 'Health', debug: 'Debug', showcase: 'Showcase', accounts: 'GitHub accounts',
  waiting: 'Waiting for you',
};
const here = (): View => {
  const name = location.hash.slice(1);
  return location.pathname === '/pack' ? 'pack' : Object.hasOwn(TITLES, name) ? name as View : 'chat';
};

@customElement('openrappter-app')
export class OpenRappterApp extends LitElement {
  static styles = css`
    :host {
      display: flex;
      min-height: 100vh;
    }

    .main-content {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      margin-left: 240px;
    }

    @media (max-width: 720px) {
      :host { flex-direction: column; height: 100dvh; }
      .main-content { margin-left: 0; min-height: 0; }
      .header { flex-wrap: wrap; }
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1rem 1.5rem;
      background: var(--bg-secondary);
      border-bottom: 1px solid var(--border);
    }

    .header h1 {
      font-size: 1.25rem;
      font-weight: 600;
    }

    .status {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.875rem;
      color: var(--text-secondary);
    }

    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--error);
    }

    .status-dot.connected {
      background: var(--accent);
    }

    /* The page with the questions keeps its width when a scrollbar comes (index.html does it for wide windows). */
    @media (max-width: 720px) { .view-container.still { overflow-y: scroll; } }

    .asks {
      font: inherit; font-size: 0.875rem; padding: 0.375rem 0.75rem; cursor: pointer; border-radius: 0.375rem;
      color: var(--text-primary); background: var(--bg-tertiary); border: 1px solid var(--accent);
    }
    .asks:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

    .view-container {
      flex: 1;
      overflow: auto;
    }

    .connecting {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      gap: 1rem;
    }

    .spinner {
      width: 40px;
      height: 40px;
      border: 3px solid var(--border);
      border-top-color: var(--accent);
      border-radius: 50%;
      animation: spin 1s linear infinite;
    }

    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
  `;

  @state()
  private currentView: View = here();

  @state()
  private connected = false;

  @state()
  private status: { since: number; version?: string } | null = null;

  /** The approval cards that are open. */
  @state()
  private cards?: Card[];
  private asked = 0;

  private readonly look = async () => {
    const turn = ++this.asked;
    try {
      const cards = await listCards();
      if (turn === this.asked) this.cards = cards; // An older answer never replaces a newer one.
    } catch { /* Then the ones shown stay; the next connection asks again. */ }
  };

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('popstate', this.onPopState);
    this.connectToGateway();

    // Update status when connection state changes
    gateway.onStatusChange = (connected: boolean) => {
      this.connected = connected;
    };
  }

  private async listen() {
    await gateway.subscribe(['chat', 'agent', 'presence', 'heartbeat', 'needs.changed']);
    void this.look();
    try {
      const { uptime = 0, version } = await gateway.call<{ uptime?: number; version?: string }>('status');
      this.status = { since: Date.now() - uptime * 1000, version };
    } catch { /* Then it only says that it is connected. */ }
  }

  private async connectToGateway() {
    try {
      // Every new connection, after a drop too, hears nothing until it asks.
      gateway.on('connected', () => { void this.listen().catch(() => { /* It dropped again; the next one asks. */ }); });
      gateway.on('needs.changed', () => { void this.look(); });
      gateway.on('heartbeat', () => this.requestUpdate()); // The time it has been running moves on.
      await gateway.connect();
      this.connected = true;
    } catch (error) {
      console.error('Failed to connect to gateway:', error);
      this.connected = false;
    }
  }

  disconnectedCallback() {
    window.removeEventListener('popstate', this.onPopState);
    super.disconnectedCallback();
  }

  private onPopState = () => {
    this.currentView = here();
  };

  /** Words another page puts into the chat box. */
  private draft = '';
  /** The chat another page wants to have open. */
  private session?: string;

  private handleNavigation(e: CustomEvent<{ view: View; text?: string; sessionId?: string }>) {
    const { view, text = '', sessionId } = e.detail;
    this.draft = text;
    this.session = sessionId;
    this.requestUpdate();
    if (view !== this.currentView) history.pushState(null, '', address(view));
    this.currentView = view;
  }

  protected updated() {
    document.documentElement.toggleAttribute('data-still', this.currentView === 'waiting');
  }

  private renderView() {
    switch (this.currentView) {
      case 'chat':
        return html`<openrappter-chat .draft=${this.draft} .open=${this.session}></openrappter-chat>`;
      case 'pack':
        return html`<openrappter-pack .connected=${this.connected}></openrappter-pack>`;
      case 'channels':
        return html`<openrappter-channels></openrappter-channels>`;
      case 'sessions':
        return html`<openrappter-sessions></openrappter-sessions>`;
      case 'cron':
        return html`<openrappter-cron></openrappter-cron>`;
      case 'config':
        return html`<openrappter-config></openrappter-config>`;
      case 'logs':
        return html`<openrappter-logs></openrappter-logs>`;
      case 'agents':
        return html`<openrappter-agents></openrappter-agents>`;
      case 'skills':
        return html`<openrappter-skills></openrappter-skills>`;
      case 'devices':
        return html`<openrappter-devices></openrappter-devices>`;
      case 'presence':
        return html`<openrappter-presence></openrappter-presence>`;
      case 'debug':
        return html`<openrappter-debug></openrappter-debug>`;
      case 'showcase':
        return html`<openrappter-showcase></openrappter-showcase>`;
      case 'waiting':
        return html`<openrappter-waiting .cards=${this.cards} .connected=${this.connected} @answered=${this.look}></openrappter-waiting>`;
      case 'accounts':
        return html`<openrappter-accounts></openrappter-accounts>`;
      default:
        return html`<openrappter-chat></openrappter-chat>`;
    }
  }

  render() {
    return html`
      <openrappter-sidebar
        .currentView=${this.currentView}
        .waiting=${this.cards?.length ?? 0}
        .version=${this.status?.version ?? ''}
        @navigate=${this.handleNavigation}
      ></openrappter-sidebar>

      <div class="main-content">
        <header class="header">
          <h1>${TITLES[this.currentView]}</h1>
          ${this.cards?.length && this.currentView !== 'waiting' ? html`<button class="asks" @click=${() =>
            this.handleNavigation(new CustomEvent('navigate', { detail: { view: 'waiting' as View } }))}>${
            this.cards.length === 1 ? '1 open question' : `${this.cards.length} open questions`}</button>` : ''}
          <div class="status">
            <span class="status-dot ${this.connected ? 'connected' : ''}"></span>
            ${this.connected ? this.status && this.currentView !== 'waiting' /* It grows, and wraps. */ ? `Running for ${this.formatUptime((Date.now() - this.status.since) / 1000)}` : 'Connected' : 'OpenRappter does not answer. Start it with: raptr gateway start'}
          </div>
        </header>

        <div class="view-container ${this.currentView === 'waiting' ? 'still' : ''}" @navigate=${this.handleNavigation}>
          ${this.renderView()}
        </div>
      </div>
    `;
  }

  private formatUptime(seconds: number): string {
    if (!seconds || !Number.isFinite(seconds)) return '0m';
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    }
    return `${minutes}m`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-app': OpenRappterApp;
  }
}

/**
 * Sidebar Navigation Component
 */

import { LitElement, html, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { fields } from './fields.js';

export type View = 'chat' | 'pack' | 'channels' | 'sessions' | 'cron' | 'config' | 'logs' | 'agents' | 'skills' | 'devices' | 'presence' | 'debug' | 'showcase' | 'accounts' | 'waiting';

/** Every page has an address, so that reload, Back and a bookmark bring it back. */
export const address = (view: View) => view === 'chat' ? '/' : view === 'pack' ? '/pack' : `/#${view}`;

interface NavItem {
  id: View;
  label: string;
  icon: string;
}

@customElement('openrappter-sidebar')
export class OpenRappterSidebar extends LitElement {
  static styles = [css`
    :host {
      position: fixed;
      left: 0;
      top: 0;
      bottom: 0;
      width: 240px;
      background: var(--bg-secondary);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
    }

    .logo {
      padding: 1.5rem;
      display: flex;
      align-items: center;
      gap: 0.75rem;
      border-bottom: 1px solid var(--border);
    }

    .logo-icon {
      font-size: 1.5rem;
    }

    .logo-text {
      font-size: 1.125rem;
      font-weight: 600;
    }

    nav {
      flex: 1;
      overflow-y: auto;
      padding: 1rem 0;
    }

    select { display: none; }
    @media (max-width: 720px) {
      :host { position: static; width: auto; border: 0; }
      .logo, nav, .footer { display: none; }
      select {
        display: block;
        font: inherit;
        padding: 0.8rem;
        background: var(--bg-secondary);
        color: var(--text-primary);
        border: 1px solid var(--border);
      }
    }

    .nav-section {
      padding: 0 0.75rem;
      margin-bottom: 1rem;
    }

    .nav-section-title {
      font-size: 0.75rem;
      font-weight: 500;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 0.5rem 0.75rem;
    }
    summary { cursor: pointer; }
    a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.625rem 0.75rem;
      border-radius: 0.375rem;
      cursor: pointer;
      transition: background 0.15s ease;
      color: var(--text-secondary);
      text-decoration: none;
    }

    .nav-item:hover {
      background: var(--bg-tertiary);
      color: var(--text-primary);
    }

    .nav-item.active {
      background: var(--accent);
      color: #071c16;
    }

    .nav-icon {
      font-size: 1.125rem;
      width: 1.5rem;
      text-align: center;
    }

    .nav-label {
      font-size: 0.875rem;
      font-weight: 500;
    }

    .footer {
      padding: 1rem 1.5rem;
      border-top: 1px solid var(--border);
      font-size: 0.75rem;
      color: var(--text-secondary);
    }

    .footer a {
      color: var(--accent);
      text-decoration: none;
    }

    .footer a:hover {
      text-decoration: underline;
    }
  `, fields];

  @property({ type: String })
  currentView: View = 'chat';

  @property({ type: String })
  version = '';

  /** How many approval cards are open. */
  @property({ type: Number })
  waiting = 0;

  /** The first six are what a day needs; the rest waits under More. */
  private navItems: NavItem[] = [
    { id: 'chat', label: 'Chat', icon: '💬' },
    { id: 'pack', label: 'Pack', icon: '🦕' },
    { id: 'agents', label: 'Agents', icon: '🤖' },
    { id: 'cron', label: 'Scheduled jobs', icon: '⏰' },
    { id: 'presence', label: 'Health', icon: '🏥' },
    { id: 'waiting', label: 'Waiting for you', icon: '✋' },
    { id: 'channels', label: 'Channels', icon: '📡' },
    { id: 'skills', label: 'Skills', icon: '🧩' },
    { id: 'sessions', label: 'Past chats', icon: '📋' },
    { id: 'accounts', label: 'GitHub accounts', icon: '🔑' },
    { id: 'config', label: 'Settings', icon: '⚙️' },
    { id: 'devices', label: 'Connections', icon: '💻' },
    { id: 'logs', label: 'Logs', icon: '📜' },
    { id: 'showcase', label: 'Showcase', icon: '🎪' },
    { id: 'debug', label: 'Debug', icon: '🔧' },
  ];

  private handleClick(view: View) {
    this.dispatchEvent(
      new CustomEvent('navigate', {
        detail: { view },
        bubbles: true,
        composed: true,
      })
    );
  }

  private named = (id: View, label: string) => id === 'waiting' && this.waiting ? `${label} (${this.waiting})` : label;

  private link({ id, label, icon }: NavItem) {
    return html`<a href=${address(id)} aria-current=${this.currentView === id ? 'page' : 'false'}
      class="nav-item ${this.currentView === id ? 'active' : ''}"
      @click=${(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return; // A new tab or window: the browser does that.
        event.preventDefault();
        this.handleClick(id);
      }}><span class="nav-icon">${icon}</span><span class="nav-label">${this.named(id, label)}</span></a>`;
  }

  render() {
    return html`
      <select aria-label="Dashboard page" @change=${(e: Event) =>
        this.handleClick(this.navItems[(e.target as HTMLSelectElement).selectedIndex].id)}>
        ${this.navItems.map(item => html`<option .selected=${item.id === this.currentView}>${this.named(item.id, item.label)}</option>`)}
      </select>
      <div class="logo">
        <span class="logo-icon">🦖</span>
        <span class="logo-text">OpenRappter</span>
      </div>

      <nav>
        <div class="nav-section">${this.navItems.slice(0, 6).map(item => this.link(item))}</div>
        <details class="nav-section" ?open=${this.navItems.findIndex(i => i.id === this.currentView) >= 6}>
          <summary class="nav-section-title">More</summary>
          ${this.navItems.slice(6).map(item => this.link(item))}
        </details>
      </nav>

      <div class="footer">
        <a href="https://github.com/kody-w/openrappter" target="_blank">GitHub</a>
        ${this.version ? `• v${this.version}` : ''}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-sidebar': OpenRappterSidebar;
  }
}

/**
 * Skills: written instructions for work with one app or service. Which are ready here, and what the others still need.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateway } from '../services/gateway.js';

interface Skill {
  name: string;
  description?: string;
  enabled: boolean;
  /** In words, as the computer it runs on found it. */
  needs?: string[];
  /** The owner's own, from ~/.openrappter/skills. */
  own?: boolean;
  /** It came from another member of the pack. */
  member?: boolean;
}

@customElement('openrappter-skills')
export class OpenRappterSkills extends LitElement {
  static styles = [css`
    :host { display: block; padding: 1.5rem; max-width: 60rem; }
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

  @state() private skills: Skill[] = [];
  @state() private loading = true;
  @state() private error = '';
  @state() private words = '';

  private readonly load = async () => {
    try { this.skills = await gateway.call<Skill[]>('skills.list') ?? []; this.error = ''; }
    catch (e) { this.error = `The skills could not be read: ${e instanceof Error ? e.message : String(e)}`; }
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
  private use(name: string) {
    this.dispatchEvent(new CustomEvent('navigate', { detail: { view: 'chat', text: `Use the skill ${name} to` }, bubbles: true, composed: true }));
  }

  render() {
    const words = this.words.trim().toLowerCase().split(/\s+/), found = this.skills.filter(s => words.every(w => `${s.name} ${s.description}`.toLowerCase().includes(w)));
    const ready = found.filter(s => s.enabled), others = found.filter(s => !s.enabled);
    return html`
      <p>A skill is a page of instructions for one app or service. In the chat you just say what you want, and OpenRappter looks up the right one. Your own go into <strong>~/.openrappter/skills</strong>, each in a folder with a SKILL.md.</p>
      ${this.error ? html`<p role="alert" class="wrong">${this.error}</p>` : nothing}
      <input type="search" aria-label="Search skills" placeholder="Search ${this.skills.length || ''} skills" .value=${this.words} @input=${(e: Event) => { this.words = (e.target as HTMLInputElement).value; }}>
      ${ready.length ? html`<h3>Ready on this computer (${ready.length})</h3>${ready.map(s => this.renderSkill(s))}` : nothing}
      ${others.length ? html`<h3>These need something first (${others.length})</h3>${others.map(s => this.renderSkill(s))}` : nothing}
      ${found.length || this.error ? nothing : html`<p>${this.loading ? 'Looking…' : this.skills.length ? 'No skill has these words.' : 'No skills here yet.'}</p>`}
    `;
  }

  private renderSkill({ name, description, enabled, needs = [], own, member }: Skill) {
    return html`
      <details>
        <summary><strong>${name}</strong>${member ? ' · from your pack' : own ? ' · yours' : ''} <span>${description}</span></summary>
        <div class="more">
          ${enabled ? html`<div class="row"><button @click=${() => this.use(name)}>Use it in the chat</button></div>` : html`<h3>What it needs</h3>${needs.map(n => {
            const [what, how] = n.split(/: (?=(?:brew|go) install )/);
            return html`<p>${what}</p>${how ? html`<code>${how}</code>` : nothing}`;
          })}`}
        </div>
      </details>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-skills': OpenRappterSkills;
  }
}

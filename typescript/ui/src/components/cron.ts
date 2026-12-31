/**
 * Scheduled jobs: what they do and when, how it went, and a new one.
 * The page shows only what the scheduler (src/gateway/cron-jobs.ts) really keeps.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { fields } from './fields.js';
import { gateway } from '../services/gateway.js';

interface CronJob { id: string; name: string; schedule: string; message?: string; enabled: boolean; agentId?: string; lastRun?: string | null; nextRun?: string | null }
interface CronRun { startedAt: string; status: string; result?: string; error?: string; durationMs?: number }
/** With `agent` the job names its step: it runs without an AI, where that agent is. */
interface PresetJob { agent?: string; id: string; name: string; emoji: string; description: string; schedule: string; message: string }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WHEN = { daily: 'Every day', weekdays: 'Monday to Friday', weekly: 'Once a week', hours: 'Every few hours', minutes: 'Every few minutes', cron: 'Cron expression' };
type How = keyof typeof WHEN;
const STATUS: Record<string, string> = { running: 'Running now', success: 'Worked', error: 'Did not work', waiting: 'Waits for an AI model' };
const said = (e: unknown) => e instanceof Error ? e.message : String(e);

/** What was chosen, as the scheduler keeps it. */
export function scheduleOf(how: How, { time, weekday, amount, expr }: { time: string; weekday: string; amount: string; expr: string }): string {
  if (how === 'cron') return expr.trim();
  if (how === 'minutes') return `*/${amount} * * * *`;
  if (how === 'hours') return amount === '1' ? '0 * * * *' : `0 */${amount} * * *`;
  const [hour, minute] = time.split(':').map(Number);
  return `${minute} ${hour} * * ${how === 'weekdays' ? '1-5' : how === 'weekly' ? weekday : '*'}`;
}

/** "Every day at 09:00". What it has no words for stays as it is. */
export function inWords(schedule: string): string {
  const [minute, hour, date, month, day, more] = schedule.trim().split(/\s+/), step = (part: string) => /^\*\/(\d+)$/.exec(part)?.[1];
  if (date === '*' && month === '*' && !more) {
    if (day === '*' && hour === '*' && (minute === '*' || step(minute) === '1')) return 'Every minute';
    if (day === '*' && hour === '*' && step(minute)) return `Every ${step(minute)} minutes`;
    if (day === '*' && minute === '0' && (hour === '*' || step(hour) === '1')) return 'Every hour';
    if (day === '*' && minute === '0' && step(hour)) return `Every ${step(hour)} hours`;
    const when = day === '*' ? 'Every day' : day === '1-5' ? 'Monday to Friday' : /^[0-7]$/.test(day) ? `Every ${DAYS[Number(day) % 7]}` : '';
    if (when && /^\d{1,2}$/.test(hour) && /^\d{1,2}$/.test(minute)) return `${when} at ${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  }
  return `Cron ${schedule}`;
}

const formatMs = (when: string) => new Date(when).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const formatDurationMs = (ms: number) => ms < 1000 ? 'under a second' : ms < 90_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`;

export const PRESET_JOBS: PresetJob[] = [
  {
    id: 'computer-well', agent: 'Health',
    name: 'Is this computer well?',
    emoji: '🩺',
    description: 'Room on the disk, and where this computer tells it: load, memory, and background jobs that fail. It only looks.',
    schedule: '0 9 * * *',
    message: 'Health look',
  },
  {
    id: 'internet-there', agent: 'Network',
    name: 'Is the internet there?',
    emoji: '📶',
    description: 'Looks every minute, says something only after a drop: how long it was, and whether this computer, your router or what lies behind it was the cause.',
    schedule: '* * * * *',
    message: 'Network watch',
  },
  {
    id: 'what-can-go', agent: 'CleanUp',
    name: 'What can go from the disk?',
    emoji: '🧹',
    description: 'What takes room for nothing, and how much it is. It only looks and clears nothing.',
    schedule: '0 12 * * 6',
    message: 'CleanUp look',
  },
  {
    id: 'the-week', agent: 'WeekNote',
    name: 'The week on this computer',
    emoji: '🗓️',
    description: 'What OpenRappter did here in the last seven days, and what waits for you.',
    schedule: '0 16 * * 5',
    message: 'WeekNote tell',
  },
  {
    id: 'inbox-zero',
    name: 'Downloads and Desktop Digest',
    emoji: '📬',
    description: 'Scans your Downloads folder and Desktop for clutter, summarizes what\'s piling up, and generates cleanup commands to organize or trash old files.',
    schedule: '0 9 * * 1',
    message: 'Check ~/Downloads and ~/Desktop for files. List everything older than 7 days grouped by type (images, docs, installers, zips, misc). Count total files and disk space used. Then generate a shell script that: 1) Moves documents to ~/Documents, 2) Moves images to ~/Pictures, 3) Lists installers/dmgs that can be trashed. Show the script but do NOT run it — let me review first.',
  },
  {
    id: 'meeting-prep',
    name: 'Daily Meeting Prep',
    emoji: '🎯',
    description: 'Before your first meeting, pulls together what you worked on yesterday — git activity, modified files, and open tasks — so you\'re never caught off guard.',
    schedule: '30 8 * * 1-5',
    message: 'Prepare my daily update. Run `git log --oneline --since="yesterday" --author=$(git config user.email)` and `git diff --stat HEAD~3`. Also check for any TODO/FIXME comments in recently changed files. Summarize as: "What I did" (bullet points from commits), "What changed" (files touched), "What\'s next" (open TODOs). Keep it under 10 lines — ready to paste into Slack or say in standup.',
  },
  {
    id: 'price-watch',
    name: 'Price & Deal Watcher',
    emoji: '💰',
    description: 'Checks current prices and deals on products you\'re watching — uses web search to find price drops, coupon codes, and sale alerts.',
    schedule: '0 8 * * *',
    message: 'Search the web for today\'s best tech deals and price drops. Focus on: 1) Any major retailer flash sales happening today, 2) Price history trends on popular electronics (headphones, monitors, keyboards), 3) Active coupon codes for Amazon, Best Buy, or Newegg. Present as a quick-scan list with 🟢 for great deals and 🟡 for decent ones. Only include genuinely good deals, not marketing fluff.',
  },
  {
    id: 'backup-check',
    name: 'Backup & Sync Watchdog',
    emoji: '🛟',
    description: 'Verifies your important files are backed up — checks git status across projects, flags uncommitted work, and warns about repos that haven\'t been pushed recently.',
    schedule: '0 18 * * 1-5',
    message: 'Run a backup health check. For the current project: 1) `git status` — flag any uncommitted changes. 2) `git log origin/main..HEAD` — list unpushed commits. 3) Check disk space with `df -h`. 4) List any files larger than 100MB in the home directory with `find ~ -maxdepth 3 -size +100M -type f 2>/dev/null | head -20`. Summarize as: ✅ backed up, ⚠️ needs attention, ❌ at risk.',
  },
  {
    id: 'weekly-recap',
    name: 'Friday Wins Recap',
    emoji: '🏆',
    description: 'End-of-week summary of everything you shipped — commits, lines changed, files created, and a "highlight reel" of your biggest accomplishments.',
    schedule: '0 16 * * 5',
    message: 'Generate my weekly wins recap. Run: 1) `git log --oneline --since="5 days ago" --author=$(git config user.email)` for commits, 2) `git diff --stat HEAD~20 --shortstat` for lines changed, 3) `git log --since="5 days ago" --diff-filter=A --name-only --format=""` for new files created. Format as a "Week in Review" with: 📊 Stats (commits, lines, files), 🏆 Top 3 highlights (biggest commits), 📝 Full changelog. Make it feel like an accomplishment — this goes in my journal.',
  },
  {
    id: 'focus-timer',
    name: 'Deep Focus Kickoff',
    emoji: '🧘',
    description: 'At the start of your focus block, silences distractions by listing what to work on, setting a clear goal, and creating a mini-plan for the next 90 minutes.',
    schedule: '0 10 * * 1-5',
    message: 'Start my deep focus session. Look at: 1) My recent git history to see what I was last working on, 2) Any TODO/FIXME comments in recently modified files, 3) The current git branch name for context. Then create a focused 90-minute plan with: 🎯 One clear goal for this session, 📋 3-5 specific tasks to complete, ⏱️ Suggested time allocation per task. Keep it tight and actionable — no fluff. End with a motivating one-liner to get me started.',
  },
  {
    id: 'disk-cleanup',
    name: 'Storage Space Reclaimer',
    emoji: '💾',
    description: 'Finds what\'s eating your disk space — large files, old node_modules, Docker images, brew cache, and other space hogs — with one-click cleanup commands.',
    schedule: '0 12 * * 6',
    message: 'Find disk space I can reclaim. Check: 1) `du -sh ~/Library/Caches/* 2>/dev/null | sort -rh | head -10` for cache sizes, 2) `find ~ -maxdepth 4 -name "node_modules" -type d 2>/dev/null` for orphaned node_modules, 3) `docker system df 2>/dev/null` for Docker waste, 4) `brew cleanup --dry-run 2>/dev/null` for Homebrew cache. Calculate total reclaimable space. For each category, give the exact cleanup command. Show total potential savings at the top in big numbers.',
  },
  {
    id: 'password-audit',
    name: 'Security Posture Check',
    emoji: '🔐',
    description: 'Audits your local security setup — checks for exposed secrets in code, SSH key health, open ports, and outdated software with known vulnerabilities.',
    schedule: '0 9 * * 1',
    message: 'Run a security posture check. 1) Search for hardcoded secrets: `grep -r "API_KEY\\|SECRET\\|PASSWORD\\|TOKEN" --include="*.ts" --include="*.js" --include="*.py" --include="*.env" -l . 2>/dev/null | grep -v node_modules | grep -v .git`. 2) Check SSH key permissions: `ls -la ~/.ssh/`. 3) List open ports: `lsof -i -P -n | grep LISTEN`. 4) Check for outdated global packages: `npm outdated -g 2>/dev/null`. Rate overall security posture as 🟢🟡🔴 and list actionable fixes.',
  },
  {
    id: 'changelog-draft',
    name: 'Auto Release Notes',
    emoji: '📋',
    description: 'Generates polished release notes from your commits — categorized by type, with user-facing descriptions that are ready to paste into GitHub Releases.',
    schedule: '0 17 * * 5',
    message: 'Generate release notes. Run `git log --oneline $(git describe --tags --abbrev=0 2>/dev/null || echo HEAD~30)..HEAD`. Categorize each commit as: ✨ Feature, 🐛 Fix, ♻️ Refactor, 📚 Docs, or 🔧 Chore. Rewrite each commit message as a user-facing description (not developer jargon). Add a one-paragraph summary at the top. Format as GitHub Release markdown ready to copy-paste.',
  },
  {
    id: 'uptime-monitor',
    name: 'Service Uptime Monitor',
    emoji: '📡',
    description: 'Checks if your services, APIs, and websites are responding — pings endpoints, checks response times, and alerts on anything down or slow.',
    schedule: '*/15 * * * *',
    message: 'Check service health. Test these local endpoints: 1) `curl -s -o /dev/null -w "%{http_code} %{time_total}s" http://localhost:3000/` (UI), 2) Check if the gateway WebSocket is reachable on port 18790, 3) `curl -s -o /dev/null -w "%{http_code} %{time_total}s" https://github.com` (internet connectivity). For each: report status code, response time, and flag anything over 2 seconds or non-200. Format as a monitoring dashboard with ✅/❌ indicators.',
  },
];

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

@customElement('openrappter-cron')
export class OpenRappterCron extends LitElement {
  static styles = [css`
    :host { display: block; padding: 1.5rem 2rem; }

    .page-header { margin-bottom: 1.25rem; }
    .page-header h2 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.25rem; }
    .page-header p { font-size: 0.875rem; color: var(--text-secondary); }

    /* ---- layout ---- */
    .grid-cols-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1rem;
      margin-bottom: 1.25rem;
    }

    /* ---- card ---- */
    .card {
      background: var(--bg-secondary);
      border: 1px solid var(--border);
      border-radius: 0.5rem;
      padding: 1.25rem;
    }
    .card-title { font-size: 1rem; font-weight: 600; }
    .card-sub { font-size: 0.8125rem; color: var(--text-secondary); margin-top: 0.125rem; }

    /* ---- stat grid ---- */
    .stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.75rem; }
    .stat-label { font-size: 0.75rem; color: var(--text-secondary); }
    .stat-value { font-size: 0.875rem; font-weight: 600; margin-top: 0.125rem; }

    /* ---- form ---- */
    .form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
    }
    .field {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .field span { font-size: 0.75rem; color: var(--text-secondary); }
    .field input, .field select, .field textarea {
      box-sizing: border-box;
      min-width: 0;
      max-width: 100%;
      padding: 0.5rem 0.625rem;
      background: var(--bg-primary);
      border: 1px solid var(--border);
      border-radius: 0.375rem;
      color: var(--text-primary);
      font-size: 0.8125rem;
      font-family: inherit;
    }
    .field input:focus, .field select:focus, .field textarea:focus {
      outline: none;
      border-color: var(--accent);
    }
    .field.checkbox { flex-direction: row; align-items: center; gap: 0.5rem; }
    .field.checkbox input { width: auto; }

    /* ---- buttons ---- */
    .btn {
      padding: 0.5rem 1rem;
      border: 1px solid var(--border);
      border-radius: 0.375rem;
      background: var(--bg-tertiary);
      color: var(--text-primary);
      font-size: 0.8125rem;
      cursor: pointer;
    }
    .btn:hover { background: var(--border); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: white; }
    .btn.primary:hover { background: var(--accent-hover); }
    .btn.danger { border-color: var(--error); color: var(--error); }
    .btn.danger:hover { background: var(--error); color: white; }

    .row { display: flex; gap: 0.5rem; align-items: center; }
    .muted { font-size: 0.8125rem; color: var(--text-secondary); }

    /* ---- list ---- */
    .list { display: flex; flex-direction: column; gap: 0.5rem; }
    .list-item {
      display: flex;
      gap: 1rem;
      padding: 1rem 1.25rem;
      background: var(--bg-tertiary);
      border: 1px solid var(--border);
      border-radius: 0.5rem;
    }
    .list-item-clickable { cursor: pointer; }
    .list-item-clickable:hover { border-color: var(--accent); }
    .list-item-selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, var(--bg-tertiary)); }
    .list-main { flex: 1; min-width: 0; }
    .list-title { font-weight: 600; margin-bottom: 0.125rem; }
    .list-sub { font-size: 0.8125rem; color: var(--text-secondary); }
    .list-meta { text-align: right; font-size: 0.75rem; color: var(--text-secondary); white-space: nowrap; }

    /* ---- chips ---- */
    .chip-row { display: flex; gap: 0.375rem; flex-wrap: wrap; }
    .chip {
      display: inline-block;
      padding: 0.125rem 0.5rem;
      font-size: 0.6875rem;
      border-radius: 9999px;
      background: var(--bg-primary);
      border: 1px solid var(--border);
      color: var(--text-secondary);
    }

    .empty-state { text-align: center; padding: 3rem; color: var(--text-secondary); }

    /* ---- presets ---- */
    .presets-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 0.75rem;
    }

    .presets-header h3 {
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
    }

    .presets-sub {
      font-size: 0.8125rem;
      color: var(--text-secondary);
      margin-bottom: 1rem;
    }

    .presets-kind { font-size: 0.875rem; font-weight: 600; margin: 1rem 0 0.5rem; }
    .presets-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
      gap: 0.75rem;
    }

    .preset-card {
      background: var(--bg-secondary);
      border: 1px solid var(--border);
      border-radius: 0.5rem;
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      transition: border-color 0.15s;
    }

    .preset-card:hover { border-color: var(--accent); }

    .preset-card.added {
      opacity: 0.5;
      pointer-events: none;
      border-color: var(--accent);
    }

    .preset-card-header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }

    .preset-emoji { font-size: 1.5rem; flex-shrink: 0; }

    .preset-name {
      font-size: 0.875rem;
      font-weight: 600;
      flex: 1;
    }

    .preset-desc {
      font-size: 0.75rem;
      color: var(--text-secondary);
      line-height: 1.5;
      flex: 1;
    }

    .preset-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-top: auto;
      padding-top: 0.375rem;
    }

    .wrong { color: var(--error); margin-bottom: 1rem; }
    details summary { cursor: pointer; }
    .run { border-top: 1px solid var(--border); padding-top: 0.5rem; }
    .said { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 0.8125rem; max-height: 14rem; overflow: auto; }
    @media (max-width: 720px) { .list-item { flex-direction: column; } .row { flex-wrap: wrap; } }
    .btn { white-space: nowrap; }

    .preset-schedule {
      font-size: 0.6875rem;
      font-family: 'SF Mono', 'Fira Code', monospace;
      color: var(--text-secondary);
      background: var(--bg-primary);
      padding: 0.125rem 0.375rem;
      border-radius: 0.25rem;
      border: 1px solid var(--border);
    }

    .btn-enable {
      padding: 0.3rem 0.75rem;
      font-size: 0.75rem;
      font-weight: 600;
      border: 1px solid var(--accent);
      border-radius: 0.25rem;
      background: transparent;
      color: var(--accent);
      cursor: pointer;
      transition: all 0.15s;
    }

    .btn-enable:hover {
      background: var(--accent);
      color: white;
    }
  `, fields];

  @state() private jobs: CronJob[] = [];
  @state() private agents: string[] = [];
  @state() private loading = true;
  @state() private error = '';
  @state() private busy = false;
  @state() private words = '';
  @state() private name = '';
  @state() private agentId = '';
  @state() private how: How = 'daily';
  @state() private time = '09:00';
  @state() private weekday = '1';
  @state() private amount = '1';
  @state() private expr = '';
  /** The job whose runs are shown, and the one about to be removed. */
  @state() private open = '';
  @state() private leaving = '';
  private asked = 0;
  @state() private runs: CronRun[] = [];

  private readonly again = () => { void this.refresh(); };

  disconnectedCallback() {
    gateway.off('connected', this.again);
    super.disconnectedCallback();
  }

  connectedCallback() {
    super.connectedCallback();
    gateway.on('connected', this.again);
    void this.refresh();
    gateway.call<{ id: string }[]>('agents.list').then(list => { this.agents = list.map(a => a.id).sort(); }, () => { /* The chat itself can always do it. */ });
  }

  private async refresh() {
    try { this.jobs = await gateway.call<CronJob[]>('cron.list') ?? []; this.error = ''; } catch (e) { this.error = `The jobs could not be read: ${said(e)}`; }
    this.loading = false;
  }

  /** Does it, shows the jobs as they are then, and says so on the page when it did not work. */
  private async act(what: string, method: string, params: Record<string, unknown>): Promise<boolean> {
    this.busy = true;
    try {
      await gateway.call(method, params);
      await this.refresh();
      return true;
    } catch (e) {
      this.error = `${what}: ${said(e)}`;
      return false;
    } finally { this.busy = false; }
  }

  private toggleJob(job: CronJob) { return this.act(`"${job.name}" could not be changed`, 'cron.enable', { jobId: job.id, enabled: !job.enabled }); }

  private async runJob(job: CronJob) {
    if (!await this.act(`"${job.name}" could not start`, 'cron.run', { jobId: job.id })) return;
    this.open = job.id;
    await this.loadRuns(job.id);
  }

  private async removeJob(job: CronJob) {
    if (this.leaving !== job.id) { this.leaving = job.id; this.asked = Date.now(); return; }
    if (Date.now() - this.asked < 600) return; // A double click is no second thought.
    this.leaving = '';
    if (await this.act(`"${job.name}" could not be removed`, 'cron.remove', { jobId: job.id }) && this.open === job.id) this.open = '';
  }

  private async showRuns(job: CronJob) {
    this.open = this.open === job.id ? '' : job.id;
    if (this.open) await this.loadRuns(job.id);
  }

  private async loadRuns(jobId: string) {
    this.runs = [];
    try {
      const { runs } = await gateway.call<{ runs: CronRun[] }>('cron.runs', { jobId });
      if (this.open === jobId) this.runs = runs ?? [];
    } catch (e) { this.error = `Its runs could not be read: ${said(e)}`; }
  }

  private async addJob(event: Event) {
    event.preventDefault();
    const words = this.words.trim();
    const added = await this.act('The job was not added', 'cron.add', {
      name: this.name.trim() || (words.length > 48 ? `${words.slice(0, 47)}…` : words), enabled: true, message: words,
      schedule: scheduleOf(this.how, { time: this.time, weekday: this.weekday, amount: this.amount, expr: this.expr }),
      ...(this.agentId ? { agentId: this.agentId } : {}),
    });
    if (added) { this.words = ''; this.name = ''; }
  }

  render() {
    return html`
      <div class="page-header">
        <h2>Scheduled jobs</h2>
        <p>What OpenRappter does by itself, and when.</p>
      </div>
      ${this.error ? html`<p role="alert" class="wrong">${this.error}</p>` : nothing}
      ${this.renderJobsList()}
      ${this.renderNewJob()}
      ${this.renderPresets()}
    `;
  }

  private renderJobsList() {
    return html`
      <section class="card">
        <div class="card-title">Your jobs</div>
        ${this.jobs.length ? html`<div class="list" style="margin-top: 12px;">${this.jobs.map(job => this.renderJob(job))}</div>`
          : html`<div class="muted" style="margin-top: 8px">${this.loading ? 'Looking…' : this.error ? '' : 'None yet. Add one below, or take one of the ready-made ones.'}</div>`}
      </section>
    `;
  }

  private renderJob(job: CronJob) {
    return html`
      <div class="list-item">
        <div class="list-main">
          <div class="list-title">${job.name}</div>
          <div class="list-sub">${inWords(job.schedule)}${job.agentId && job.agentId !== 'Assistant' ? ` · by ${job.agentId}` : ''}</div>
          ${job.message && job.message !== job.name ? html`<details class="muted"><summary>What it does</summary>${job.message}</details>` : nothing}
          <div class="muted">${job.enabled ? job.nextRun ? `Next: ${formatMs(job.nextRun)}` : 'Never comes due: remove it and add it with another time' : 'Paused'}${job.lastRun ? ` · Last: ${formatMs(job.lastRun)}` : ''}</div>
          ${this.open === job.id ? this.renderRuns() : nothing}
        </div>
        <div class="row">
          <button class="btn" ?disabled=${this.busy} @click=${() => this.runJob(job)}>Run now</button>
          <button class="btn" ?disabled=${this.busy} @click=${() => this.toggleJob(job)}>${job.enabled ? 'Pause' : 'Turn on'}</button>
          <button class="btn" aria-expanded=${this.open === job.id} @click=${() => this.showRuns(job)}>How it went</button>
          <button class="btn danger" ?disabled=${this.busy} @click=${() => this.removeJob(job)} @blur=${() => { if (this.leaving === job.id) this.leaving = ''; }}>${this.leaving === job.id ? 'Really remove?' : 'Remove'}</button>
        </div>
      </div>
    `;
  }

  private renderRuns() {
    return this.runs.length ? html`<div class="list" style="margin-top: 8px;">${this.runs.slice(0, 10).map(run => html`
        <div class="run">
          <strong>${STATUS[run.status] ?? run.status}</strong> <span class="muted">${formatMs(run.startedAt)}${run.durationMs === undefined ? '' : `, ${formatDurationMs(run.durationMs)}`}</span>
          ${run.error || run.result ? html`<div class="said">${run.error || run.result}</div>` : nothing}
        </div>`)}</div>
        <button class="btn" style="margin-top: 8px" @click=${() => this.loadRuns(this.open)}>Look again</button>`
      : html`<div class="muted" style="margin-top: 8px">It has not run since OpenRappter started.</div>`;
  }

  private renderNewJob() {
    const set = (key: 'words' | 'name' | 'agentId' | 'time' | 'weekday' | 'amount' | 'expr') => (e: Event) => { this[key] = (e.target as HTMLInputElement).value; };
    const pick = (values: string[]) => html`<select aria-label="How often" @change=${set('amount')}>${values.map(v => html`<option value=${v} ?selected=${v === this.amount}>${v}</option>`)}</select>`;
    return html`
      <form class="card" style="margin-top: 18px;" @submit=${this.addJob}>
        <div class="card-title">New job</div>
        <label class="field" style="margin-top: 12px;">
          <span>What should be done?</span>
          <textarea rows="3" required .value=${this.words} placeholder="Tell me what changed in my projects since yesterday" @input=${set('words')}></textarea>
        </label>
        <div class="form-grid" style="margin-top: 12px;">
          <label class="field">
            <span>When?</span>
            <select @change=${(e: Event) => { this.how = (e.target as HTMLSelectElement).value as How; this.amount = this.how === 'minutes' ? '15' : '1'; }}>
              ${Object.entries(WHEN).map(([how, text]) => html`<option value=${how} ?selected=${how === this.how}>${text}</option>`)}
            </select>
          </label>
          ${this.how === 'weekly' ? html`<label class="field"><span>Day</span><select @change=${set('weekday')}>${DAYS.map((day, i) => html`<option value=${i} ?selected=${String(i) === this.weekday}>${day}</option>`)}</select></label>` : nothing}
          ${/daily|weekdays|weekly/.test(this.how) ? html`<label class="field"><span>At</span><input type="time" required .value=${this.time} @input=${set('time')} /></label>` : nothing}
          ${this.how === 'minutes' ? html`<label class="field"><span>Minutes</span>${pick(['5', '10', '15', '20', '30'])}</label>` : nothing}
          ${this.how === 'hours' ? html`<label class="field"><span>Hours</span>${pick(['1', '2', '3', '4', '6', '8', '12'])}</label>` : nothing}
          ${this.how === 'cron' ? html`<label class="field"><span>Cron expression</span><input required .value=${this.expr} placeholder="0 9 1 * *" @input=${set('expr')} /></label>` : nothing}
        </div>
        <details style="margin-top: 12px;">
          <summary class="muted">Name, and who does it</summary>
          <div class="form-grid" style="margin-top: 8px;">
            <label class="field"><span>Name</span><input .value=${this.name} placeholder="Its first words" @input=${set('name')} /></label>
            <label class="field"><span>Who does it?</span>
              <select @change=${set('agentId')}>
                <option value="" ?selected=${!this.agentId}>OpenRappter decides</option>
                ${this.agents.map(id => html`<option value=${id} ?selected=${id === this.agentId}>${id}</option>`)}
              </select>
            </label>
          </div>
        </details>
        <button class="btn primary" style="margin-top: 14px;" ?disabled=${this.busy}>${this.busy ? 'Saving…' : 'Add job'}</button>
      </form>
    `;
  }

  private renderPresets() {
    const there = (preset: PresetJob) => this.jobs.some(job => job.name === preset.name || job.message === preset.message);
    const plain = PRESET_JOBS.filter(preset => preset.agent && this.agents.includes(preset.agent));
    const card = (preset: PresetJob) => html`
            <div class="preset-card ${there(preset) ? 'added' : ''}">
              <div class="preset-card-header"><span class="preset-emoji">${preset.emoji}</span><span class="preset-name">${preset.name}</span></div>
              <div class="preset-desc">${preset.description}</div>
              <div class="preset-meta">
                <span class="preset-schedule">${inWords(preset.schedule)}</span>
                ${there(preset) ? html`<span class="muted">✓ Added</span>` : html`<button class="btn-enable" ?disabled=${this.busy} @click=${() => this.act('The job was not added', 'cron.add',
                  { name: preset.name, enabled: false, schedule: preset.schedule, message: preset.message })}>Add</button>`}
              </div>
            </div>`;
    return html`
      <section style="margin-top: 2rem;">
        <div class="presets-header"><h3>Ready-made jobs</h3></div>
        <div class="presets-sub">They are added paused, so that you can read them first.</div>
        ${plain.length ? html`<h4 class="presets-kind">These need no AI</h4>
          <div class="presets-grid">${plain.map(card)}</div>
          <h4 class="presets-kind">These need an AI</h4>` : nothing}
        <div class="presets-grid">${PRESET_JOBS.filter(preset => !preset.agent).map(card)}</div>
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'openrappter-cron': OpenRappterCron;
  }
}

// What the opening does not ask for. Each is off until the person picks it here.
import { exec } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { intro, isCancel, log, outro, select, spinner, text } from '@clack/prompts';
import { loadEnv, saveEnv } from '../env.js';
import { homeDir } from '../lan/peers.js';
import { BAR_OPEN_COMMAND, installBarApp, isBarRunning, resolveAppPath } from '../cli/bar.js';

const run = promisify(exec);
const address = (v: string | undefined) => !v || (!v.includes('@') && !v.startsWith('+')) ? 'An e-mail address, or a phone number starting with +' : undefined;

async function iMessage() {
  const env = await loadEnv();
  const self = await text({ message: 'Your own iMessage address (Apple ID e-mail or phone number)', initialValue: env.IMESSAGE_SELF_ID ?? '', placeholder: 'you@example.com', validate: address });
  if (isCancel(self)) return;
  // Nobody is proposed: an answer sent to somebody by mistake cannot be taken back.
  const others = await text({ message: 'Who else may it answer? Commas between them, or Enter for nobody', initialValue: env.IMESSAGE_ALLOWED_CONTACTS ?? '', placeholder: '+15551234567, friend@example.com' });
  if (isCancel(others)) return;
  delete env.IMESSAGE_ALLOWED_CONTACTS;
  await saveEnv({ ...env, IMESSAGE_SELF_ID: self, ...(others?.trim() ? { IMESSAGE_ALLOWED_CONTACTS: others.trim() } : {}) });
  log.success(`It answers ${others?.trim() ? `you and ${others.trim()}` : 'only you'} after its next start (openrappter gateway autostart status says how it starts). @ begins a conversation, and @ again ends it.`);
}

async function menuBar() {
  const s = spinner(); s.start('Getting the menu bar app');
  try {
    if (!resolveAppPath()) await installBarApp();
    if (!await isBarRunning()) await run(BAR_OPEN_COMMAND, { timeout: 5000 });
    s.stop('It is in your menu bar.');
  } catch (error) { s.stop(`That did not work: ${error instanceof Error ? error.message : error}`); }
}

/** One tip a day, on or off. The gateway reads the list when it starts. */
export function tips(home = homeDir(), now = new Date()): boolean {
  const file = join(home, 'cron.json');
  const jobs: { agentId?: string }[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const had = jobs.some(j => j.agentId === 'DailyTip');
  const next = had ? jobs.filter(j => j.agentId !== 'DailyTip')
    : [...jobs, { id: 'job_daily_tip', name: 'daily-tip', schedule: '0 9 * * *', agentId: 'DailyTip', message: 'Send today\'s onboarding tip', enabled: true, createdAt: now.toISOString() }];
  writeFileSync(file, JSON.stringify(next, null, 2));
  return !had;
}

export async function more() {
  intro('🦖 More, when you want it');
  const mac = process.platform === 'darwin';
  for (;;) {
    const what = await select({ message: 'What would you like?', options: [
      ...(mac ? [{ value: 'imessage', label: 'Text with me in iMessage' }, { value: 'bar', label: 'Put me in the menu bar' }] : []),
      { value: 'tips', label: 'A tip a day at nine, on or off' },
      { value: 'done', label: 'Nothing, thanks' },
    ] });
    if (isCancel(what) || what === 'done') break;
    if (what === 'imessage') await iMessage();
    else if (what === 'bar') await menuBar();
    else log.success(tips() ? 'A tip a day, from the next start.' : 'No more tips, from the next start.');
  }
  outro('Another computer of yours: openrappter lan on        A model of your own: openrappter local        Everything: openrappter --help');
}

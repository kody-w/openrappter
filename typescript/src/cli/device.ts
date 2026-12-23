import type { Command } from 'commander';
import { look, unwell } from '../device/index.js';

export function registerDeviceCommand(program: Command): void {
  program
    .command('device')
    .description('What runs by itself on this machine besides OpenRappter, and which of it fails or hangs')
    .option('--all', 'Also list what is well')
    .option('--json', 'Print JSON')
    .action(async (options: { all?: boolean; json?: boolean }) => {
      const { jobs, unseen } = await look(), bad = unwell(jobs);
      if (options.json) return console.log(JSON.stringify({ jobs: options.all ? jobs : bad, unseen }, null, 2));
      for (const j of options.all ? jobs : bad) {
        console.log(`${j.state.padEnd(8)} ${j.name}${j.why ? `\n         ${j.why}` : ''}${j.state !== 'well' && j.log ? `\n         log: ${j.log}` : ''}`);
      }
      const blind = jobs.filter(j => j.state === 'unknown').length;
      console.log(`${jobs.length} job(s) on this device: ${bad.length} need a hand${blind ? `, ${blind} leave no trace of how they went` : ''}.`);
      for (const line of unseen) console.log(`Not seen: ${line}.`);
    });
}

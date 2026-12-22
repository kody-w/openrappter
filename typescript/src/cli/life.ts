import type { Command } from 'commander';
import { homeDir } from '../lan/peers.js';
import { identity, life } from '../life/index.js';

export function registerLifeCommand(program: Command): void {
  program
    .command('life')
    .description('Who this copy is, and what has happened to it since it was born')
    .option('--json', 'Print its story as RAPP/1 frames, one a line')
    .action((options: { json?: boolean }) => {
      try {
        const home = homeDir(), who = identity(home), story = life(home);
        if (options.json) return story.forEach(frame => console.log(JSON.stringify(frame)));
        if (!who) return console.log('Not born yet: that happens when its gateway runs and is signed in to GitHub.');
        console.log(`${who.rappid}\n`);
        for (const { utc, payload } of story) console.log(`${utc.slice(0, 16).replace('T', ' ')}  ${(payload.happened as string[]).join(', ')}`);
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
      }
    });
}

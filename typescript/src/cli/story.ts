import { join } from 'node:path';
import type { Command } from 'commander';
import { together } from '../estate/rooms.js';
import { homeOf } from '../estate/homes.js';
import { goBack, recheck } from '../estate/over-brainstem.js';
import { SoulStore } from '../gateway/soul-store.js';
import { homeDir } from '../lan/peers.js';
import { identity, story, streamOf } from '../story/index.js';

export function registerStoryCommand(program: Command): void {
  program
    .command('story [rappter]')
    .description('Who this copy is, and what has happened to it since it was born; with a name: the whole history of that AI')
    .option('--back-to <entry>', 'With a name: its code and its data as they were at that entry; nothing that came after is lost')
    .option('--json', 'Print its story as RAPP/1 frames, one a line')
    .action(async (id: string | undefined, options: { json?: boolean; backTo?: string }) => {
      try {
        if (options.backTo && !id) throw new Error('Whose? raptr story <rappter> --back-to <entry>');
        const soul = id ? await new SoulStore(join(homeDir(), 'souls')).load(id) : undefined;
        if (id && !soul) throw new Error(`There is no rappter called ${id}. Yours: raptr load`);
        if (soul && options.backTo) {
          if (!/^\d{1,9}$/.test(options.backTo)) throw new Error('The entry is a number, as raptr story shows it.');
          const left = goBack(soul, Number(options.backTo)); recheck();
          if (left.length) console.log(`Too large to be kept, so left as it is: ${left.join(', ')}`);
          return console.log(`${soul.name} is as it was at entry ${Number(options.backTo)}. All that came after is still in its history.`);
        }
        if (soul) recheck(undefined, true);
        const home = soul ? homeOf(homeDir(), soul.id) : homeDir(), who = identity(home), told = story(home);
        const all = soul?.room ? together(homeDir(), soul.id) : told.map(frame => ({ who: '', frame }));
        if (options.json) return all.forEach(({ frame }) => console.log(JSON.stringify(frame)));
        if (!who && soul) return console.log(`${soul.name} has no history yet. It begins when it is loaded: raptr load ${id}`);
        if (!who) return console.log('Not born yet: that happens when its gateway runs and is signed in to GitHub, with an account name of letters, digits and single hyphens.');
        console.log(`${streamOf(who)}\n`);
        for (const { who: one, frame: { utc, payload, seq } } of all) console.log(`${soul?.room ? `${(one || soul.id).padEnd(16)}` : ''}${soul ? `${String(seq).padStart(4)}  ` : ''}${utc.slice(0, 16).replace('T', ' ')}  ${(payload.happened as string[]).join(', ')}`);
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
      }
    });
}

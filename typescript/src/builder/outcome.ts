import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { folder, plain, privateIn, type Deps } from './index.js';

/**
 * What became of a step of growth that ended without a pull request, told where whoever chooses the steps can read it: one open
 * issue for each file in growth/. It is only ever written and looked for. An issue never becomes work (growth.ts).
 */
export interface Ending { how: 'not-right' | 'not-good-enough'; why: string }
const mark = (file: string) => `<!-- openrappter-step ${file} -->`;
const how = { 'not-right': 'the writer says that no change is right.', 'not-good-enough': 'no good change came out after all rounds.' };
const stays = 'The reason names something private, so it stays on the machine that tried it.';

/** The open issue about this step by the account the builder works with. What anybody else wrote counts for nothing: it could hold a step back. */
export async function toldOf(deps: Deps, repo: string, file: string): Promise<number | undefined> {
  return z.object({ number: z.int(), body: z.string() }).array()
    .parse(JSON.parse(await deps.gh('issue', 'list', '-R', repo, '--state', 'open', '--author', '@me', '--limit', '1000', '--json', 'number,body')))
    .find(({ body }) => body.trimStart().startsWith(mark(file)))?.number;
}

/** A disk, a memory or a network that gave out says nothing about the step, although it shows as a failed check. */
export const machineFailed = (out: string) => /\bENOSPC\b|no space left on device|\bENOMEM\b|heap out of memory|\bEAI_AGAIN\b|\bENOTFOUND\b/i.test(out);

/** To be called while the branch of the step is claimed: that keeps two machines from telling at the same moment. */
export async function tell(home: string, deps: Deps, repo: string, step: { file: string; subject: string }, ending: Ending): Promise<void> {
  if (await toldOf(deps, repo, step.file)) return;
  // Looked at whole and as it was written: a name cut in half, or changed by plain(), would not be found.
  const why = privateIn(home, ending.why) ? stays : plain(ending.why.trim()).slice(0, 4000);
  const text = `${mark(step.file)}
The builder took the step in \`${step.file}\` and opened no pull request: ${how[ending.how]}

**The step:** ${plain(step.subject)}

**Why:**

${why.replace(/^/gm, '> ')}

While this is open, no builder that works with this account takes the step. To give it another try, close this and change the first line of the file. When it is done already or not wanted, take the file away.

Written by \`raptr builder\` (docs/builder.md).
`;
  const at = join(folder(home), 'outcome.md');
  writeFileSync(at, text);
  await deps.gh('issue', 'create', '-R', repo, '--title', `Step of growth not built: ${step.file}`, '--body-file', at);
}

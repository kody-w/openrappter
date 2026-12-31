import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findingId } from '../findings/index.js';
import { workList } from '../findings/pack.js';
import { cap } from '../lan/repos.js';
import { buildState, growthsTurn, isFailOnMain, isStep, next, openPulls, type Job, type Settings, type State } from './state.js';

/**
 * A step of growth: something OpenRappter does not do yet and should, chosen by somebody who looks at the goal (docs/growth.md), as
 * a file growth/<name>.md on main. The builder takes one when nothing is broken, and after every third fault. It is read from what is installed, which is a commit
 * of main: more people can write an issue, a comment or a branch.
 */
const place = 'growth/', most = 8000;
const parts = ['Why', 'Done when', 'Leave alone'];
export type Step = { file: string; job: Job } | { file: string; wrong: string };

export function readStep(file: string, text: string): Step {
  const wrong = (why: string): Step => ({ file, wrong: why });
  if (text.length > most) return wrong(`it is longer than ${most} signs; take a smaller step`);
  const subject = /^# (.+)/.exec(text)?.[1].trim();
  if (!subject || subject.length > 120) return wrong('its first line has to be "# <the step in one line>", 120 signs at most');
  const missing = parts.filter(name => !new RegExp(`^## ${name}(?:[ \\t]*\\r?\\n)+(?!## )[^\\n]*\\S`, 'm').test(text));
  if (missing.length) return wrong(`it says nothing under ${missing.map(name => `"## ${name}"`).join(' and ')}`);
  return { file, job: { v: 1, id: findingId('growth', subject), kind: 'growth', subject, detail: `Read ${file}`, first: 0, last: 0, count: 1, from: ['here'], step: text, file } };
}

const git = async (root: string, ...args: string[]) => (await promisify(execFile)('git', ['--no-optional-locks', '--no-replace-objects', '-C', root, ...args],
  { windowsHide: true, timeout: 30_000, maxBuffer: 32 * cap, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } })).stdout.trim();

/** What lies on main as it is installed at `root`, in the order of the names. A copy that is no checkout has none. The gateway asks
 * at its resting passes, with a git for every step, and has to go on answering meanwhile. */
export async function steps(root: string): Promise<Step[]> {
  try {
    const files = (await git(root, 'ls-tree', '-z', '--name-only', 'HEAD', place)).split('\0').filter(file => /^growth\/[a-z0-9-]+\.md$/.test(file)).sort();
    const found: Step[] = [];
    for (const file of files) found.push(readStep(file, await git(root, 'show', `HEAD:${file}`)));
    return found;
  } catch { return []; }
}

/** What it would build now. What is broken comes first; a step of growth waits until nothing is or it has its turn (growthsTurn), until
 * the owner allowed them, and until the one before it is merged or closed. A test that fails on main itself goes before growth until it was tried. */
export async function upNext(home: string, set: Settings, s: State, root: string, now = Date.now()): Promise<Job | undefined> {
  const look = () => {
    const faults = workList(home, set.faults, now), fault = next<Job>(faults, s);
    return { fault, wait: !set.grow || openPulls(s).some(([id, a]) => isStep(id, a)) || !!fault && (!growthsTurn(s) || !!next(faults.filter(isFailOnMain), s)) };
  };
  const first = look();
  if (first.wait) return first.fault;
  const grown = (await steps(root)).flatMap(step => 'job' in step ? [step.job] : []);
  s = buildState(home); // While those were read, a fault can have been noted and a pull request opened.
  const { fault, wait } = look();
  return (wait ? undefined : next(grown, s)) ?? fault;
}

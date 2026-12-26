import { findingId } from '../findings/index.js';
import { workList } from '../findings/pack.js';
import { git, gitNames } from '../lan/repos.js';
import { isStep, next, openPulls, type Job, type Settings, type State } from './state.js';

/**
 * A step of growth: something OpenRappter does not do yet and should, chosen by somebody who looks at the goal (docs/growth.md), as
 * a file growth/<name>.md on main. The builder takes one when nothing is broken. It is read from what is installed, which is a commit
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

let kept: { tree: string; steps: Step[] } | undefined;
/** What lies on main as it is installed at `root`, in the order of the names. A copy that is no checkout has none.
 * A resting gateway asks every minute and answers nobody while git runs, so the files are read again only when their folder is another. */
export function steps(root: string): Step[] {
  try {
    const tree = git(root, 'rev-parse', '--verify', `HEAD:${place.slice(0, -1)}`);
    if (kept?.tree !== tree) {
      kept = { tree, steps: gitNames(root, 'ls-tree', '-z', '--name-only', tree).filter(name => /^[a-z0-9-]+\.md$/.test(name)).sort()
        .map(name => readStep(place + name, git(root, 'show', `${tree}:${name}`))) };
    }
    return kept.steps;
  } catch { return []; }
}

/** What it would build now. What is broken comes first; a step of growth waits until nothing is, until the owner allowed them, and
 * until the one before it is merged or closed. */
export function upNext(home: string, set: Settings, s: State, root: string, now = Date.now()): Job | undefined {
  return next<Job>(workList(home, set.faults, now), s) ?? (set.grow && !openPulls(s).some(([id, a]) => isStep(id, a)) ? next(steps(root).flatMap(step => 'job' in step ? [step.job] : []), s) : undefined);
}

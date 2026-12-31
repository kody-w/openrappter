// Builder settings and memory, and the two decisions that need no network: what to build next, and what may merge.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { finding, findingId, kinds, type Finding } from '../findings/index.js';
import { config, save } from '../lan/peers.js';

/** An app's name as a folder, and as somebody types it: the same in sdk/openrappter.py and sdk/openrappter.mjs. */
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export const defaultAppModel = 'claude-opus-5.6';

const argv = z.string().min(1).array().min(1).refine(a => a.some(s => s.includes('{prompt}')), 'needs a {prompt} argument');
export const settings = z.object({
  /** off: nothing by itself. pr: opens pull requests. merge: also merges its own by the merge rule. */
  mode: z.enum(['off', 'pr', 'merge']).default('off'),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(),
  writer: argv.optional(), reader: argv.optional(),
  /** Tries to break a change by running it. With an own writer or reader there is one only if it is named here. */
  breaker: argv.optional(),
  perDay: z.int().min(1).max(24).default(2), maxOpen: z.int().min(1).max(20).default(2),
  minutes: z.int().min(5).max(240).default(45),
  /** Whose faults it works on by itself: those seen here, or also what paired members say is wrong with them. The second
   * lets another member start work here without a card, so it is the owner's to turn on. */
  faults: z.enum(['here', 'pack']).default('here'),
  /** When no fault is open, and after every third fault: also take a step of growth that lies on main (growth.ts). It never merges one by itself. */
  grow: z.boolean().default(false),
  /** More paths it may merge by itself: a file, or a folder ending in "/". The owner's word, given once. */
  mergePaths: z.string().min(2).array().default([]),
  /** With `merge`: also what ran on a live member at exactly the commit to merge, in the places such a run tries. The owner's word. */
  mergeProven: z.boolean().default(false),
  /** The owner's other apps it may improve (apps.ts), each named by the owner. `appTurns`: also by itself, when nothing of its own waits. */
  apps: z.object({ name: z.string().refine(name => !!slug(name)), folder: z.string().min(1) }).array().default([]),
  appTurns: z.boolean().default(false),
  /** Given to the assistants on their command line: the writer's and the reader's. An app is due again when it changes. */
  appModel: z.string().regex(/^[\w][\w.:/-]{0,99}$/).default(defaultAppModel),
  /** Which one works on apps, where both are installed. Without a word the first writes and the other reads. */
  appAssistant: z.enum(['claude', 'copilot']).optional(),
  /** GitHub accounts whose objection to its own pull request starts the repair. Nobody at first: the owner names them. */
  readers: z.string().regex(/^[A-Za-z\d](?:[A-Za-z\d-]{0,38})$/).array().default([]),
  /** Checks that must have run and passed before it merges by itself. One that is missing or skipped is not a pass. */
  mergeChecks: z.string().min(1).array().min(1).default(['Boundary check', 'TypeScript (Node 22)',
    'TypeScript (Node 22, windows-latest)', 'Python (3.10)', 'Python (3.12)']),
});
export type Settings = z.infer<typeof settings> & { invalid?: boolean };
/** Settings that cannot be read mean off. A typo must not stop the resting pass, or turn anything on. */
export function buildSettings(home: string): Settings {
  const read = settings.safeParse(config(home).data.builder ?? {});
  return read.success ? read.data : { ...settings.parse({}), invalid: true };
}

/** What it works on: a fault, or a step of growth with its whole text and the file it came from. */
export const job = finding.extend({ kind: z.enum([...kinds, 'growth']), from: z.string().array(), step: z.string().max(8000).optional(), file: z.string().optional() });
export type Job = z.infer<typeof job>;
const attempt = z.object({
  at: z.number(), tries: z.int().default(1),
  outcome: z.enum(['building', 'opened', 'draft', 'not-code', 'gave-up', 'stopped', 'merged', 'closed']),
  subject: z.string(), why: z.string().default(''), pr: z.int().optional(), head: z.string().optional(),
  approved: z.boolean().default(false),
  /** The reader named something that is as bad without the change. Somebody else weighs that before it merges. */
  noted: z.boolean().optional(),
  files: z.string().array().default([]), waiting: z.string().optional(),
  /** When its branch last held all of main, and whether GitHub was asked to bring it up to date. */
  based: z.number().default(0), refreshing: z.boolean().optional(), patch: z.string().optional(), asked: z.number().optional(),
  /** Its checks failed on GitHub: the commit, and the checks (and their jobs) that were asked for again, the commit to repair, and how often it was. */
  reran: z.object({ head: z.string(), names: z.string().array(), jobs: z.string().array(), refused: z.int().default(0) }).optional(), broken: z.object({ head: z.string(), /** What a reader held against it. */ read: z.string().optional() }).optional(), heard: z.string().array().optional(), reads: z.int().optional(), repairs: z.int().optional(),
  /** How often the repair of a draft of its own ended before its writer had begun, as without a network. The first two are no tries. */
  stalled: z.int().optional(),
  /** A repair is pushed and its new title not yet on GitHub; the text waits in a file. `after` is the commit before
   * it, which GitHub may still show; `draft` whether it was a draft of the builder's own making, which the repair settles. */
  unsaid: z.object({ title: z.string(), after: z.string(), draft: z.boolean().default(false),
    /** Repaired after an outside read: a person who wrote on it asked for just this, so its words are still the builder's. */ read: z.boolean().optional() }).optional(),
  /** Hashes of the titles and texts the builder gave it. Any other is a person's, and stays. */
  words: z.string().array().optional(),
  /** What it was built from. */
  fault: finding.extend({ from: z.string().array() }).optional(),
  /** Instead of a fault: the step of growth it was built from. A build from before there were any drops this and reads the
   * rest; it does not merge it either, as `foreign` is set too. */
  step: job.optional(),
  /** The commit that ran on a live member and held, every step of it. */
  lived: z.string().optional(),
  /** Only another member saw the fault, or it is a step of growth: a person merges it. */
  foreign: z.boolean().optional(),
  /** What its own reader or breaker still held against this commit when it was offered as a draft: to be put right at a later pass. */
  objected: z.object({ head: z.string(), problems: z.string().array() }).optional(),
  /** Repaired after it was offered, for a fault in it and not for a conflict with main. In words for the score. */
  mended: z.string().optional(),
  /** When GitHub merged it, which can be long before it is noticed here. */
  mergedAt: z.number().optional(),
});
export type Attempt = z.infer<typeof attempt>;
/** What became of each pull request: did it go in as the builder first offered it? `unclear` counts neither way. */
const scored = z.object({ id: z.string(), pr: z.int(), at: z.number(), asMade: z.enum(['yes', 'no', 'unclear']), why: z.string().default('') });
/** What the last turn on an app of the owner's came to. What waits to be taken is not here: the app's own repository says that. */
const appMemory = z.object({
  at: z.number(), model: z.string(),
  /** The version it began from, or the one it made. */
  start: z.string(),
  outcome: z.enum(['check', 'kept', 'refused', 'nothing', 'stopped']), why: z.string().default(''),
  /** In a row, for the same model and version. */
  refusals: z.int().default(0),
  /** The faults of the app that were there, and those that what waits puts right. */
  faults: z.string().array().default([]), answered: z.string().array().default([]),
  patch: z.string().optional(),
  take: z.object({ from: z.string(), to: z.string(), branch: z.string(), at: z.number(), installed: z.boolean() }).optional(),
});
export type AppMemory = z.infer<typeof appMemory>;
const state = z.object({
  score: scored.array().default([]),
  runs: z.number().array().default([]), followed: z.number().default(0), started: z.number().default(0),
  /** Why it could do nothing the last times it started by itself, and since when. */
  stuck: z.object({ why: z.string(), since: z.number(), times: z.int() }).optional(),
  /** The last finished CI run of main that was looked at, so that one run counts once. */
  mainRun: z.string().optional(),
  /** When it last looked. */
  mainLooked: z.number().optional(),
  attempts: z.record(z.string(), attempt).default({}),
  apps: z.record(z.string(), appMemory).default({}),
});
export type State = z.infer<typeof state>;
/** From the second time on: once can be a moment without the network. */
export const isStuck = (s: State): s is State & { stuck: NonNullable<State['stuck']> } => (s.stuck?.times ?? 0) > 1;
export const folder = (home: string) => join(home, 'build');
/** A state file that cannot be read is an error, not a fresh start: it holds the limits and what is already open. */
export function buildState(home: string): State {
  const file = join(folder(home), 'state.json');
  if (!existsSync(file)) return state.parse({});
  try { return state.parse(JSON.parse(readFileSync(file, 'utf8'))); }
  catch { throw new Error(`The builder's memory cannot be read: ${file}`); }
}
export function storeState(home: string, next: State) {
  mkdirSync(folder(home), { recursive: true, mode: 0o700 });
  save(join(folder(home), 'state.json'), JSON.stringify(next, null, 2));
}

const day = 86_400_000;
/** In the score: closed, and main did not have its change. */
export const closedUnmerged = 'closed without merging';
/**
 * Note what became of a pull request. Told from what happened to it and not from what was said about it: an objection that
 * mattered shows in a repair, in somebody else's commit or in a close.
 * @param added who put commits on top: nobody, GitHub taking main in (which can hide a person's words in a conflict), or somebody.
 * Or it went in as part of a bundle, not on its own: that says nothing either way
 * @param pr its own number, where the attempt has the bundle's
 */
export function keepScore(s: State, id: string, added: 'nobody' | 'main' | 'somebody' | 'bundle', at = Date.now(), pr = s.attempts[id]?.pr) {
  const a = s.attempts[id];
  if (!a || !pr) return;
  const why = added === 'bundle' ? '' : a.outcome === 'closed' ? closedUnmerged : !a.approved ? 'its own reader still objected' : a.mended ? a.mended :
    a.broken?.read ? 'a reader held something against it' : a.broken ? 'its checks failed, or it conflicted with main, and it was not repaired' : added === 'somebody' ? 'somebody else changed it' : '';
  const asMade = why ? 'no' as const : added === 'main' || added === 'bundle' ? 'unclear' as const : 'yes' as const;
  s.score = [...s.score.filter(x => x.pr !== pr), { id, pr, at, asMade, why }].slice(-100);
}
/** The fault was seen again when members had had a day to take the fix: it was none. */
export function cameBack(s: State, f: Pick<Finding, 'id' | 'last'>) {
  const last = s.score.filter(x => x.id === f.id).sort((a, b) => a.at - b.at).at(-1);
  if (last && last.asMade !== 'no' && f.last > last.at + day) Object.assign(last, { asMade: 'no', why: 'the fault came back' });
}
/** How many of the latest went in as they were made, without one between them that did not. */
export function record(s: State) {
  const clear = s.score.filter(x => x.asMade !== 'unclear').sort((a, b) => b.at - a.at);
  const broke = clear.findIndex(x => x.asMade === 'no');
  return { row: broke < 0 ? clear.length : broke, good: clear.filter(x => x.asMade === 'yes').length, all: clear.length, broke: clear[broke] };
}
const live = (a: Attempt) => a.outcome === 'opened' || a.outcome === 'draft';
/** Whether an attempt is a step of growth. By its id too: a build from before there were steps drops the field. */
export const isStep = (id: string, a: Attempt) => !!a.step || id === findingId('growth', a.subject);
export const openPulls = (s: State) => Object.entries(s.attempts).filter(([, a]) => live(a));

/** What pull requests from here fixed lately, to tell the members that wrote those faults down. With the time of the
 * merge: a fault seen after that is not fixed. */
export const fixedHere = (s: State) => Object.entries(s.attempts).filter(([, a]) => a.outcome === 'merged' && a.pr && a.mergedAt && Date.now() - a.at < 30 * day)
  .map(([id, a]) => ({ id, pr: a.pr!, at: a.mergedAt! })).slice(-50);

/** What a test file that failed in the CI run of main on GitHub is called. */
export const failsOnMain = (file: string) => `${file} fails on main on GitHub`;
export const isFailOnMain = (f: { kind: string; subject: string }) => f.kind === 'test' && f.subject.endsWith(failsOnMain(''));

/** What to build next: the fault seen most often, then the oldest. One already tried waits until it is seen again. */
export function next<T extends Pick<Job, 'id' | 'kind' | 'subject' | 'count' | 'first' | 'last'>>(list: T[], s: State): T | undefined {
  return list.filter(f => {
    // Once is chance. Not on main: while it is red nothing is merged, so there may be no second run to see it in.
    if (f.kind === 'test' && f.count < 2 && !isFailOnMain(f)) return false;
    const a = s.attempts[f.id];
    if (!a) return true;
    // It went down between pushing and noting the pull request: look for that one, however many tries it took.
    if (a.outcome === 'building' && a.head) return Date.now() - a.at > day / 4;
    if (live(a) || a.outcome === 'closed' || a.tries >= 3) return false; // Closed unmerged is a person's no.
    // The machine went down mid-build, or the network, GitHub or npm failed before the writer started.
    if (a.outcome === 'building' || a.outcome === 'stopped') return Date.now() - a.at > day / 4;
    return f.last > a.at + day; // After a merge this member needs time to take the build.
  }).sort((a, b) => b.count - a.count || a.first - b.first)[0];
}

/** Whether the day's unasked runs are used up: fixes, repairs, growth and apps count together. */
export const spent = (set: Settings, s: State, now = Date.now()) => s.runs.filter(at => now - at < day).length >= set.perDay;

/** How many faults it works on before a step of growth has its turn, also while more faults are open. */
export const mendsPerStep = 3;
/** Whether growth has its turn. Something is always broken somewhere: with every fault first, no step was ever built. What never began does not count. */
export function growthsTurn(s: State) {
  const tried = Object.entries(s.attempts).filter(([, a]) => a.outcome !== 'stopped');
  const last = Math.max(0, ...tried.filter(([id, a]) => isStep(id, a)).map(([, a]) => a.at));
  return tried.filter(([id, a]) => !isStep(id, a) && a.at > last).length >= mendsPerStep;
}

/** Whether an unasked run may start now. A step of growth waits for somebody to merge it, and must not hold up the mending: it is not counted. */
export function mayStart(set: Settings, s: State, now = Date.now(), repair = false): string | undefined {
  if (set.mode === 'off') return 'the builder is off';
  if (spent(set, s, now)) return `${set.perDay} builds in the last day`;
  if (!repair && openPulls(s).filter(([id, a]) => !isStep(id, a)).length >= set.maxOpen) return `${set.maxOpen} pull requests of its own still open`;
}

// What it may merge by itself. A list of what is allowed, so a file nobody thought of waits for a person: the merge rule
// asks for a real run on a member, or for the owner's own word, and a builder can show neither.
// Saved data (memory, storage) is not here: putting a build back does not undo what it did to files. Neither is what
// writes the findings (doctor): a change there could make a fault disappear by not looking. Nor any command that reads a
// token, sends one, deletes something or starts a program (models, sessions, table, media, the terminal's bar and slash commands).
const mergeable = [
  /^CHANGELOG\.md$/, /^docs\/(IMESSAGE|absorb|carriers|findings|hatch|homeostasis|lan|needs|organs|pack|side-by-side|update)\.md$/,
  /^typescript\/src\/logging\/[\w./-]+\.ts$/, /^typescript\/src\/tui\/(?!gateway-client|interactive|slash-commands|bar|index)[\w-]+(\.test)?\.ts$/,
];
/**
 * Where a live run says enough. The updater, the gateway's start, the database module and the stall watch are NOT here although a
 * run goes through them: it sees that they work, not that they still refuse. An outside reader took out the gateway's sign-in, the
 * watch behind the automatic way back, and the respect for open cards, and neither the tests nor the run noticed. They can come
 * here once the run itself tries what must be refused.
 */
const tried = [/^changes\/[\w-]+\.md$/, /^typescript\/src\/lan\/(activity|inventory-cache)\.ts$/];
export const needsPerson = (files: string[], set: Pick<Settings, 'mergePaths'> = { mergePaths: [] }, proven = false) => files.filter(f =>
  f.split('/').includes('..') || !(mergeable.some(p => p.test(f)) || proven && tried.some(p => p.test(f)) || set.mergePaths.some(p => p.endsWith('/') ? f.startsWith(p) : f === p)));

export const pull = z.object({
  number: z.int(), title: z.string().default(''), body: z.string().default(''), state: z.string(), isDraft: z.boolean(), headRefOid: z.string(), mergeStateStatus: z.string(),
  files: z.object({ path: z.string() }).array(),
  reviews: z.object({ state: z.string() }).array(),
  comments: z.object({ id: z.string().default(''), body: z.string().default(''), author: z.object({ login: z.string().default('') }).nullish() }).array(), mergedAt: z.string().nullish(),
  statusCheckRollup: z.object({ name: z.string().nullish(), context: z.string().nullish(), status: z.string().nullish(),
    conclusion: z.string().nullish(), state: z.string().nullish(), detailsUrl: z.string().nullish() }).array(),
});
/** A person made it a draft, to hold it. */
const heldAsDraft = (a: Attempt, p: z.infer<typeof pull>) => p.isDraft && a.outcome !== 'draft' && !a.unsaid?.draft;
/** Checks that ran to the end and failed. None while one still runs, or once somebody wrote on it, reviewed it (an approval is
 * for the commit it was given to) or changed it: then it is theirs. */
/** Still the builder's own: at the commit it made, and nobody wrote on it or holds it. */
const untouched = (a: Attempt, p: z.infer<typeof pull>) => p.headRefOid === a.head && !p.comments.length && !p.reviews.length &&
  !heldAsDraft(a, p);
/** It conflicts with main. GitHub runs no checks then, so nothing ever fails and it would wait for good, in the way of the next. */
export const conflicts = (a: Attempt, p: z.infer<typeof pull>) => p.state === 'OPEN' && p.mergeStateStatus === 'DIRTY' && untouched(a, p);
export function failedChecks(a: Attempt, p: z.infer<typeof pull>) {
  if (!untouched(a, p)) return [];
  if (p.statusCheckRollup.some(c => !(c.conclusion || (c.state && c.state !== 'PENDING' && c.state !== 'EXPECTED')))) return [];
  return p.statusCheckRollup.flatMap(c => {
    const at = /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(c.detailsUrl ?? '');
    return c.conclusion && /^(FAILURE|TIMED_OUT)$/.test(c.conclusion) && at ? [{ name: c.name ?? 'a check', run: at[1], job: at[2] }] : [];
  });
}
export const maxRepairs = 2;
/** How often an objection on GitHub may start a repair of one pull request, so that a reader and a writer who differ do not go on for ever. */
export const maxReads = 3;
/**
 * What readers hold against its own pull request, when it may act on that. Anybody can write there, so only in one form: from an
 * account the owner named, beginning with "Not yet" or "Fix first", and naming the very commit that lies there now. And only when
 * that is the last word: after "I was wrong", "I take this over", a review, or when a person holds it as a draft, it is theirs.
 */
export function objection(set: Settings, a: Attempt, p: z.infer<typeof pull>) {
  if (p.state !== 'OPEN' || !a.head || p.headRefOid !== a.head || p.reviews.length || heldAsDraft(a, p)) return undefined;
  const readers = set.readers.map(name => name.toLowerCase());
  const holds = ({ id, body, author }: (typeof p.comments)[number]) => !!id && readers.includes((author?.login ?? '').toLowerCase()) &&
    /^[\s*_#>]*(?:not yet|fix first)\b/i.test(body) && new RegExp(`\\b${a.head!.slice(0, 7)}`).test(body);
  const last = p.comments.at(-1), against = p.comments.filter(holds);
  return last && holds(last) ? { ids: against.map(({ id }) => id), words: against.map(({ body }) => body).join('\n\n---\n\n') } : undefined;
}
/** How often GitHub may refuse to run a check again before a person is told. */
export const maxRefusals = 3;
/** The pull request to repair next, if any. */
export const toRepair = (s: State) => {
  const once = (a: Attempt) => (a.repairs ?? 0) < maxRepairs, all = openPulls(s);
  // One that was thought good and lacks only a check is nearer to its end than a draft.
  const first = (open: typeof all) => open.find(([, a]) => a.broken && a.broken.head === a.head && (a.broken.read ? (a.reads ?? 0) < maxReads : once(a)))
    ?? open.find(([, a]) => once(a) && ownObjections(a));
  // What mends comes before what grows.
  return first(all.filter(([id, a]) => !isStep(id, a))) ?? first(all.filter(([id, a]) => isStep(id, a)));
};
/** What the builder itself held against a draft of its own, while that is still the commit it made. */
export const ownObjections = (a: Attempt) => a.outcome === 'draft' && !a.approved && a.head && a.objected?.head === a.head && a.objected.problems.length ? a.objected.problems : undefined;

/** Why this pull request may not merge by itself; undefined when every line of the merge rule it can show holds. */
export function holdsMerge(set: Settings, a: Attempt, p: z.infer<typeof pull>): string | undefined {
  if (set.mode !== 'merge') return 'merging is left to a person';
  if (a.step) return 'it adds something new, so somebody else judges and merges it';
  if (a.foreign) return 'another member asked for it, so a person merges it';
  if (p.isDraft || !a.approved) return 'the second reader still has objections';
  if (p.headRefOid !== a.head) return 'it changed after the second reader read it';
  if (a.noted) return 'points were left in the text, so somebody else merges it';
  if (p.comments.length || p.reviews.some(r => r.state !== 'APPROVED')) return 'someone wrote on it, so a person decides';
  if (!p.files.length || p.files.length >= 100 || !a.files.length) return 'its file list cannot be checked';
  // GitHub shows only the new name of a renamed file; the list made while building has both.
  // Bound to the commit: with main taken in it is another one, which no member has run.
  const proven = set.mergeProven && !!a.lived && a.lived === p.headRefOid;
  const person = needsPerson([...a.files, ...p.files.map(f => f.path)], set, proven);
  if (person.length) return `a person merges changes to ${person[0]}`;
  const name = (c: (typeof p.statusCheckRollup)[number]) => c.name ?? c.context ?? 'a check';
  const result = (c: (typeof p.statusCheckRollup)[number]) => c.conclusion || c.state || '';
  const failed = p.statusCheckRollup.find(c => /^(FAILURE|ERROR|CANCELLED|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE|STALE)$/.test(result(c)));
  if (failed) return `${name(failed)} did not pass`;
  const pending = p.statusCheckRollup.find(c => !/^(SUCCESS|SKIPPED|NEUTRAL)$/.test(result(c)));
  if (pending) return `${name(pending)} has not finished`;
  if (!p.statusCheckRollup.some(c => result(c) === 'SUCCESS')) return 'no check has run';
  const missing = set.mergeChecks.find(want => !p.statusCheckRollup.some(c => name(c) === want && result(c) === 'SUCCESS'));
  if (missing) return `${missing} has not run on it`;
  if (p.mergeStateStatus !== 'CLEAN') return `GitHub says it cannot merge yet (${p.mergeStateStatus.toLowerCase()})`;
}

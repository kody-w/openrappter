import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { shellWords } from './git-safety.js';
import { holdsProtected, inGitFolder, isProtectedFile } from './protected-files.js';

/** An address, as in `https://…` or `git@host:…`, is no place on Windows, where no name has a colon or a question mark. Elsewhere it can be the name of a folder. */
export const asPlace = (word: string, windows = process.platform === 'win32') => windows && /^(?:[\w+.-]{2,}:\/\/|[^/\\:]{2,}:)/.test(word) ? word.replace(/[:?]/g, '_') : word;

// git-safety.ts asks what a git command may start. This asks where it writes and what the repository there starts: a pull
// into the OpenRappter home writes an answer to an approval card as surely as the file tool would.
const reads = new Set(['blame', 'cat-file', 'check-ignore', 'config', 'describe', 'diff', 'for-each-ref', 'fsck', 'grep', 'help', 'log', 'ls-files',
  'ls-remote', 'ls-tree', 'merge-base', 'rev-list', 'rev-parse', 'shortlog', 'show', 'show-ref', 'status', 'version']);

/** The folder git is told to work in, its subcommand and the rest. */
function parts(words: string[], cwd: string) {
  let dir = cwd;
  let unclear = false;
  while (words[0]?.startsWith('-')) {
    if (words.shift() !== '-C') continue;
    const to = words.shift() ?? '';
    unclear ||= filled(to);
    dir = path.resolve(dir, tilde(to));
  }
  return { dir, unclear, sub: words[0], rest: words.slice(1) };
}

/** Whether it only tells something. "config" sets as well, and "fsck" can write what it found. */
export function gitOnlyTells(command: string): boolean {
  const { sub } = parts(shellWords(command)?.slice(1) ?? [], '');
  return reads.has(sub) && sub !== 'config' && sub !== 'fsck';
}

/** Settings that win over the repository's own, for every git command an assistant's shell runs. */
export function gitEnv(command = '', env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const at = Number(env.GIT_CONFIG_COUNT) || 0;
  // A folder that only looks like a repository can carry any settings; and "status" starts whatever fsmonitor names.
  const wins = [['safe.bareRepository', 'explicit'], ['core.fsmonitor', 'false'], ['diff.submodule', 'short'],
    // Into a repository inside this one git goes only when told to: what it would read there is hard to know before.
    ['submodule.recurse', 'false'], ['fetch.recurseSubmodules', 'false'], ['push.recurseSubmodules', 'no']];
  // Even "status" may start a hook. A command that only reads has no use for one.
  if (reads.has(parts(shellWords(command)?.slice(1) ?? [], '').sub)) wins.push(['core.hooksPath', os.devNull]);
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: String(at + wins.length),
    ...Object.fromEntries(wins.flatMap(([key, value], i) => [[`GIT_CONFIG_KEY_${at + i}`, key], [`GIT_CONFIG_VALUE_${at + i}`, value]])) };
}

const tilde = (p: string) => p.replace(/^~(?=[/\\]|$)/, os.homedir());
const filled = (p: string) => /[*?[]|^~[^/\\]/.test(p); // The shell would fill it in, and only then is it known.
function top(dir: string): string {
  for (let at = dir; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, '.git'))) return at;
    if (at === path.dirname(at)) return dir;
  }
}
const local = (url: string, dir: string) => /^(file:|[./~\\]|[a-z]:[\\/])/i.test(url) || !/^[\w+.-]+:\/\/|^[^/\\]+:/.test(url) && existsSync(path.resolve(dir, url));

// A clone brings no settings along, an unpacked folder does: even "status" and "diff" start programs named there. git keeps getting new ways to name
// one, so this knows what is harmless, and everything else asks.
const HARMLESS = new RegExp(`^(?:${[
  'core\\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|whitespace|longpaths|abbrev|compression|untrackedcache|splitindex|preloadindex|commitgraph|multipackindex|sparsecheckout|sparsecheckoutcone|excludesfile|attributesfile|fsmonitor|bigfilethreshold|protecthfs|protectntfs|trustctime|checkstat|sharedrepository|commentchar|pager|hidedotfiles|fscache)',
  'extensions\\.(?:worktreeconfig|objectformat|refstorage|relativeworktrees|noop|preciousobjects|partialclone)',
  'remote\\.(?:.*\\.)?(?:url|pushurl|fetch|push|mirror|prune|prunetags|tagopt|skipdefaultupdate|skipfetchall|promisor|partialclonefilter|followremotehead|gh-resolved|pushdefault)',
  'url\\..*\\.(?:insteadof|pushinsteadof)', 'branch\\..*', 'submodule\\.(?:active|recurse|fetchjobs|.*\\.(?:url|active|ignore|branch|fetchrecursesubmodules))',
  'user\\..*', 'author\\..*', 'committer\\..*', 'credential\\.(?:.*\\.)?(?:username|usehttppath)', 'http\\.(?:.*\\.)?(?:postbuffer|proxy|sslverify|sslcainfo|extraheader|version|lowspeedlimit|lowspeedtime|useragent|maxrequests|followredirects)', 'lfs\\.(?:repositoryformatversion|locksverify|.*\\.(?:access|locksverify))',
  'filter\\..*\\.required', 'diff\\.(?:algorithm|renames|renamelimit|context|interhunkcontext|mnemonicprefix|noprefix|colormoved|colormovedws|tool|ignoresubmodules|wserrorhighlight|suppressblankempty|.*\\.(?:binary|xfuncname|funcname|wordregex|cachetextconv))',
  'merge\\.(?:conflictstyle|ff|log|renames|renamelimit|stat|autostash|tool|.*\\.name)', 'commit\\.(?:gpgsign|cleanup|status|template|verbose)', 'tag\\.(?:gpgsign|sort|forcesignannotated)', 'gpg\\.format',
  'log\\.(?!diffmerges$).*', 'status\\..*', 'color\\..*', 'column\\..*', 'advice\\..*', 'push\\..*', 'pull\\..*', 'fetch\\..*', 'rebase\\.(?:autosquash|autostash|stat|updaterefs)', 'rerere\\..*', 'init\\.defaultbranch',
  'pack\\..*', 'index\\..*', 'feature\\..*', 'gc\\.(?:auto|autodetach|autopacklimit|pruneexpire|worktreepruneexpire|reflogexpire|reflogexpireunreachable)', 'maintenance\\.(?:auto|strategy)', 'receive\\.denycurrentbranch', 'blame\\..*', 'gitflow\\..*', 'github\\..*', 'gui\\..*', 'i18n\\..*', 'lfs\\.url', 'checkout\\..*', 'stash\\..*', '(?:transfer|fetch|receive)\\.fsckobjects', 'notes\\..*', 'mergetool\\.(?:.*\\.)?(?:keepbackup|prompt)',
  'include\\.path', 'includeif\\..*\\.path', 'pager\\..*', 'alias\\..*',
].join('|')})$`, 's');
// An alias is an unknown subcommand, which asks by itself, and a pager starts only at a screen. These go online with what is theirs, and count only then.
const FAR = /^(?:core\.(?:sshcommand|askpass|gitproxy)|credential\.(?:.*\.)?helper|remote\..*\.(?:uploadpack|receivepack|vcs)|ssh\.variant)$/s;
const WRITING = /^(?:core\.hookspath|core\.editor|sequence\.editor)$/s;
const PROGRAMS_OF_THEIRS = /^(?:git-lfs (?:clean|smudge(?: --skip)?) (?:-- )?%f|git-lfs filter-process(?: --skip)?|"?git-crypt"? (?:clean|smudge|diff))$/;
const harmless = (key: string, value: string) => /^[\w-]+::/.test(value) || key.includes('::') ? false : HARMLESS.test(key) || /^(?:filter|diff)\./.test(key) && (!value || PROGRAMS_OF_THEIRS.test(value))
  || key.startsWith('merge.') && value === 'true' || /^submodule\..*\.update$/s.test(key) && !value.startsWith('!');
const ask = async (...args: string[]) => (await promisify(execFile)('git', args, { env: { ...gitEnv('git status'), LC_ALL: 'C' }, timeout: 15_000, maxBuffer: 2 ** 27, windowsHide: true })).stdout;
// These stay on this computer, as long as nothing is missing in the repository. What is not named here counts as going online.
const stays = new Set([...[...reads].filter(sub => sub !== 'ls-remote'), 'add', 'am', 'apply', 'branch', 'checkout', 'cherry-pick', 'clean', 'commit', 'gc', 'merge', 'mv', 'rebase', 'reflog', 'reset', 'restore', 'revert', 'rm', 'stash', 'switch', 'tag', 'worktree']);
// These can bring a repository into view that today's index does not name: another branch does.
const turns = new Set(['am', 'checkout', 'cherry-pick', 'merge', 'pull', 'rebase', 'reset', 'restore', 'revert', 'stash', 'switch']);
const unread = (error: unknown) => (error as { code?: unknown }).code === 129 ? 'this git is too old to say which settings a repository brings along (2.26 can)' : 'this repository\'s settings cannot be read';
type Settings = [key: string, value: string][];

/** What the repository itself sets. `at`: how git is told which one. */
async function settings(...at: string[]): Promise<Settings> {
  const rows = (await ask(...at, 'config', '--show-scope', '--null', '--list')).split('\0'), own: Settings = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const cut = rows[i + 1].indexOf('\n');
    if (['local', 'worktree'].includes(rows[i])) own.push(cut < 0 ? [rows[i + 1], ''] : [rows[i + 1].slice(0, cut), rows[i + 1].slice(cut + 1)]);
  }
  return own;
}
/** The one that can start something. `fine`: a setting that is right just for this repository. */
function starts(own: Settings, sub: string, fine: (key: string, value: string) => boolean): string | undefined {
  // A repository that lacks objects fetches them whenever one is looked at.
  const far = !stays.has(sub) || own.some(([key]) => /\.(?:promisor|partialclone|partialclonefilter)$/.test(key));
  const bad = own.find(([key, value]) => !(harmless(key, value) || FAR.test(key) && (!far || !value) || WRITING.test(key) && reads.has(sub)
    || key === 'diff.submodule' && /^(?:short|log)$/.test(value) || fine(key, value))
    // A worktree is made and cleared by a second git, which stands somewhere else and can see more.
    || sub === 'worktree' && key.startsWith('includeif.'));
  return bad && `this repository's own settings can start a program (${bad.join(': ').replace(/\s+/g, ' ').slice(0, 160)})`;
}
/** Every folder below that holds a `name`, or is a folder with a file of that name. A link is not followed, as git does not. */
async function holding(root: string, name: string): Promise<string[]> {
  const found: string[] = [], open = [root];
  while (open.length) await Promise.all(open.splice(0, 64).map(async at => {
    for (const entry of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      // A disk that does not tell .GIT from .git opens both.
      if (entry.name.toLowerCase() === name && (name === '.git' || !entry.isDirectory())) found.push(at); else if (entry.isDirectory()) open.push(path.join(at, entry.name));
    }
  }));
  return found;
}

/** Why the settings a repository brings along can make git start another program, or undefined. What the owner set for all repositories is theirs. */
export async function bringsPrograms(dir: string, sub = 'commit'): Promise<string | undefined> {
  if (!existsSync(dir)) return;
  let root: string;
  try { root = (await ask('-C', dir, 'rev-parse', '--show-toplevel')).replace(/\n$/, ''); }
  // No repository, or one without files of its own. git says both with 128.
  catch (error) { return existsSync(path.join(top(dir), '.git')) ? unread(error) : undefined; }
  const one = async (at: string) => {
    const [inside, common] = (await ask('-C', at, 'rev-parse', '--absolute-git-dir', '--git-common-dir')).split('\n');
    // That of a submodule lies with the outer one and names its folder. Any other says that git works somewhere else than here.
    return starts(await settings('-C', at), sub, (key, value) => key === 'core.worktree' && path.resolve(inside, value) === path.resolve(at)
      || key === 'core.hookspath' && path.resolve(at, tilde(value)) === path.resolve(at, common, 'hooks'));
  };
  try {
    const why = await one(top(dir)); if (why) return why;
    if (sub === 'worktree') for (const line of (await ask('-C', root, 'worktree', 'list', '--porcelain')).split('\n')) {
      const at = line.startsWith('worktree ') ? line.slice(9) : ''; if (at && existsSync(path.join(at, '.git'))) { const said = await one(at); if (said) return said; }
    }
    // A repository inside this one has settings of its own, and git looks into it on the way. Those of a submodule may lie there without its folder.
    const kept = path.resolve(root, (await ask('-C', root, 'rev-parse', '--git-common-dir')).replace(/\n$/, ''), 'modules');
    for (const at of await holding(kept, 'config')) { const said = starts(await settings(`--git-dir=${at}`), sub, key => key === 'core.worktree'); if (said) return `${path.relative(kept, at)}: ${said}`; }
    const named = async () => (await ask('-C', root, 'ls-files', '-s', '-z')).split('\0').filter(line => line.startsWith('160000 ')).map(line => path.join(root, line.slice(line.indexOf('\t') + 1)));
    const nested = (turns.has(sub) ? await holding(root, '.git') : await named()).filter(at => at !== root && existsSync(path.join(at, '.git')));
    while (nested.length) {
      const said = await Promise.all(nested.splice(0, 8).map(async at => { const it = turns.has(sub) ? await one(at) : await bringsPrograms(at, sub); return it && `${path.relative(root, at)}: ${it}`; }));
      const first = said.find(Boolean); if (first) return first;
    }
  } catch (error) { return unread(error); }
}

/** Why a push can end in a repository on this computer, whose hooks it would start. */
async function pushesHere(dir: string): Promise<string | undefined> {
  const own = await settings('-C', dir), root = top(dir), names = new Set(own.map(([key]) => /^remote\.(.*)\.(?:url|pushurl)$/s.exec(key)?.[1]));
  const away = (to: string) => /^(?:https?|ssh|git):\/\//i.test(to) || /^[^/\\:]{2,}:(?!:)/.test(to) && !existsSync(path.resolve(root, to));
  for (const [key, value] of own) {
    const to = /^remote\..*\.(?:url|pushurl)$/s.test(key) ? value : /^url\.(.*)\.(?:pushinsteadof|insteadof)$/s.exec(key)?.[1]
      ?? (/^(?:branch\..*\.(?:push)?remote|remote\.pushdefault)$/s.test(key) && value !== '.' && !names.has(value) ? value : undefined);
    if (to !== undefined && !away(to)) return 'git push starts the hooks of a repository on this machine';
  }
}

/** Why this git command must ask first because of the place it works in, or undefined. The command has passed gitRisk(). */
export async function gitPlace(command: string, cwd = process.cwd()): Promise<string | undefined> {
  const words = shellWords(command)?.slice(1);
  if (!words) return 'this git command does not close its quotes';
  const { dir, unclear, sub, rest } = parts(words, cwd);
  if (unclear) return 'the shell would fill in where this git command works';
  if (!sub) return;
  if (!['clone', 'init', 'config', 'version'].includes(sub)) { const why = await bringsPrograms(dir, sub); if (why) return why; }
  if (reads.has(sub)) return;
  const own = 'OpenRappter\'s own files (approvals, settings, sign-ins, code)';
  const root = top(dir);
  if (!['clone', 'init'].includes(sub) && (await isProtectedFile(root) || await holdsProtected(root))) return `git ${sub} would write where ${own} are`;

  if (['clone', 'init', 'worktree'].includes(sub)) {
    // These write to a place they are given. Which word that is depends on the options, so each may be it.
    const given = rest.filter(w => !w.startsWith('-'));
    // Without one, it is the folder it works in. An option may have taken the word that looks like it.
    const here = sub !== 'worktree' && (given.length < rest.length || given.length < (sub === 'clone' ? 2 : 1));
    for (const word of [...given, ...(here ? ['.'] : [])]) {
      if (filled(word)) return `the shell would fill in where git ${sub} writes`;
      const at = path.resolve(dir, tilde(asPlace(word)));
      if (inGitFolder(at)) return `git ${sub} would write inside a repository's own .git folder`;
      if (await isProtectedFile(at) || sub === 'init' && await holdsProtected(at)) return `git ${sub} would write where ${own} are`;
    }
  }
  if (sub === 'apply' && rest.some(w => w.length > 4 && '--unsafe-paths'.startsWith(w))) return 'git apply could write outside its repository';
  if (sub === 'add' && rest.some(w => w.startsWith('--ch'))) return 'git add would make a file a program';

  // What the repository itself starts: its hooks, when they lie among its files, and those of a repository on this disk.
  let settings = '';
  try {
    settings = (await promisify(execFile)('git', ['-C', dir, 'config', '--null', '--get-regexp', '^(core\\.hookspath|remote\\..*\\.(url|pushurl)|url\\..*)$'],
      { env: gitEnv(), timeout: 10_000, windowsHide: true })).stdout;
  } catch (error) { if ((error as { code?: unknown }).code !== 1) return existsSync(dir) ? 'this repository\'s settings cannot be read' : undefined; }
  const rows = settings.split('\0').filter(Boolean).map(row => [row.slice(0, row.indexOf('\n')), row.slice(row.indexOf('\n') + 1)]);
  for (const [key, value] of rows) {
    if (key === 'core.hookspath' && value) {
      const at = path.resolve(root, tilde(value));
      const inside = path.relative(root, at);
      if (!inside.startsWith('..') && !path.isAbsolute(inside) && !inGitFolder(at)) return `git ${sub} starts hooks kept among this repository's files`;
    } else if (sub === 'push' && (local(value, dir) || key.startsWith('url.') && local(key.slice(4), dir))) return 'git push starts the hooks of a repository on this machine';
  }
  if (sub === 'push') { const why = await pushesHere(dir).catch(unread); if (why) return why; }
  // An old way to name a remote, which is no setting.
  if (['fetch', 'pull', 'push', 'ls-remote'].includes(sub)) { const common = path.resolve(dir, (await ask('-C', dir, 'rev-parse', '--git-common-dir').catch(() => '.git')).trim()); for (const old of ['remotes', 'branches']) if ((await readdir(path.join(common, old)).catch(() => [])).length) return `this repository names a remote in .git/${old}`; }
  if (sub === 'push' && rest.some(w => !w.startsWith('-') && (filled(w) || local(tilde(w), dir)))) return 'git push starts the hooks of a repository on this machine';
}

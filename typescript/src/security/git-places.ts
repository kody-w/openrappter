import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  const wins = [['safe.bareRepository', 'explicit'], ['core.fsmonitor', 'false']];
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
  'core\\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|whitespace|longpaths|abbrev|compression|untrackedcache|splitindex|preloadindex|commitgraph|multipackindex|sparsecheckout|sparsecheckoutcone|excludesfile|attributesfile|hookspath|fsmonitor|protecthfs|protectntfs|trustctime|checkstat|sharedrepository|commentchar|pager|hidedotfiles|fscache)',
  'extensions\\.(?:worktreeconfig|objectformat|refstorage|relativeworktrees|noop|preciousobjects|partialclone)',
  'remote\\.(?:.*\\.)?(?:url|pushurl|fetch|push|mirror|prune|prunetags|tagopt|skipdefaultupdate|skipfetchall|promisor|partialclonefilter|followremotehead|gh-resolved|pushdefault)',
  'url\\..*\\.(?:insteadof|pushinsteadof)', 'branch\\..*', 'submodule\\.(?:active|recurse|fetchjobs|.*\\.(?:url|active|ignore|branch|fetchrecursesubmodules))',
  'user\\..*', 'author\\..*', 'committer\\..*', 'credential\\.(?:.*\\.)?(?:username|usehttppath)', 'http\\..*', 'lfs\\.(?:repositoryformatversion|.*\\.(?:access|locksverify))',
  'filter\\..*\\.required', 'diff\\.(?:algorithm|renames|renamelimit|context|interhunkcontext|mnemonicprefix|noprefix|colormoved|colormovedws|submodule|ignoresubmodules|wserrorhighlight|suppressblankempty|.*\\.(?:binary|xfuncname|funcname|wordregex|cachetextconv))',
  'merge\\.(?:conflictstyle|ff|log|renames|renamelimit|stat|autostash|tool|.*\\.name)', 'commit\\.(?:gpgsign|cleanup|status|template|verbose)', 'tag\\.(?:gpgsign|sort|forcesignannotated)', 'gpg\\.format',
  'log\\..*', 'status\\..*', 'color\\..*', 'column\\..*', 'advice\\..*', 'push\\..*', 'pull\\..*', 'fetch\\..*', 'rebase\\.(?:autosquash|autostash|stat|updaterefs)', 'rerere\\..*', 'init\\.defaultbranch',
  'pack\\..*', 'index\\..*', 'feature\\..*', 'gc\\.(?:auto|autodetach|autopacklimit|pruneexpire|worktreepruneexpire|reflogexpire|reflogexpireunreachable)', 'maintenance\\.(?:auto|strategy)', 'receive\\.denycurrentbranch',
  'include\\.path', 'includeif\\..*\\.path', 'pager\\..*', 'alias\\..*',
].join('|')})$`, 's');
// An alias is an unknown subcommand, which asks by itself, and a pager starts only at a screen. These go online with what is theirs, and count only then.
const FAR = /^(?:core\.(?:sshcommand|askpass|gitproxy)|credential\.(?:.*\.)?helper|remote\..*\.(?:uploadpack|receivepack|vcs)|ssh\.variant)$/s;
const WRITING = /^(?:core\.editor|sequence\.editor|merge\..*\.driver)$/s;
const PROGRAMS_OF_THEIRS = /^(?:git-lfs (?:clean|smudge(?: --skip)?) (?:-- )?%f|git-lfs filter-process(?: --skip)?|"?git-crypt"? (?:clean|smudge|diff))$/;
const harmless = (key: string, value: string) => /^[\w-]+::/.test(value) || key.includes('::') ? false : HARMLESS.test(key) || /^(?:filter|diff)\./.test(key) && (!value || PROGRAMS_OF_THEIRS.test(value))
  || key.startsWith('merge.') && value === 'true' || /^submodule\..*\.update$/s.test(key) && !value.startsWith('!');
const ask = async (dir: string, ...args: string[]) => (await promisify(execFile)('git', ['-C', dir, ...args], { env: { ...gitEnv('git status'), LC_ALL: 'C' }, timeout: 15_000, maxBuffer: 2 ** 27, windowsHide: true })).stdout;

/** Why the settings a repository brings along can make git start another program, or undefined. What the owner set for all repositories is theirs. */
export async function bringsPrograms(dir: string, sub = 'commit', depth = 0): Promise<string | undefined> {
  if (!existsSync(dir)) return;
  const unread = (error: unknown) => (error as { code?: unknown }).code === 129 ? 'this git is too old to say which settings a repository brings along (2.26 can)' : 'this repository\'s settings cannot be read';
  let inside: string, root: string, rows: string[];
  try { [inside, root] = (await ask(dir, 'rev-parse', '--absolute-git-dir', '--show-toplevel')).split('\n'); }
  // No repository, or one without files of its own. git says both with 128.
  catch (error) { if (existsSync(path.join(top(dir), '.git'))) return unread(error); return; }
  try { rows = (await ask(dir, 'config', '--show-scope', '--null', '--list')).split('\0'); } catch (error) { return unread(error); }
  const own: [string, string][] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const at = rows[i + 1].indexOf('\n');
    if (['local', 'worktree'].includes(rows[i])) own.push(at < 0 ? [rows[i + 1], ''] : [rows[i + 1].slice(0, at), rows[i + 1].slice(at + 1)]);
  }
  // A repository that lacks objects fetches them whenever one is looked at.
  const far = ['fetch', 'pull', 'push', 'ls-remote', 'remote', 'submodule'].includes(sub) || own.some(([key]) => /\.(?:promisor|partialclone)$/.test(key));
  for (const [key, value] of own) {
    if (harmless(key, value) || FAR.test(key) && (!far || !value) || WRITING.test(key) && reads.has(sub)) continue;
    // That of a submodule lies with the outer one and names its folder. Any other says that git works somewhere else than here.
    if (key === 'core.worktree' && path.resolve(inside, value) === path.resolve(top(dir))) continue;
    return `this repository's own settings can start a program (${`${key}: ${value}`.replace(/\s+/g, ' ').slice(0, 160)})`;
  }
  // A repository inside this one has settings of its own, and git looks into it on the way.
  let nested: string[];
  try { nested = (await ask(root, 'ls-files', '-s', '-z')).split('\0').filter(line => line.startsWith('160000 ')).map(line => path.join(root, line.slice(line.indexOf('\t') + 1))).filter(at => existsSync(path.join(at, '.git'))); } catch (error) { return unread(error); }
  if (nested.length && (depth > 4 || nested.length > 200)) return 'there are too many repositories inside this one to look through';
  for (const at of nested) { const why = await bringsPrograms(at, sub, depth + 1); if (why) return `${path.relative(root, at)}: ${why}`; }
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
  if (sub === 'push' && rest.some(w => !w.startsWith('-') && (filled(w) || local(tilde(w), dir)))) return 'git push starts the hooks of a repository on this machine';
}

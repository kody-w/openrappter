import { homedir } from 'node:os';

// git can start other programs: through settings given on the command line (-c alias.x=!cmd), settings it stores,
// some subcommands, and some options. Those ask first. Everyday use (status, diff, add, commit, push) does not.
const plain = new Set(['--no-pager', '-P', '--no-optional-locks', '--literal-pathspecs', '--version', '--help', '-h', '-v']);
// An unknown subcommand may be an alias, and an alias may be any program.
const known = new Set(['add', 'am', 'apply', 'archive', 'blame', 'branch', 'cat-file', 'check-ignore', 'checkout', 'cherry-pick',
  'clean', 'clone', 'commit', 'config', 'describe', 'diff', 'fetch', 'for-each-ref', 'fsck', 'gc', 'grep', 'help', 'init', 'log',
  'ls-files', 'ls-remote', 'ls-tree', 'merge', 'merge-base', 'mv', 'pull', 'push', 'rebase', 'reflog', 'remote', 'reset',
  'restore', 'rev-list', 'rev-parse', 'revert', 'rm', 'shortlog', 'show', 'show-ref', 'stash', 'status', 'switch', 'tag', 'version',
  'worktree']);
// Options that name a program or a file to write. git takes any shortening of a long option.
const long = ['--output', '--exec', '--exec-path', '--ext-diff', '--textconv', '--upload-pack', '--receive-pack', '--open-files-in-pager',
  '--config', '--config-env', '--template', '--strategy', '--gpg-sign', '--edit-description', '--interactive', '--submodule', '--recurse-submodules', '--separate-git-dir'];
const short: Record<string, RegExp> = {
  archive: /^-[a-zA-Z]*o/, clone: /^-[a-zA-Z]*[cu]/, commit: /^-[a-zA-Z]*S/, diff: /^-O/, grep: /^-[a-zA-Z]*O/, init: /^-/, pull: /^-[a-zA-Z]*s/,
  merge: /^-[a-zA-Z]*s/, rebase: /^-[a-zA-Z]*[xis]/,
};
const reads = /^(--get|--get-all|--get-regexp|--list|-l|get|list)$/;

/**
 * The words a shell makes of a command, or undefined when it does not close its quotes. A git command that need not ask
 * is run from these very words, without a shell: a shell would first turn a `*` into file names, and a file can be
 * called --upload-pack=anything. git understands `*` in a path itself.
 */
export function shellWords(command: string, windows = process.platform === 'win32'): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let quote = '';
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"' && !windows && /["\\$`]/.test(command[i + 1] ?? '')) word += command[++i];
      else word += c;
    } else if (c === '"' || (c === "'" && !windows)) { quote = c; word ??= ''; }
    else if (/\s/.test(c)) { if (word !== undefined) words.push(word); word = undefined; }
    else if (c === '~' && word === undefined && !windows && /^(?:[/\s]|$)/.test(command.slice(i + 1))) word = homedir();
    else word = (word ?? '') + ((c === '\\' && !windows) || (c === '^' && windows) ? command[++i] ?? '' : c);
  }
  if (quote) return;
  if (word !== undefined) words.push(word);
  return words;
}

/** Why this git command must ask first, or undefined when it starts nothing but git. */
export function gitRisk(command: string): string | undefined {
  if (/\$|\{[^}]*(,|\.\.)/.test(command)) return 'the shell would fill in part of this git command';
  const words = shellWords(command);
  if (!words) return 'this git command does not close its quotes';
  if (words.shift() !== 'git') return 'this sets something in git\'s surroundings, or names another git';
  while (words[0]?.startsWith('-')) {
    const option = words.shift()!;
    if (option === '-C') words.shift();
    else if (!plain.has(option)) return `git option ${option.split('=')[0]} can start another program`;
  }
  const [sub, ...rest] = words;
  if (!sub) return;
  if (!known.has(sub)) return `git ${sub} may start another program`;
  if (sub === 'config') return reads.test(rest.find(w => !/^--(global|local|system|worktree)$/.test(w)) ?? '') ? undefined : 'git config changes what git starts';
  if (rest.some(w => /^[\w-]+::/.test(w))) return 'this git address starts another program';
  for (const word of rest) {
    if (word === '--') break;
    const name = word.split('=')[0];
    if (name.startsWith('--') ? name.length > 3 && long.some(l => l.startsWith(name)) : short[sub]?.test(word)) {
      return `git ${sub} ${name} can start another program or write a file`;
    }
  }
}

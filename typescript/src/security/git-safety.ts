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
  '--config', '--config-env', '--template', '--strategy', '--gpg-sign', '--edit-description', '--interactive', '--separate-git-dir'];
const short: Record<string, RegExp> = {
  archive: /^-[a-zA-Z]*o/, clone: /^-[a-zA-Z]*[cu]/, commit: /^-[a-zA-Z]*S/, diff: /^-O/, grep: /^-[a-zA-Z]*O/, init: /^-/, pull: /^-[a-zA-Z]*s/,
  merge: /^-[a-zA-Z]*s/, rebase: /^-[a-zA-Z]*[xis]/,
};
const reads = /^(--get|--get-all|--get-regexp|--list|-l|get|list)$/;

/** Why this git command must ask first, or undefined when it starts nothing but git. */
export function gitRisk(command: string): string | undefined {
  // Quotes, backslashes and (on Windows) carets only hide a word from this check; the shell takes them off.
  if (/\$|\{[^}]*(,|\.\.)/.test(command)) return 'the shell would fill in part of this git command';
  const words = command.replace(/['"\\^]/g, '').split(/\s+/).filter(Boolean).slice(1);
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

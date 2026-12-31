import { lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

/**
 * What always goes to the person in auto mode (auto-mode.ts), whatever a model thinks of it. A command is read as `sh` reads it:
 * which programs start, with which words, and what is written to. Nothing is taken out of it before that. What cannot be read
 * for sure, or is not known here, is asked: one question too many does little harm.
 */

const READ = 'what it really runs cannot be read off it', GIT = 'it changes what git keeps, or what others get', OUT = 'it sends something out, or hands on what it fetches', GONE = 'it deletes for good', OTHERS = 'others would get to see it', THIS = 'it changes this computer or its programs', KEYS = 'it can show sign-ins or keys', AIS = 'it touches settings of this computer or its AIs', CODES = 'the code in it can do more than compute', FOLDERS = 'it deletes whole folders';

interface Part { words: string[]; /** What `>` writes to; `>>` adds to it. */ into: { file: string; adds: boolean }[]; /** What comes in is what the one before says. */ fed: boolean; /** What it is given in the command itself, with `<<`. */ given?: string; /** What stands before it. */ before: string }

/** The programs in a command and their words, or undefined where that cannot be read. */
export function parts(command: string): Part[] | undefined {
  const all: Part[] = [], waits: { mark: string; tabs: boolean; plain: boolean; part: Part }[] = [];
  let now: Part = { words: [], into: [], fed: false, before: '' }, word: string | undefined, quote = '', to: 'word' | 'into' | 'adds' | 'from' = 'word', i = 0;
  const endWord = () => { if (word === undefined) return; if (to === 'word') now.words.push(word); else if (to !== 'from') now.into.push({ file: word, adds: to === 'adds' }); to = 'word'; word = undefined; };
  const end = (sign: string) => { endWord(); if (now.words.length || now.into.length || now.given !== undefined || waits.some(one => one.part === now)) all.push(now); else sign = now.before + sign; now = { words: [], into: [], fed: sign === '|', before: sign }; };
  for (; i < command.length; i++) {
    const c = command[i], next = command[i + 1] ?? '';
    if (quote) {
      if (c === '\n' && waits.length) return undefined;
      if (c === quote) quote = '';
      else if (quote === '"' && c === '$' && next === '(') {
        // The usual way to give a long message. Only with plain signs in it: an old sh gets lost in quotes there.
        const text = /^\$\(cat <<'(\w+)'\n((?:[^\n'"`()\\$]*\n)*?)\1\n[ \t]*\)/.exec(command.slice(i)); if (!text) return undefined;
        word += text[2].replace(/\n+$/, ''); i += text[0].length - 1;
      } else if (quote === '"' && (c === '`' || (c === '$' && /[@*]/.test(next)))) return undefined;
      else if (c === '\\' && quote === '"' && /["\\$`\n]/.test(next)) { i++; if (next !== '\n') word += next; }
      else word += c;
    } else if (c === '"' || c === "'") { quote = c; word ??= ''; }
    else if (c === '`' || (c === '$' && /[('"@*]/.test(next)) || ((c === '<' || c === '>') && next === '(')) return undefined;
    else if (c === '{' && /^\{[^\s}]*(?:,|\.\.)[^\s}]*\}/.test(command.slice(i, i + 200)) && !/^(?:mkdir|touch|ls|cat|wc)$/.test(now.words[0] ?? '')) return undefined;
    else if (c === '\\') { if (!next) return undefined; if (next !== '\n') word = (word ?? '') + next; i++; }
    else if (c === '#' && word === undefined) { while (i + 1 < command.length && command[i + 1] !== '\n') i++; }
    else if (c === '<' && next === '<') {
      const mark = /^<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|([\w.-]+))(?=[\s;|&<>)]|$)/.exec(command.slice(i, i + 200)); if (!mark || word !== undefined) return undefined;
      endWord(); waits.push({ mark: mark[2] ?? mark[3] ?? mark[4], tabs: !!mark[1], plain: mark[4] === undefined, part: now }); i += mark[0].length - 1;
    } else if (c === '>' || c === '<' || (c === '&' && next === '>')) {
      if (c !== '&' && /^\d+$/.test(word ?? '')) { if (!new RegExp(`(?:^|[\\s;|&()])${word}$`).test(command.slice(0, i))) return undefined; word = undefined; } endWord(); if (to !== 'word') return undefined;
      if (c === '&') i++;
      let adds = false; if (c !== '<' && command[i + 1] === '>') { adds = true; i++; } else if (c !== '<' && command[i + 1] === '|') i++; else if (command[i + 1] === '<' || (c === '<' && command[i + 1] === '>')) return undefined;
      if (command[i + 1] === '&') { const same = /^&(?:\d+|-)(?=[\s;|&()<>]|$)/.exec(command.slice(i + 1, i + 20)); if (same) { i += same[0].length; continue; } if (c === '<' || command[i + 2] === '-') return undefined; i++; }
      to = c === '<' ? 'from' : adds ? 'adds' : 'into';
    } else if (c === '\n') {
      endWord(); if (to !== 'word') return undefined;
      for (const one of waits.splice(0)) {
        let body = '', found = false;
        while (i + 1 <= command.length) {
          const stop = command.indexOf('\n', i + 1), line = command.slice(i + 1, stop < 0 ? undefined : stop), bare = one.tabs ? line.replace(/^\t+/, '') : line;
          i = stop < 0 ? command.length : stop; if (bare === one.mark) { found = true; break; }
          body += `${bare}\n`; if (stop < 0) break;
        }
        if (!found || (!one.plain && /[$`\\]/.test(body))) return undefined;
        one.part.given = body;
      }
      end('\n');
    } else if (/[;&|()]/.test(c)) {
      if (to !== 'word' && word === undefined) return undefined;
      if ((c === '&' || c === '|') && next === c) { end(c + c); i++; } else if (c === '|' && next === '&') { end('|'); i++; } else end(c);
    } else if (c === ' ' || c === '\t') endWord();
    else word = (word ?? '') + c;
  }
  if (quote || waits.length) return undefined;
  endWord(); if (to !== 'word') return undefined;
  end(''); return all;
}

/** Looked for in all the words, whatever they are for. */
const ANYWHERE: [RegExp, string][] = [
  [/(?<![\w.-])(?:sudo|doas|pkexec|runas)(?![\w-])/i, 'it works as the administrator'],
  [/(?<![\w.-])(?:osascript|launchctl|csrutil|diskutil|mkfs[.\w]*|tell-kody|imsg)(?![\w-])/i, THIS],
  [/\.ssh\b|\.aws\b|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.kube\b|\.docker\b|keychain|\.pem\b|\.p12\b|id_(?:rsa|ed25519|ecdsa)|(?<![\w])\.env(?![a-z])|(?:credentials?|secrets?)(?:\.\w+)?(?=["'\s]|$)/i, KEYS],
  [/\$\{?\w*(?:token|secret|passw|credential|key|auth)\w*/i, KEYS],
  [/(?:~|\$\{?HOME\}?|\/Users\/[^/\s"']+|\/home\/[^/\s"']+)\/(?:\.|Library\b)|\/etc\/|\.git\/|authorized_keys|openrappter\.mjs|(?<![\w.])\.(?:openrappter|brainstem|claude|codex|copilot)\b/i, AIS],
  [/\/dev\/(?:tcp|udp|r?disk|sd[a-z])/i, READ],
];
/** Programs, and words of the shell, whose start alone is asked. Looked for only where a command begins: `git commit -m "Look at this"` starts no `at`. */
const STARTS = new Map(([
  ['su login visudo passwd usermod useradd chown chgrp kill killall pkill systemctl service crontab at batch shutdown reboot halt defaults dscl security spctl tccutil networksetup scutil pmset nvram installer softwareupdate brew port apt apt-get yum dnf pacman snap choco winget scoop schtasks reg sc icacls takeown net netsh setx', THIS],
  ['ssh scp sftp rsync ftp nc ncat netcat telnet socat mail mailx sendmail mutt http https xh invoke-webrequest iwr invoke-restmethod irm', OUT],
  ['gh glab hub twine vercel netlify heroku fly flyctl wrangler firebase aws gcloud gsutil az kubectl helm terraform pulumi ansible ansible-playbook docker podman stripe surge gh-pages semantic-release np', 'it reaches a service of yours'],
  ['raptr openrappter rappter claude codex copilot brainstem', AIS],
  ['eval base64 xxd openssl gpg iex invoke-expression nohup disown setsid screen tmux expect script powershell pwsh cmd wscript cscript call forfiles start function trap alias unalias coproc watch case select enable bind complete hash shopt parallel entr builtin fc ed ex vi vim nvim nano emacs', READ],
  ['shred dd fdisk truncate rmdir rd del erase remove-item format format-volume dropdb redis-cli psql mysql mongosh mongo', GONE],
  ['printenv declare typeset local readonly compgen pbpaste keyring', KEYS],
] as const).flatMap(([names, why]) => names.split(' ').map((name): [string, string] => [name, why])));
const LOOKS = new Set(['cat', 'ls', 'grep', 'egrep', 'fgrep', 'rg', 'head', 'tail', 'wc', 'uniq', 'cut', 'diff', 'cmp', 'file', 'stat', 'du', 'echo', 'printf', 'pwd', 'which', 'tree', 'jq', 'cd', 'test', 'true', 'false', 'exit', 'sleep', 'date', 'basename', 'dirname', 'sort']);
/** Those only test or format, so a file called `reset` or `deploy` among their words is only a file. */
const TESTS = new Set(['pytest', 'vitest', 'jest', 'mocha', 'eslint', 'prettier', 'tsc', 'ruff', 'mypy', 'black', 'biome', 'pyright']);
const SHELL = /^(?:ba|z|da|fi|k|c|tc)?sh$/, LANGUAGE = /^(?:python|node|perl|ruby|php|deno|bun|tsx|ts-node)[\d.]*$/, PACKAGES = /^(?:npm|pnpm|yarn|bun|cargo|gem|poetry|uv|flit|hatch|dotnet|mvn|gradle|gradlew|pip[\d.]*|pipx|go|composer|lerna)$/;
/** Programs that start the one named after them: which of their own words stand alone, and which take one more. Any other is asked. */
const HANDS_ON: Record<string, [RegExp | null, RegExp | null]> = {
  time: [/^-[lp]$/, null], command: [/^-p$/, null], exec: [null, null], nice: [/^-\d+$/, /^-n$/], xargs: [/^-(?:[0rt]|[nPL]\d+)$/, /^-[nPLI]$/], timeout: [/^--foreground$|^\d+[smh]?$/, /^-[ks]$/], gtimeout: [/^--foreground$|^\d+[smh]?$/, /^-[ks]$/],
  npx: [/^(?:-y|--yes|-q|--quiet|--no-install|--no)$/, null], pnpx: [/^-y$/, null], bunx: [null, null], caffeinate: [/^-[dimsu]+$/, /^-t$/], stdbuf: [/^-[ioe][L\d]+$/, /^-[ioe]$/], arch: [/^-(?:arm64|x86_64)$/, null],
  if: [null, null], then: [null, null], else: [null, null], elif: [null, null], while: [null, null], until: [null, null], do: [null, null], '!': [null, null], '{': [null, null],
};
/** What a script or a target is called that shows something to others, or throws something away. */
const NAMED: [RegExp, string][] = [[/(?:^|[:._-])(?:un)?(?:publish|deploy|release|gh-pages|semantic-release|upload|ship)(?:$|[:._-])/i, OTHERS], [/(?:^|[:._-])(?:reset|drop|destroy|purge|wipe|nuke|flushall|force-reset)(?:$|[:._-])/i, GONE]];
/** What a line of code within a command can do besides computing. */
const CODE = /rmtree|unlink|\.remove\(|\brm(?:dir)?(?:Sync)?\(|environ|getenv|\bENV\b|process\.env|child_process|subprocess|os\.(?:system|exec|popen|spawn)|popen|\bsystem\b|`|%x|socket|urllib|requests\.|fetch\(|https?:\/\/|\bexec\b|\beval\b|b64|fromCharCode|getattr|__import__|\bimport\(/i;
/** Folders that tools fill again by themselves, below the one it works in. */
const AGAIN = /^(?:\.\/)?(?:[\w-][\w.-]*\/)*(?:node_modules|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.cache|\.next|\.turbo|\.parcel-cache|\.nyc_output|coverage|dist|build|target|\.venv|venv)(?:\/|$)/;

/** What is known besides the command: where it runs, what the person typed, and which files the AI made. */
export interface About { folder: string; person: string; made: Set<string> }
interface Here { about?: About; /** Where it is by now. Undefined: that is not sure. */ at?: string; deep: number; /** More words come in that do not stand here. */ unseen?: boolean }

const there = (file: string) => { try { lstatSync(file); return true; } catch { return false; } };
const isFolder = (file: string) => { try { return statSync(file).isDirectory(); } catch { return false; } };
/** Whether the person typed the name of this very file. An everyday word is no name: `test` is one only as `./test` or `in/test`. */
const spoken = (path: string, { folder, person }: About) => (person.match(/[\w@~./-]+/g) ?? []).map(one => one.replace(/[.,]+$/, '')).some(one => /[./]/.test(one) && one.length > 2 && (resolve(folder, one) === path || path.endsWith(`/${one.replace(/^\.\//, '')}`)));

/** Before something is written over or deleted that is there, that the AI did not make, and that the person did not name. */
function touches(file: string, how: string, { about, at }: Here): string | undefined {
  if (/^\/dev\/(?:null|stdout|stderr)$/.test(file)) return undefined;
  if (/[*?[{$~]/.test(file) || (at === undefined && !isAbsolute(file))) return `it would ${how} something, and which file cannot be read off it`;
  if (!about || !file) return undefined;
  const path = resolve(at!, file); if (!there(path) || about.made.has(path) || spoken(path, about)) return undefined;
  const own = relative(about.folder, path); return AGAIN.test(own) && own.includes('/') ? undefined : `it would ${how} ${file.slice(0, 60)}`;
}
/** Whether a folder may go because tools make it again, and really lies below the one it works in. */
function again(file: string, { about, at }: Here): boolean {
  if (at === undefined || !AGAIN.test(file) || !AGAIN.test(`${file.replace(/\/+$/, '')}`) || AGAIN.exec(file)![0].replace(/\/$/, '') !== file.replace(/\/$/, '')) return false;
  if (!about) return true;
  const path = resolve(at, file);
  try { if (lstatSync(path).isSymbolicLink()) return false; const inside = relative(realpathSync(about.folder), join(realpathSync(dirname(path)), basename(path))); return !inside.startsWith('..') && !isAbsolute(inside); } catch { return !there(path); }
}

/** Everyday git that takes nothing away. Whatever is not here is asked. */
function gitAsks(words: string[], here: Here): string | undefined {
  let from = 1, moved = false; while (words[from] === '-C' || words[from] === '--no-pager' || words[from] === '-P') { if (words[from] === '-C') moved = true; from += words[from] === '-C' ? 2 : 1; }
  const [what, ...rest] = words.slice(from), flags = rest.filter(one => /^-./.test(one)), names = rest.filter(one => !/^-/.test(one));
  if (rest.some(one => one.includes('$')) || flags.some(one => /^--(?:o(?!neline$)|exec|ext|textc|upload|receive|open|config|temp|git-dir|work|edit|int)|^-O/.test(one))) return GIT;
  const only = (allowed: RegExp) => flags.every(one => allowed.test(one)) ? undefined : GIT;
  switch (what) {
    case 'status': case 'diff': case 'log': case 'show': case 'ls-files': case 'blame': case 'grep': case 'rev-parse': case 'rev-list': case 'shortlog': case 'merge-base': case 'ls-tree': case 'show-ref': case 'cat-file': case 'describe': case 'add': case 'init': case 'check-ignore': case 'version': return undefined;
    case 'commit': return only(/^(?:-[aqvsm]+|--(?:message|all|quiet|verbose|signoff|allow-empty|no-gpg-sign)(?:=.*)?)$/s);
    case 'branch': return names.length <= 1 ? only(/^(?:-[avrq]+|--(?:all|list|show-current|remotes|verbose))$/) : GIT;
    // A name that is also a file would throw away what was changed in it.
    case 'checkout': return flags.length ? flags.length === 1 && rest[0] === '-b' && names.length <= 2 ? undefined : GIT : names.length === 1 && /^[\w-]+$/.test(names[0]) && !moved && here.at !== undefined && !(here.about && there(resolve(here.at, names[0]))) ? undefined : GIT;
    case 'switch': return only(/^(?:-c|--create)$/);
    case 'restore': return flags.some(one => /^(?:--staged|-S)$/.test(one)) ? only(/^(?:--staged|-S|-q|--quiet)$/) : GIT;
    case 'reset': return only(/^(?:-q|--quiet|--|--mixed|--soft)$/);
    case 'stash': return !rest.length || /^(?:push|list|show|pop|apply)$/.test(rest[0]) ? only(/^(?:-[mupk]+|--(?:message|include-untracked|keep-index|patch|stat))$/) : GIT;
    case 'tag': return names.length ? GIT : only(/^(?:-[ln\d]+|--list)$/);
    case 'remote': return !rest.length || /^(?:-v|show|get-url)$/.test(rest[0]) ? undefined : GIT;
    case 'worktree': return rest[0] === 'list' ? undefined : GIT;
    case 'fetch': case 'pull': return names.length <= 2 && !names.some(one => /[+:]/.test(one)) ? only(/^(?:-q|--quiet|--all|--tags|--ff-only|--no-rebase)$/) : GIT;
    case 'merge': return only(/^(?:--no-edit|--ff-only|--no-ff|-q)$/);
    default: return GIT;
  }
}

const named = (words: string[]) => { for (const one of words) if (!/^-(?!-force-reset)/.test(one) && !/\s/.test(one) && !/^(?:build|test|lint|check)[:._-]/.test(one)) for (const [sign, why] of NAMED) if (sign.test(one.replace(/^.*\//, ''))) return why; return undefined; };
const nameOf = (word: string) => word.replace(/^.*\//, '').replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();

/** Why what one program does goes to the person. */
function programAsks(part: Part, here: Here): string | undefined {
  let [first = '', ...rest] = part.words; const { fed, given } = part;
  const on = (words: string[], more: Partial<Here> = {}) => programAsks({ ...part, words }, { ...here, ...more, deep: here.deep + 1 });
  if (here.deep > 5) return READ;
  while (/^[A-Za-z_]\w*\+?=/.test(first)) { if (/^(?:PATH|LD_|DYLD_|NODE_OPTIONS|GIT_|BASH_ENV|ENV|IFS|PROMPT_COMMAND|EDITOR|PAGER|SHELL|HOME)\w*\+?=/i.test(first)) return READ; if (!rest.length) return undefined; [first, ...rest] = rest; }
  if (!first || first === '}' || /^(?:fi|done)$/.test(first)) return rest.length ? on(rest) : undefined;
  if (!/^[\w./+@~!{:-]+$/.test(first) || /^[-~]/.test(first)) return READ;
  const name = nameOf(first), files = rest.filter(one => !one.startsWith('-')), flags = rest.filter(one => /^-./.test(one));
  if (name === 'env' || name === 'export') {
    let next = rest; while (next.length && (/^[A-Za-z_]\w*=/.test(next[0]) || (name === 'env' && /^-[iu]$/.test(next[0])))) { if (next[0] !== '-i' && next[0] !== '-u' && on([next[0], 'true'])) return READ; next = next.slice(next[0] === '-u' ? 2 : 1); }
    return name === 'export' ? rest.length && !next.length ? undefined : KEYS : !next.length ? KEYS : next[0].startsWith('-') ? READ : on(next);
  }
  if (name === 'set') return rest.length && rest.every(one => /^[-+][euxo]+$|^pipefail$/.test(one)) ? undefined : KEYS;
  const hands = Object.hasOwn(HANDS_ON, name) ? HANDS_ON[name] : undefined;
  if (hands) {
    let next = rest; while (next.length) { if (hands[0]?.test(next[0])) next = next.slice(1); else if (hands[1]?.test(next[0])) next = next.slice(2); else break; }
    return !next.length ? undefined : next[0].startsWith('-') ? READ : on(next, name === 'xargs' ? { unseen: true } : {});
  }
  const why = STARTS.get(name); if (why) return why;
  if (here.unseen && !LOOKS.has(name) && !TESTS.has(name)) return /^(?:rm|unlink)$/.test(name) ? GONE : 'it is done to files that do not stand here';
  if (name === 'git') return gitAsks([first, ...rest], here);
  if (SHELL.test(name)) {
    let next = rest, code = false; while (next.length && /^-[euxlc]+$/.test(next[0])) { code ||= next[0].includes('c'); next = next.slice(1); }
    if (code && next[0] === '--') next = next.slice(1);
    if (given !== undefined || !next.length || next[0].startsWith('-')) return READ;
    return code ? textAsks(next[0], { ...here, deep: here.deep + 1 }) : named(rest);
  }
  if (name === 'source' || name === '.') return files.length ? undefined : READ;
  if (name === 'rm' || name === 'unlink') {
    if (!files.length || flags.some(one => !/^-[rRfvid]+$|^--(?:recursive|force)?$/.test(one)) || files.some(one => /[*?[{$~]/.test(one) || /^\/|(?:^|\/)\.\.(?:\/|$)/.test(one))) return flags.some(one => /r/i.test(one)) ? FOLDERS : GONE;
    if (flags.some(one => /^-(?:-r|\w*r)/i.test(one))) return files.every(one => again(one, here)) ? undefined : FOLDERS;
    for (const one of files) { const it = touches(one, 'delete', here); if (it) return it; }
    return undefined;
  }
  if (name === 'cp' || name === 'mv' || name === 'ln' || name === 'install') {
    if (flags.some(one => !/^-[aRrpPvfinsdhL]+$/.test(one)) || files.length < 2) return 'which files it changes cannot be read off it';
    const to = files.at(-1)!, inside = here.about && here.at !== undefined && isFolder(resolve(here.at, to)), sure = AGAIN.test(to) && here.at !== undefined;
    if (!inside) return touches(to, 'write over', here);
    for (const one of sure ? [] : files.slice(0, -1)) { const it = touches(/[*?[{$~]/.test(one) ? one : join(to, basename(one)), 'write over', here); if (it) return it; }
    return undefined;
  }
  if (name === 'tee') { if (!flags.length) for (const one of files) { const it = touches(one, 'write over', here); if (it) return it; } return flags.some(one => !/^-(?:a|-append)$/.test(one)) ? READ : undefined; }
  if (name === 'sed' || name === 'gsed') {
    if (files.some(one => /(?:^|[;}\d$/|#])\s*[ew](?:\s|$)|\/[gp\dIi]*[ew](?:\s|;|$)/.test(one))) return READ;
    const script = flags.some(one => /^-\w*[ef]$/.test(one)) ? 0 : 1;
    if (flags.some(one => /^-\w*i|^-I|^--in/.test(one))) for (const one of files.filter(Boolean).slice(script)) { const it = touches(one, 'write over', here); if (it) return it; }
    return undefined;
  }
  if (name === 'sort') { const at = rest.findIndex(one => /^-\w*o|^--o/.test(one)); return at < 0 ? undefined : /^-\w*o$/.test(rest[at]) ? touches(rest[at + 1] ?? '$', 'write over', here) : READ; }
  if (/^[gmn]?awk$/.test(name)) return rest.some(one => /system|\||ENVIRON|getline|>|^-f|^-i|^--/.test(one)) ? CODES : undefined;
  if (name === 'tar' || name === 'gtar') return flags.some(one => /^--(?:ch|to|use|rsh|rmt|info|new|remove)|^-\w*I/.test(one)) ? READ : undefined;
  if (name === 'jq') return rest.some(one => /\benv\b|\$ENV/.test(one)) ? KEYS : undefined;
  if (name === 'rg') return flags.some(one => /^--(?:pre|hostname)/.test(one)) ? READ : undefined;
  if (name === 'find' || name === 'fd') {
    if (rest.some(one => /^-(?:delete|ok|okdir|fls|fprint\w*)$/.test(one))) return 'it changes every file it finds';
    for (const [at, one] of rest.entries()) if (/^(?:-exec(?:dir)?|-x|-X|--exec(?:-batch)?)$/.test(one) && !LOOKS.has(rest[at + 1] ?? '')) return 'it changes every file it finds';
    return undefined;
  }
  if (name === 'curl' || name === 'wget') {
    for (const [at, one] of rest.entries()) if (/^-/.test(one)
      ? one === '-H' ? !/^(?:accept|content-type|user-agent|cache-control)\s*:/i.test(rest[at + 1] ?? '') : !/^(?:-[sSfLiIvkgmwq#\d]*[oO]?|--(?:silent|show-error|fail|location|head|include|verbose|max-time|retry|output|connect-timeout|compressed|quiet))$/.test(one)
      : /\$|@/.test(one)) return OUT;
    const to = rest.findIndex(one => /^-[a-zA-Z#]*o$|^--output$/.test(one)); return name === 'curl' && to >= 0 ? touches(rest[to + 1] ?? '$', 'write over', here) : undefined;
  }
  if (name === 'chmod') return rest.some(one => /^-/.test(one) || /^[~/]|\.\./.test(one)) ? THIS : undefined;
  if (name === 'ps') return rest.some(one => /^[^-]*e/i.test(one)) ? KEYS : undefined;
  if (LANGUAGE.test(name)) {
    if (/^(?:perl|ruby)/.test(name) && flags.some(one => /^-\w*i/.test(one))) return 'which files it changes cannot be read off it';
    const code = rest.findIndex(one => /^-(?:\w*[cepErR]|-eval|-print)(?:$|=)/.test(one));
    if (code >= 0) return CODE.test(rest.slice(code).join(' ')) ? CODES : undefined;
    if (given !== undefined) return CODE.test(given) ? CODES : undefined;
    if (fed && !files.length) return READ; // It runs what comes in.
    if (rest.some((one, at) => one === '-m' && TESTS.has(rest[at + 1] ?? ''))) return undefined;
  }
  if (PACKAGES.test(name) && rest.some(one => /^(?:login|logout|adduser|token|owner|access|dist-tag|deprecate|profile|team|star|hook|config|set|yank|link|global|-g|--global)$/.test(one))) return THIS;
  if (/^(?:npm|pnpm|yarn|uv|poetry|bun|deno)$/.test(name)) {
    const at = rest.findIndex(one => (/^(?:uv|poetry)$/.test(name) ? /^run$/ : /^(?:exec|dlx|x)$/).test(one));
    if (at >= 0) { let next = rest.slice(at + 1); while (/^(?:--|-y|--yes)$/.test(next[0] ?? '')) next = next.slice(1); return !next.length || next[0].startsWith('-') ? READ : on(next.filter((one, n) => n !== 1 || one !== '--')); }
  }
  return LOOKS.has(name) || TESTS.has(name) ? undefined : named([first, ...rest]);
}

/** What the words of a program are for, without those that are only text or say what to leave out. */
function telling({ words }: Part): string[] {
  const name = nameOf(words[0] ?? '');
  if (name === 'git' && words.includes('commit')) return words.filter((one, at) => !/^--message=/.test(one) && !/^(?:-\w*m|--message)$/.test(words[at - 1] ?? ''));
  if (name === 'find') return words.filter((_, at) => !(/^-(?:path|name)$/.test(words[at - 1] ?? '') && /^(?:-not|!)$/.test(words[at - 2] ?? '')));
  return /^(?:[ef]?grep|rg)$/.test(name) ? words.filter(one => !/^--exclude(?:-dir)?=/.test(one)) : words;
}

function textAsks(text: string, here: Here): string | undefined {
  const all = parts(text); if (!all?.length) return READ;
  let { at } = here, begins = true;
  for (const [n, one] of all.entries()) {
    const looked = [...telling(one), ...one.into.map(({ file }) => file), one.given ?? ''].join(' ');
    for (const [sign, why] of ANYWHERE) if (sign.test(looked)) return why;
    // `cat <<'EOF' | python3` is the same as `python3 <<'EOF'`.
    const before = all[n - 1]; if (one.fed && before?.given !== undefined && before.words.length === 1 && before.words[0] === 'cat' && !before.into.length) one.given ??= before.given;
    const now = { ...here, at }, why = programAsks(one, now); if (why) return why;
    for (const { file, adds } of one.into) { const it = adds ? /[*?[{$~]/.test(file) ? touches(file, 'write to', now) : undefined : touches(file, 'write over', now); if (it) return it; }
    // Where it is afterwards is sure only for a plain `cd folder &&` at the very beginning.
    const [name, to] = one.words;
    if (one.words.some(word => /^(?:cd|pushd|popd|chdir)$/.test(word))) at = begins && name === 'cd' && one.words.length === 2 && /^[\w.][\w./ -]*$/.test(to) && !/(?:^|\/)\.\.(?:\/|$)/.test(to) && all[n + 1]?.before === '&&' && at !== undefined ? resolve(at, to) : undefined;
    else begins = false;
  }
  return undefined;
}

const LONG = 2000;
/** What the shell of Windows is known to read as it stands here. Its quotes and signs are others, so the rest is asked. */
const ON_WINDOWS = /^[\w .\\/:=,+-]+(?:(?:&&|\|) *[\w .\\/:=,+-]+)*$/;

/** Why a command goes to the person whatever anybody thinks of it. Undefined: it may be judged. */
export function alwaysAsks(command: string, about?: About, windows = process.platform === 'win32'): string | undefined {
  if (command.length > LONG) return 'it is very long';
  // Signs one cannot see, or that look like others.
  if (/[^\P{C}\n\t]|[\p{DI}\u2800]|(?! )\p{Z}/u.test(command)) return 'it holds signs that cannot be seen';
  if (windows && (!ON_WINDOWS.test(command) || /(?:^|[&|])\s*(?:if|for)\b/i.test(command))) return READ;
  return textAsks(windows ? command.replaceAll('\\', '/') : command, { about, at: about?.folder ?? '/', deep: 0 });
}

/** The files the AI made by what it did, as full paths: written anew by its own tool or by a plain command that worked. */
export function madeBy(done: string[], folder: string): Set<string> {
  const all = new Set<string>();
  for (const one of done) try {
    const { args, failed, not_finished: open } = JSON.parse(one) as { args?: Record<string, unknown>; failed?: boolean; not_finished?: boolean };
    if (!args || failed || open) continue;
    if (args.action === 'write' && typeof args.path === 'string') all.add(resolve(folder, args.path));
    else if (typeof args.command === 'string') { const read = parts(args.command); if (read && !read.some(({ words }) => words.some(word => /^(?:cd|pushd|popd|chdir)$/.test(word)))) for (const { into } of read) for (const { file, adds } of into) if (!adds && !/[*?[{$~]/.test(file)) all.add(resolve(folder, file)); }
  } catch { /* Not a step: what it said. */ }
  return all;
}

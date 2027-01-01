// Every agent.py and SKILL.md on this computer: which are the person's own, which are only copies. It reads and changes nothing.
import { isCharacter } from '../gateway/traits.js';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { declaresAgent, readRegular } from '../lan/holding-files.js';
import { hash } from '../lan/repos.js';
import { keysIn, staysHome, type Key } from './keys.js';

export type Kind = 'agent' | 'skill';
export type Found = {
  kind: Kind; name: string; path: string; sha256: string; changed: number;
  description: string; category: string;
  /** Lying straight in Downloads, on the Desktop or in the home folder, and part of no repo. Only such a copy can be tidied: one folder further down it may belong to a project. */
  loose: boolean;
  /** Anywhere in Downloads: it may be somebody else's, and its date is that of the download. */
  downloaded: boolean;
  /** The folder of the repo it is in, or else the second one below the home folder. */
  project: string;
  /** The other computer it is on. `path` is then where its copy is here, once it was fetched. */
  on?: string;
  /** Its file is called otherwise: `agent.py`, `WeatherAgent.py`. */
  derived?: true;
  /** Its bytes were not fetched yet. */
  missing?: true;
};
export type Search = { home: string; found: Found[]; /** So many lie in Downloads and wait for the person's choice. */ left?: number; copies: number; private: string[]; /** What looks like a real password or key, in files left out and in those taken in. */ keys?: Key[]; /** From another computer, and not chosen here. */ sent: string[]; folders: number; /** Folders that could not be read. */ closed: number; seconds: number; whole: boolean };

const LARGEST = 1024 ** 2;
const never = new Set(['.git', 'node_modules', '__pycache__', 'site-packages', 'venv', '.venv', '.cache', '.cargo', '.rustup', '.npm', '.pnpm-store',
  '.gradle', '.m2', '.local', '.vscode', '.openrappter-moves', '.rapp-table', '.docker', '.tox', 'Library', 'AppData', 'Applications', '$RECYCLE.BIN', '.Trash']);
// The rules of RAR Keeper (keeper/src/orphans.rs) for what is made by a build, a test or a run and is nobody's own file.
const made = new Set(['synth', 'gens', 'generations', 'variants', 'mutants', 'candidates', 'worktrees', 'judged-worktrees', 'runs', 'rounds',
  'target', 'build', 'dist', 'DerivedData', '.build', 'tests', 'test', 'fixtures', 'e2e', 'testdata', '__tests__', 'judge', 'judges',
  'session-state', '.scratch', 'scratch', 'tmp', 'temp', '.work', 'bundles', 'snapshots', 'backups', 'archive', 'archives', 'recovery', 'checkpoints',
  'experiments', 'vendor', 'third_party', 'plugins', 'canaries', 'exhaust', 'frames', 'selfheal', 'extensions', 'pkg', 'trial', 'trials']);
const numbered = /^(?:run|round|gen|trial|attempt|iter)[-_]?\d+$|^[\da-f]{7,40}$|\.app$|(?:^|[-_.])(?:backups?|baseline|wt|climbs?|bench|worktrees?)(?:[-_.]|$)/i;
export const isMade = (folder: string) => made.has(folder) || numbered.test(folder) || folder.startsWith('.Trash-'); // The trash of another drive.

const words = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 200);
const quoted = (text: string, key: string) => words(new RegExp(`["']${key}["']\\s*:\\s*\\(?\\s*(["'])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(text)?.[2] ?? '');

function read(kind: Kind, path: string): { text: string; sha256: string } | undefined {
  const bytes = readRegular(path, LARGEST);
  if (!bytes) return;
  const text = bytes.toString();
  if (kind === 'agent' && !declaresAgent(text)) return;
  return { text, sha256: hash(bytes) };
}

/** `weather_agent (1).py` of a browser, `weather_agent copy 2.py` of Finder, `weather_agent - Copy.py` of Windows. */
const copyMark = /(?: ?\(\d+\)| \d+| copy(?: \d+)?| - Copy(?: \(\d+\))?)$/;
const proper = /^(?!test_|basic_agent|zz_raptr_)[A-Za-z]\w*_agent$/;
const snake = (name: string) => `${name.replace(/_?Agent$/i, '').replace(/([a-z\d])([A-Z])|([A-Z])([A-Z][a-z])/g, '$1$3_$2$4').toLowerCase()}_agent`;
/** Says nothing about what lies in it. */
const plainFolder = /^(?:\W*|\d[\d\W_]*|src|source|code|main|app|lib|python|py|agents?|scripts?|files?|new|old|my_?stuff|stuff|downloads|desktop|documents)$/i;
const asName = (folder: string) => folder.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z\d]+/g, '_').replace(/^[\d_]+|_+$/g, '');
/** What an agent is called in a rappter. A Brainstem loads only `<something>_agent.py`, and people also have `agent.py`, `WeatherAgent.py` and copies of copies.
 *  `derived`: its file is not called so, the name was made from what stands in it or from where it lies. */
function agentName(path: string, text?: string, home = userInfo().homedir, /** Whether what lies there is a download. */ isDownload: (path: string) => boolean = () => false): { name: string; derived?: true } | undefined {
  let stem = basename(path, '.py');
  while (copyMark.test(stem)) stem = stem.replace(copyMark, '');
  if (proper.test(stem)) return { name: stem };
  const camel = /^[A-Z]\w*[A-Za-z\d]Agent$/.test(stem);
  if (camel && !proper.test(snake(stem)) || !camel && !/^agent$/i.test(stem)) return;
  if (text === undefined || camel) return { name: camel ? snake(stem) : 'nameless_agent', derived: true };
  const inIt = /^[ \t]*class\s+(\w+)\s*\(\s*(?:\w+\.)*BasicAgent\s*\)/m.exec(text)?.[1] ?? '';
  let name = /^_*(?:My)?_*Agent$/i.test(inIt) ? '' : snake(inIt);
  for (let at = dirname(path); !proper.test(name) && at !== home && dirname(at) !== at; at = dirname(at)) if (!plainFolder.test(basename(at)) && !(isDownload(join(at, '_')) && !isDownload(at))) { name = snake(asName(basename(at))); break; }
  return { name: proper.test(name) ? name : `agent_${hash(Buffer.from(text)).slice(0, 8)}_agent`, derived: true };
}

function about(kind: Kind, path: string, text: string, home?: string, isDownload?: (path: string) => boolean) {
  if (kind === 'agent') return { ...agentName(path, text, home, isDownload) ?? { name: basename(path, '.py') }, description: quoted(text, 'description'), category: quoted(text, 'category') };
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  return { name: basename(dirname(path)), description: words(/^description:\s*[>|]?-?\s*["']?(.+(?:\r?\n[ \t]+.+)*)/m.exec(head)?.[1] ?? ''), category: '' };
}

/** What one file says of itself. Nothing in it runs. */
export function glance(kind: Kind, path: string) { const it = read(kind, path); return it && about(kind, path, it.text); }

const AT_ONCE = 16;
/** A `.git` that is a file: a linked worktree has its real one elsewhere, a submodule is a repo of its own. */
const linked = (file: string) => { try { return /[\\/]worktrees[\\/]/.test(readFileSync(file, 'utf8')); } catch { return true; } };
/** The project a file belongs to. Asked once for each folder. */
function projectIn(home: string) {
  const known = new Map<string, string>();
  const top = (dir: string) => join(home, ...dir.slice(home.length + 1).split(sep).slice(0, 2));
  return (dir: string): string => {
    let found = known.get(dir);
    if (!found) {
      for (let at = dir; ; at = dirname(at)) { if (existsSync(join(at, '.git'))) { found = at; break; } if (at === home || dirname(at) === at) break; }
      known.set(dir, found ??= dir.startsWith(home + sep) ? top(dir) : dir);
    }
    return found;
  };
}
function inRepo(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) { if (existsSync(join(at, '.git'))) return true; if (dirname(at) === at) return false; }
}

/** Where Windows keeps the downloads, as its registry says it. */
export const downloadsOnWindows = (said: string, home: string) => /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(said)?.[1].replace(/%USERPROFILE%/i, () => home);
/** The folders downloads land in. Their name depends on the language, they can be moved, and they can be a link. */
function downloads(home: string): (path: string) => boolean {
  const asIs = (path: string) => process.platform === 'linux' ? path : path.toLowerCase(), folders = [join(home, 'Downloads')];
  try { const named = /^\s*XDG_DOWNLOAD_DIR="(.+)"/m.exec(readFileSync(join(home, '.config', 'user-dirs.dirs'), 'utf8'))?.[1]; if (named) folders.push(resolve(named.replace(/^\$HOME/, () => home))); } catch { /* Not said. */ }
  if (process.platform === 'win32' && home === userInfo().homedir) try {
    const named = downloadsOnWindows(execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', '{374DE290-123F-4565-9164-39C4925E467B}'], { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }), home); if (named) folders.push(resolve(named));
  } catch { /* Then they are where they always are. */ }
  for (const folder of [...folders]) try { folders.push(realpathSync(folder)); } catch { /* None there. */ }
  // One that is the home itself, or holds it, says that there is no such folder.
  const all = folders.map(folder => asIs(folder) + sep).filter(folder => !(asIs(home) + sep).startsWith(folder));
  return path => all.some(folder => asIs(path).startsWith(folder)) || (path.startsWith(home + sep) && path.slice(home.length + 1).split(sep).slice(0, -1).slice(0, 2).some((name, n, all) => name.toLowerCase() === 'downloads' && !existsSync(join(home, ...all.slice(0, n + 1), '.git')))); // A repo of that name is a project.
}

/** Search `root`. `stop` ends it early: what was found until then is given back and said to be part of it. */
export async function search(root: string, { stop, skip = [], home = userInfo().homedir, waiting: unchosen = new Map() }: { stop?: AbortSignal; skip?: string[]; home?: string; /** Files that wait for the person's choice, and their hash. */ waiting?: Map<string, string> } = {}): Promise<Search> {
  const start = Date.now(), skipped = new Set(skip);
  const all: Found[] = [], secrets: string[] = [], keys: Key[] = [], sent: string[] = [];
  let folders = 0, closed = 0;
  const project = projectIn(home), downloaded = downloads(home);
  // Always from the person's home folder, wherever the search began.
  const loose = new Set([home, join(home, 'Downloads'), join(home, 'Desktop')].filter(dir => !inRepo(dir)));
  const waiting = [root];
  const visit = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') closed++; return []; });
    folders++;
    if (dir !== root && entries.some(e => e.name === '.git' && e.isFile()) && linked(join(dir, '.git'))) return;
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) { if (!never.has(e.name) && !isMade(e.name) && !skipped.has(path)) waiting.push(path); continue; }
      if (!e.isFile()) continue; // Links lead to something that is found by itself.
      const kind: Kind | undefined = e.name.toLowerCase() === 'skill.md' && dir !== root ? 'skill'
        : e.name.endsWith('.py') && agentName(path) ? 'agent' : undefined;
      if (!kind) continue;
      try {
        const it = read(kind, path);
        if (!it || (kind === 'agent' && isCharacter(it.text))) continue; // A character card is worn, not used as a tool.
        const held = keysIn(it.text), out = staysHome(it.text, held);
        for (const { line, what } of held) keys.push({ path, line, what, ...(out ? {} : { used: true as const }) });
        if (out) { secrets.push(path); continue; }
        if (unchosen.size && unchosen.get(realpathSync(path)) === it.sha256) { sent.push(path); continue; }
        all.push({ kind, path, sha256: it.sha256, changed: (await lstat(path)).mtimeMs, ...about(kind, path, it.text, home, downloaded), downloaded: downloaded(path), loose: loose.has(dir), project: project(dir) });
      } catch { /* Gone or closed to us since the folder was read. */ }
    }
  };
  let active = 0;
  await new Promise<void>((done, fail) => {
    const next = () => {
      while (active < AT_ONCE && waiting.length && !stop?.aborted) { active++; visit(waiting.pop()!).then(() => { active--; next(); }, fail); }
      if (!active) done();
    };
    next();
  });
  return together({ home, found: all, copies: 0, private: secrets.sort(), keys: keys.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line), sent: sent.sort(), folders, closed, seconds: (Date.now() - start) / 1000, whole: !stop?.aborted }, []);
}

/** A search and what was found elsewhere, with the copies counted over all of it. */
export function together(s: Search, others: Found[]): Search {
  const found = [...s.found, ...others].sort((a, b) => a.path.localeCompare(b.path)), contents = new Set(found.map(f => `${f.kind}:${f.sha256}`));
  return { ...s, found, copies: found.length - contents.size };
}

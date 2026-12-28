// Every agent.py and SKILL.md on this computer: which are the person's own, which are only copies. It reads and changes nothing.
import { lstat, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { declaresAgent, readRegular, secret } from '../lan/holding-files.js';
import { hash } from '../lan/repos.js';

export type Kind = 'agent' | 'skill';
export type Found = {
  kind: Kind; name: string; path: string; sha256: string; changed: number;
  description: string; category: string;
  /** Lying in Downloads, on the Desktop or straight in the home folder, and part of no repo. Only such a copy can be tidied. */
  loose: boolean;
};
export type Search = { found: Found[]; copies: number; private: string[]; folders: number; seconds: number; whole: boolean };

const LARGEST = 1024 ** 2;
const never = new Set(['.git', 'node_modules', '__pycache__', 'site-packages', 'venv', '.venv', '.cache', '.cargo', '.rustup', '.npm', '.pnpm-store',
  '.gradle', '.m2', '.local', '.vscode', '.openrappter-moves', '.rapp-table', '.docker', '.tox', 'Library', 'AppData', 'Applications', '$RECYCLE.BIN', '.Trash']);
// The rules of RAR Keeper (keeper/src/orphans.rs) for what is made by a build, a test or a run and is nobody's own file.
const made = new Set(['synth', 'gens', 'generations', 'variants', 'mutants', 'candidates', 'worktrees', 'judged-worktrees', 'runs', 'rounds',
  'target', 'build', 'dist', 'DerivedData', '.build', 'tests', 'test', 'fixtures', 'e2e', 'testdata', '__tests__', 'judge', 'judges',
  'session-state', '.scratch', 'scratch', 'tmp', 'temp', '.work', 'bundles', 'snapshots', 'backups', 'archive', 'archives', 'recovery', 'checkpoints',
  'experiments', 'vendor', 'third_party', 'plugins', 'canaries', 'exhaust', 'frames', 'selfheal', 'extensions', 'pkg', 'trial', 'trials']);
const numbered = /^(?:run|round|gen|trial|attempt|iter)[-_]?\d+$|^[\da-f]{7,40}$|\.app$|(?:^|[-_.])(?:backups?|baseline|wt|climbs?|bench|worktrees?)(?:[-_.]|$)/i;
export const isMade = (folder: string) => made.has(folder) || numbered.test(folder);

const words = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 200);
const quoted = (text: string, key: string) => words(new RegExp(`["']${key}["']\\s*:\\s*\\(?\\s*(["'])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(text)?.[2] ?? '');

function read(kind: Kind, path: string): { text: string; sha256: string } | undefined {
  const bytes = readRegular(path, LARGEST);
  if (!bytes) return;
  const text = bytes.toString();
  if (kind === 'agent' && !declaresAgent(text)) return;
  return { text, sha256: hash(bytes) };
}

function about(kind: Kind, path: string, text: string) {
  if (kind === 'agent') return { name: basename(path, '.py'), description: quoted(text, 'description'), category: quoted(text, 'category') };
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  return { name: basename(dirname(path)), description: words(/^description:\s*[>|]?-?\s*["']?(.+(?:\n[ \t]+.+)*)/m.exec(head)?.[1] ?? ''), category: '' };
}

/** Search `root`. `stop` ends it early: what was found until then is given back and said to be part of it. */
export async function search(root: string, { stop, skip = [] }: { stop?: AbortSignal; skip?: string[] } = {}): Promise<Search> {
  const start = Date.now(), skipped = new Set(skip);
  const all: Found[] = [], secrets: string[] = [];
  let folders = 0, copies = 0;
  const waiting: { dir: string; repo: boolean }[] = [{ dir: root, repo: false }];
  const walk = async () => {
    for (let at = waiting.pop(); at && !stop?.aborted; at = waiting.pop()) {
      const { dir } = at;
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      folders++;
      const dot = entries.find(e => e.name === '.git');
      if (dot?.isFile() && dir !== root) continue; // A linked worktree: the main checkout has the real one.
      const repo = at.repo || !!dot && dir !== root;
      const parts = relative(root, dir).split(sep).filter(Boolean);
      for (const e of entries) {
        const path = join(dir, e.name);
        if (e.isDirectory()) { if (!never.has(e.name) && !isMade(e.name) && !skipped.has(path)) waiting.push({ dir: path, repo }); continue; }
        if (!e.isFile()) continue; // Links lead to something that is found by itself.
        const kind: Kind | undefined = e.name.toLowerCase() === 'skill.md' && parts.length ? 'skill'
          : /^(?!test_|basic_agent)[A-Za-z_]\w*_agent\.py$/.test(e.name) ? 'agent' : undefined;
        if (!kind) continue;
        try {
          const it = read(kind, path);
          if (!it) continue;
          if (secret.test(it.text)) { secrets.push(path); continue; }
          all.push({ kind, path, sha256: it.sha256, changed: (await lstat(path)).mtimeMs, ...about(kind, path, it.text),
            loose: !repo && !parts.some(p => p.startsWith('.')) && (!parts.length || parts[0] === 'Downloads' || parts[0] === 'Desktop') });
        } catch { /* Gone or closed to us since the folder was read. */ }
      }
    }
  };
  // One reader that finds nothing waiting may only be early, so they go in rounds.
  while (waiting.length && !stop?.aborted) await Promise.all(Array.from({ length: 16 }, walk));
  const contents = new Set<string>();
  for (const f of all) { const id = `${f.kind}:${f.sha256}`; if (contents.has(id)) copies++; else contents.add(id); }
  return { found: all.sort((a, b) => a.path.localeCompare(b.path)), copies, private: secrets.sort(), folders, seconds: (Date.now() - start) / 1000, whole: !stop?.aborted };
}

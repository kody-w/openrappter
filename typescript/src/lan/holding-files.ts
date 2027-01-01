import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { parseEnv } from '../env.js';
import { WORKSPACE_FILES } from '../agents/workspace.js';
import { cap, hash } from './repos.js';
import { homeDir } from './peers.js';
import { holdsKey } from './key-shapes.js';

export const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
export const list = (path: string) => stat(path)?.isDirectory() ? readdirSync(path).sort() : [];
export const secret = /PRIVATE[ _-]KEY|github_pat_|gh[pousr]_|sk-[\w-]{12}|[\da-f]{64}|Bearer\s+\S+|(?:token|password|secret|api[_-]?key)["']?\s*[:=]\s*["']?[^\s"']+/i;
export const workspace = z.enum(WORKSPACE_FILES);
export const store = z.enum(['memory.json', 'sessions.json']);
export const python = z.string().max(120).regex(/^(?!test_)[a-zA-Z_]\w*\.py$/i)
  .refine(s => !secret.test(s) && !/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(s));
type Kind = 'brainstem-agent' | 'workspace-doc' | 'memory-store';

function readFile<T>(path: string, read: (fd: number, size: number) => T) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== 1) return;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = fstatSync(fd);
    if (current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size) return;
    return read(fd, current.size);
  } finally { closeSync(fd); }
}

export function readRegular(path: string, limit: number) {
  return readFile(path, (fd, size) => size <= limit ? readFileSync(fd) : undefined);
}

// Past the transport limit retain a real fingerprint without buffering the whole file.
export function oversized(path: string, countStore = false) {
  return readFile(path, (fd, size) => {
    const digest = createHash('sha256');
    const chunk = Buffer.alloc(65536);
    let prefix = '';
    let depth = 0, entries = 0;
    let quoted = false, escaped = false;
    for (let n = readSync(fd, chunk); n; n = readSync(fd, chunk)) {
      if (!prefix) prefix = chunk.toString('utf8', 0, n);
      digest.update(chunk.subarray(0, n));
      if (!countStore) continue;
      // Count only outer separators, even across escaped strings and chunk boundaries.
      for (const c of chunk.toString('latin1', 0, n)) {
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === '\\') escaped = true;
          else if (c === '"') quoted = false;
          continue;
        }
        if (depth === 1 && !entries && !/[\s}\]]/.test(c)) entries = 1;
        if (c === '"') quoted = true;
        else if (c === '{' || c === '[') depth++;
        else if (c === '}' || c === ']') depth--;
        else if (c === ',' && depth === 1) entries++;
      }
    }
    return { prefix, size, sha256: digest.digest('hex'), entries: countStore ? entries : undefined };
  });
}

function directory(root: string, path: string) {
  const parts = relative(root, path).split(sep);
  if (parts[0] === '..' || !stat(root)?.isDirectory()) return false;
  let current = root;
  return parts.every(part => {
    current = join(current, part);
    return stat(current)?.isDirectory();
  });
}

function brainRoot(home: string) {
  const user = basename(home) === '.openrappter' ? dirname(home) : home === homeDir() ? homedir() : home;
  return join(user, '.brainstem');
}

export const brainKernel = (home: string) => join(brainRoot(home), 'src', 'rapp_brainstem');
export function brainAgents(home: string) {
  const root = brainRoot(home);
  const kernel = brainKernel(home);
  if (!directory(root, kernel)) return;
  const env = parseEnv(readRegular(join(kernel, '.env'), 65536)?.toString() ?? '');
  const agents = resolve(kernel, env.AGENTS_PATH || 'agents');
  if (agents !== root && directory(root, agents)) return agents;
}

export function installedPath(home: string, path: string) {
  if (path !== 'brainstem' && !path.startsWith('brainstem/')) return join(home, path);
  const root = brainAgents(home);
  if (!root) throw new Error('Brainstem agents directory unavailable');
  return join(root, path.slice('brainstem/'.length));
}

export function entryCount(text: string) {
  try {
    const data: unknown = JSON.parse(text);
    if (data && typeof data === 'object') return Object.keys(data).length;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
}

export function declaresAgent(text: string) {
  const code = text.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|#[^\n]*/g, '');
  return code.split(/(?=^[ \t]*class\s+)/m).some(body =>
    /^[ \t]*class\s+\w+\s*\(\s*(?:\w+\.)*BasicAgent\s*\)\s*:/.test(body) &&
    /\bmetadata\s*(?::[^=\n]{1,200})?=\s*\{/.test(body));
}

export function inspectFile(kind: Kind, name: string, path: string, listStub = false) {
  if ((stat(path)?.size ?? 0) > cap) {
    const info = oversized(path, kind === 'memory-store');
    if (!info || (kind === 'brainstem-agent' && !declaresAgent(info.prefix))) return;
    return { path, item: { kind, name, sha256: info.sha256, entries: info.entries, size: info.size, large: true, description: 'too large' } };
  }
  const bytes = readRegular(path, cap);
  if (!bytes) return;
  const text = bytes.toString();
  if (secret.test(text) || text.includes('\0') || !Buffer.from(text).equals(bytes)) return;
  if (kind === 'brainstem-agent' && !declaresAgent(text)) {
    if (listStub) return { path, item: { kind, name, sha256: hash(bytes), size: bytes.length,
      large: bytes.length > 1024 ** 2, description: 'Undeclared version', inPlace: true } };
    return;
  }
  const entries = kind === 'memory-store' ? entryCount(text) : undefined;
  if (kind === 'memory-store' && entries === undefined) return;
  return { path, bytes, item: { kind, name, sha256: hash(bytes), size: bytes.length, entries,
    description: kind === 'brainstem-agent' ? 'Callable there' : name, large: bytes.length > 1024 ** 2 || undefined,
    inPlace: holdsKey(text) || undefined } };
}

const skip = /^(?:\.|venv$|node_modules$|worktrees?$|tests?$|__pycache__$|zz_raptr_)/i;
function* brainFiles(dir: string, live: string | undefined, inside = false): Generator<string> {
  for (const name of list(dir)) {
    const path = join(dir, name);
    if (path === live || skip.test(name) || /@[a-f0-9]{12}$/.test(name)) continue;
    if (inside && python.safeParse(name).success && stat(path)?.isFile()) yield path;
    else if (stat(path)?.isDirectory()) {
      yield* brainFiles(path, live, inside || /^(?:agents|recovery|active-agents-.*|agent-collisions-.*)$/i.test(name));
    }
  }
}

export function* holdingFiles(home: string, kind?: Kind) {
  if (!kind || kind === 'workspace-doc') {
    const dir = join(home, 'workspace');
    if (stat(dir)?.isDirectory()) {
      for (const name of workspace.options) yield inspectFile('workspace-doc', name, join(dir, name));
    }
  }
  if (!kind || kind === 'memory-store') {
    for (const dir of [home, join(home, 'source'), join(home, 'data'), join(home, 'memory')]) {
      if (stat(dir)?.isDirectory()) {
        for (const name of store.options) yield inspectFile('memory-store', name, join(dir, name));
      }
    }
  }
  if (!kind || kind === 'brainstem-agent') {
    const live = brainAgents(home);
    const declared = new Set<string>();
    const skipped: string[] = [];
    const paths = [...(live ? brainFiles(live, undefined, true) : []), ...brainFiles(brainRoot(home), live)];
    for (const path of paths) {
      const found = inspectFile('brainstem-agent', basename(path), path);
      if (!found) skipped.push(path);
      else {
        declared.add(found.item.name);
        yield found;
      }
    }
    // Keep same-name recovery stubs visible without offering non-agent Python for transfer.
    for (const path of skipped) {
      const name = basename(path);
      if (declared.has(name)) yield inspectFile('brainstem-agent', name, path, true);
    }
  }
}

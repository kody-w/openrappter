import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

/**
 * - `missing`: it fails whichever Node asks, for example because its built part is not there.
 * - `other-node`: a built part is there but not one this Node can load. The gateway may run on another Node that can.
 * - `unknown`: the check did not finish, for example on a very busy machine. That says nothing about the module.
 */
export type DatabaseState = 'opens' | 'missing' | 'other-node' | 'unknown';

/** With npm's ignore-scripts setting on, a plain rebuild prints success and builds nothing. */
export const REBUILD = 'npm rebuild better-sqlite3 --ignore-scripts=false';

/** Whether better-sqlite3 is there at all, whole or not. Not asked of `resolve`, which remembers earlier answers. */
export const databaseInstalled = (folder: string) => (createRequire(join(folder, 'package.json')).resolve.paths('better-sqlite3') ?? [])
  .some(place => existsSync(join(place, 'better-sqlite3')));

type Locked = { name?: string; version?: string; resolved?: string; link?: boolean; dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string>; peerDependenciesMeta?: Record<string, { optional?: boolean }> };

/** What to name in an install to get this very package again, not the newest one of that name. */
function spec(name: string, { name: real, version, resolved = '', link }: Locked = {}) {
  const fromRegistry = !resolved || /^https?:.*\/-\//.test(resolved);
  const text = link ? `file:${resolved}` : !fromRegistry ? resolved
    : !version ? name : real && real !== name ? `${name}@npm:${real}@${version}` : `${name}@${version}`;
  return /^\w[\w.@-]*$/.test(text) ? text : `"${text}"`; // PowerShell reads a bare @ at the start as its own.
}

/**
 * The command that puts better-sqlite3 back when it is not there at all. A rebuild then prints success and installs nothing.
 * - It names packages, because npm then does not run our own `prepare`, which deletes the `dist` the gateway runs from.
 * - It names those a person added, such as for a channel: npm removes what neither package.json nor the command names.
 * - With scripts, because npm fetches what is named again, without its built part. When one cannot be built, npm puts
 *   everything back as it was.
 * - Without saving, because a changed lock file counts as local work in an update.
 */
export function installCommand(folder: string) {
  const read = (file: string) => {
    try { return JSON.parse(readFileSync(join(folder, file), 'utf8')); } catch { return {}; }
  };
  const own = read('package.json');
  const there: Record<string, Locked> = read('node_modules/.package-lock.json').packages ?? {}; // npm's own list of what it put there.
  const needed = new Set(['better-sqlite3', ...[own, ...Object.values(there)].flatMap((one: Locked & { devDependencies?: object }) => [
    ...Object.keys({ ...one.dependencies, ...one.optionalDependencies, ...(one === own ? one.devDependencies : {}) }),
    ...Object.keys(one.peerDependencies ?? {}).filter(peer => !one.peerDependenciesMeta?.[peer]?.optional),
  ])]);
  const added = Object.entries(there).flatMap(([place, one]) => {
    const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(place)?.[1];
    return name && !needed.has(name) ? [spec(name, one)] : [];
  });
  const database = spec('better-sqlite3', read('package-lock.json').packages?.['node_modules/better-sqlite3']);
  return ['npm install --no-save --ignore-scripts=false', database, ...added].join(' ');
}

/**
 * A built part can also lie in a folder named after the Node it is for: lib/binding/node-v<ABI>-<platform>-<arch> or
 * compiled/<version>/<platform>/<arch>. Another Node does not look there and reports it as not found.
 */
function builtForAnotherNode(folder: string) {
  try {
    const root = dirname(createRequire(join(folder, 'package.json')).resolve('better-sqlite3/package.json'));
    return [join(root, 'lib', 'binding'), join(root, 'compiled')].some(place => existsSync(place) &&
      readdirSync(place, { recursive: true, encoding: 'utf8' }).some(file => {
        const parts = file.split(/[\\/-]/);
        return parts.at(-1) === 'better_sqlite3.node' && parts.includes(process.platform);
      }));
  } catch { return false; }
}

/**
 * Whether better-sqlite3, as installed for the package in this folder, opens a database. Its JavaScript loads even when
 * its built part is missing, so only opening one is proof. Asked in a separate process: this one may hold another copy.
 */
export const databaseState = (folder: string, limit = 60_000): Promise<DatabaseState> => promisify(execFile)(process.execPath,
  ['-e', "require('better-sqlite3')(':memory:').close()"], { cwd: folder, timeout: limit, windowsHide: true })
  .then(() => 'opens', (error: { code?: unknown; killed?: boolean; stderr?: string }) => {
    if (error.killed || typeof error.code !== 'number') return 'unknown';
    // Only these words mean that it is whole and made for another one. A file cut short fails to load too, and needs a repair.
    if (/NODE_MODULE_VERSION|incompatible architecture/.test(error.stderr ?? '')) return 'other-node';
    return error.stderr?.includes('Could not locate the bindings file') && builtForAnotherNode(folder) ? 'other-node' : 'missing';
  });

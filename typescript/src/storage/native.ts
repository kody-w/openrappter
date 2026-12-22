import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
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

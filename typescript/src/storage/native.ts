import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * - `missing`: it fails whichever Node asks, for example because its built part is not there.
 * - `other-node`: the built part is there but this Node cannot load it. The gateway may run on another Node that can.
 * - `unknown`: the check did not finish, for example on a very busy machine. That says nothing about the module.
 */
export type DatabaseState = 'opens' | 'missing' | 'other-node' | 'unknown';

/** With npm's ignore-scripts setting on, a plain rebuild prints success and builds nothing. */
export const REBUILD = 'npm rebuild better-sqlite3 --ignore-scripts=false';

/**
 * Whether better-sqlite3, as installed for the package in this folder, opens a database. Its JavaScript loads even when
 * its built part is missing, so only opening one is proof. Asked in a separate process: this one may hold another copy.
 */
export const databaseState = (folder: string, limit = 60_000): Promise<DatabaseState> => promisify(execFile)(process.execPath,
  ['-e', "require('better-sqlite3')(':memory:').close()"], { cwd: folder, timeout: limit, windowsHide: true })
  .then(() => 'opens', (error: { code?: unknown; killed?: boolean; stderr?: string }) =>
    error.killed || typeof error.code !== 'number' ? 'unknown'
      : error.stderr?.includes('ERR_DLOPEN_FAILED') ? 'other-node' : 'missing');

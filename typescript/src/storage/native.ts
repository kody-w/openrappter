import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Whether better-sqlite3, as installed for the package in this folder, opens a database. Its JavaScript loads even when
 * its built part is missing, so only opening one is proof. Asked in a separate process: this one may hold another copy.
 */
export const databaseOpens = (folder: string) => promisify(execFile)(process.execPath,
  ['-e', "require('better-sqlite3')(':memory:').close()"], { cwd: folder, timeout: 60_000, windowsHide: true })
  .then(() => true, () => false);

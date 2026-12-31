/**
 * Borrow the global RAPP Brainstem's Copilot sign-in.
 *
 * When OpenRappter's own GitHub sign-in is missing or rejected, the brainstem
 * installed by rapp-installer may already be signed in on this machine. Its
 * token file is read fresh on every call and never copied or refreshed here:
 * the brainstem owns it and keeps it current.
 *
 * The desktop app keeps a sign-in of its own the same way (app/src/login.rs), for computers without that Brainstem:
 * it is borrowed after it, so whoever signed in to the app need not do it again.
 *
 * Path: OPENRAPPTER_BRAINSTEM_TOKEN_FILE, else ~/.brainstem/src/rapp_brainstem/.copilot_token.
 * Off switch: OPENRAPPTER_BORROW_BRAINSTEM=0 (or "false").
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { HOME_DIR } from '../env.js';

export function borrowedTokenPath(): string {
  return process.env.OPENRAPPTER_BRAINSTEM_TOKEN_FILE
    || path.join(os.homedir(), '.brainstem', 'src', 'rapp_brainstem', '.copilot_token');
}

export const appTokenPath = () => path.join(HOME_DIR, 'mind', 'brainstem', '.copilot_token');

export function brainstemSharingEnabled(): boolean {
  const flag = (process.env.OPENRAPPTER_BORROW_BRAINSTEM ?? '').trim().toLowerCase();
  return flag !== '0' && flag !== 'false';
}

export function readBorrowedBrainstemToken(): string | null {
  if (!brainstemSharingEnabled()) return null;
  // A file named by hand is the only one meant.
  const files = process.env.OPENRAPPTER_BRAINSTEM_TOKEN_FILE ? [borrowedTokenPath()] : [borrowedTokenPath(), appTokenPath()];
  for (const file of files) { const token = tokenIn(file); if (token) return token; }
  return null;
}

function tokenIn(file: string): string | null {
  try {
    const raw = fs.readFileSync(file, 'utf-8').trim();
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as { access_token?: unknown };
      const token = typeof parsed.access_token === 'string' ? parsed.access_token.trim() : '';
      return token || null;
    }
    return raw.split(/\s/)[0] || null;
  } catch {
    return null;
  }
}

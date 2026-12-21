/**
 * Borrow the global RAPP Brainstem's Copilot sign-in.
 *
 * When OpenRappter's own GitHub sign-in is missing or rejected, the brainstem
 * installed by rapp-installer may already be signed in on this machine. Its
 * token file is read fresh on every call and never copied or refreshed here:
 * the brainstem owns it and keeps it current.
 *
 * Path: OPENRAPPTER_BRAINSTEM_TOKEN_FILE, else ~/.brainstem/src/rapp_brainstem/.copilot_token.
 * Off switch: OPENRAPPTER_BORROW_BRAINSTEM=0 (or "false").
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

export function borrowedTokenPath(): string {
  return process.env.OPENRAPPTER_BRAINSTEM_TOKEN_FILE
    || path.join(os.homedir(), '.brainstem', 'src', 'rapp_brainstem', '.copilot_token');
}

export function brainstemSharingEnabled(): boolean {
  const flag = (process.env.OPENRAPPTER_BORROW_BRAINSTEM ?? '').trim().toLowerCase();
  return flag !== '0' && flag !== 'false';
}

export function readBorrowedBrainstemToken(): string | null {
  if (!brainstemSharingEnabled()) return null;
  try {
    const raw = fs.readFileSync(borrowedTokenPath(), 'utf-8').trim();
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

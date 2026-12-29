import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { HOME_DIR, ENV_FILE, changeEnv, loadEnv } from './env.js';
import { AuthProfileStore, fetchGitHubUsername } from './auth/profiles.js';
import { localSettings } from './providers/local-settings.js';

const execAsync = promisify(exec);

const CREDENTIALS_DIR = path.join(HOME_DIR, 'credentials');
const GITHUB_TOKEN_FILE = path.join(CREDENTIALS_DIR, 'github-token.json');
const AUTH_PROFILES_FILE = path.join(HOME_DIR, 'auth-profiles.json');

interface CachedGitHubToken {
  token: string;
  savedAt: number;
  source: 'device_code' | 'manual' | 'env' | 'gh_cli';
}

/** Load a cached GitHub token from the credentials file */
export function loadCachedGitHubToken(): string | null {
  try {
    const data = fs.readFileSync(GITHUB_TOKEN_FILE, 'utf-8');
    const cached = JSON.parse(data) as CachedGitHubToken;
    if (typeof cached.token === 'string' && cached.token.length > 0) {
      return cached.token;
    }
  } catch { /* no cached token */ }
  return null;
}

/** The token of the last sign-in here. One that was only found somewhere and kept is none. */
function signedIn(): string | undefined {
  try {
    const { token, source } = JSON.parse(fs.readFileSync(GITHUB_TOKEN_FILE, 'utf-8')) as CachedGitHubToken;
    return source === 'device_code' && token ? token : undefined;
  } catch { return undefined; }
}

/** Load a token from auth-profiles.json (saved by device-code flow via auth.login RPC) */
export function loadAuthProfileToken(): string | null {
  try {
    const data = fs.readFileSync(AUTH_PROFILES_FILE, 'utf-8');
    const profiles = JSON.parse(data) as Array<{
      provider?: string;
      token?: string;
      default?: boolean;
    }>;
    // Look for the default copilot profile first
    const defaultCopilot = profiles.find(
      (p) => p.provider === 'copilot' && p.default && typeof p.token === 'string' && p.token.length > 10
    );
    if (defaultCopilot?.token) return defaultCopilot.token;
    // Fall back to any copilot profile with a real token
    const anyCopilot = profiles.find(
      (p) => p.provider === 'copilot' && typeof p.token === 'string' && p.token.length > 10
    );
    if (anyCopilot?.token) return anyCopilot.token;
  } catch { /* no auth profiles */ }
  return null;
}

/** Save a GitHub token to the credentials file */
export function saveGitHubToken(token: string, source: CachedGitHubToken['source']): boolean {
  try {
    fs.mkdirSync(CREDENTIALS_DIR, { recursive: true, mode: 0o700 });
    const payload: CachedGitHubToken = { token, savedAt: Date.now(), source };
    fs.writeFileSync(GITHUB_TOKEN_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 });
    return true;
  } catch { return false; }
}

const signIns = ['GITHUB_TOKEN', 'COPILOT_GITHUB_TOKEN'];

/**
 * The account that was picked also answers after a restart. A copy in .env that was one of these accounts becomes this one.
 * Another token there is somebody's own, for example for git, and stays.
 */
export async function useSignIn(token: string): Promise<void> {
  const ours = new Set([loadCachedGitHubToken(), ...new AuthProfileStore().list('copilot').map(p => p.token)]);
  saveGitHubToken(token, 'device_code');
  // The installer writes COPILOT_GITHUB_TOKEN with what a sign-in gives (ghu_, gho_). One that somebody made themselves looks other.
  const isOurs = (key: string, value: string) => ours.has(value) || key === 'COPILOT_GITHUB_TOKEN' && /^gh[uo]_/.test(value);
  const kept = await loadEnv(), change = signIns.filter(key => kept[key] && kept[key] !== token && isOurs(key, kept[key]));
  if (change.length) await changeEnv(Object.fromEntries(change.map(key => [key, token])));
  for (const key of signIns) if (process.env[key] && (ours.has(process.env[key]!) || change.includes(key) && process.env[key] === kept[key])) process.env[key] = token;
  const first = process.env.COPILOT_GITHUB_TOKEN ?? (change.includes('COPILOT_GITHUB_TOKEN') ? token : kept.COPILOT_GITHUB_TOKEN);
  if (first && first !== token) {
    console.warn('COPILOT_GITHUB_TOKEN is set to another sign-in. After a restart that one answers, not the account you picked. Take it out to change that.');
  }
}

/** Take the saved copies of this one sign-in away. A sign-in of another account, or of another program, stays. */
export async function forgetSignIn(token: string): Promise<void> {
  if (loadCachedGitHubToken() === token) fs.rmSync(GITHUB_TOKEN_FILE, { force: true });
  const kept = await loadEnv(), gone = signIns.filter(key => kept[key] === token);
  if (gone.length) await changeEnv(Object.fromEntries(gone.map(key => [key, undefined])));
  for (const key of signIns) if (process.env[key] === token) delete process.env[key];
}

export async function saveDeviceLogin(token: string): Promise<void> {
  try { await useSignIn(token); } catch { /* the .env copies stay best-effort, as below */ }
  if (loadCachedGitHubToken() !== token) throw new Error('Failed to save GitHub credentials');
  // The token file is what sign-in needs; the profile (web UI) and .env copies stay best-effort, as before.
  try {
    new AuthProfileStore().add({
      id: `copilot-${Date.now()}`, provider: 'copilot', type: 'device-code', token, default: true,
    });
  } catch { /* non-fatal */ }
  // Somebody's own token there, for git, stays. The token file is asked before it anyway.
  try { if (!(await loadEnv()).GITHUB_TOKEN) await changeEnv({ GITHUB_TOKEN: token }); } catch { /* non-fatal */ }
  // Last, because it can take a while: everything is saved by now, whatever happens meanwhile.
  try {
    const name = await fetchGitHubUsername(token);
    if (name) new AuthProfileStore().nameByToken('copilot', token, name);
  } catch { /* the number stays */ }
}

/**
 * A gateway that runs uses a sign-in made meanwhile, by `openrappter login`, `onboard` or a phone, without a restart. Only a real
 * sign-in, not a token that some command found and kept, and only once Copilot takes it: the one in use may work, and this one not.
 */
export function watchSignIn(now: () => string | undefined, use: (token: string) => void, every = 2000, again = 60_000): () => void {
  let known = signedIn(), open: string | undefined, left = 0, next = 0, busy = false;
  const look = async () => {
    const token = signedIn();
    if (token !== known) { known = open = token; left = 5; next = 0; }
    if (!open || open === now()) { open = undefined; return; }
    if (Date.now() < next) return;
    // Somebody's own goes first, as after a restart. The sign-in changes the one in .env a moment after its file, so this is looked at a few times.
    const first = (await loadEnv()).COPILOT_GITHUB_TOKEN ?? process.env.COPILOT_GITHUB_TOKEN;
    if (first && first !== open) { if (!--left) open = undefined; return; }
    const { CopilotAccessDenied, resolveCopilotApiToken } = await import('./providers/copilot-token.js');
    try { await resolveCopilotApiToken({ githubToken: open, skipCache: true }); } catch (error) {
      if (error instanceof CopilotAccessDenied) open = undefined; else next = Date.now() + again; // Without a network nobody knows yet.
      return;
    }
    if (signedIn() !== open) return;
    use(open); open = undefined;
  };
  const timer = setInterval(() => { if (busy) return; busy = true; void look().catch(() => {}).finally(() => { busy = false; }); }, every);
  timer.unref();
  return () => clearInterval(timer);
}

/** Check if Copilot is available via direct token exchange (no CLI needed) */
export async function hasCopilotAvailable(): Promise<boolean> {
  const token = await resolveGithubToken();
  return token !== null;
}

/**
 * Resolve a GitHub token from (in priority order):
 * 1. COPILOT_GITHUB_TOKEN env var (explicit Copilot token always wins)
 * 2. Cached credentials file (~/.openrappter/credentials/github-token.json)
 * 3. Auth profiles store (~/.openrappter/auth-profiles.json — copilot provider)
 * 4. ~/.openrappter/.env file (saved by onboard/installer device code flow)
 * 5. The global RAPP Brainstem's sign-in (~/.brainstem/…/.copilot_token), borrowed read-only
 * 6. GH_TOKEN / GITHUB_TOKEN env vars (may be from gh CLI — different OAuth app)
 * 7. gh CLI token (least preferred — usually doesn't have Copilot access)
 *
 * Note: Steps 2-4 are prioritized over generic env vars because the
 * onboard/installer device code flow produces tokens with Copilot access,
 * while GH_TOKEN/GITHUB_TOKEN from gh CLI typically do not.
 */
/** Not a token that merely lies around: that one has to show first that Copilot takes it. */
const OWN_SIGN_IN = /^env(?:-file)?:COPILOT_|^credentials$|^auth-profile$|^brainstem$/;
let borrowNoticeShown = false;
/** Where the last token resolveGithubToken() returned came from ('brainstem' means borrowed: never save it). */
let lastTokenSource: string | null = null;
export function lastResolvedTokenSource(): string | null { return lastTokenSource; }

export async function resolveGithubToken(): Promise<string | null> {
  lastTokenSource = null;
  // Collect all candidate tokens in priority order, validate the first one that works
  const candidates: { token: string; source: string }[] = [];

  // 1. Explicit Copilot token always wins
  if (process.env.COPILOT_GITHUB_TOKEN) {
    candidates.push({ token: process.env.COPILOT_GITHUB_TOKEN, source: 'env:COPILOT_GITHUB_TOKEN' });
  }

  // 2. Cached credentials file (saved by device code flow or onboard)
  const cached = loadCachedGitHubToken();
  if (cached) candidates.push({ token: cached, source: 'credentials' });

  // 3. Auth profiles store (saved by auth.login RPC or web UI device-code flow)
  const profileToken = loadAuthProfileToken();
  if (profileToken) candidates.push({ token: profileToken, source: 'auth-profile' });

  // 4. ~/.openrappter/.env file (saved by installer/onboard — has Copilot access)
  try {
    const data = fs.readFileSync(ENV_FILE, 'utf-8');
    for (const line of data.split(/\r?\n/)) {
      const trimmed = line.trim();
      const prefixes = ['COPILOT_GITHUB_TOKEN=', 'GITHUB_TOKEN='];
      for (const prefix of prefixes) {
        if (trimmed.startsWith(prefix)) {
          let val = trimmed.slice(prefix.length).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (val.length > 0) {
            candidates.push({ token: val, source: `env-file:${prefix.replace('=', '')}` });
          }
        }
      }
    }
  } catch { /* no .env file */ }

  // 5. Borrow the global RAPP Brainstem's sign-in (read-only, never copied)
  const { readBorrowedBrainstemToken } = await import('./providers/borrowed-token.js');
  const borrowed = readBorrowedBrainstemToken();
  if (borrowed) candidates.push({ token: borrowed, source: 'brainstem' });

  // 6. Generic env vars (may not have Copilot access)
  const envToken = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  if (envToken) candidates.push({ token: envToken, source: 'env:GH_TOKEN|GITHUB_TOKEN' });

  // 7. gh CLI token (least preferred — usually different OAuth app)
  try {
    const { stdout } = await execAsync('gh auth token', { windowsHide: true, timeout: 8000, killSignal: 'SIGKILL' });
    if (stdout.trim()) candidates.push({ token: stdout.trim(), source: 'gh-cli' });
  } catch { /* gh not available, or it hangs: every question waits for this */ }

  // Deduplicate by token value, preserving priority order
  const seen = new Set<string>();
  const unique = candidates.filter(c => {
    if (seen.has(c.token)) return false;
    seen.add(c.token);
    return true;
  });

  // Try each candidate — validate with Copilot API, return first that works
  const { CopilotAccessDenied, resolveCopilotApiToken } = await import('./providers/copilot-token.js');
  for (const candidate of unique) {
    try {
      await resolveCopilotApiToken({ githubToken: candidate.token });
      // This token works — sync it to all sources so they stay consistent.
      // A borrowed brainstem token is never copied: the brainstem refreshes it.
      lastTokenSource = candidate.source;
      if (candidate.source === 'brainstem') {
        if (!borrowNoticeShown) console.error('🦖 Using the global brainstem\'s Copilot sign-in');
        borrowNoticeShown = true;
      } else if (candidate.token !== cached) { // One that is there already keeps its source: a sign-in stays one.
        saveGitHubToken(candidate.token, candidate.source === 'gh-cli' ? 'gh_cli' : candidate.source === 'auth-profile' ? 'manual' : 'env');
      }
      return candidate.token;
    } catch (error) {
      // Refused: the next one. Without a network nobody knows, so their own sign-in stays, and no other token is saved over it.
      if (!(error instanceof CopilotAccessDenied) && OWN_SIGN_IN.test(candidate.source)) {
        lastTokenSource = candidate.source;
        return candidate.token;
      }
    }
  }

  // Every discovered token failed the Copilot exchange. Returning one would
  // trap callers in a permanent 401 loop instead of triggering re-auth.
  return null;
}

/**
 * Run inline device code auth when no cached token exists.
 * Saves the token to credentials file and .env for future use.
 * Returns the token or null if the flow was skipped/failed.
 */
export async function autoAuthIfNeeded(options?: {
  silent?: boolean;
}): Promise<string | null> {
  const existing = await resolveGithubToken();
  if (existing) {
    // Validate the existing token actually works with Copilot
    try {
      const { resolveCopilotApiToken } = await import('./providers/copilot-token.js');
      await resolveCopilotApiToken({ githubToken: existing });
      // Token is valid — save it to the credentials file if not already there, unless it is the brainstem's:
      // a borrowed sign-in is read fresh every time and never copied (the brainstem owns and refreshes it).
      if (!loadCachedGitHubToken() && lastTokenSource !== 'brainstem') {
        saveGitHubToken(existing, 'env');
      }
      return existing;
    } catch {
      // Token exists but doesn't work with Copilot — fall through to re-auth
      if (!options?.silent) {
        console.warn('🦖 Cached GitHub token rejected by Copilot API — re-authenticating…');
      }
    }
  }

  // With a model on the person's own machine nobody has to sign in; `openrappter onboard` still offers it.
  if (localSettings()) return null;

  // No TTY = can't do interactive auth
  if (!process.stdin.isTTY) {
    return null;
  }

  try {
    const { deviceCodeLogin } = await import('./providers/copilot-auth.js');
    const chalk = (await import('chalk')).default;

    if (!options?.silent) {
      console.log('\n🦖 GitHub Copilot authentication required (one-time setup)\n');
    }

    const token = await deviceCodeLogin((code, url) => {
      console.log(`  Open:  ${chalk.cyan(url)}`);
      console.log(`  Code:  ${chalk.bold(code)}\n`);
      // Try to open browser
      const openCmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
      execAsync(`${openCmd} ${url}`).catch(() => {});
      console.log('  Waiting for authorization…');
    });

    await saveDeviceLogin(token);

    if (!options?.silent) {
      console.log(chalk.green('\n  ✓ Authenticated! Token cached locally.\n'));
    }

    return token;
  } catch (err) {
    if (!options?.silent) {
      console.warn(`🦖 Auth failed: ${(err as Error).message}`);
      console.warn("🦖 Run 'openrappter onboard' for full setup.\n");
    }
    return null;
  }
}

export async function validateTelegramToken(token: string): Promise<{ valid: boolean; username?: string; error?: string }> {
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = await resp.json() as { ok: boolean; result?: { username?: string }; description?: string };
    if (data.ok && data.result) {
      return { valid: true, username: data.result.username };
    }
    return { valid: false, error: data.description || 'Invalid token' };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

import type { Command } from 'commander';
import { existsSync } from 'node:fs';
import { initiateOAuthFlow } from '../auth/oauth.js';
import { loadAuthProfileToken, loadCachedGitHubToken, saveDeviceLogin } from '../copilot-check.js';
import { loadEnv } from '../env.js';
import { create, expire, listUnanswered, notifyCommand, readAnswer, withdraw } from '../needs/index.js';
import { relaySetting } from '../lan/cards.js';
import { homeDir, save } from '../lan/peers.js';
import { CopilotAccessDenied, resolveCopilotApiToken } from '../providers/copilot-token.js';
import { borrowedTokenPath, brainstemSharingEnabled, readBorrowedBrainstemToken } from '../providers/borrowed-token.js';
import { DeviceCodeExpired, deviceCodeLogin } from '../providers/copilot-auth.js';
import { thisMachine } from '../visits/index.js';

async function closeSignIns(reason: string) {
  let replaced = false;
  for (const card of await listUnanswered()) {
    if (card.source !== 'github-login' || card.closedReason) continue;
    await expire(card.id, card.expires != null && card.expires <= Date.now() / 1000 ? 'expired' : reason);
    replaced = true;
  }
  return replaced;
}

async function signInCard(app: string, code: string, url: string, ttl: number, retry = false) {
  const replaced = await closeSignIns('superseded');
  // Phone-first: the link is tappable and the code sits alone on its line, so a long-press copies just the code.
  // (GitHub's device flow has no pre-filled verification_uri_complete.)
  const ctx = `Tap ${url} and paste this code:\n${code}\nThen reply 1 here.`;
  const title = retry || replaced ? 'New code (the last one expired)' : `Sign ${app} in on ${thisMachine()}`;
  const card = await create(title, ['I approved it'], { class: 'other', ctx, ttl, source: 'github-login' });
  const relay = !notifyCommand() && relaySetting(homeDir()).peer;
  console.log(`… waiting for sign-in (${relay ? `card queued for ${relay.name}` : 'approval card created'})`);
  console.log(ctx);
  return card;
}

export function shareWithBrainstem(token: string, refreshToken?: string) {
  if (process.env.OPENRAPPTER_PACK === '1' && existsSync(borrowedTokenPath())) return;
  save(borrowedTokenPath(), JSON.stringify({ access_token: token, refresh_token: refreshToken }));
}

async function reuseLogin(share: boolean) {
  const borrowed = readBorrowedBrainstemToken();
  const env = await loadEnv();
  const tokens = [borrowed, loadCachedGitHubToken(), loadAuthProfileToken(), env.COPILOT_GITHUB_TOKEN, env.GITHUB_TOKEN];
  for (const githubToken of new Set(tokens)) {
    if (!githubToken) continue;
    try {
      // A cached Copilot session can belong to a different GitHub credential.
      await resolveCopilotApiToken({ githubToken, skipCache: true });
    } catch (error) {
      if (error instanceof CopilotAccessDenied) continue;
      throw new Error('Could not verify GitHub sign-in. Check the connection.');
    }
    if (share && githubToken !== borrowed) shareWithBrainstem(githubToken);
    await closeSignIns('already signed in');
    console.log('✓ Already signed in.');
    return true;
  }
  return false;
}

export async function remoteLogin(share = false): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let cardId: string | undefined;
    let refreshToken: string | undefined;
    try {
      const token = await deviceCodeLogin(async (code, url, ttl) => {
        const card = await signInCard('OpenRappter', code, url, ttl, attempt > 0);
        cardId = card.id;
      }, { onRefreshToken: value => { refreshToken = value; } });
      await saveDeviceLogin(token);
      if (share) shareWithBrainstem(token, refreshToken);
      console.log('✓ Signed in to GitHub.');
      return;
    } catch (error) {
      const expired = error instanceof DeviceCodeExpired;
      if (cardId && !await readAnswer(cardId)) {
        await expire(cardId, expired ? 'expired' : 'sign-in stopped');
        cardId = undefined;
      }
      if (!share || !expired || attempt > 0) throw error;
    } finally {
      if (cardId) await withdraw(cardId);
    }
  }
}

const SUPPORTED_PROVIDERS = [
  'slack',
  'discord',
  'google',
  'microsoft',
  'github',
  'notion',
  'linear',
];

export function registerLoginCommand(program: Command): void {
  program
    .command('login [provider]')
    .description('Sign in with GitHub, or with another service that you name')
    .option('--remote', 'Sign in to GitHub using a device code and an approval card')
    .option('--if-needed', 'Reuse an existing OpenRappter or Brainstem sign-in')
    .option('--share-brainstem', 'Share the installer sign-in with the local Brainstem')
    .option('--brainstem-code <code>', 'Show the Brainstem installer device code as a card')
    .option('-p, --port <port>', 'Local server port for callback', '18791')
    .action(async (provider: string | undefined, options: { port?: string; remote?: boolean; ifNeeded?: boolean; brainstemCode?: string; shareBrainstem?: boolean }) => {
      if (options.remote) {
        if (provider && provider.toLowerCase() !== 'github') throw new Error('--remote supports GitHub only');
        if (options.brainstemCode) {
          if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(options.brainstemCode)) throw new Error('Invalid Brainstem device code');
          await signInCard('Brainstem', options.brainstemCode, 'https://github.com/login/device', 300);
          return;
        }
        const share = !!options.shareBrainstem && brainstemSharingEnabled();
        if (options.ifNeeded && await reuseLogin(share)) return;
        return remoteLogin(share);
      }
      if (!provider) {
        if (options.shareBrainstem || options.brainstemCode) throw new Error('--share-brainstem and --brainstem-code go with --remote');
        if (options.ifNeeded && await reuseLogin(false)) return;
        if (!process.stdin.isTTY) throw new Error('Nobody is at this terminal to sign in. From your phone: openrappter login --remote');
        if (await (await import('../chat.js')).inlineAuth()) console.log('If its service runs, it uses this sign-in after: openrappter gateway restart');
        else process.exitCode = 1;
        return;
      }
      if (!SUPPORTED_PROVIDERS.includes(provider.toLowerCase())) {
        console.error(
          `Unsupported provider: ${provider}\nSupported: ${SUPPORTED_PROVIDERS.join(', ')}`
        );
        process.exit(1);
      }

      const port = parseInt(options.port || '18791', 10);
      console.log(`\nInitiating OAuth flow for ${provider}...`);

      try {
        await initiateOAuthFlow(provider, { port });
        console.log('\n\x1b[32mAuthentication successful!\x1b[0m');
        console.log('\nCredentials have been saved to your config.');
      } catch (err) {
        console.error('\n\x1b[31mAuthentication failed:\x1b[0m', err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });
}

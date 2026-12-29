import type { Command } from 'commander';
import { existsSync } from 'node:fs';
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

/** There is one account to sign in with. What somebody who names another one is after, and where that is. */
function noSuchLogin(name: string): string {
  const word = name.toLowerCase(), key = (keys: string, then: string) =>
    `${name} needs no sign-in here, but a key: put ${keys} into the file .env in ~/.openrappter, then run openrappter gateway restart. ${then}`;
  if (word === 'telegram') return key('TELEGRAM_BOT_TOKEN', 'After that, open the link on the Channels page, and you can talk to it there.');
  if (word === 'discord') return key('DISCORD_BOT_TOKEN', 'Then it can send messages there.');
  if (word === 'slack') return key('SLACK_BOT_TOKEN and SLACK_APP_TOKEN', 'Then it can send messages there.');
  const thinks = ['openai', 'chatgpt', 'anthropic', 'claude', 'gemini', 'ollama', 'qwen'].includes(word);
  return `OpenRappter signs in with GitHub only: openrappter login${thinks ? '. To think with a model on this computer instead: openrappter local setup' : ''}`;
}

export function registerLoginCommand(program: Command): void {
  program
    .command('login [service]')
    .description('Sign in with GitHub')
    .option('--remote', 'Sign in to GitHub using a device code and an approval card')
    .option('--if-needed', 'Reuse an existing OpenRappter or Brainstem sign-in')
    .option('--share-brainstem', 'Share the installer sign-in with the local Brainstem')
    .option('--brainstem-code <code>', 'Show the Brainstem installer device code as a card')
    .action(async (service: string | undefined, options: { remote?: boolean; ifNeeded?: boolean; brainstemCode?: string; shareBrainstem?: boolean }) => {
      if (service && !['github', 'copilot'].includes(service.toLowerCase())) throw new Error(noSuchLogin(service));
      if (options.remote) {
        if (options.brainstemCode) {
          if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(options.brainstemCode)) throw new Error('Invalid Brainstem device code');
          await signInCard('Brainstem', options.brainstemCode, 'https://github.com/login/device', 300);
          return;
        }
        const share = !!options.shareBrainstem && brainstemSharingEnabled();
        if (options.ifNeeded && await reuseLogin(share)) return;
        return remoteLogin(share);
      }
      if (options.shareBrainstem || options.brainstemCode) throw new Error('--share-brainstem and --brainstem-code go with --remote');
      if (options.ifNeeded && await reuseLogin(false)) return;
      if (!process.stdin.isTTY) throw new Error('Nobody is at this terminal to sign in. From your phone: openrappter login --remote');
      if (!await (await import('../chat.js')).inlineAuth()) process.exitCode = 1;
    });
}

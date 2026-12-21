import type { Command } from 'commander';
import { initiateOAuthFlow } from '../auth/oauth.js';
import { loadCachedGitHubToken, saveDeviceLogin } from '../copilot-check.js';
import { create, withdraw } from '../needs/index.js';
import { resolveCopilotApiToken } from '../providers/copilot-token.js';
import { readBorrowedBrainstemToken } from '../providers/borrowed-token.js';
import { deviceCodeLogin } from '../providers/copilot-auth.js';
import { thisMachine } from '../visits/index.js';

async function signInCard(app: string, code: string, url: string, ttl: number) {
  const ctx = `Open ${url} and enter ${code} to authorize GitHub sign-in.`;
  console.log(ctx);
  return create(`Sign ${app} in on ${thisMachine()}`, ['I approved it'], { ctx, ttl, source: 'github-login' });
}

export async function remoteLogin(): Promise<void> {
  let cardId: string | undefined;
  try {
    const token = await deviceCodeLogin(async (code, url, ttl) => {
      const card = await signInCard('OpenRappter', code, url, ttl);
      cardId = card.id;
    });
    await saveDeviceLogin(token);
    console.log('Signed in to GitHub.');
  } finally {
    if (cardId) await withdraw(cardId);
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
    .description('Authenticate with a provider via OAuth')
    .option('--remote', 'Sign in to GitHub using a device code and an approval card')
    .option('--if-needed', 'Reuse an existing OpenRappter or Brainstem sign-in')
    .option('--brainstem-code <code>', 'Show the Brainstem installer device code as a card')
    .option('-p, --port <port>', 'Local server port for callback', '18791')
    .action(async (provider: string | undefined, options: { port?: string; remote?: boolean; ifNeeded?: boolean; brainstemCode?: string }) => {
      if (options.remote) {
        if (provider && provider.toLowerCase() !== 'github') throw new Error('--remote supports GitHub only');
        if (options.brainstemCode) {
          if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(options.brainstemCode)) throw new Error('Invalid Brainstem device code');
          await signInCard('Brainstem', options.brainstemCode, 'https://github.com/login/device', 600);
          return;
        }
        if (options.ifNeeded) {
          const githubToken = loadCachedGitHubToken() ?? readBorrowedBrainstemToken();
          if (githubToken && await resolveCopilotApiToken({ githubToken }).catch(() => null)) {
            return console.log('Already signed in.');
          }
        }
        return remoteLogin();
      }
      if (!provider) throw new Error('Use login <provider> or login --remote');
      if (!SUPPORTED_PROVIDERS.includes(provider.toLowerCase())) {
        console.error(
          `Unsupported provider: ${provider}\nSupported: ${SUPPORTED_PROVIDERS.join(', ')}`
        );
        process.exit(1);
      }

      const port = parseInt(options.port || '18791', 10);
      console.log(`\nInitiating OAuth flow for ${provider}...`);

      try {
        const result = await initiateOAuthFlow(provider, { port });
        console.log('\n\x1b[32mAuthentication successful!\x1b[0m');
        console.log(`\nAccess token: ${result.accessToken.substring(0, 20)}...`);
        if (result.refreshToken) {
          console.log(`Refresh token: ${result.refreshToken.substring(0, 20)}...`);
        }
        console.log('\nCredentials have been saved to your config.');
      } catch (err) {
        console.error('\n\x1b[31mAuthentication failed:\x1b[0m', err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });
}

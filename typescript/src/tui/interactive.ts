/**
 * Standalone interactive chat using Assistant directly.
 * No gateway, no WebSocket, no blessed — just readline + streaming.
 */

import chalk from 'chalk';
import readline from 'readline';
import { forSpeech, speakAloud } from '../channels/speak.js';
import type { Assistant } from '../agents/Assistant.js';

export interface InteractiveChatOptions {
  assistant: Assistant;
  emoji?: string;
  name?: string;
  version?: string;
}

export function handleCommand(
  input: string,
  assistant: Assistant,
  conversationKey: string,
): string | 'quit' | null {
  const cmd = input.slice(1).split(/\s+/)[0].toLowerCase();
  switch (cmd) {
    case 'quit':
    case 'exit':
    case 'q':
      return 'quit';
    case 'help':
      return '  /help  — this\n  /new   — new conversation\n  /quit  — exit';
    case 'new':
    case 'reset':
      assistant.clearConversation(conversationKey);
      return chalk.yellow('New conversation started.');
    default:
      return chalk.yellow(`Unknown command: /${cmd}`);
  }
}

export async function startInteractiveChat(opts: InteractiveChatOptions): Promise<void> {
  const { assistant, emoji = '🦖', name = 'openrappter', version = '' } = opts;
  const conversationKey = `interactive_${Date.now()}`;

  const header = `${emoji} ${name}${version ? ` v${version}` : ''} ${chalk.dim('• /help • /quit')}`;
  console.log(`\n${header}\n`);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  let left = false;
  rl.on('close', () => { if (!left) console.log(`\n\nGoodbye! ${emoji}\n`); }); // Ctrl-D and Ctrl-C.

  const prompt = (): void => {
    rl.question(chalk.cyan('You: '), async (input) => {
      const trimmed = input.trim();
      if (!trimmed) {
        prompt();
        return;
      }

      if (trimmed.startsWith('/')) {
        const result = handleCommand(trimmed, assistant, conversationKey);
        if (result === 'quit') {
          console.log(`\nGoodbye! ${emoji}\n`);
          left = true;
          rl.close();
          return;
        }
        if (result) console.log(result);
        prompt();
        return;
      }

      process.stdout.write(chalk.green(`\n${emoji}: `));
      try {
        let fullResponse = '';
        const result = await assistant.getResponseStreaming(
          trimmed,
          (delta) => {
            process.stdout.write(delta);
            fullResponse += delta;
          },
          conversationKey,
        );
        process.stdout.write('\n\n');
        for (const log of result.agentLogs) {
          console.log(chalk.dim(`  ${log.slice(0, 200)}`));
        }

        // TTS: speak the response on macOS using `say`
        if (process.platform === 'darwin' && fullResponse.length > 0) {
          // Strip |||VOICE||| marker — use voice-specific text if present, otherwise the full response
          let ttsText = fullResponse;
          const voiceIdx = ttsText.indexOf('|||VOICE|||');
          if (voiceIdx !== -1) {
            ttsText = ttsText.substring(voiceIdx + 11).trim();
          }
          ttsText = forSpeech(ttsText);
          if (ttsText.length > 5) {
            void speakAloud(ttsText);
          }
        }
      } catch (err) {
        process.stdout.write('\n');
        console.log(chalk.red(`Error: ${(err as Error).message}`));
        console.log('');
      }
      prompt();
    });
  };
  prompt();
}

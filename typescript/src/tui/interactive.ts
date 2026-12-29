/**
 * Standalone interactive chat using Assistant directly.
 * No gateway, no WebSocket, no blessed — just readline + streaming.
 */

import chalk from 'chalk';
import readline from 'readline';
import { forSpeech, speakAloud } from '../channels/speak.js';
import type { Assistant } from '../agents/Assistant.js';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { withoutAi } from '../chat.js';
import { modelUnavailable } from '../gateway/later.js';

export interface InteractiveChatOptions {
  assistant: Assistant;
  /** What it can use when no AI answers. */
  agents?: Map<string, BasicAgent>;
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

/** What stands in the window when the AI did not answer. */
export async function whenNoAnswer(message: string, error: unknown, agents: Map<string, BasicAgent> = new Map()): Promise<string> {
  const why = error instanceof Error ? error.message : String(error);
  // It may have done what was asked, or half of it, before it broke off. Then nothing is done here: it could be done twice.
  const used = [...new Set(((error as { ran?: { tool: string }[] } | null)?.ran ?? []).map(step => step.tool))];
  if (used.length) return `${chalk.red(`Error: ${why}`)}\nBefore that the AI used ${used.join(', ')}. Look whether it is done before you ask again.`;
  const said = await withoutAi(message, agents, error).catch(() => undefined);
  if (said) return said;
  return chalk.red(`Error: ${why}`) + (modelUnavailable(error) && agents.size ? '\nWhat works without an AI: ask me "what can you do?"' : '');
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
      let fullResponse = '';
      try {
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
        // Where the AI broke off in the middle, what it said stands.
        console.log(fullResponse ? chalk.red(`\nError: ${(err as Error).message}`) : await whenNoAnswer(trimmed, err, opts.agents));
        console.log('');
      }
      prompt();
    });
  };
  prompt();
}

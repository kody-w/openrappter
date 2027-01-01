import { program } from 'commander';
import { spinner, confirm, isCancel } from '@clack/prompts';
import chalk from 'chalk';
import { exec, spawn } from 'child_process';
import { setPriority, userInfo } from 'node:os';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { AgentRegistry } from './agents/index.js';
import { stayForCards } from './agents/python.js';
import type { AgentInfo } from './agents/types.js';
import { changeEnv, ensureHomeDir, loadEnv, loadConfig, saveConfig, configFault, HOME_DIR, CONFIG_FILE, ENV_FILE } from './env.js';
import { autoAuthIfNeeded, lastTokenWasChecked, resolveGithubToken, watchSignIn } from './copilot-check.js';
import { closedNow, saysClosed } from './providers/closed-note.js';
import { chat, displayResult, isError, resetChatProvider, unanswered } from './chat.js';
import { BUILD, VERSION } from './version.js';
import { doorsEnabled } from './gateway/doors.js';
import { offering } from './agents/hands.js';
import { chatReply, drainLater, goOnAfterCards, modelUnavailable, remind, saveForLater } from './gateway/later.js';
import { BAR_OPEN_COMMAND, closedAppLine, installBarApp, isBarRunning, launchBar, resolveAppPath } from './cli/bar.js';
import { registerKeeperCommand } from './cli/keeper.js';
import { helpWords, readWords, refuseUnknownWords } from './words.js';
import { registerHatchCommand } from './cli/hatch.js';
import { registerTableCommand } from './cli/table.js';
import { registerWindowCommand } from './cli/window.js';
import { registerNeedsCommand } from './cli/needs.js';
import { registerVisitCommand } from './cli/visit.js';
import { registerBenchCommand } from './cli/bench.js';
import { registerLeaseCommand } from './cli/lease.js';
import { registerUpdateCommand } from './cli/update.js';
import { registerFindingsCommand } from './cli/findings.js';
import { registerRerunCommand } from './cli/rerun.js';
import { registerStoryCommand } from './cli/story.js';
import { beBorn, identity, learnedNow, pulse } from './story/index.js';
import { fetchGitHubUsername } from './gateway/methods/auth-methods.js';
import { homeDir } from './lan/peers.js';
import { registerAppCommand } from './cli/app.js';
import { registerBuilderCommand } from './cli/builder.js';
import { registerDeviceCommand } from './cli/device.js';
import { registerEstateCommand } from './cli/estate.js';
import { registerOnboardCommand } from './cli/onboard.js';
import { registerLocalCommand } from './cli/local.js';
import { localSettings } from './providers/local-settings.js';
import { asClaude } from './providers/claude-code.js';
import { rarNames, registerRarsCommand, runRar } from './cli/rars.js';
import { registerPackCommand } from './cli/pack.js';
import { registerAbsorbCommand } from './cli/absorb.js';
import { locations } from './lan/absorb.js';
import { leadFormation, listFormations, registerLanCommand, remoteTask } from './cli/lan.js';
import { registerLoginCommand } from './cli/login.js';
import { exactly } from './gateway/plain.js';
import { placeNames } from './names.js';
import { plainHelp, sayWhatIsMissing } from './help.js';
import { registerConnectCommand } from './cli/connect.js';
import { apart, registerToolsCommand, runTool, exitCode } from './cli/tools.js';
import { gatewayAlive, gatewayStatus, keepGateway, portHeld, recordCrashes, registerGatewayCommand, watchGatewayStop } from './cli/gateway.js';
import { registerDoctorCommand } from './cli/doctor.js';
import { olderBody } from './lan/holdings.js';
import { thisMachine } from './visits/index.js';

const execAsync = promisify(exec);

const EMOJI = '🦖';
const NAME = 'raptr';

// Initialize agent registry
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const registry = new AgentRegistry(path.join(__dirname, 'agents'));

// ═══════════════════════════════════════════════════════════════════════════════
// GATEWAY IN-PROCESS
// ═══════════════════════════════════════════════════════════════════════════════

/** The built control panel: beside the program (dist/ui), or where a developer built it. */
const controlPanel = () => [path.join(__dirname, 'ui'), path.resolve(__dirname, '../ui/dist'), path.resolve(__dirname, '../dist/ui')]
  .find(dir => fs.existsSync(path.join(dir, 'index.html'))) ?? path.join(__dirname, 'ui');

async function startGatewayInProcess(opts?: { silent?: boolean; webRoot?: string }): Promise<{ port: number; cleanup: () => Promise<void> }> {
  const { GatewayServer } = await import('./gateway/server.js');
  const { Assistant } = await import('./agents/Assistant.js');
  const { ChannelRegistry } = await import('./channels/registry.js');
  const { TelegramChannel } = await import('./channels/telegram.js');
  const { DiscordChannel } = await import('./channels/discord.js');
  const { WhatsAppChannel } = await import('./channels/whatsapp.js');
  const { getOrCreateStore } = await import('./gateway/methods/twin-methods.js');
  const { SlackChannel } = await import('./channels/slack.js');
  const { CLIChannel } = await import('./channels/cli.js');
  const { IMessageProxyChannel } = await import('./channels/imessage-proxy.js');
  const { mySkills, needs } = await import('./skills/bundled.js');
  const { keepRecent, recent } = await import('./logging/recent.js');
  keepRecent();

  const port = parseInt(process.env.OPENRAPPTER_PORT ?? '18790', 10);
  const token = process.env.OPENRAPPTER_TOKEN || undefined;
  const silent = opts?.silent ?? false;
  const log = (...args: unknown[]) => { if (!silent) console.log(...args); };

  const server = new GatewayServer({
    doors: await doorsEnabled(),
    port,
    bind: 'loopback',
    auth: token ? { mode: 'token', tokens: [token] } : { mode: 'none' },
    webRoot: opts?.webRoot,
  });

  // Create the Assistant powered by direct Copilot API (no CLI needed)
  const agents = await registry.getAllAgents();

  // Auto-authenticate: try cached token first, then inline device code flow
  const githubToken = await autoAuthIfNeeded({ silent: opts?.silent });
  // Without a sign-in nothing can answer. With one, only an answer shows that it does: there may be no credits.
  if (!githubToken && !localSettings()) (await import('./gateway/model-state.js')).markModel(false);
  if (githubToken) {
    log(lastTokenWasChecked() ? `${EMOJI} Copilot token validated` : `${EMOJI} Signed in to GitHub Copilot, but it cannot be reached just now`);
  } else if (localSettings()) {
    log(`${EMOJI} No GitHub sign-in: the local model answers`);
  } else {
    console.warn(`${EMOJI} No GitHub token found. Run 'raptr onboard' to set up Copilot.`);
  }

  const assistant = new Assistant(agents, {
    name: NAME,
    description: 'a helpful local-first AI assistant with shell, memory, and skill agents',
    model: process.env.OPENRAPPTER_MODEL,
    githubToken: githubToken ?? undefined,
    workspaceDir: process.env.OPENRAPPTER_WORKSPACE_DIR,
  });

  // Set up RappterManager — multi-soul brainstem with persisted souls
  const { RappterManager } = await import('./gateway/rappter-manager.js');
  const { SoulStore } = await import('./gateway/soul-store.js');
  const rappterManager = new RappterManager(agents, new SoulStore());
  rappterManager.thinksWith = () => ({ githubToken: assistant.getGithubToken(), model: assistant.getModel() });
  await rappterManager.loadSoul({
    id: 'default',
    name: NAME,
    description: 'Default rappter soul — backward-compatible assistant',
    emoji: EMOJI,
  });
  try {
    const restored = await rappterManager.restoreSouls();
    if (restored.restored.length > 0) {
      log(`${EMOJI} Restored ${restored.restored.length} persisted soul(s): ${restored.restored.join(', ')}`);
    }
    for (const failure of restored.errors) {
      console.warn(`${EMOJI} Failed to restore soul '${failure.id}': ${failure.error}`);
    }
  } catch (err) {
    console.warn(`${EMOJI} Soul restore skipped: ${(err as Error).message}`);
  }
  server.setRappterManager(rappterManager);
  (await import('./estate/build.js')).estateHears.add(() => rappterManager.inStep()); // Made while this runs: known at once.

  // Set up channel registry — register all channels so they appear in the UI
  const channelRegistry = new ChannelRegistry();

  // Register all supported channels (they show as Offline until configured/connected)
  // The file and not what was in the environment at the start of some earlier run: somebody may have been forgotten since.
  const mayTalk = (await loadEnv()).TELEGRAM_ALLOWED_CHAT_IDS ?? process.env.TELEGRAM_ALLOWED_CHAT_IDS;
  const telegram = new TelegramChannel({
    token: process.env.TELEGRAM_BOT_TOKEN || '',
    // As long as no list was ever kept: the person that job results go to was named by the owner. A group is more than one person.
    allowedChatIds: (mayTalk ?? process.env.CRON_TELEGRAM_CHAT_ID?.match(/^\s*\d+\s*$/)?.[0] ?? '').split(',').map(s => s.trim()).filter(Boolean),
    remember: allowed => changeEnv({ TELEGRAM_ALLOWED_CHAT_IDS: allowed.join(',') }),
  });
  channelRegistry.register(telegram);
  channelRegistry.register(new DiscordChannel({ botToken: process.env.DISCORD_BOT_TOKEN || '' }));
  channelRegistry.register(new SlackChannel('slack', 'slack', { botToken: process.env.SLACK_BOT_TOKEN || '', appToken: process.env.SLACK_APP_TOKEN || '' }));
  channelRegistry.register(new WhatsAppChannel({}));
  channelRegistry.register(new CLIChannel());
  const imessageProxy = new IMessageProxyChannel(HOME_DIR);
  channelRegistry.register(imessageProxy);

  // ── iMessage channel (macOS — self-chat + contacts) ──
  const { IMessageChannel } = await import('./channels/imessage.js');
  const imessageSelfId = process.env.IMESSAGE_SELF_ID || '';
  const imessageAllowedContacts = (process.env.IMESSAGE_ALLOWED_CONTACTS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const imessageGroupChats = (process.env.IMESSAGE_GROUP_CHATS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const imessage = new IMessageChannel({
    mode: 'applescript',
    selfChatId: imessageSelfId || undefined,
    watchContacts: imessageAllowedContacts,
    watchGroups: imessageGroupChats,
    pollInterval: 3000,
  });

  // ── iMessage persona routing ──
  // IMESSAGE_PERSONAS format: "contact:name:emoji:description, ..."
  // e.g. "rex@example.com:Rex:🦕:a witty dinosaur companion, nova@example.com:Nova:🌟:a curious stargazer AI"
  // Contacts without a persona use the default assistant.
  const personaAssistants = new Map<string, { assistant: InstanceType<typeof Assistant>; emoji: string }>();
  const personaConfig = process.env.IMESSAGE_PERSONAS || '';
  if (personaConfig) {
    for (const entry of personaConfig.split(/,\s*/)) {
      const [contact, pName, pEmoji, ...descParts] = entry.split(':');
      if (!contact || !pName) continue;
      const pDesc = descParts.join(':') || `a unique AI persona named ${pName}`;
      const pAssistant = new Assistant(agents, {
        name: pName,
        description: pDesc,
        model: process.env.OPENRAPPTER_MODEL,
        githubToken: githubToken ?? undefined,
        workspaceDir: process.env.OPENRAPPTER_WORKSPACE_DIR,
      });
      personaAssistants.set(contact.toLowerCase(), { assistant: pAssistant, emoji: pEmoji || '🤖' });
      log(`${EMOJI} iMessage persona: ${pEmoji || '🤖'} ${pName} → ${contact}`);
    }
  }

  // Track which persona responds next in group chats (round-robin)
  let groupPersonaIndex = 0;
  const personaList = Array.from(personaAssistants.entries()); // [[contact, {assistant, emoji}], ...]

  // Real-time chat mode: per-conversation toggle via @ prefix
  // @ message → enter real-time mode (respond to everything)
  // Another @ message → exit real-time mode (go silent until next @)
  // Default: allowed contacts start in real-time mode (they opted in via config)
  const realtimeChatMode = new Map<string, boolean>();
  for (const contact of imessageAllowedContacts) {
    if (contact) realtimeChatMode.set(contact.toLowerCase(), true);
  }

  // The in-process SQLite/AppleScript poller is retained temporarily for source
  // migration only and cannot be activated in production.
  const legacyIMessageEnabled = false;
  if (
    legacyIMessageEnabled &&
    process.platform === 'darwin'
    && imessageSelfId
  ) {
    const { fromOutside } = await import('./gateway/elsewhere.js');
    imessage.onMessage((incoming) => fromOutside.run(true, async () => {
      try {
        const contactKey = (incoming.conversationId || '').toLowerCase();
        const isGroupChat = !!(incoming.metadata as any)?.isGroupChat;
        const rawContent = (incoming.content || '').trim();
        const isWalPlaceholder = !!(incoming.metadata as any)?.walMutation
          && rawContent.startsWith('[New iMessage');

        // ── @ toggle: real-time chat mode ──
        // WAL poller can't read content → auto-respond to everything
        const isAtMessage = !isWalPlaceholder && rawContent.startsWith('@');
        const convId = incoming.conversationId || contactKey;
        const wasRealtime = realtimeChatMode.get(convId) ?? false;

        if (isWalPlaceholder) {
          // WAL mode: always respond (can't filter by content)
          // Menu bar bridge handles @ toggle when FDA is available
          if (!wasRealtime) {
            realtimeChatMode.set(convId, true);
            log(`${EMOJI} iMessage [${convId}] WAL mode — auto real-time`);
          }
        } else if (isAtMessage) {
          if (wasRealtime) {
            // Exit real-time mode
            realtimeChatMode.set(convId, false);
            log(`${EMOJI} iMessage [${convId}] real-time chat OFF`);
            await imessage.send(convId, {
              channel: 'imessage',
              content: `${EMOJI} Real-time chat ended. Send @ to start again.`,
            });
            return;
          } else {
            // Enter real-time mode — strip the @ and process the message
            realtimeChatMode.set(convId, true);
            incoming.content = rawContent.slice(1).trim() || 'Hey';
            log(`${EMOJI} iMessage [${convId}] real-time chat ON`);
          }
        } else if (!wasRealtime) {
          // Not in real-time mode and no @ prefix → ignore
          log(`${EMOJI} iMessage [${convId}] skipped (not in real-time mode — send @ to start)`);
          return;
        }

        let activeAssistant: InstanceType<typeof Assistant>;
        let activeEmoji: string;
        let personaName = '';

        if (isGroupChat && personaList.length > 0) {
          // Group chat: rotate personas so they take turns
          const [, persona] = personaList[groupPersonaIndex % personaList.length];
          activeAssistant = persona.assistant;
          activeEmoji = persona.emoji;
          personaName = (activeAssistant as any).config?.name || '';
          groupPersonaIndex++;

          // Use per-persona chat key so each persona has its own memory in the group
          const chatKey = `imessage_group_${incoming.conversationId}_${personaName}`;
          log(`${activeEmoji} iMessage [group] ← ${incoming.senderName}: ${incoming.content}`);

          // Give the persona context about who said what
          const groupPrompt = `[Group chat message from ${incoming.senderName || incoming.sender}]: ${incoming.content}`;
          const result = await activeAssistant.getResponse(groupPrompt, undefined, undefined, chatKey);
          let reply = result.content;
          const voiceIdx = reply.indexOf('|||VOICE|||');
          if (voiceIdx !== -1) reply = reply.substring(0, voiceIdx).trim();

          await imessage.send(incoming.conversationId!, {
            channel: 'imessage',
            content: `${activeEmoji} ${personaName}: ${reply}`,
          });

          log(`${activeEmoji} iMessage [group] → ${personaName}: ${reply.slice(0, 80)}...`);
          return;
        }

        // 1:1 chat: pick persona by contact or default
        const chatKey = `imessage_${incoming.conversationId || 'self'}`;
        const persona = personaAssistants.get(contactKey);
        activeAssistant = persona?.assistant ?? assistant;
        activeEmoji = persona?.emoji ?? EMOJI;

        log(`${activeEmoji} iMessage ← ${incoming.senderName}: ${incoming.content}`);

        // Build context-enriched prompt — include read status and metadata hints
        const meta = (incoming.metadata || {}) as Record<string, unknown>;
        let prompt = incoming.content;
        if (meta.walMutation) {
          // WAL poller mode: content may be placeholder, enrich with available signals
          const hints: string[] = [];
          if (meta.read) hints.push('message has been read');
          if (meta.delivered) hints.push('message was delivered');
          if (meta.audio) hints.push('message is an audio clip');
          if (hints.length > 0) {
            prompt += `\n[Signal: ${hints.join(', ')}]`;
          }
        }

        const result = await (await import('./security/ask-first.js')).typed.run(incoming.content, () => activeAssistant.getResponse(prompt, undefined, undefined, chatKey));
        let reply = result.content;
        const voiceIdx = reply.indexOf('|||VOICE|||');
        let voiceText = '';
        if (voiceIdx !== -1) {
          voiceText = reply.substring(voiceIdx + 11).trim();
          reply = reply.substring(0, voiceIdx).trim();
        }

        // Send text reply
        await imessage.send(incoming.conversationId!, {
          channel: 'imessage',
          content: `${activeEmoji} ${reply}`,
        });

        // Send voice clip if there's voice text
        if (voiceText && voiceText.length > 5) {
          await imessage.sendVoiceClip(incoming.conversationId!, voiceText);
        }

        log(`${activeEmoji} iMessage → ${incoming.conversationId}: ${reply.slice(0, 80)}...`);

        // Persist to twin store for RappterSignal UI
        try {
          const twinStore = getOrCreateStore();
          // Ingest incoming message
          twinStore.addMessage(incoming.conversationId!, {
            sender: incoming.senderName || incoming.sender,
            content: incoming.content,
            status: 'delivered',
            metadata: { source: 'imessage', ...(incoming.metadata as Record<string, unknown> || {}) },
          });
          // Ingest AI reply
          twinStore.addMessage(incoming.conversationId!, {
            sender: personaName || 'Rappter',
            senderEmoji: activeEmoji,
            content: reply,
            status: 'delivered',
            metadata: { source: 'imessage-reply' },
          });
        } catch { /* twin store persistence is best-effort */ }
      } catch (err) {
        const errMsg = (err as Error).message || 'Unknown error';
        console.error(`${EMOJI} iMessage reply error:`, errMsg);

        if (/(?:401|403|Copilot token|does not have Copilot)/i.test(errMsg)) {
          // ── Self-healing: auto-refresh token, or send device code via iMessage ──
          try {
            log(`${EMOJI} Auth error detected — attempting auto-refresh…`);

            // Step 1: Clear cached Copilot API token and retry
            const { clearCachedCopilotToken } = await import('./providers/copilot-token.js');
            clearCachedCopilotToken();

            // Step 2: Try to re-resolve and validate the GitHub token
            const { resolveGithubToken } = await import('./copilot-check.js');
            const refreshedToken = await resolveGithubToken();

            if (refreshedToken) {
              const { resolveCopilotApiToken } = await import('./providers/copilot-token.js');
              try {
                await resolveCopilotApiToken({ githubToken: refreshedToken });
                // Switch the live provider too, or the retry reuses the rejected token.
                assistant.setGithubToken(refreshedToken);
                log(`${EMOJI} Token auto-refreshed — retrying message…`);
                // Retry the AI call using default assistant
                const retryResult = await assistant.getResponse(
                  incoming.content, undefined, undefined,
                  `imessage_${incoming.conversationId || 'self'}`
                );
                let retryReply = retryResult.content;
                const vi = retryReply.indexOf('|||VOICE|||');
                if (vi !== -1) retryReply = retryReply.substring(0, vi).trim();
                await imessage.send(incoming.conversationId!, {
                  channel: 'imessage',
                  content: `${EMOJI} ${retryReply}`,
                });
                log(`${EMOJI} iMessage → ${incoming.conversationId}: (retry) ${retryReply.slice(0, 80)}…`);
                return; // Success — skip error message
              } catch {
                log(`${EMOJI} Token refresh failed — falling back to device code flow`);
              }
            }

            // Step 3: GitHub token is dead — start device code flow via iMessage
            const { deviceCodeLogin } = await import('./providers/copilot-auth.js');
            await imessage.send(incoming.conversationId!, {
              channel: 'imessage',
              content: `${EMOJI} My GitHub token expired. Starting re-auth — I'll send you a code to enter on GitHub…`,
            });

            const newToken = await deviceCodeLogin((code, url) => {
              // Send the device code via iMessage so the user can auth from their phone
              imessage.send(incoming.conversationId!, {
                channel: 'imessage',
                content: `${EMOJI} 🔑 Auth needed!\n\nGo to: ${url}\nEnter code: ${code}\n\nI'll wake back up once you authorize.`,
              }).catch(() => {});
              log(`${EMOJI} Device code sent via iMessage: ${code}`);
            });

            // Save the new token everywhere
            assistant.setGithubToken(newToken); // First: in use from here, whatever happens to the files.
            const { saveDeviceLogin } = await import('./copilot-check.js');
            await saveDeviceLogin(newToken); // On the Accounts page too, or the old account there comes back at the next start.
            await changeEnv({ GITHUB_TOKEN: newToken, COPILOT_GITHUB_TOKEN: newToken });
            process.env.GITHUB_TOKEN = newToken;
            process.env.COPILOT_GITHUB_TOKEN = newToken;

            const retry = await assistant.getResponse(incoming.content, undefined, undefined, `imessage_${incoming.conversationId || 'self'}`);
            await imessage.send(incoming.conversationId!, {
              channel: 'imessage',
              content: `${EMOJI} ${retry.content.split('|||VOICE|||')[0].trim()}`,
            });
            log(`${EMOJI} Token refreshed via iMessage device code flow`);
            return;
          } catch (refreshErr) {
            console.error(`${EMOJI} Auto-refresh failed:`, (refreshErr as Error).message);
          }
        }

        const conversationId = incoming.conversationId || 'self';
        const content = modelUnavailable(err)
          ? saveForLater({ channel: 'imessage', conversationId, sessionId: `imessage_${conversationId}`, text: incoming.content }, err)
          : `${EMOJI} Something went wrong processing that. Try again in a moment.`;
        await imessage.send(conversationId, { channel: 'imessage', content });
      }
    }));

    try {
      await imessage.connect();
      const watchList = [imessageSelfId, ...imessageAllowedContacts].filter(Boolean);
      log(`${EMOJI} iMessage connected — watching: ${watchList.join(', ')}`);
    } catch (err) {
      console.warn(`${EMOJI} iMessage connect failed:`, (err as Error).message);
      console.warn(`${EMOJI} Tip: Grant Full Disk Access to Terminal/iTerm in System Settings → Privacy`);
    }
  }

  // Wire incoming messages → Assistant → reply for all message channels
  telegram.onMessage(async (incoming) => {
    try {
      const chatId = `telegram_${incoming.conversationId || 'default'}`;
      log(`${EMOJI} Telegram ← ${incoming.senderName}: ${incoming.content}`);

      let reply = await chatReply(assistant, {
        text: incoming.content, channel: 'telegram', conversationId: incoming.conversationId!, sessionId: chatId, from: incoming.sender, by: incoming.senderName,
      });
      // Strip |||VOICE||| delimiter — only send the formatted part
      const voiceIdx = reply.indexOf('|||VOICE|||');
      if (voiceIdx !== -1) {
        reply = reply.substring(0, voiceIdx).trim();
      }

      await telegram.send(incoming.conversationId!, {
        channel: 'telegram',
        content: reply,
        replyTo: incoming.id,
      });
      log(`${EMOJI} Telegram → ${incoming.senderName}: ${reply.slice(0, 80)}...`);
    } catch (err) {
      console.error(`${EMOJI} Telegram reply error:`, err);
    }
  });

  server.setChannelRegistry(channelRegistry);

  server.setModelName(() => assistant.getModel());

  // Expose agents to UI
  server.setAgentList(() => {
    const list: { id: string; type: string; description?: string; parameters?: unknown; asks_first?: string[] }[] = [];
    for (const [id, agent] of agents) {
      list.push({
        id,
        type: agent.constructor?.name?.replace(/Agent$/, '').toLowerCase() ?? 'basic',
        description: agent.metadata?.description,
        parameters: agent.metadata?.parameters,
        asks_first: agent.metadata?.asks_first,
      });
    }
    return list;
  });

  const byName = new (await import('./agents/RappterAgent.js')).RappterAgent();
  server.setAgentHandler(async (req, stream) => {
    const conversationKey = req.sessionId || req.conversationId || 'default';
    if (req.ai) {
      const model = assistant.getModel(), said = await byName.named(req.ai, req.message, req.history ?? [], { githubToken: assistant.getGithubToken(), model }, req.signal);
      return { sessionId: conversationKey, ...said, model, finishReason: 'stop' as const };
    }
    if (req.history) assistant.recall(conversationKey, req.history, req.missed, req.exact);
    let agentLogs: string[] = [], model: string | undefined;
    const content = await offering.run(req.hands ?? [], () => chatReply(
      assistant,
      {
        text: req.message, channel: req.channelId || 'webchat',
        conversationId: req.conversationId || conversationKey, sessionId: conversationKey,
      },
      stream ? (delta) => stream({ id: '', streaming: true, chunk: delta, done: false }) : undefined, req.once, req.signal, (logs, by) => { agentLogs = logs; model = by; },
    )).finally(() => { if (req.once) assistant.clearConversation(conversationKey); });
    return {
      sessionId: req.sessionId ?? 'default',
      content,
      agentLogs,
      model: model ?? assistant.getModel(),
      finishReason: 'stop' as const,
    };
  });

  const drain = () => drainLater(assistant, channelRegistry, server).catch(error => {
    console.error('Could not drain deferred questions:', error);
  });

  // Wire auth profile token updates → live provider refresh (no restart needed)
  const useToken = (token: string) => {
    assistant.setGithubToken(token);
    resetChatProvider(); // What the pack asks goes through chat(), which keeps one of its own.
    log(`${EMOJI} Another GitHub sign-in is used from now on`);
    void drain();
  };
  server.setAuthTokenCallback(useToken);
  watchSignIn(() => assistant.getGithubToken(), useToken);

  // Before anybody can ask: a job made while the rest starts must not go to a list nothing runs from.
  const { CronService } = await import('./cron/service.js');
  const cronService = new CronService();
  (await import('./agents/their-place.js')).workWhereTheyLook(HOME_DIR);
  const cronJobList = await (await import('./gateway/cron-jobs.js')).cronJobs(cronService, path.join(HOME_DIR, 'cron.json'));
  server.setCronService(cronJobList);
  (await import('./agents/CronAgent.js')).scheduler.jobs = cronJobList; // The jobs the Cron agent makes are these, and run.

  await server.start();

  // Auto-connect Telegram if token is set, and only with the port held: a second copy that cannot serve must not
  // answer messages beside the first, and a poll it left running would keep it alive.
  const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
  if (telegramToken) {
    try {
      await telegram.connect();
      log(`${EMOJI} Telegram connected${telegram.access().people ? '' : ', and nobody may talk to it yet: the Channels page has the link that lets you in'}`);
    } catch (err) {
      console.error(`${EMOJI} Telegram connect failed:`, err);
    }
  }

  setInterval(() => void goOnAfterCards(channelRegistry, server).catch(error => console.error('Could not go on after a card:', error)), 2000).unref();
  void drain();
  const reminds = () => void remind(assistant, channelRegistry, server).catch(error => console.error('Could not remind:', error));
  reminds();
  setInterval(reminds, 10_000).unref();
  const laterTimer = setInterval(drain, 5 * 60_000);
  laterTimer.unref();

  // Its own identity and story (story/index.ts). Born once, when the owner's GitHub name is known: RAPP/1 asks for it.
  let complained: string | undefined, build: string | undefined = BUILD ?? VERSION, owner: string | undefined, seen: string | undefined;
  const live = async () => {
    try {
      const home = homeDir();
      (await import('./estate/over-brainstem.js')).recheck(home, true); // Those over the Brainstem have a history of their own.
      if (!identity(home)) {
        const token = owner ? undefined : await resolveGithubToken();
        owner ??= token ? await fetchGitHubUsername(token) : undefined;
        if (!owner) return;
        beBorn(home, owner);
      }
      // Only what two looks in a row see: LearnNew puts an ability there before it is tried, and takes it away when it fails.
      const learned = learnedNow(home), now = JSON.stringify(learned), same = now === seen;
      seen = now;
      if (same && pulse(home, learned, build) !== undefined) build = undefined; // The build is told once, at the start.
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      if (said !== complained) console.error('It could not write its story:', said);
      complained = said;
    }
  };
  void live();
  setTimeout(() => void live(), 60_000).unref();
  setInterval(() => void live(), 5 * 60_000).unref();

  // An AI that was added since the setup, where the one yes was for those as well (estate/connect.ts).
  const joins = async () => {
    try {
      const { joinNew } = await import('./estate/connect.js'), { startOf } = await import('./cli/connect.js');
      joinNew(homeDir(), userInfo().homedir, startOf);
    } catch (error) { console.error('Could not look for new AIs:', error instanceof Error ? error.message : error); }
  };
  setTimeout(() => void joins(), 90_000).unref();
  setInterval(() => void joins(), 60 * 60_000).unref();

  // The estate of all computers (estate/everywhere.ts): the search is a process of its own and the least important one, so it holds nobody up.
  let tending = false, traded = Date.now();
  const tend = async () => {
    if (tending) return;
    tending = true;
    try {
      const { due, tradeAll } = await import('./estate/everywhere.js'), { config, localPeer } = await import('./lan/peers.js'), home = homeDir(), { lan } = config(home);
      if (due(home)) await new Promise<void>(done => {
        const child = spawn(process.execPath, [process.argv[1], 'estate', 'refresh'], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true, timeout: 20 * 60_000 });
        if (child.pid) try { setPriority(child.pid, 10); } catch { /* It runs as the others do. */ }
        child.once('error', () => done()).once('exit', () => done());
      });
      // Also when nothing is shared here yet: another computer may be asking, and may have no way in.
      else if (lan.enabled && Date.now() - traded > 5 * 60_000) { traded = Date.now(); await tradeAll(await localPeer(home, lan)); }
    } catch (error) { console.error('Could not look after the estate:', error instanceof Error ? error.message : error); } finally { tending = false; }
  };
  setInterval(() => void tend(), 20_000).unref();

  // ── Cron Service — load jobs and start scheduler ──
  const quietJobs = new Set<string>();
  const { JobQuiet, JobWaits } = await import('./cron/types.js');
  const automation = new (await import('./cron/automation.js')).Automation(HOME_DIR, () => agents, assistant);
  setInterval(() => void automation.afterCards(cronService).catch(error => console.error('A job could not go on after its card:', error)), 2000).unref();
  cronService.onEvent(event => { if (event.type === 'job:removed') automation.forget(event.jobId); });
  const tellJobs = new (await import('./cron/tell.js')).TellJobs(HOME_DIR, id => cronService.getJob(id), { ...(await import('./cron/tell.js')).ways, there: chat => server.hasChat(chat) });
  cronService.onEvent(event => void tellJobs.hear(event));
  setInterval(() => void automation.catchUp(cronService).catch(error => console.error('What waited for an AI could not be done:', error)), 5 * 60_000).unref();
  try {
    await cronService.start({
      execute: async (agentId, message, job) => {
        if (!quietJobs.has(job.id)) console.log(`${EMOJI} Cron executing: agent=${agentId} message="${message.slice(0, 60)}"`);
        try {
          const result = await automation.run(job, id => id === 'Assistant' || id === NAME || id === 'openrappter');
          const content = agentId === 'Assistant' || agentId === NAME || agentId === 'openrappter' ? result.split('|||VOICE|||')[0].trim() : result;
          console.log(`${EMOJI} Cron done: agent=${agentId} result=${content.slice(0, 80)}`);
          return content;
        } catch (err) {
          if (err instanceof JobQuiet) quietJobs.add(job.id); // Every minute would fill the log.
          else if (err instanceof JobWaits) console.log(`${EMOJI} Cron waits: ${job.name}: ${err.message}`);
          else console.error(`${EMOJI} Cron error: agent=${agentId}`, (err as Error).message);
          throw err;
        }
      },
    }, path.join(HOME_DIR, 'cron-seen.json'));
    // Send cron job results to Telegram when connected
    const CRON_TELEGRAM_CHAT_ID = process.env.CRON_TELEGRAM_CHAT_ID;
    cronService.onEvent(async (event) => {
      if (!CRON_TELEGRAM_CHAT_ID) return; // Whose chat it is can only be said by the owner.
      if (event.type !== 'job:executed' && event.type !== 'job:error') return;
      const job = cronService.getJob(event.jobId);
      const jobName = job?.name || event.jobId;
      const data = event.data as Record<string, string> | undefined;
      let text: string;
      let voiceText = '';

      if (event.type === 'job:executed') {
        let result = (data?.result || 'No output') as string;

        // Extract |||VOICE||| portion for TTS
        const voiceIdx = result.indexOf('|||VOICE|||');
        if (voiceIdx !== -1) {
          voiceText = result.substring(voiceIdx + 11).trim();
          result = result.slice(0, voiceIdx).trimEnd();
        }

        // Try to parse JSON results and extract human-readable content
        let body = result;
        try {
          const parsed = JSON.parse(result);
          if (parsed && typeof parsed === 'object') {
            const parts: string[] = [];
            // Use voiceText from JSON if available
            if (parsed.voiceText && !voiceText) voiceText = parsed.voiceText;
            if (parsed.briefing) {
              parts.push(parsed.briefing);
              if (!voiceText) voiceText = parsed.briefing;
            } else if (parsed.digest) {
              parts.push(parsed.digest);
              if (!voiceText) voiceText = parsed.digest;
            } else if (parsed.sections && typeof parsed.sections === 'object') {
              for (const [key, val] of Object.entries(parsed.sections)) {
                if (val && typeof val === 'string') parts.push(`**${key.charAt(0).toUpperCase() + key.slice(1)}:** ${val}`);
              }
            }
            if (parsed.dream_log && typeof parsed.dream_log === 'object') {
              const dl = parsed.dream_log;
              parts.push('Dream cycle complete');
              if (dl.total_after != null) parts.push(`Memories: ${dl.total_after}`);
              if (dl.duplicates_found) parts.push(`Duplicates merged: ${dl.duplicates_found}`);
              if (dl.stale_pruned) parts.push(`Stale pruned: ${dl.stale_pruned}`);
            }
            if (!parts.length && parsed.message) { parts.push(parsed.message); if (!voiceText) voiceText = parsed.message; }
            if (!parts.length && parsed.content) { parts.push(parsed.content); if (!voiceText) voiceText = parsed.content; }
            if (!parts.length && parsed.status) parts.push(`Status: ${parsed.status}`);
            if (parts.length) body = parts.join('\n');
          }
        } catch {
          // Not JSON — use raw text for voice too
          if (!voiceText) voiceText = result;
        }
        body = body.replace(/\n{3,}/g, '\n\n').trim();
        const preview = body.length > 800 ? body.slice(0, 800) + '…' : body;
        text = `${EMOJI} **Cron Job: ${jobName}** ✅\n\n${preview}`;
      } else {
        text = `${EMOJI} **Cron Job: ${jobName}** ❌\n\nError: ${data?.error || 'Unknown error'}`;
      }

      // Send to Telegram if connected: text message + voice clip
      if (telegram.getStatus() === 'connected') {
        try {
          // Send text message first
          await channelRegistry.sendMessage({ channelId: 'telegram', conversationId: CRON_TELEGRAM_CHAT_ID, content: text });

          // Send voice clip if we have voice text
          if (voiceText && voiceText.length > 5) {
            await telegram.sendVoiceClip(CRON_TELEGRAM_CHAT_ID, voiceText);
          }
        } catch { /* non-fatal */ }
      }
    });
    const jobCount = cronService.listEnabledJobs().length;
    if (jobCount > 0) log(`${EMOJI} Cron started — ${jobCount} jobs scheduled`);
  } catch (err) {
    console.warn(`${EMOJI} Cron init failed:`, (err as Error).message);
  }

  // Override channels.list to include EventEmitter-based channels not in registry
  const extraChannels = [
    { id: 'signal', type: 'signal' },
    { id: 'matrix', type: 'matrix' },
    { id: 'teams', type: 'teams' },
    { id: 'googlechat', type: 'googlechat' },
  ];
  server.registerMethod('channels.list', async () => {
    const extras = extraChannels.map(ch => ({
      id: ch.id, type: ch.type, connected: false, configured: false,
      running: false, messageCount: 0,
    }));
    imessageProxy.refreshStatus();
    return [...channelRegistry.getStatusList(), ...extras];
  });

  // Register skills.list RPC method
  server.registerMethod('skills.list', async () => {
    const skills = await mySkills();
    return skills.map(s => ({
      id: s.name,
      name: s.name,
      description: s.description,
      category: s.category,
      enabled: s.eligibility.eligible === 'eligible',
      installed: true,
      needs: needs(s),
      own: s.own,
      member: s.member,
      source: s.own ? 'local' : 'builtin',
    }));
  });

  // What this process said lately. Whoever may call this may already run agents here.
  server.registerMethod('logs.recent', async (params?: { after?: number }) => recent(typeof params?.after === 'number' ? params.after : 0));

  // ── Model switching RPC methods ──
  const { COPILOT_DEFAULT_MODELS, COPILOT_DEFAULT_MODEL } = await import('./providers/copilot.js');

  server.registerMethod('models.get', async () => {
    return {
      model: assistant.getModel(),
      default: COPILOT_DEFAULT_MODEL,
    };
  });

  server.registerMethod('models.set', async (params: { model: string }) => {
    if (!params.model || typeof params.model !== 'string') {
      throw new Error('Missing required parameter: model');
    }

    const oldModel = assistant.getModel();
    if (asClaude(params.model)) throw new Error('Claude Code answers only in the terminal: raptr, then /model opus');
    assistant.setModel(params.model);

    // Persist to .env so it survives restarts
    try {
      await changeEnv({ OPENRAPPTER_MODEL: params.model });
    } catch { /* non-fatal — runtime switch still works */ }

    log(`${EMOJI} Model switched: ${oldModel} → ${params.model}`);

    return {
      model: params.model,
      previous: oldModel,
      persisted: true,
    };
  });

  server.registerMethod('models.available', async () => {
    // Start with the known Copilot models
    const models: string[] = [...COPILOT_DEFAULT_MODELS];

    // Try to discover models from the API if we have a valid token
    try {
      const { resolveCopilotApiToken } = await import('./providers/copilot-token.js');
      const resolved = await resolveCopilotApiToken({ githubToken: assistant.getGithubToken() || githubToken || '' });
      const res = await fetch(`${resolved.baseUrl}/v1/models`, {
        headers: { Authorization: `Bearer ${resolved.token}` },
      });
      if (res.ok) {
        const data = await res.json() as { data?: Array<{ id: string }> };
        if (data.data && Array.isArray(data.data)) {
          for (const m of data.data) {
            if (m.id && !models.includes(m.id)) {
              models.push(m.id);
            }
          }
        }
      }
    } catch { /* fallback to hardcoded list */ }

    return {
      models: models.map(id => ({
        id,
        active: id === assistant.getModel(),
      })),
      current: assistant.getModel(),
    };
  });

  log(`${EMOJI} Assistant: Copilot SDK with ${agents.size} agents as tools`);

  // Clean shutdown
  const cleanup = async () => {
    clearInterval(laterTimer);
    await channelRegistry.disconnectAll();
    await assistant.stop();
    await server.stop();
  };

  process.on('SIGINT', async () => {
    // Stopped on purpose, also when cleaning up fails: any other code makes a supervisor start it again.
    try { await cleanup(); } catch (error) { console.error('Stopping was not clean:', error); } finally { process.exit(0); }
  });

  return { port, cleanup };
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMMANDS
// ═══════════════════════════════════════════════════════════════════════════════

program
  .name('raptr')
  .description(`${EMOJI} ${NAME} — The AI that eats other AIs. Specialization is for insects.`)
  .version(VERSION);

// Default command: interactive chat
program
  .argument('[message...]', 'Message to send')
  .option('-t, --task <task>', 'Run a single task')
  .option('-p, --print', 'Do one task with all its tools and print only the answer; takes what is piped in')
  .option('--json', 'With -p: the answer as JSON, with the steps')
  .option('--look', 'With -p: it may read and search, and can change nothing')
  .option('-m, --model <model>', 'Which model answers')
  .option('-c, --continue', 'Go on with the last conversation of this folder')
  .option('-r, --resume <id>', 'Go on with this conversation')
  .option('--on <peer-name>', 'Run --task on a paired machine or best:ability,ability')
  .option('--formation <name>', 'Lead the pack on --task as a pack, flock, swarm or hive (list: raptr formations)')
  .option('--wait', 'Wait for a queued LAN result (default)', true)
  .option('--no-wait', 'Return the queued LAN task ID immediately')
  .option('--ttl <seconds>', 'LAN task lifetime in seconds (default 3600)', Number)
  .option('-d, --daemon', 'Run as background daemon')
  .option('-s, --status', 'Show status')
  .option('-l, --list-agents', 'List available agents')
  .option('--exec <agent>', 'Execute a specific agent')
  .option('--web', 'Open its page in the browser')
  .option('--all', 'With --help: the options too')
  .action(async (words: string[], options) => {
    const { message, problem } = readWords(words, program.commands.map(command => command.name()),
      name => program.commands.find(command => command.name() === name)?.commands.map(command => command.name()) ?? []);
    if (options.formation !== undefined) {
      if (!options.task) throw new Error('Use --task <job> --formation <pack|flock|swarm|hive>');
      console.log(await leadFormation(options.formation, options.task, { only: options.on, ttl: options.ttl }));
      return;
    }
    if (options.on !== undefined) {
      if (!options.task || !options.on) throw new Error('Use --task <task> --on <peer-name>');
      const answer = await remoteTask(options.on, options.task, options);
      displayResult(answer);
      if (isError(answer)) process.exitCode = 1;
      return;
    }
    await ensureHomeDir();

    // Load env vars from ~/.openrappter/.env (saved by onboard wizard)
    const envVars = await loadEnv();
    for (const [key, val] of Object.entries(envVars)) {
      if (!process.env[key]) process.env[key] = val;
    }

    // Initialize agents
    await registry.discoverAgents();

    if (options.status) {
      await statusCommand();
      return;
    }

    if (options.listAgents) {
      const agents = await registry.listAgents();
      const remote = locations(HOME_DIR);
      if (!agents.length && !remote.length) {
        console.log('No agents found');
        return;
      }
      console.log(`\n${EMOJI} Available Agents:\n`);
      for (const location of remote) console.log(`  • ${location}`);
      for (const agent of agents) {
        console.log(`  • ${agent.name}`);
        console.log(`    ${agent.description.slice(0, 60)}...`);
        console.log();
      }
      return;
    }

    const stay = () => stayForCards(() => console.log(`${EMOJI} There is a card for you: raptr needs list. I wait for your answer.`));
    if (options.task) stay();

    if (options.model) { process.env.OPENRAPPTER_MODEL = asClaude(options.model) ?? options.model; modelNamed = true; }
    if (options.look && !options.print) throw new Error('--look goes with -p: raptr -p --look "…"');
    if (options.print || options.continue || options.resume) {
      const { Chat } = await import('./terminal/chats.js');
      const before = options.continue || options.resume ? Chat.open(HOME_DIR, process.cwd(), options.resume) : undefined;
      if (options.resume && !before) throw new Error(`There is no conversation ${options.resume}. Those there are: raptr, then /resume`);
      const said = words.join(' ');
      if (!options.print) { await interactiveMode({ chat: before, first: said || undefined }); return; }
      const { piped, printAnswer } = await import('./terminal/print.js');
      const given = await piped();
      if (!given.trim() && !said) throw new Error('Say what to do: raptr -p "…"');
      stay();
      const { assistant, agents } = await thinker(true, false, true);
      if (!await printAnswer({ assistant, agents, task: said, given, chat: before ?? new Chat(HOME_DIR, process.cwd()), json: options.json, look: options.look })) process.exitCode = 1;
      process.stdout.write('', () => process.exit()); // Not before a slow reader has it all.
      return;
    }

    if (options.exec) {
      const agent = await registry.getAgent(options.exec);
      if (!agent) {
        console.error(`Agent '${options.exec}' not found. Those there are: raptr tools`);
        process.exitCode = 2;
        return;
      }
      const query = message || execWords;
      const tools = new Map([[agent.name, agent]]), named = exactly(`${agent.name} ${query}`, tools);
      if (named || /^\s*\{/.test(query)) { // Exactly this, as an AI or a script gives it.
        const done = await runTool(options.exec, [named ? JSON.stringify(named.kwargs) : query], tools, text => console.error(text));
        displayResult(done.ok ? typeof done.result === 'string' ? done.result : JSON.stringify(done.result) : JSON.stringify({ message: done.error }));
        process.exitCode = exitCode(done);
        return;
      }
      stay();
      const result = await agent.execute({ query });
      displayResult(result);
      if (isError(result)) process.exitCode = 1;
      return;
    }

    if (options.task) {
      const s = spinner();
      s.start('Processing...');
      const response = await chat(options.task, registry);
      s.stop('Done');
      displayResult(response);
      if (unanswered()) process.exitCode = 1; // A script, or another AI, reads that.
      return;
    }

    if (options.web) {
      const openPage = (url: string) => { // On its own: some openers stay until the browser is closed.
        const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
        spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
      };
      const running = parseInt(process.env.OPENRAPPTER_PORT ?? '18790', 10);
      if (await gatewayAlive(running)) { // The usual case: it runs in the background and has the page already.
        const url = `http://127.0.0.1:${running}`;
        const page = await fetch(url, { signal: AbortSignal.timeout(5000) }).then(r => r.status, () => 0);
        if (page === 404) throw new Error(`OpenRappter runs on port ${running}, but without its page. Stop it (raptr gateway stop), then: raptr gateway start. A copy from source needs npm run build:page first.`);
        console.log(`${EMOJI} ${url}`);
        openPage(url);
        return;
      }
      if (await portHeld(running)) throw new Error(`Another program uses port ${running}. Stop that program, then try again.`);
      const webRoot = controlPanel();
      if (!fs.existsSync(path.join(webRoot, 'index.html'))) {
        console.error('Web UI not built. Run: npm run build:page');
        process.exit(1);
      }
      const { port } = await startGatewayInProcess({ webRoot });
      const url = `http://127.0.0.1:${port}`;
      console.log(`${EMOJI} Web UI: ${url}`);
      console.log('Press Ctrl+C to stop\n');
      openPage(url);
      return;
    }

    if (options.daemon) {
      recordCrashes();
      keepGateway();
      const webRoot = controlPanel();
      const hasWebUI = fs.existsSync(path.join(webRoot, 'index.html'));
      const { port } = await startGatewayInProcess(hasWebUI ? { webRoot } : undefined);
      watchGatewayStop(port);
      const { startBrainstemKeepalive } = await import('./infra/brainstem-keepalive.js');
      if (process.env.OPENRAPPTER_PACK !== '1') startBrainstemKeepalive();
      console.log(`${EMOJI} ${NAME} gateway running on ws://127.0.0.1:${port}`);
      if (hasWebUI) console.log(`${EMOJI} Web UI: http://127.0.0.1:${port}`);
      console.log('Press Ctrl+C to stop\n');
      return;
    }

    // Handle "bar" as a built-in command (not chat)
    if (message === 'bar') {
      if (process.platform !== 'darwin') {
        console.log(`${EMOJI} The menu bar app is macOS only.`);
        return;
      }
      try {
        if (!resolveAppPath()) {
          console.log(`\n${EMOJI} Hatching into your menu bar...\n`);
          await installBarApp();
        }
        if (!(await isBarRunning())) await execAsync(BAR_OPEN_COMMAND, { timeout: 5000 });
        console.log(`${EMOJI} OpenRappter hatched into your menu bar!`);
      } catch (err) {
        console.error(`${EMOJI} Could not start OpenRappter: ${(err as Error).message}`);
        console.log(`${EMOJI} Download manually: https://github.com/kody-w/openrappter/releases/tag/v1.8.0-bar`);
      }
      return;
    }

    if (problem) {
      console.error(problem);
      process.exitCode = 1;
      return;
    }
    if (message) {
      const response = await chat(message, registry, '', false, async task => {
        const { assistant } = await thinker(true, true, true), { Chat } = await import('./terminal/chats.js'), { answerOnce, tellSteps, askOnce, oneAtATime } = await import('./terminal/print.js'), { cardHere } = await import('./security/ask-first.js');
        const ask = () => answerOnce(assistant, new Chat(HOME_DIR, process.cwd()), task, process.stderr.isTTY ? tellSteps(line => console.error(line)) : undefined);
        // Who sits here answers here. A script, or another AI that reads the answer, has the card as before.
        const { answer } = await (process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY ? cardHere.run(oneAtATime(it => askOnce(it)), ask) : ask());
        return process.stdout.isTTY ? (await import('./tui/markdown.js')).renderMarkdown(answer) : answer;
      });
      displayResult(response);
      if (unanswered()) process.exitCode = 1; // A script, or another AI, reads that.
      return;
    }

    // Somebody who is new gets the opening, not an empty prompt.
    if (process.stdin.isTTY && process.stdout.isTTY && !fs.existsSync(CONFIG_FILE)) {
      await (await import('./opening/here.js')).onboard(() => registry.getAllAgents());
      if (!fs.existsSync(CONFIG_FILE)) await saveConfig({}); // Once. Who left it gets the conversation next time.
      process.exit(0);
    }
    // Interactive mode — drop straight into streaming chat
    await interactiveMode();
  });

registerKeeperCommand(program);
registerHatchCommand(program);
registerTableCommand(program);
registerNeedsCommand(program);
registerVisitCommand(program);
// Leave `pack find --wait <seconds>` to the subcommand, not the task boolean.
if (process.argv[2] === 'pack') program.enablePositionalOptions();
registerBenchCommand(program);
registerLeaseCommand(program);
registerUpdateCommand(program);
registerFindingsCommand(program);
registerRerunCommand(program);
registerStoryCommand(program);
registerBuilderCommand(program);
registerAppCommand(program);
registerDeviceCommand(program);
registerLocalCommand(program);
registerEstateCommand(program);
registerRarsCommand(program);
registerPackCommand(program);
registerAbsorbCommand(program);
registerLanCommand(program);
registerLoginCommand(program);
registerGatewayCommand(program);
registerDoctorCommand(program);
program.command('status').description('Show status').option('--json', 'Print it as JSON, for a script or another AI').action(async (options: { json?: boolean }) => {
  if (!options.json) { await registry.discoverAgents(); return statusCommand(); }
  // Somebody's own agent can print while it loads.
  let said = '';
  await apart(async () => { await registry.discoverAgents(); await statusCommand(text => { said = text; }); });
  process.stdout.write(`${said}\n`, () => process.exit()); // An agent can have left something running.
});

program
  .command('formations')
  .description('The shapes the pack can take for a job: pack, flock, swarm, hive')
  .action(() => listFormations());

registerOnboardCommand(program);
const asTools = async () => {
  for (const [key, value] of Object.entries(await loadEnv())) process.env[key] ||= value;
  return registry.getAllAgents();
};
registerToolsCommand(program, asTools);
registerConnectCommand(program, asTools);

// Reset command
program
  .command('reset')
  .description('Delete sign-in, settings, memory and saved chats, and start fresh')
  .option('-y, --yes', 'Skip confirmation')
  .action(async (options) => {
    const filesToDelete = [
      { path: ENV_FILE, label: '.env (credentials)' },
      { path: CONFIG_FILE, label: 'config.json' },
      { path: path.join(HOME_DIR, 'config.json5'), label: 'config.json5' },
      { path: path.join(HOME_DIR, 'local-model.json'), label: 'choice of a local model (the model itself stays)' },
      { path: path.join(HOME_DIR, 'auth-profiles.json'), label: 'accounts you signed in with' },
      { path: path.join(HOME_DIR, 'credentials', 'copilot-token.json'), label: 'cached Copilot token' },
      { path: path.join(HOME_DIR, 'credentials', 'github-token.json'), label: 'cached GitHub token' },
      { path: path.join(HOME_DIR, 'model-closed.json'), label: 'note of when the AI answers again' },
      { path: path.join(HOME_DIR, 'memory.json'), label: 'memory store' },
      // What each person in a chat told, by the guid of theirs (gateway/whose-memory.ts). Others keep things in that folder too.
      ...(fs.existsSync(path.join(HOME_DIR, 'memory')) ? fs.readdirSync(path.join(HOME_DIR, 'memory')).filter(name => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name)) : [])
        .map(name => ({ path: path.join(HOME_DIR, 'memory', name), label: 'what one person in a chat told' })),
      { path: path.join(HOME_DIR, 'chats-of-mine.json'), label: 'which chats are you' },
      { path: path.join(HOME_DIR, 'memory-removed.json'), label: 'what a clean-up took out of the memory' },
      { path: path.join(HOME_DIR, 'sessions.json'), label: 'sessions' },
      { path: path.join(HOME_DIR, 'transcripts'), label: 'saved chats (transcripts)' },
    ];

    console.log(`\n${EMOJI} This will delete:\n`);
    for (const f of filesToDelete) {
      const exists = fs.existsSync(f.path);
      console.log(`  ${exists ? '•' : chalk.dim('○')} ${f.label} ${exists ? '' : chalk.dim('(not found)')}`);
    }
    console.log('');

    if (!options.yes) {
      if (!process.stdin.isTTY) {
        console.log('Use --yes to confirm in non-interactive mode.');
        process.exit(1);
      }
      const ok = await confirm({ message: 'Proceed with reset?' });
      if (isCancel(ok) || !ok) {
        console.log('Cancelled.');
        process.exit(0);
      }
    }

    let deleted = 0;
    for (const f of filesToDelete) {
      try {
        if (fs.existsSync(f.path)) {
          fs.rmSync(f.path, { recursive: true });
          console.log(chalk.green(`  ✓ Deleted ${f.label}`));
          deleted++;
        }
      } catch (err) {
        console.error(chalk.red(`  ✗ Failed to delete ${f.label}: ${(err as Error).message}`));
      }
    }

    console.log(`\n${EMOJI} Reset complete (${deleted} files removed).`);
    console.log('  If its service runs, it remembers until you say: raptr gateway restart');
    console.log(`  Run ${chalk.bold('raptr onboard')} to set up again.\n`);
  });

// Status command
/** `json`: takes it as JSON. Without, it is printed for a person. */
async function statusCommand(json?: (text: string) => void): Promise<void> {
  const signIn = await resolveGithubToken(), closed = closedNow(signIn);
  const config = await loadConfig();
  let fault = await configFault();
  if (!fault) try { (await import('./lan/peers.js')).config(HOME_DIR); } catch { fault = 'a value in it does not fit'; } // The JSON itself is good.
  const agents = await registry.listAgents();
  const env = await loadEnv();

  const hasTelegram = !!(env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN);
  const { running, sure, lines } = fault ? { running: false, sure: false, lines: ['not known: the settings cannot be read'] } : await gatewayStatus();
  const local = localSettings();
  if (json) {
    // An address can hold a key, so of a local model only its name is told.
    return json(JSON.stringify({ version: VERSION, machine: fault ? null : thisMachine(), home: HOME_DIR, running: sure ? running : null, gateway: `${lines[0]}${running && !sure ? '. This home has no note of it, so it can be the one of another home' : ''}`,
      signed_in: !!signIn, ai_closed_until: closed && closed.until <= 8.64e15 ? new Date(closed.until).toISOString() : null, local_model: local ? { name: local.model ?? null, only: !!local.only } : null,
      telegram: hasTelegram, setup_complete: !fault && !!config.setupComplete, settings_fault: fault ?? null, agents: agents.map((a: AgentInfo) => a.name) }, null, 2));
  }

  console.log(`\n${EMOJI} ${NAME} Status\n`);
  console.log(`  Version:  ${VERSION}`);
  if (!fault) console.log(`  Machine:  ${thisMachine()}`);
  console.log(`  Home:     ${HOME_DIR}`);
  const older = fault ? undefined : olderBody(HOME_DIR);
  if (older) console.log(`  Older copy: ${older.repo} (${older.commits} local commits, ${older.changes} changes, ${older.stashes} stashes at install)`);
  console.log(`  Running:  ${running ? chalk.green(`✅ ${lines[0].replace('OpenRappter runs: ', '')}`) : chalk.yellow(`⬚  ${lines[0]}`)}`);
  console.log(`  Copilot:  ${closed ? chalk.yellow(`⏸  ${saysClosed(closed)}`) : signIn ? chalk.green('✅ Signed in') : chalk.yellow('❌ Not signed in — run: raptr onboard')}`);
  console.log(`  Local:    ${local ? chalk.green(`✅ ${local.model ?? local.url}${local.only ? ' (the only model)' : ' (backup)'}`) : chalk.dim('⬚  Not set — raptr local')}`);
  console.log(`  Telegram: ${hasTelegram ? chalk.green('✅ Its key is set') : chalk.dim('⬚  Not configured')}`);
  console.log(`  Setup:    ${fault ? chalk.yellow(`Settings cannot be read: ${fault} (${CONFIG_FILE})`) : config.setupComplete ? chalk.green('✅ Complete') : chalk.yellow('Not run — try: raptr onboard')}`);
  const app = await closedAppLine();
  if (app) console.log(`  Mac app:  ${chalk.yellow(app)}`);
  console.log(`  Agents:   ${agents.length} loaded`);
  if (agents.length > 0) {
    console.log(`    ${agents.map((a: AgentInfo) => a.name).join(', ')}`);
  }
  console.log('');
}

/** The assistant for somebody at a terminal: it knows the folder they are in, and has the patience for a longer piece of work. */
/** `person`: somebody sits there who can sign in. Whoever reads only the answer would never see the code. */
/** `once`: it ends with its answer, so nobody could tell it later that a card was answered. */
let modelNamed = false;
async function thinker(silent = false, person = true, once = false) {
  const agents = await registry.getAllAgents();
  const githubToken = person ? await autoAuthIfNeeded({ silent }) : await resolveGithubToken();
  const { Assistant } = await import('./agents/Assistant.js');
  const { place } = await import('./terminal/place.js');
  const { TodoAgent } = await import('./agents/TodoAgent.js');
  return { agents, assistant: new Assistant(once ? agents : new Map([...agents, ['Todo', new TodoAgent()]]), {
    name: NAME,
    description: 'a helpful local-first AI assistant with shell, memory, and skill agents',
    model: process.env.OPENRAPPTER_MODEL,
    githubToken: githubToken ?? undefined,
    workspaceDir: process.env.OPENRAPPTER_WORKSPACE_DIR,
    maxToolRounds: once ? 50 : 200, // Work on a project takes many steps. In a conversation the person sees each and can stop it.
    place: () => place(),
    ...(once ? { waits: () => console.error('It waits for your OK on a card: in the app, on your phone, or with raptr needs in another window.') } : {}),
  }) };
}

// Interactive mode — direct-API chat with streaming (no gateway needed)
async function interactiveMode(with_: { chat?: import('./terminal/chats.js').Chat; first?: string } = {}): Promise<void> {
  const { startInteractiveChat } = await import('./tui/interactive.js');
  await startInteractiveChat({ ...await thinker(), ...with_, modelNamed, emoji: EMOJI, name: NAME, version: VERSION, home: HOME_DIR,
    commands: [...program.commands.map(command => command.name()), ...rarNames()] });
  process.exit(); // Something of a tool can still be open, and nobody waits for it.
}

// Bar command — launch macOS bar app or TUI bar
program
  .command('bar')
  .description('Launch OpenRappter (macOS menu bar app or TUI)')
  .option('--tui', 'Launch terminal-based bar instead of macOS app')
  .option('--build', 'Build the macOS app from source')
  .option('--no-gateway', "Don't auto-start the gateway daemon")
  .option('-p, --port <port>', 'Gateway port', process.env.OPENRAPPTER_PORT ?? '18790')
  .action(async (options: { tui?: boolean; build?: boolean; gateway?: boolean; port?: string }) => {
    await ensureHomeDir();
    const envVars = await loadEnv();
    for (const [key, val] of Object.entries(envVars)) {
      if (!process.env[key]) process.env[key] = val;
    }
    await launchBar(options);
  });

registerWindowCommand(program);

// The Mac app starts its gateway with these words, also one installed long ago. A `--port` of the whole program would take the one of `gateway --port` away.
const args = process.argv.slice(2);
if (args.length === 3 && args[0] === '--daemon' && args[1] === '--port' && /^\d+$/.test(args[2])) process.env.OPENRAPPTER_PORT = args.splice(1)[1];

// `--exec Git status` names what Git does, and is no `status` of the whole program.
const execWords = args[0] === '--exec' && args.length > 2 && !args[2].startsWith('-') ? args.splice(2).join(' ') : '';

// What stands behind a command is that command's alone. Otherwise the program took its own options from there, such as --status,
// and `update --status` updated. Set here and not before: the commands under a command keep reading theirs as they do.
program.enablePositionalOptions();
plainHelp(program);
sayWhatIsMissing(program);
refuseUnknownWords(program);
placeNames();
const wrong = (error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Command failed');
  process.exitCode = 1;
};
// `raptr pi …` is another program: nothing of this one reads its words.
let gone = false;
try { gone = runRar(args); } catch (error) { gone = true; wrong(error); }
if (!gone) program.parseAsync(helpWords(args, program), { from: 'user' }).catch(wrong);

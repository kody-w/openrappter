import { program } from 'commander';
import { intro, outro, text, select, note, spinner, confirm, isCancel, log } from '@clack/prompts';
import chalk from 'chalk';
import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { AgentRegistry } from './agents/index.js';
import type { AgentInfo } from './agents/types.js';
import { ensureHomeDir, loadEnv, saveEnv, loadConfig, saveConfig, HOME_DIR, CONFIG_FILE, ENV_FILE } from './env.js';
import { hasCopilotAvailable, autoAuthIfNeeded, resolveGithubToken, saveGitHubToken } from './copilot-check.js';
import { chat, displayResult } from './chat.js';
import { BUILD, VERSION } from './version.js';
import { doorsEnabled } from './gateway/doors.js';
import { chatReply, drainLater, goOnAfterCards, modelUnavailable, saveForLater } from './gateway/later.js';
import { BAR_OPEN_COMMAND, installBarApp, isBarRunning, launchBar, resolveAppPath } from './cli/bar.js';
import { registerKeeperCommand } from './cli/keeper.js';
import { readWords } from './words.js';
import { registerHatchCommand } from './cli/hatch.js';
import { registerTableCommand } from './cli/table.js';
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
import { registerBuilderCommand } from './cli/builder.js';
import { registerDeviceCommand } from './cli/device.js';
import { estateTour, registerEstateCommand } from './cli/estate.js';
import { registerLocalCommand } from './cli/local.js';
import { localSettings, saveLocal } from './providers/local-settings.js';
import { registerPackCommand } from './cli/pack.js';
import { registerAbsorbCommand } from './cli/absorb.js';
import { locations } from './lan/absorb.js';
import { leadFormation, listFormations, registerLanCommand, remoteTask } from './cli/lan.js';
import { registerLoginCommand, remoteLogin } from './cli/login.js';
import { gatewayAutostart, keepGateway, recordCrashes, registerGatewayCommand, watchGatewayStop } from './cli/gateway.js';
import { registerDoctorCommand } from './cli/doctor.js';
import { olderBody } from './lan/holdings.js';
import { thisMachine } from './visits/index.js';

const execAsync = promisify(exec);

const EMOJI = '🦖';
const NAME = 'openrappter';

// Initialize agent registry
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const registry = new AgentRegistry(path.join(__dirname, 'agents'));

// ═══════════════════════════════════════════════════════════════════════════════
// ONBOARDING HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

async function getGhToken(): Promise<string | null> {
  try {
    const { stdout } = await execAsync('gh auth token', { windowsHide: true, timeout: 8000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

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
  const { listBundledSkills } = await import('./skills/bundled.js');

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
  (await import('./gateway/model-state.js')).markModel(!!githubToken || !!localSettings());
  if (githubToken) {
    log(`${EMOJI} Copilot token validated`);
  } else if (localSettings()) {
    log(`${EMOJI} No GitHub sign-in: the local model answers`);
  } else {
    console.warn(`${EMOJI} No GitHub token found. Run 'openrappter onboard' to set up Copilot.`);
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

  // Set up channel registry — register all channels so they appear in the UI
  const channelRegistry = new ChannelRegistry();

  // Register all supported channels (they show as Offline until configured/connected)
  const telegram = new TelegramChannel({ token: process.env.TELEGRAM_BOT_TOKEN || '' });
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
    imessage.onMessage(async (incoming) => {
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

        const result = await activeAssistant.getResponse(prompt, undefined, undefined, chatKey);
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
            const { saveGitHubToken } = await import('./copilot-check.js');
            saveGitHubToken(newToken, 'device_code');
            const { loadEnv, saveEnv } = await import('./env.js');
            const envData = await loadEnv();
            envData.GITHUB_TOKEN = newToken;
            envData.COPILOT_GITHUB_TOKEN = newToken;
            await saveEnv(envData);
            process.env.GITHUB_TOKEN = newToken;
            process.env.COPILOT_GITHUB_TOKEN = newToken;

            assistant.setGithubToken(newToken);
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
    });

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
        text: incoming.content, channel: 'telegram', conversationId: incoming.conversationId!, sessionId: chatId,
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
    const list: { id: string; type: string; description?: string }[] = [];
    for (const [id, agent] of agents) {
      list.push({
        id,
        type: agent.constructor?.name?.replace(/Agent$/, '').toLowerCase() ?? 'basic',
        description: agent.metadata?.description,
      });
    }
    return list;
  });

  server.setAgentHandler(async (req, stream) => {
    const conversationKey = req.sessionId || req.conversationId || 'default';
    if (req.history) assistant.recall(conversationKey, req.history);
    let agentLogs: string[] = [], model: string | undefined;
    const content = await chatReply(
      assistant,
      {
        text: req.message, channel: req.channelId || 'webchat',
        conversationId: req.conversationId || conversationKey, sessionId: conversationKey,
      },
      stream ? (delta) => stream({ id: '', streaming: true, chunk: delta, done: false }) : undefined, req.once, req.signal, (logs, by) => { agentLogs = logs; model = by; },
    ).finally(() => { if (req.once) assistant.clearConversation(conversationKey); });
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
  server.setAuthTokenCallback((token) => {
    assistant.setGithubToken(token);
    log(`${EMOJI} Copilot token updated from profile store`);
    void drain();
  });

  // Before anybody can ask: a job made while the rest starts must not go to a list nothing runs from.
  const { CronService } = await import('./cron/service.js');
  const cronService = new CronService();
  server.setCronService(await (await import('./gateway/cron-jobs.js')).cronJobs(cronService, path.join(HOME_DIR, 'cron.json')));

  await server.start();

  // Auto-connect Telegram if token is set, and only with the port held: a second copy that cannot serve must not
  // answer messages beside the first, and a poll it left running would keep it alive.
  const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
  if (telegramToken) {
    try {
      await telegram.connect();
      log(`${EMOJI} Telegram connected & polling (t.me/rappterbot)`);
    } catch (err) {
      console.error(`${EMOJI} Telegram connect failed:`, err);
    }
  }

  setInterval(() => void goOnAfterCards(channelRegistry, server).catch(error => console.error('Could not go on after a card:', error)), 2000).unref();
  void drain();
  const laterTimer = setInterval(drain, 5 * 60_000);
  laterTimer.unref();

  // Its own identity and story (story/index.ts). Born once, when the owner's GitHub name is known: RAPP/1 asks for it.
  let complained: string | undefined, build: string | undefined = BUILD ?? VERSION, owner: string | undefined, seen: string | undefined;
  const live = async () => {
    try {
      const home = homeDir();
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

  // ── Cron Service — load jobs and start scheduler ──
  try {
    await cronService.start({
      execute: async (agentId: string, message: string) => {
        console.log(`${EMOJI} Cron executing: agent=${agentId} message="${message.slice(0, 60)}"`);
        try {
          // Use the main assistant for 'Assistant' agentId
          if (agentId === 'Assistant' || agentId === NAME) {
            // Each cron job gets its own conversation key to prevent
            // poisoned history from one job breaking others
            const cronKey = `cron_${agentId}_${Date.now()}`;
            const resp = await assistant.getResponse(message, undefined, undefined, cronKey);
            // Strip voice delimiter from cron output
            let content = resp.content;
            const voiceIdx = content.indexOf('|||VOICE|||');
            if (voiceIdx !== -1) content = content.substring(0, voiceIdx).trim();
            console.log(`${EMOJI} Cron done: agent=${agentId} result=${content.slice(0, 80)}`);
            return content;
          }
          const agent = agents.get(agentId);
          if (!agent) {
            console.log(`${EMOJI} Cron error: Agent not found: ${agentId}`);
            return `Agent not found: ${agentId}`;
          }
          const result = await agent.execute({ query: message });
          console.log(`${EMOJI} Cron done: agent=${agentId} result=${result.slice(0, 80)}`);
          return result;
        } catch (err) {
          console.error(`${EMOJI} Cron error: agent=${agentId}`, (err as Error).message);
          throw err;
        }
      },
    });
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
    const skills = await listBundledSkills();
    return skills.map(s => ({
      name: s.name,
      description: s.description,
      category: s.category,
      enabled: s.eligibility.eligible === 'eligible',
      version: '1.0.0',
    }));
  });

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
    assistant.setModel(params.model);

    // Persist to .env so it survives restarts
    try {
      const env = await loadEnv();
      env.OPENRAPPTER_MODEL = params.model;
      await saveEnv(env);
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
      const resolved = await resolveCopilotApiToken({ githubToken: githubToken ?? '' });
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
  .name('openrappter')
  .description(`${EMOJI} ${NAME} — Local-first AI agent powered by GitHub Copilot SDK`)
  .version(VERSION);

// Default command: interactive chat
program
  .argument('[message...]', 'Message to send')
  .option('-t, --task <task>', 'Run a single task')
  .option('--on <peer-name>', 'Run --task on a paired machine or best:ability,ability')
  .option('--formation <name>', 'Lead the pack on --task as a pack, flock, swarm or hive (list: openrappter formations)')
  .option('--wait', 'Wait for a queued LAN result (default)', true)
  .option('--no-wait', 'Return the queued LAN task ID immediately')
  .option('--ttl <seconds>', 'LAN task lifetime in seconds (default 3600)', Number)
  .option('-e, --evolve <n>', 'Run N evolution ticks', parseInt)
  .option('-d, --daemon', 'Run as background daemon')
  .option('-s, --status', 'Show status')
  .option('-l, --list-agents', 'List available agents')
  .option('--exec <agent>', 'Execute a specific agent')
  .option('--web', 'Open web UI in browser')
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
      displayResult(await remoteTask(options.on, options.task, options));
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

    if (options.exec) {
      const agent = await registry.getAgent(options.exec);
      if (!agent) {
        console.log(`Agent '${options.exec}' not found`);
        return;
      }
      const query = message || '';
      const result = await agent.execute({ query });
      displayResult(result);
      return;
    }

    if (options.task) {
      const s = spinner();
      s.start('Processing...');
      const response = await chat(options.task, registry);
      s.stop('Done');
      displayResult(response);
      return;
    }

    if (options.evolve) {
      console.log(`${EMOJI} Running ${options.evolve} evolution ticks...`);
      for (let i = 1; i <= options.evolve; i++) {
        console.log(`  [${i}] Tick completed`);
      }
      return;
    }

    if (options.web) {
      const webRoot = controlPanel();
      if (!fs.existsSync(path.join(webRoot, 'index.html'))) {
        console.error('Web UI not built. Run: npm run build:page');
        process.exit(1);
      }
      const { port } = await startGatewayInProcess({ webRoot });
      const url = `http://127.0.0.1:${port}`;
      console.log(`${EMOJI} Web UI: ${url}`);
      console.log('Press Ctrl+C to stop\n');
      const openCmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
      execAsync(`${openCmd} ${url}`).catch(() => {});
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
      const response = await chat(message, registry);
      displayResult(response);
      return;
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
registerDeviceCommand(program);
registerLocalCommand(program);
registerEstateCommand(program);
registerPackCommand(program);
registerAbsorbCommand(program);
registerLanCommand(program);
registerLoginCommand(program);
registerGatewayCommand(program);
registerDoctorCommand(program);
program.command('status').description('Show status').action(async () => {
  await registry.discoverAgents();
  await statusCommand();
});

program
  .command('formations')
  .description('The shapes the pack can take for a job: pack, flock, swarm, hive')
  .action(() => listFormations());

// Onboard command
program
  .command('onboard')
  .description('Interactive setup wizard')
  .option('--remote', 'Sign in to GitHub without the interactive wizard')
  .action(async (options: { remote?: boolean }) => {
    if (options.remote) return remoteLogin();
    // Guard: onboard requires an interactive terminal for @clack/prompts
    if (!process.stdin.isTTY) {
      console.log(`${EMOJI} Onboard wizard requires an interactive terminal.`);
      console.log(`Run 'openrappter onboard' directly in your terminal.`);
      return;
    }

    intro(`${EMOJI} Welcome to ${NAME}!`);
    log.info("Let's get you connected. This takes about 2 minutes.");

    const env = await loadEnv();
    const config = await loadConfig();

    const isMac = process.platform === 'darwin';
    const totalSteps = isMac ? 4 : 3;

    // ── Step 1: GitHub Copilot (device code OAuth — no gh CLI required) ────
    log.step(`Step 1 of ${totalSteps} — GitHub Copilot`);

    let copilotReady = false;

    // 1a. Check for existing token: env vars → gh CLI
    let existingToken: string | null = env.GITHUB_TOKEN
      ?? process.env.COPILOT_GITHUB_TOKEN
      ?? process.env.GH_TOKEN
      ?? process.env.GITHUB_TOKEN
      ?? null;

    if (!existingToken) {
      const ghToken = await getGhToken();
      if (ghToken) existingToken = ghToken;
    }

    if (existingToken) {
      // Validate the existing token
      const s = spinner();
      s.start('Validating existing GitHub token…');
      try {
        const { resolveCopilotApiToken } = await import('./providers/copilot-token.js');
        await resolveCopilotApiToken({ githubToken: existingToken });
        env.GITHUB_TOKEN = existingToken;
        copilotReady = true;
        s.stop('Existing GitHub token validated — Copilot is ready!');
      } catch {
        s.stop('Existing token could not access Copilot API');
        existingToken = null; // Fall through to device code flow
      }
    }

    if (!copilotReady && process.env.OPENRAPPTER_ONBOARD_BRAINSTEM === 'true') {
      copilotReady = await hasCopilotAvailable();
      if (!copilotReady) log.info('Sign in once in your Brainstem at http://localhost:7071/login');
    } else if (!copilotReady) {
      // 1b. Offer device code login as the primary path
      const action = await select({
        message: 'How would you like to connect GitHub Copilot?',
        options: [
          { value: 'device', label: 'Log in with GitHub (recommended)', hint: 'opens browser, no gh CLI needed' },
          { value: 'token', label: 'Paste a GitHub token manually' },
          { value: 'local', label: 'Use a model on this computer or in my pack', hint: 'no account needed' },
          { value: 'skip', label: 'Skip for now' },
        ],
      });
      if (isCancel(action)) { outro('Setup cancelled.'); process.exit(0); }

      if (action === 'local') {
        await localOnboarding();
      } else if (action === 'device') {
        try {
          const { deviceCodeLogin } = await import('./providers/copilot-auth.js');

          const s = spinner();
          s.start('Requesting device code from GitHub…');

          const token = await deviceCodeLogin(
            (code, url) => {
              s.stop('Device code received');

              // Copy code to clipboard on macOS so user can just paste
              if (process.platform === 'darwin') {
                execAsync(`echo -n "${code}" | pbcopy`).catch(() => {});
              }

              // Big, impossible-to-miss display
              console.log('');
              console.log(chalk.bgGreen.black.bold('  YOUR CODE  '));
              console.log('');
              console.log(chalk.bold.green(`    ${code}`));
              console.log('');
              console.log(chalk.dim(`  Copied to clipboard — paste it on the GitHub page.`));
              console.log(chalk.dim(`  URL: ${url}`));
              console.log('');

              note(
                `Code:  ${chalk.bold(code)}  (copied to clipboard)\nURL:   ${url}\n\nPaste the code on GitHub to authorize.`,
                'GitHub Device Login'
              );
              // Try to open browser
              const openCmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
              execAsync(`${openCmd} ${url}`).catch(() => {});
            },
          );

          // Token received — save to credentials file + env
          env.GITHUB_TOKEN = token;
          saveGitHubToken(token, 'device_code');
          copilotReady = true;
          log.success('GitHub authorized — Copilot is ready!');
        } catch (err) {
          log.warn(`Device code login failed: ${(err as Error).message}`);
          log.info('You can try pasting a token manually or skip for now.');

          // Fallback: offer manual token paste
          const manualToken = await text({
            message: 'GitHub token (or press Enter to skip):',
            placeholder: 'ghp_xxxxxxxxxxxx',
            validate: (val) => {
              if (!val) return undefined;
              if (val.length < 10) return 'Token looks too short';
              return undefined;
            },
          });
          if (isCancel(manualToken)) { outro('Setup cancelled.'); process.exit(0); }

          if (manualToken && typeof manualToken === 'string' && manualToken.length > 0) {
            env.GITHUB_TOKEN = manualToken;
            saveGitHubToken(manualToken, 'manual');
            copilotReady = true;
            log.success('Token saved.');
          }
        }
      } else if (action === 'token') {
        note(
          'Paste a GitHub personal access token (classic or fine-grained).\n' +
          'Get one at: https://github.com/settings/tokens',
          'Manual Token'
        );

        const manualToken = await text({
          message: 'GitHub token (or press Enter to skip):',
          placeholder: 'ghp_xxxxxxxxxxxx',
          validate: (val) => {
            if (!val) return undefined;
            if (val.length < 10) return 'Token looks too short';
            return undefined;
          },
        });
        if (isCancel(manualToken)) { outro('Setup cancelled.'); process.exit(0); }

        if (manualToken && typeof manualToken === 'string' && manualToken.length > 0) {
          env.GITHUB_TOKEN = manualToken;
          saveGitHubToken(manualToken, 'manual');
          copilotReady = true;
          log.success('Token saved.');
        } else {
          log.info('Skipped — you can set GITHUB_TOKEN later.');
        }
      } else {
        log.info('Skipped — run `openrappter onboard` anytime to connect Copilot.');
      }
    }

    // ── Telegram: skipped by default (add later with `openrappter onboard --telegram`) ──
    const telegramReady = false;

    // ── iMessage channel (macOS only) ──
    let imessageReady = false;
    if (isMac) {
      log.step(`Step 2 of ${totalSteps} — iMessage Channel`);
      const setupIMessage = await confirm({
        message: 'Enable iMessage channel? (AI responds to your texts via this Mac)',
        initialValue: true,
      });

      if (!isCancel(setupIMessage) && setupIMessage) {
        // Try to auto-detect iMessage addresses from chat.db
        let detectedIds: string[] = [];
        let selfEmail = '';
        try {
          const { stdout } = await execAsync(
            `sqlite3 ~/Library/Messages/chat.db "SELECT DISTINCT chat_identifier FROM chat WHERE chat_identifier LIKE '%@%' OR chat_identifier LIKE '+%' ORDER BY ROWID DESC LIMIT 10"`,
            { timeout: 5000 }
          );
          detectedIds = stdout.trim().split('\n').filter(Boolean);
          if (detectedIds.length > 0) {
            log.info('Found iMessage conversations:');
            for (const id of detectedIds.slice(0, 5)) {
              console.log(`    ${id}`);
            }
            // Prefer an @icloud.com or @me.com email as self ID
            selfEmail = detectedIds.find(id => id.includes('@icloud.com') || id.includes('@me.com')) || detectedIds[0];
          }
        } catch {
          log.warn('Could not read Messages database — grant Full Disk Access for auto-detection');
          log.info('System Settings → Privacy & Security → Full Disk Access → add Terminal');
        }

        // Ask for the user's own iMessage ID (Apple ID email or phone)
        const imsgId = await text({
          message: 'Your iMessage ID (Apple ID email or phone number):',
          initialValue: selfEmail,
          placeholder: 'you@icloud.com',
          validate: (val) => {
            if (!val) return 'An iMessage ID is required — enter your Apple ID email or phone';
            if (!val.includes('@') && !val.startsWith('+')) {
              return 'Enter an email or phone number starting with +';
            }
            return undefined;
          },
        });

        if (!isCancel(imsgId) && imsgId && typeof imsgId === 'string' && imsgId.length > 0) {
          env.IMESSAGE_SELF_ID = imsgId;
          imessageReady = true;
          log.success(`iMessage self ID set to ${imsgId}`);

          // Ask which contacts should trigger AI responses
          // Pre-fill with detected phone numbers/contacts (excluding self)
          const otherContacts = detectedIds
            .filter(id => id !== imsgId && (id.startsWith('+') || !id.includes('@icloud.com')))
            .slice(0, 3)
            .join(', ');

          const allowedContacts = await text({
            message: 'Which contacts should the AI respond to? (comma-separated phones/emails):',
            initialValue: otherContacts,
            placeholder: '+15551234567, friend@icloud.com',
          });
          if (!isCancel(allowedContacts) && allowedContacts && typeof allowedContacts === 'string' && allowedContacts.trim().length > 0) {
            env.IMESSAGE_ALLOWED_CONTACTS = allowedContacts.trim();
            log.success(`AI will respond to: ${allowedContacts.trim()}`);
          }

          log.info('Contacts can send @ to start real-time chat, and @ again to stop.');
        }
      }
    }

    // ── Step N: Save & Verify ───────────────────────────────────────────────
    log.step(`Step ${isMac ? 3 : 2} of ${totalSteps} — Saving configuration`);

    // Bug 2 fix: wrap saves in try/catch with specific error messages
    const savedKeys = Object.keys(env);
    try {
      await saveEnv(env);
      log.success(`Saved ${ENV_FILE} (${savedKeys.join(', ')})`);
    } catch (err) {
      log.error(`Failed to save env file: ${(err as Error).message}`);
      log.warn(`Keys that were not saved: ${savedKeys.join(', ')}`);
    }

    config.setupComplete = true;
    config.copilotAvailable = copilotReady;
    config.telegramConnected = telegramReady;
    config.onboardedAt = new Date().toISOString();
    try {
      await saveConfig(config);
      log.success(`Saved ${CONFIG_FILE}`);
    } catch (err) {
      log.error(`Failed to save config file: ${(err as Error).message}`);
    }

    // ── Summary ─────────────────────────────────────────────────────────────
    const summaryLines = [
      `Copilot:  ${copilotReady ? '✅ Connected' : '❌ Not configured'}`,
      ...(isMac ? [`iMessage: ${imessageReady ? '✅ Connected' : '⬚  Not configured'}`] : []),
      `Telegram: ${telegramReady ? '✅ Connected' : '⬚  Not configured'}`,
      '',
      `Config:   ${CONFIG_FILE}`,
      `Env:      ${ENV_FILE}`,
    ];
    note(summaryLines.join('\n'), '📋 Setup Summary');

    // ── Step N: Start daemon automatically ──────────────────────────────────
    log.step(`Step ${totalSteps} of ${totalSteps} — Starting background daemon`);

    let daemonStarted = false;
    const daemonPort = parseInt(process.env.OPENRAPPTER_PORT ?? '18790', 10);

    // Check if daemon is already running
    let alreadyRunning = false;
    try {
      const net = await import('net');
      alreadyRunning = await new Promise<boolean>((resolve) => {
        const sock = net.createConnection({ host: '127.0.0.1', port: daemonPort }, () => {
          sock.destroy();
          resolve(true);
        });
        sock.on('error', () => resolve(false));
        sock.setTimeout(1000, () => { sock.destroy(); resolve(false); });
      });
    } catch {
      alreadyRunning = false;
    }

    if (alreadyRunning) {
      log.success(`Daemon already running on port ${daemonPort}`);
      daemonStarted = true;
    } else {
      // Start the daemon in a detached child process
      const s = spinner();
      s.start('Starting openrappter daemon…');
      try {
        const { spawn } = await import('child_process');
        const nodeBin = process.execPath;
        const indexPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'index.js');

        const child = spawn(nodeBin, [indexPath, '--daemon'], {
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, ...env },
        });

        // Wait up to 8 seconds for the gateway to start
        const started = await new Promise<boolean>((resolve) => {
          let output = '';
          const timeout = setTimeout(() => resolve(false), 8000);
          child.stdout?.on('data', (data: Buffer) => {
            output += data.toString();
            if (output.includes('gateway running')) {
              clearTimeout(timeout);
              resolve(true);
            }
          });
          child.on('error', () => { clearTimeout(timeout); resolve(false); });
        });

        child.unref();

        if (started) {
          daemonStarted = true;
          s.stop('Daemon started — gateway running on ws://127.0.0.1:' + daemonPort);
        } else {
          s.stop('Daemon may still be starting — check with: openrappter --status');
        }
      } catch (err) {
        s.stop(`Could not start daemon: ${(err as Error).message}`);
      }
    }

    // Install launchd agent (macOS) so daemon survives reboots
    if (process.env.OPENRAPPTER_PACK === '1') {
      log.info(gatewayAutostart('status'));
    } else if (process.platform === 'darwin') {
      const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.openrappter.daemon.plist');
      try {
        const nodeBin = process.execPath;
        const indexPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'index.js');
        const logPath = path.join(HOME_DIR, 'daemon.log');

        const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.openrappter.daemon</string>
    <key>ProgramArguments</key>
    <array>
        <string>${nodeBin}</string>
        <string>${indexPath}</string>
        <string>--daemon</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${logPath}</string>
    <key>StandardErrorPath</key>
    <string>${logPath}</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>${process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}</string>
        <key>HOME</key>
        <string>${os.homedir()}</string>
    </dict>
</dict>
</plist>`;

        fs.mkdirSync(path.dirname(plistPath), { recursive: true });
        fs.writeFileSync(plistPath, plist);
        // Load the plist (don't fail if already loaded)
        execAsync(`launchctl load -w "${plistPath}" 2>/dev/null`).catch(() => {});
        log.success('Auto-start installed — daemon will restart on login');
      } catch {
        log.info('Auto-start not installed — run `openrappter --daemon` manually after reboots');
      }
    } else if (process.platform === 'win32') {
      log.info('Check sign-in startup with `openrappter gateway autostart status`');
    } else {
      log.info('Tip: Add `openrappter --daemon &` to your shell profile for auto-start');
    }

    // ── Set up daily tip cron job (onboarding drip) ──
    try {
      const cronFile = path.join(HOME_DIR, 'cron.json');
      let cronJobs: Array<Record<string, unknown>> = [];
      try {
        cronJobs = JSON.parse(fs.readFileSync(cronFile, 'utf-8'));
      } catch { /* no cron.json yet */ }

      const hasTip = cronJobs.some(j => j.agentId === 'DailyTip');
      if (!hasTip) {
        cronJobs.push({
          id: 'job_daily_tip',
          name: 'daily-tip',
          schedule: '0 9 * * *',
          agentId: 'DailyTip',
          message: 'Send today\'s onboarding tip',
          enabled: true,
          createdAt: new Date().toISOString(),
        });
        fs.writeFileSync(cronFile, JSON.stringify(cronJobs, null, 2));
        log.success('Daily tips enabled — you\'ll get one tip per day at 9am for 30 days');
      }

      // Install terminal-notifier for clickable notifications (macOS)
      if (process.platform === 'darwin') {
        try {
          await execAsync('which terminal-notifier');
        } catch {
          try {
            await execAsync('which brew');
            const s = spinner();
            s.start('Installing clickable notifications (terminal-notifier)…');
            await execAsync('brew install terminal-notifier');
            s.stop('Clickable notifications ready — tips will open the app when clicked');
          } catch {
            // Homebrew not available or install failed — osascript fallback works fine
          }
        }
      }
    } catch {
      // Non-critical — tips just won't be scheduled
    }

    // Send the first tip immediately as a welcome notification
    try {
      const tipAgent = (await registry.getAgent('DailyTip'));
      if (tipAgent) {
        await tipAgent.execute({ action: 'tip' });
        log.success('Welcome notification sent — click it to open openrappter!');
      }
    } catch { /* non-critical */ }

    // ── Hatch: Install & launch menubar app (macOS only) ─────────────────
    let menubarInstalled = false;
    if (process.platform === 'darwin') {
      const hasApp = resolveAppPath();

      if (!hasApp) {
        const installBar = await confirm({
          message: 'Install the OpenRappter menu bar app? (animated dino in your menu bar)',
          initialValue: true,
        });

        if (!isCancel(installBar) && installBar) {
          const s = spinner();
          s.start('Hatching into your menu bar…');
          try {
            await installBarApp();
            await execAsync(BAR_OPEN_COMMAND, { timeout: 5000 });

            menubarInstalled = true;
            s.stop('OpenRappter hatched into your menu bar! 🦖');
          } catch (err) {
            s.stop('Menu bar install failed — you can download it manually');
            log.warn(`Error: ${(err as Error).message}`);
            log.info('Download: https://github.com/kody-w/openrappter/releases/tag/v1.8.0-bar');
          }
        }
      } else {
        try {
          if (!(await isBarRunning())) await execAsync(BAR_OPEN_COMMAND, { timeout: 5000 });
          menubarInstalled = true;
        } catch (err) {
          log.warn(`Could not launch OpenRappter: ${(err as Error).message}`);
        }
      }
    }

    // ── Final Summary ───────────────────────────────────────────────────────
    const finalLines = [
      `Copilot:    ${copilotReady ? '✅ Ready' : '❌ Not configured'}`,
      `Telegram:   ${telegramReady ? '✅ Connected' : '⬚  Skipped'}`,
      `iMessage:   ${imessageReady ? '✅ Watching ' + (env.IMESSAGE_SELF_ID || '') : '⬚  Skipped'}`,
      `Daemon:     ${daemonStarted ? '✅ Running on port ' + daemonPort : '⬚  Not started'}`,
      `Cron Jobs:  ${daemonStarted ? '✅ Scheduled' : '⬚  Waiting for daemon'}`,
      `Auto-start: ${process.platform === 'darwin' ? '✅ Installed (launchd)' : '⬚  Manual'}`,
      ...(menubarInstalled ? [`Menu Bar:   ✅ OpenRappter running`] : []),
      '',
      `Chat:       openrappter "hello"`,
      `Status:     openrappter --status`,
      `Dashboard:  openrappter --web`,
      ...(process.platform === 'darwin' && !menubarInstalled ? [`Menu Bar:   openrappter bar`] : []),
      `Re-run:     openrappter onboard`,
    ];
    note(finalLines.join('\n'), `${EMOJI} Everything is running`);

    if (process.stdin.isTTY) {
      const search = await confirm({ message: 'Search this computer for agents and skills you already have, and make rappters from them? It shows what it found and asks before it makes anything.', initialValue: true });
      if (!isCancel(search) && search) await estateTour().catch(error => log.warn(`The search did not finish: ${error instanceof Error ? error.message : error}. Any time: openrappter estate`));
    }

    outro(`${EMOJI} You're all set! openrappter is running in the background.`);
  });


// Reset command
program
  .command('reset')
  .description('Clear all credentials, config, and cached tokens for a fresh start')
  .option('-y, --yes', 'Skip confirmation')
  .action(async (options) => {
    const filesToDelete = [
      { path: ENV_FILE, label: '.env (credentials)' },
      { path: CONFIG_FILE, label: 'config.json' },
      { path: path.join(HOME_DIR, 'credentials', 'copilot-token.json'), label: 'cached Copilot token' },
      { path: path.join(HOME_DIR, 'credentials', 'github-token.json'), label: 'cached GitHub token' },
      { path: path.join(HOME_DIR, 'memory.json'), label: 'memory store' },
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
    console.log(`  Run ${chalk.bold('openrappter onboard')} to set up again.\n`);
  });

/** The onboarding without an account: what runs here already, else the model that fits this computer. */
async function localOnboarding(): Promise<void> {
  const { download, find, getOllama, hasOllama, pick, test, thisComputer } = await import('./local-setup.js');
  const s = spinner();
  try {
    const [here] = [...await find(), ...await (await import('./lan/model.js')).sharedModels().catch(() => [])], { memoryGb, freeGb } = thisComputer();
    let options: { url: string; model?: string };
    if (here) options = { url: here.url, model: here.models[0] };
    else {
      const choice = pick(memoryGb, freeGb);
      if (!choice) { log.warn(`No model fits: only ${freeGb.toFixed(0)} GB are free.`); return; }
      if (!await hasOllama()) { log.info(`Install Ollama, then run: openrappter local setup --only\n${getOllama}`); return; }
      const ok = await confirm({ message: `Download ${choice.model} (${choice.gb} GB)?` });
      if (isCancel(ok) || !ok) return;
      s.start(`Downloading ${choice.model}`);
      options = await download(choice.model, text => s.message(`Downloading ${choice.model}: ${text}`));
      s.stop(`${choice.model} is here`);
    }
    s.start('Asking it a question');
    const { model, tools, seconds } = await test(options);
    s.stop(`${model} answered in ${seconds.toFixed(1)} s${tools ? '' : ', but does not use tools, so it can only talk'}`);
    saveLocal({ ...options, only: true });
  } catch (error) {
    s.stop('The local model is not ready');
    log.warn(`${(error as Error).message}. Try again with: openrappter local setup --only`);
    return;
  }
}

// Status command
async function statusCommand(): Promise<void> {
  const copilotOk = await hasCopilotAvailable();
  const config = await loadConfig();
  const agents = await registry.listAgents();
  const env = await loadEnv();

  const hasTelegram = !!(env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN);

  console.log(`\n${EMOJI} ${NAME} Status\n`);
  console.log(`  Version:  ${VERSION}`);
  console.log(`  Machine:  ${thisMachine()}`);
  console.log(`  Home:     ${HOME_DIR}`);
  const older = olderBody(HOME_DIR);
  if (older) console.log(`  Older copy: ${older.repo} (${older.commits} local commits, ${older.changes} changes, ${older.stashes} stashes at install)`);
  console.log(`  Copilot:  ${copilotOk ? chalk.green('✅ Available (direct API)') : chalk.yellow('❌ No GitHub token — run: openrappter onboard')}`);
  const local = localSettings();
  console.log(`  Local:    ${local ? chalk.green(`✅ ${local.model ?? local.url}${local.only ? ' (the only model)' : ' (backup)'}`) : chalk.dim('⬚  Not set — openrappter local')}`);
  console.log(`  Telegram: ${hasTelegram ? chalk.green('✅ Connected') : chalk.dim('⬚  Not configured')}`);
  console.log(`  Setup:    ${config.setupComplete ? chalk.green('✅ Complete') : chalk.yellow('Not run — try: openrappter onboard')}`);
  console.log(`  Agents:   ${agents.length} loaded`);
  if (agents.length > 0) {
    console.log(`    ${agents.map((a: AgentInfo) => a.name).join(', ')}`);
  }
  console.log('');
}

// Interactive mode — direct-API chat with streaming (no gateway needed)
async function interactiveMode(): Promise<void> {
  const agents = await registry.getAllAgents();
  const githubToken = await autoAuthIfNeeded();

  const { Assistant } = await import('./agents/Assistant.js');
  const assistant = new Assistant(agents, {
    name: NAME,
    description: 'a helpful local-first AI assistant with shell, memory, and skill agents',
    model: process.env.OPENRAPPTER_MODEL,
    githubToken: githubToken ?? undefined,
    workspaceDir: process.env.OPENRAPPTER_WORKSPACE_DIR,
  });

  const { startInteractiveChat } = await import('./tui/interactive.js');
  await startInteractiveChat({ assistant, emoji: EMOJI, name: NAME, version: VERSION });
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

// Channel command — release channel switching (stable / experimental)
const channelCmd = program
  .command('channel')
  .description('Manage release channels (stable / experimental digital twin)');

channelCmd
  .command('status')
  .description('Show current channel, branch, and drift from stable')
  .action(async () => {
    const { channelStatus } = await import('./infra/channel.js');
    try {
      const s = channelStatus();
      console.log('');
      console.log(`  ${EMOJI} Release Channel`);
      console.log(`  ──────────────────────────`);
      console.log(`  Current:       ${s.current === 'stable' ? '🟢 stable' : '🟡 experimental'}`);
      console.log(`  Branch:        ${s.branch}`);
      console.log(`  Stable:        ${s.stableBranch}`);
      console.log(`  Experimental:  ${s.experimentalBranch}`);
      if (s.current === 'experimental') {
        console.log(`  Ahead/Behind:  +${s.commitsAheadStable} / -${s.commitsBehindStable}`);
      }
      console.log(`  Dirty:         ${s.dirty ? '⚠️  uncommitted changes' : '✅ clean'}`);
      console.log(`  Promote:       ${s.promoteEnabled ? '🔓 enabled' : '🔒 disabled'}`);
      console.log('');
    } catch (err) {
      console.error(`Error: ${(err as Error).message}`);
      process.exit(1);
    }
  });

channelCmd
  .command('switch <target> [branch]')
  .description('Switch to stable or experimental <branch>')
  .action(async (target: string, branch?: string) => {
    if (target !== 'stable' && target !== 'experimental') {
      console.error('Target must be "stable" or "experimental"');
      process.exit(1);
    }
    const { switchChannel } = await import('./infra/channel.js');
    try {
      const msg = switchChannel(target as 'stable' | 'experimental', branch);
      console.log(`\n  ✅ ${msg}\n`);
    } catch (err) {
      console.error(`Error: ${(err as Error).message}`);
      process.exit(1);
    }
  });

channelCmd
  .command('promote')
  .description('Cherry-pick experimental commits to stable (must enable first)')
  .option('--enable', 'Enable promote (safety gate)')
  .option('--disable', 'Disable promote')
  .option('--count <n>', 'Number of commits to promote', '1')
  .action(async (options: { enable?: boolean; disable?: boolean; count?: string }) => {
    const { enablePromote, promoteToStable } = await import('./infra/channel.js');
    try {
      if (options.enable) { console.log(`\n  ${enablePromote(true)}\n`); return; }
      if (options.disable) { console.log(`\n  ${enablePromote(false)}\n`); return; }
      const n = parseInt(options.count ?? '1', 10);
      const msg = promoteToStable(n);
      console.log(`\n  ✅ ${msg}\n`);
    } catch (err) {
      console.error(`Error: ${(err as Error).message}`);
      process.exit(1);
    }
  });

// The Mac app starts its gateway with these words, also one installed long ago. A `--port` of the whole program would take the one of `gateway --port` away.
const args = process.argv.slice(2);
if (args.length === 3 && args[0] === '--daemon' && args[1] === '--port' && /^\d+$/.test(args[2])) process.env.OPENRAPPTER_PORT = args.splice(1)[1];

// What stands behind a command is that command's alone. Otherwise the program took its own options from there, such as --status,
// and `update --status` updated. Set here and not before: the commands under a command keep reading theirs as they do.
program.enablePositionalOptions();
program.parseAsync(args, { from: 'user' }).catch(error => {
  console.error(error instanceof Error ? error.message : 'Command failed');
  process.exitCode = 1;
});

/**
 * WebSocket Gateway Server
 * openclaw-compatible protocol: connect handshake, frame-based messaging,
 * chat.send → agent wiring, event broadcasting
 */

import { Once, type Answer } from './once.js';
import { watchPresence } from '../visits/presence.js';
import { busy, duringTask } from '../lan/activity.js';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'crypto';
import { safeCompare } from '../security/safe-compare.js';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import fs from 'fs';
import path from 'path';
import { HOME_DIR, changeEnv } from '../env.js';
import type {
  GatewayConfig,
  GatewayStatus,
  ConnectionInfo,
  RpcMethodHandler,
  StreamingResponse,
  HealthResponse,
  AgentRequest,
  AgentResponse,
  ChatSession,
  ChatMessage,
  SendMessageRequest,
} from './types.js';
import { RUN } from './run.js';
import { InvalidParams, RPC_ERROR, GatewayEvents } from './types.js';
import type { CronJobs } from './cron-jobs.js';
import { settingsStay, settingsView } from './settings-view.js';
import { registerShowcaseMethods } from './methods/showcase-methods.js';
import { packStatus } from '../lan/pack.js';
import { packFind } from '../lan/find.js';
import { registerRappterMethods } from './methods/rappter-methods.js';
import { registerAuthMethods } from './methods/auth-methods.js';
import { registerBackupMethods } from './methods/backup-methods.js';
import { registerNeedsMethods, watchNeeds } from './methods/needs-methods.js';
import { checkDoor } from './doors.js';
import type { RappterManager } from './rappter-manager.js';
import { VERSION } from '../version.js';
import { z } from 'zod';
import { modelState } from './model-state.js';
import { cancelDeferredChat, modelUnavailable, putAside } from './later.js';
import { closed, namedBy } from './named.js';
import { Shares } from './share.js';
import { fit, HandedBack, type Hand } from '../agents/hands.js';
import { asMessages, dropTranscript, keepTranscript, readTranscript } from './transcript.js';

const DEFAULT_PORT = 18790;
const DEFAULT_HEARTBEAT_INTERVAL = 30000;
const DEFAULT_CONNECTION_TIMEOUT = 120000;
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_REQUESTS = 100;
const PROTOCOL_VERSION = 3;
const VOICE_DELIMITER = '|||VOICE|||';
/** Largest request a client may send: the WebSocket policy below and HTTP POST bodies share it. */
const MAX_PAYLOAD = 5_000_000;
/** An unauthenticated POST is always refused; this is only enough to read its id. */
const UNAUTHENTICATED_PAYLOAD = 65_536;

const words = z.string().refine(text => !!text.trim());
const exchange = z.object({ id: words, user: words, assistant: words });
/** What a Brainstem refuses, in its order and its words (RAPP/1, section 8): one that asks here is told the same. `message` and `query` are other names for the question. */
function refused(asked: unknown): string | undefined {
  if (!asked || typeof asked !== 'object' || Array.isArray(asked)) return 'Request body must be a JSON object';
  const it = asked as Record<string, unknown>, question = it.user_input ?? it.message ?? it.query, told = it.conversation_history;
  if (question !== undefined && question !== null && typeof question !== 'string' || it.user_input === null && !it.message && !it.query) return 'user_input must be a string';
  if (told !== undefined && told !== null) {
    if (!Array.isArray(told)) return 'conversation_history must be an array';
    for (const [n, one] of (told as unknown[]).entries()) {
      if (!one || typeof one !== 'object' || Array.isArray(one)) return `conversation_history[${n}] must be an object`;
      const { role, content } = one as { role?: unknown; content?: unknown };
      if (!['user', 'assistant', 'tool'].includes(role as string)) return `conversation_history[${n}].role is invalid`;
      if (typeof content !== 'string') return `conversation_history[${n}].content must be a string`;
    }
  }
  return question?.trim() ? undefined : 'user_input is required';
}
/** What it does not know, or cannot use, is passed over and never refused. */
const chatQuestion = z.object({
  user_input: words.optional().catch(undefined), message: words.optional().catch(undefined), query: words.optional().catch(undefined),
  conversation_history: z.array(z.object({ role: z.string(), content: z.unknown() })).nullish(),
  session_id: z.string().trim().min(1).max(200).nullish().catch(undefined),
  hands: z.array(z.unknown()).nullish().catch(undefined).transform((list): Hand[] => fit(list ?? [])),
  meanwhile: z.array(z.unknown()).nullish().catch(undefined).transform(list => (list ?? []).flatMap(one => { const read = exchange.safeParse(one); return read.success ? [read.data] : []; }).slice(-40)),
});

const turnsOf = (one: { user: string; assistant: string }) => [{ role: 'user' as const, content: one.user }, { role: 'assistant' as const, content: one.assistant }];

/** Parse a response that may contain a |||VOICE||| delimiter into formatted + voice parts */
function parseVoiceDelimiter(content: string): { text: string; voiceText: string } {
  if (!content) return { text: '', voiceText: '' };

  const parts = content.split(VOICE_DELIMITER);
  if (parts.length >= 2) {
    return { text: parts[0].trim(), voiceText: parts[1].trim() };
  }

  // No delimiter — extract first sentence as fallback voice text
  const stripped = content.replace(/\*\*|`{1,3}[^`]*`{1,3}|#{1,3}\s|>|---/g, '').trim();
  const sentences = stripped.split(/(?<=[.!?])\s+/);
  const voiceText = sentences[0]?.trim() || "I've completed your request.";
  return { text: content.trim(), voiceText };
}

interface RateLimitEntry {
  count: number;
  windowStart: number;
}

type StreamCallback = (response: StreamingResponse) => void;


function rpcError(error: unknown) {
  return {
    code: error instanceof InvalidParams ? RPC_ERROR.INVALID_PARAMS : RPC_ERROR.INTERNAL_ERROR,
    message: error instanceof Error ? error.message : String(error),
  };
}

/** Parsed incoming frame — either new protocol or legacy JSON-RPC */
interface ParsedFrame {
  type: 'req';
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

/** From an older or an edited file it can have any shape, and one odd chat must not hide the others. */
function label(messages: unknown): string | undefined {
  const said = Array.isArray(messages) ? messages.find(m => m?.role === 'user' && typeof m.content === 'string')?.content as string | undefined : undefined;
  return said?.slice(0, 1000).replace(/\s+/g, ' ').trim().slice(0, 100) || undefined;
}

/** Can this copy still write what it learns? With less than 200 MB left it soon cannot. */
function storage(): boolean {
  try { fs.accessSync(HOME_DIR, fs.constants.W_OK); const disk = fs.statfsSync(HOME_DIR); return disk.bavail * disk.bsize > 200_000_000; } catch { return false; }
}

export class GatewayServer {
  private wss: WebSocketServer | null = null;
  private httpServer: ReturnType<typeof createServer> | null = null;
  private connections = new Map<string, { ws: WebSocket; info: ConnectionInfo }>();
  private methods = new Map<string, { handler: RpcMethodHandler; requiresAuth: boolean }>();
  private rateLimits = new Map<string, RateLimitEntry>();
  private config: GatewayConfig;
  private startedAt: number | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private stopNeedsWatcher?: () => void;
  private stopPresence?: () => void;
  private stopTending?: () => void;
  private stopLan?: Awaited<ReturnType<typeof import('../lan/server.js').watchLan>>;

  // Rappter multi-soul manager
  private rappterManager?: RappterManager;

  // Callback to update the running Copilot provider token after auth.login
  private onAuthTokenUpdate?: (token: string) => void;

  // External handlers
  private readonly shares = new Shares();
  private agentHandler?: (
    request: AgentRequest,
    stream?: StreamCallback
  ) => Promise<AgentResponse>;
  private sessionStore = new Map<string, ChatSession>();
  /** Answers being written now, by run. */
  private answering = new Map<string, { sessionKey: string; stop(): void }>();
  private once = new Once();
  /** The sign-in that a program began here (`/login`), until it is done. */
  private signedIn = 0;
  private beginning?: Promise<unknown>;
  private signingIn?: { code: string; page: string; shown: string; until: number };
  private channelRegistry?: {
    getStatusList(): { id: string; type: string; connected: boolean; configured: boolean; failed?: boolean; running: boolean; lastActivity?: string; lastConnectedAt?: string; messageCount: number }[];
    sendMessage(request: SendMessageRequest): Promise<void>;
    connectChannel(type: string): Promise<void>;
    disconnectChannel(type: string): Promise<void>;
    probeChannel(type: string): Promise<{ ok: boolean; error?: string }>;
    configureChannel(type: string, config: Record<string, unknown>): void;
    getChannelConfig(type: string): { config: Record<string, unknown>; fields: { key: string; label: string; type: string; required: boolean }[] };
  };
  private cronService?: CronJobs;
  private agentList?: () => { id: string; type: string; description?: string; capabilities?: string[]; tools?: { name: string; description?: string }[]; channels?: { type: string; connected: boolean }[] }[];
  private cronStore: Record<string, unknown>[] = [];

  constructor(config?: Partial<GatewayConfig>) {
    this.config = {
      doors: config?.doors ?? true,
      port: config?.port ?? DEFAULT_PORT,
      bind: config?.bind ?? 'loopback',
      allowedOrigins: config?.allowedOrigins,
      auth: config?.auth ?? { mode: 'none' },
      heartbeatInterval: config?.heartbeatInterval ?? DEFAULT_HEARTBEAT_INTERVAL,
      connectionTimeout: config?.connectionTimeout ?? DEFAULT_CONNECTION_TIMEOUT,
      webRoot: config?.webRoot,
    };
    this.loadSessions();
    this.loadCronStore();
  }

  /* ---- persistence ---- */

  private get dataDir(): string {
    const dir = process.env.OPENRAPPTER_HOME || HOME_DIR;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private get sessionsPath(): string {
    return path.join(this.dataDir, 'sessions.json');
  }

  private loadSessions() {
    try {
      if (fs.existsSync(this.sessionsPath)) {
        const data = JSON.parse(fs.readFileSync(this.sessionsPath, 'utf-8'));
        if (Array.isArray(data)) {
          for (const s of data) {
            this.sessionStore.set(s.id, s);
          }
        }
      }
    } catch (error) {
      console.error('Could not load chat sessions:', error);
    }
  }

  private saveSessions() {
    const destination = this.sessionsPath;
    const tmp = `${destination}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(Array.from(this.sessionStore.values())), { mode: 0o600 });
      fs.renameSync(tmp, destination);
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      throw error;
    }
  }

  private get cronStorePath(): string {
    return path.join(this.dataDir, 'cron.json');
  }

  private loadCronStore() {
    try {
      if (fs.existsSync(this.cronStorePath)) {
        this.cronStore = JSON.parse(fs.readFileSync(this.cronStorePath, 'utf-8'));
      }
    } catch { /* ignore */ }
  }

  private saveCronStore() {
    try {
      fs.writeFileSync(this.cronStorePath, JSON.stringify(this.cronStore, null, 2));
    } catch { /* ignore */ }
  }

  setAgentHandler(
    handler: (request: AgentRequest, stream?: StreamCallback) => Promise<AgentResponse>
  ): void {
    this.agentHandler = (...args) => duringTask(() => handler(...args));
  }

  /**
   * Register a callback invoked when auth.login or auth.switch provides a new token.
   * Use this to update the running Copilot provider without a restart.
   */
  setAuthTokenCallback(cb: (token: string) => void): void {
    this.onAuthTokenUpdate = cb;
  }

  setChannelRegistry(registry: {
    getStatusList(): { id: string; type: string; connected: boolean; configured: boolean; running: boolean; lastActivity?: string; lastConnectedAt?: string; messageCount: number }[];
    sendMessage(request: SendMessageRequest): Promise<void>;
    connectChannel(type: string): Promise<void>;
    disconnectChannel(type: string): Promise<void>;
    probeChannel(type: string): Promise<{ ok: boolean; error?: string }>;
    configureChannel(type: string, config: Record<string, unknown>): void;
    getChannelConfig(type: string): { config: Record<string, unknown>; fields: { key: string; label: string; type: string; required: boolean }[] };
  }): void {
    this.channelRegistry = registry;
  }

  setCronService(service: CronJobs): void {
    this.cronService = service;
  }

  setAgentList(listFn: () => { id: string; type: string; description?: string; capabilities?: string[]; tools?: { name: string; description?: string }[]; channels?: { type: string; connected: boolean }[] }[]): void {
    this.agentList = listFn;
  }

  setRappterManager(manager: RappterManager): void {
    this.rappterManager = manager;
  }

  registerMethod<P = unknown, R = unknown>(
    name: string,
    handler: RpcMethodHandler<P, R>,
    options?: { requiresAuth?: boolean }
  ): void {
    this.methods.set(name, {
      handler: handler as RpcMethodHandler,
      requiresAuth: options?.requiresAuth ?? true, // Forgotten, it must not be open.
    });
  }

  async start(): Promise<void> {
    if (this.wss) return;
    if (this.config.bind !== 'loopback' && this.config.auth?.mode === 'none') {
      throw new Error('Non-loopback gateway binding requires token or password authentication');
    }

    const host = this.config.bind === 'all' ? '0.0.0.0' : '127.0.0.1'; // Only the clear word opens it to the network.

    this.httpServer = createServer((req, res) => {
      // One odd request must not end the gateway for everybody: an error nobody catches here does.
      try { this.handleHttpRequest(req, res); } catch (error) {
        console.error('Gateway request failed:', error);
        if (!res.headersSent) res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Bad request' }));
      }
    });

    this.wss = new WebSocketServer({
      server: this.httpServer,
      verifyClient: ({ req }, done) => done(this.isRequestAllowed(req), 403),
    });
    this.startedAt = Date.now();

    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));
    this.wss.on('error', (error) => console.error('Gateway server error:', error));

    this.registerBuiltInMethods();
    await new Promise<void>((resolve, reject) => {
      this.httpServer!.listen(this.config.port, host, () => {
        const address = this.httpServer!.address();
        if (address && typeof address !== 'string') this.config.port = address.port;
        resolve();
      });
      this.httpServer!.on('error', reject);
    }).catch(error => {
      // Another program has the port. Hold nothing open, so the process can end and a supervisor try again: one that
      // stayed looked alive to it for as long as it ran, and nothing took over when the other one stopped.
      this.wss = null;
      this.httpServer = null;
      this.startedAt = null;
      throw error;
    });
    this.startHeartbeat();

    this.stopNeedsWatcher = await watchNeeds(added => {
      this.broadcast('needs.changed', {});
      this.stopLan?.cardsChanged(added);
    });
    // Remote-first: when someone sits down here, show what was queued for hands at this machine.
    if (!process.env.VITEST) {
      this.stopPresence = watchPresence();
      const { watchHomeostasis } = await import('../lan/homeostasis.js');
      this.stopTending = watchHomeostasis(this.dataDir);
    }
    try {
      const { watchLan } = await import('../lan/server.js');
      this.stopLan = await watchLan(this.dataDir);
    } catch (error) {
      console.error('LAN disabled: check config, identity and port.', (error as NodeJS.ErrnoException).code);
    }
    console.log(`Gateway server started on ${host}:${this.config.port}`);
  }

  async stop(): Promise<void> {
    this.stopTending?.();
    await this.stopLan?.();
    this.stopLan = undefined;
    this.stopNeedsWatcher?.();
    this.stopNeedsWatcher = undefined;
    this.stopPresence?.();
    this.stopPresence = undefined;
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    this.broadcastEvent(GatewayEvents.SHUTDOWN, { reason: 'Server shutting down' });

    for (const { ws } of this.connections.values()) {
      ws.close(1000, 'Server shutting down');
    }
    this.connections.clear();

    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }

    if (this.httpServer) {
      await new Promise<void>((resolve) => this.httpServer!.close(() => resolve()));
      this.httpServer = null;
    }

    this.startedAt = null;
  }

  getStatus(): GatewayStatus {
    return {
      running: !!this.wss,
      port: this.config.port,
      connections: this.connections.size,
      uptime: this.startedAt ? Math.floor((Date.now() - this.startedAt) / 1000) : 0,
      version: VERSION,
      startedAt: this.startedAt ? new Date(this.startedAt).toISOString() : '',
    };
  }

  /** Broadcast an event to all authenticated connections (type: "event" frame) */
  broadcastEvent(event: string, payload: unknown, filter?: (conn: ConnectionInfo) => boolean): void {
    const frame = JSON.stringify({ type: 'event', event, payload });

    for (const { ws, info } of this.connections.values()) {
      if (!info.authenticated) continue;
      if (filter && !filter(info)) continue;
      if (!info.subscriptions.has(event) && !info.subscriptions.has('*')) continue;
      try { ws.send(frame); } catch { /* ignore */ }
    }
  }

  /** Legacy broadcast (alias for backward compat) */
  broadcast(event: string, data: unknown, filter?: (conn: ConnectionInfo) => boolean): void {
    this.broadcastEvent(event, data, filter);
  }

  getConnection(connId: string): ConnectionInfo | undefined {
    return this.connections.get(connId)?.info;
  }

  getConnections(): ConnectionInfo[] {
    return Array.from(this.connections.values()).map((c) => c.info);
  }

  // ── Private: HTTP ────────────────────────────────────────────────────

  private static readonly MIME_TYPES: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.map': 'application/json',
  };

  private isRequestAllowed(req: IncomingMessage): boolean {
    const { host, origin } = req.headers;
    if (this.config.bind !== 'all' && !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host ?? '')) {
      return false;
    }
    if (origin === undefined) return true;
    const port = this.config.port === 80 ? '' : `:${this.config.port}`;
    return ['127.0.0.1', 'localhost', '[::1]'].some(name => origin === `http://${name}${port}`)
      || (origin !== '*' && !!this.config.allowedOrigins?.includes(origin));
  }

  private authenticateHttp(req: IncomingMessage): boolean {
    const auth = this.config.auth;
    if (!auth || auth.mode === 'none') return true;
    const secret = /^Bearer +(.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!secret) return false;
    if (auth.mode === 'token') return !!auth.tokens?.some(token => safeCompare(token, secret));
    return auth.mode === 'password' && !!auth.password && safeCompare(auth.password, secret);
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader('Vary', 'Origin');
    if (!this.isRequestAllowed(req)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (req.headers.origin) res.setHeader('Access-Control-Allow-Origin', req.headers.origin);

    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      });
      res.end();
      return;
    }

    if (req.url === '/health' && req.method === 'GET') {
      const health = { ...this.getHealthResponse(), model: this.modelName(), voice_mode: false,
        ...(this.authenticateHttp(req) ? { agents: this.agentNames() } : {}) };
      res.writeHead(health.status === 'ok' ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(health));
      return;
    }
    if (req.url === '/version' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: VERSION, run: RUN }));
      return;
    }
    if (req.url === '/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(this.getStatus()));
      return;
    }

    // JSON-RPC over HTTP POST — allows browser games and local apps to call the gateway
    if (req.method === 'POST') {
      res.setHeader('Content-Type', 'application/json');
      const authenticated = this.authenticateHttp(req);
      // A body with no limit can grow past the largest string Node allows and take the whole gateway down. Without a
      // valid secret every method is refused, so read only enough to echo the JSON-RPC id back in the 401.
      const cap = authenticated ? MAX_PAYLOAD : UNAUTHENTICATED_PAYLOAD;
      const unauthorized = (id: unknown = null) => {
        res.writeHead(401, { 'WWW-Authenticate': 'Bearer' });
        res.end(JSON.stringify({
          jsonrpc: '2.0', id: id ?? null,
          error: { code: RPC_ERROR.UNAUTHORIZED, message: 'Authentication required' },
        }));
      };
      const refuse = () => {
        res.setHeader('Connection', 'close');
        if (authenticated) {
          res.writeHead(413);
          res.end(JSON.stringify({ error: `Request body over ${MAX_PAYLOAD} bytes` }), () => req.destroy());
        } else {
          unauthorized();
          res.once('finish', () => req.destroy());
        }
      };
      if (Number(req.headers['content-length']) > cap) {
        refuse();
        return;
      }
      let body = '';
      let bytes = 0;
      let rejected = false;
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => {
        if (rejected) return;
        bytes += Buffer.byteLength(chunk);
        if (bytes > cap) {
          rejected = true;
          body = '';
          refuse();
          return;
        }
        body += chunk;
      });
      req.on('end', async () => {
        if (rejected) return;
        if (!authenticated) {
          let id: unknown = null;
          try { id = JSON.parse(body)?.id; } catch { /* no id to echo */ }
          unauthorized(id);
          return;
        }
        try {
          const parsed = JSON.parse(body);
          const isRpc = parsed?.jsonrpc === '2.0' && parsed.method;
          const method = isRpc ? this.methods.get(parsed.method) : undefined;
          if (isRpc) {
            if (method) {
              try {
                const result = await method.handler(parsed.params || {}, {
                  id: 'http', connectedAt: new Date().toISOString(), authenticated,
                  subscriptions: new Set(), lastActivity: Date.now(), metadata: {},
                });
                res.end(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result }));
              } catch (error) {
                res.end(JSON.stringify({
                  jsonrpc: '2.0', id: parsed.id,
                  error: rpcError(error),
                }));
              }
            } else {
              res.end(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, error: { code: -32601, message: `Method not found: ${parsed.method}` } }));
            }
          } else {
            const { status, answer } = await this.answerPath(req.url?.split('?')[0], parsed);
            res.writeHead(status);
            res.end(JSON.stringify(answer));
          }
        } catch {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'Request body must be a JSON object' }));
        }
      });
      return;
    }

    // Static file serving when webRoot is configured
    if (this.config.webRoot) {
      this.serveStaticFile(req, res);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private serveStaticFile(req: IncomingMessage, res: ServerResponse): void {
    const webRoot = this.config.webRoot!;
    let filePath: string;
    // A page elsewhere can ask for any address here, also one that is none ("/%").
    try { filePath = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Bad request' }));
      return;
    }
    // The control panel acts for the owner, so no other site may show it in a frame and borrow a click.
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');

    // Guard against path traversal
    const resolved = path.resolve(webRoot, '.' + filePath);
    if (resolved !== path.resolve(webRoot) && !resolved.startsWith(path.resolve(webRoot) + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }

    // Try to serve the file; fall back to index.html for SPA routing
    const tryServe = (target: string, fallback: boolean) => {
      fs.stat(target, (err, stats) => {
        if (err || !stats.isFile()) {
          if (fallback) {
            // SPA fallback: serve index.html
            const indexPath = path.join(webRoot, 'index.html');
            fs.readFile(indexPath, (indexErr, data) => {
              if (indexErr) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Not found' }));
                return;
              }
              res.writeHead(200, { 'Content-Type': 'text/html' });
              res.end(data);
            });
          } else {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Not found' }));
          }
          return;
        }

        const ext = path.extname(target).toLowerCase();
        const mime = GatewayServer.MIME_TYPES[ext] ?? 'application/octet-stream';
        fs.readFile(target, (readErr, data) => {
          if (readErr) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Internal error' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': mime });
          res.end(data);
        });
      });
    };

    // If path is / or has no extension, try index.html directly then SPA fallback
    if (filePath === '/') {
      tryServe(path.join(webRoot, 'index.html'), false);
    } else {
      // A person's browser gets the page, whatever stands behind the address. A program is told that nothing is there.
      tryServe(resolved, !!req.headers.accept?.includes('text/html'));
    }
  }

  private getHealthResponse(): HealthResponse {
    return {
      status: this.wss ? 'ok' : 'error',
      version: VERSION,
      uptime: this.startedAt ? Math.floor((Date.now() - this.startedAt) / 1000) : 0,
      timestamp: new Date().toISOString(),
      checks: {
        gateway: !!this.wss,
        busy: busy(),
        storage: storage(),
        channels: !this.channelRegistry?.getStatusList().some(ch => ch.failed),
        agents: !!this.agentHandler,
        // Did a model actually answer? null as long as nobody asked one.
        copilot: modelState(),
      },
    };
  }

  private startHeartbeat(): void {
    this.heartbeatInterval = setInterval(() => {
      this.broadcastEvent(GatewayEvents.HEARTBEAT, {
        timestamp: new Date().toISOString(),
        connections: this.connections.size,
      });
    }, this.config.heartbeatInterval!);
  }

  // ── Private: WebSocket Connection ────────────────────────────────────

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const connId = `conn_${randomUUID().slice(0, 8)}`;
    const info: ConnectionInfo = {
      id: connId,
      connectedAt: new Date().toISOString(),
      authenticated: false, // always start unauthenticated; connect handshake required
      subscriptions: new Set(['*']), // auto-subscribe to all events after auth
      lastActivity: Date.now(),
      metadata: {
        userAgent: req.headers['user-agent'],
        origin: req.headers['origin'],
      },
    };

    this.connections.set(connId, { ws, info });

    ws.on('message', async (data) => {
      info.lastActivity = Date.now();
      await this.handleMessage(connId, data.toString());
    });

    ws.on('close', () => {
      this.connections.delete(connId);
      this.rateLimits.delete(connId);
      if (info.authenticated) {
        this.broadcastEvent(GatewayEvents.PRESENCE, {
          type: 'disconnect',
          connectionId: connId,
          timestamp: new Date().toISOString(),
        });
      }
    });

    ws.on('error', () => {
      this.connections.delete(connId);
    });

    // Connection timeout
    const timeout = this.config.connectionTimeout ?? DEFAULT_CONNECTION_TIMEOUT;
    const timeoutCheck = setInterval(() => {
      if (Date.now() - info.lastActivity > timeout) {
        ws.close(1000, 'Connection timeout');
        clearInterval(timeoutCheck);
      }
    }, 30000);
    ws.on('close', () => clearInterval(timeoutCheck));
  }

  // ── Private: Message Handling ────────────────────────────────────────

  private async handleMessage(connId: string, raw: string): Promise<void> {
    const conn = this.connections.get(connId);
    if (!conn) return;
    const { ws, info } = conn;

    // Parse JSON
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.sendFrame(ws, { type: 'res', id: '', ok: false, error: { code: RPC_ERROR.PARSE_ERROR, message: 'Invalid JSON' } });
      return;
    }

    // Normalize to a frame: accept both { type:"req", id, method, params } and legacy { id, method, params }
    const frame = this.parseFrame(parsed);
    if (!frame) {
      this.sendFrame(ws, { type: 'res', id: String(parsed.id ?? ''), ok: false, error: { code: RPC_ERROR.INVALID_REQUEST, message: 'Missing id or method' } });
      return;
    }

    // Before handshake, only "connect" is allowed
    if (!info.authenticated) {
      if (frame.method !== 'connect') {
        this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.UNAUTHORIZED, message: 'Handshake required: first message must be connect' } });
        return;
      }
      await this.handleConnect(connId, ws, info, frame);
      return;
    }

    await this.dispatchMethod(connId, ws, info, frame);
  }

  /**
   * Dispatch a parsed RPC frame to its registered method handler.
   *
   * This runs the rate limit check, method lookup, and — critically —
   * enforces each method's `requiresAuth` flag against the connection's
   * per-connection `authenticated` state before invoking the handler.
   * This check is intentionally independent of (and in addition to) the
   * connect-handshake gate in `handleMessage`: it guarantees a method
   * registered with `requiresAuth: true` can never be invoked for an
   * unauthenticated connection even if the handshake gate above is ever
   * relaxed, refactored, or bypassed (e.g. a future public-method
   * allowlist). Rejections use the standard JSON-RPC error frame shape
   * and never invoke the underlying handler.
   */
  private async dispatchMethod(connId: string, ws: WebSocket, info: ConnectionInfo, frame: ParsedFrame): Promise<void> {
    // Rate limit
    if (!this.checkRateLimit(connId)) {
      this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.RATE_LIMITED, message: 'Rate limit exceeded' } });
      return;
    }

    // Find method
    const method = this.methods.get(frame.method);
    if (!method) {
      this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.METHOD_NOT_FOUND, message: `Method '${frame.method}' not found` } });
      return;
    }

    // Enforce per-method auth requirement — fail closed, do not call the handler.
    if (method.requiresAuth && !info.authenticated) {
      this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.UNAUTHORIZED, message: `Method '${frame.method}' requires authentication` } });
      return;
    }

    // Execute
    try {
      const result = await method.handler(frame.params ?? {}, info);
      this.sendFrame(ws, { type: 'res', id: frame.id, ok: true, payload: result });
    } catch (error) {
      this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: rpcError(error) });
    }
  }

  /** Parse both new-protocol frames and legacy JSON-RPC */
  private parseFrame(parsed: Record<string, unknown>): ParsedFrame | null {
    const id = typeof parsed.id === 'string' ? parsed.id : typeof parsed.id === 'number' ? String(parsed.id) : null;
    const method = typeof parsed.method === 'string' ? parsed.method : null;
    if (!id || !method) return null;
    return {
      type: 'req',
      id,
      method,
      params: (parsed.params && typeof parsed.params === 'object') ? parsed.params as Record<string, unknown> : undefined,
    };
  }

  /** Handle the connect handshake */
  private async handleConnect(connId: string, ws: WebSocket, info: ConnectionInfo, frame: ParsedFrame): Promise<void> {
    const params = frame.params ?? {};
    const client = params.client as Record<string, unknown> | undefined;

    // Validate minimal connect params
    if (!client || typeof client.id !== 'string' || typeof client.version !== 'string' || typeof client.platform !== 'string' || typeof client.mode !== 'string') {
      this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.INVALID_REQUEST, message: 'Invalid connect params: client.id, client.version, client.platform, client.mode required' } });
      return;
    }

    // Auth check
    const authMode = this.config.auth?.mode ?? 'none';
    if (authMode === 'token') {
      const auth = params.auth as { token?: string } | undefined;
      const token = auth?.token;
      const validTokens = this.config.auth?.tokens ?? [];
      const tokenValid = !!token && validTokens.some((candidate) => safeCompare(candidate, token));
      if (!tokenValid) {
        this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.UNAUTHORIZED, message: 'Invalid or missing auth token' } });
        return;
      }
    } else if (authMode === 'password') {
      const auth = params.auth as { password?: string } | undefined;
      const expected = this.config.auth?.password;
      const passwordValid = !!auth?.password && !!expected && safeCompare(auth.password, expected);
      if (!passwordValid) {
        this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.UNAUTHORIZED, message: 'Invalid or missing password' } });
        return;
      }
    }

    if (this.config.doors) {
      const message = await checkDoor({
        id: client.id, platform: client.platform, version: client.version, mode: client.mode,
      }).catch(error => {
        console.error('Gateway approval check failed:', error);
        return 'Could not verify approval';
      });
      if (message) {
        this.sendFrame(ws, { type: 'res', id: frame.id, ok: false, error: { code: RPC_ERROR.UNAUTHORIZED, message } });
        ws.close(1008, 'Approval required');
        return;
      }
    }

    // Handshake succeeded
    info.authenticated = true;
    info.metadata = {
      ...info.metadata,
      clientId: client.id,
      clientVersion: client.version,
      clientPlatform: client.platform,
      clientMode: client.mode,
      clientDisplayName: client.displayName,
    };

    const helloOk = {
      type: 'hello-ok',
      protocol: PROTOCOL_VERSION,
      server: {
        version: VERSION,
        host: 'localhost',
        connId,
      },
      features: {
        methods: Array.from(this.methods.keys()),
        events: Object.values(GatewayEvents),
      },
      policy: {
        maxPayload: MAX_PAYLOAD,
        maxBufferedBytes: 10_000_000,
        tickIntervalMs: this.config.heartbeatInterval ?? DEFAULT_HEARTBEAT_INTERVAL,
      },
    };

    this.sendFrame(ws, { type: 'res', id: frame.id, ok: true, payload: helloOk });

    // Broadcast presence
    this.broadcastEvent(GatewayEvents.PRESENCE, {
      type: 'connect',
      connectionId: connId,
      client: client.id,
      timestamp: new Date().toISOString(),
    });
  }

  /** Send a protocol frame */
  private sendFrame(ws: WebSocket, frame: Record<string, unknown>): void {
    try { ws.send(JSON.stringify(frame)); } catch { /* ignore */ }
  }

  private checkRateLimit(connId: string): boolean {
    const now = Date.now();
    const entry = this.rateLimits.get(connId);
    if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
      this.rateLimits.set(connId, { count: 1, windowStart: now });
      return true;
    }
    if (entry.count >= RATE_LIMIT_MAX_REQUESTS) return false;
    entry.count++;
    return true;
  }

  // ── Built-in Methods ─────────────────────────────────────────────────

  private registerBuiltInMethods(): void {
    // Core
    this.registerMethod('status', async () => this.getStatus());
    this.registerMethod('health', async () => this.getHealthResponse());
    this.registerMethod('ping', async () => ({ pong: Date.now() }));
    this.registerMethod('methods', async () => Array.from(this.methods.keys()));

    // Agents
    this.registerMethod('agents.list', async () => this.agentList ? this.agentList() : []);

    // Subscribe/unsubscribe
    this.registerMethod('subscribe', async (params: { events: string[] }, conn) => {
      for (const event of params.events) conn.subscriptions.add(event);
      return { subscribed: params.events };
    });
    this.registerMethod('unsubscribe', async (params: { events: string[] }, conn) => {
      for (const event of params.events) conn.subscriptions.delete(event);
      return { unsubscribed: params.events };
    });

    // chat.send — primary chat entry point (openclaw-compatible)
    this.registerMethod(
      'chat.send',
      async (params: { sessionKey?: string; sessionId?: string; message?: string; stream?: boolean; idempotencyKey?: string }) => {
        if (typeof params.message !== 'string' || !params.message.trim()) {
          throw new InvalidParams('message required: expected a non-empty string');
        }
        const key = params.sessionKey ?? params.sessionId;
        if (key !== undefined && (typeof key !== 'string' || !key.trim())) {
          throw new InvalidParams('sessionKey must be a non-empty string');
        }
        if (params.stream !== undefined && typeof params.stream !== 'boolean') {
          throw new InvalidParams('stream must be a boolean');
        }
        const message = params.message.trim();
        if (!this.agentHandler) throw new Error('Agent handler not configured');

        const sessionKey = key ?? `session_${randomUUID().slice(0, 8)}`;
        const runId = `run_${randomUUID().slice(0, 8)}`;

        // Store user message in session
        const userMsg: ChatMessage = {
          id: `msg_${randomUUID().slice(0, 8)}`,
          role: 'user',
          content: message,
          timestamp: new Date().toISOString(),
        };
        this.appendMessage(sessionKey, userMsg);

        // Respond immediately with acceptance
        const accepted = { runId, sessionKey, status: 'accepted' as const, acceptedAt: Date.now() };

        // Execute agent asynchronously — defer to ensure response is sent first
        setTimeout(() => {
          void this.executeAgentWithEvents(sessionKey, runId, message, params.stream);
        }, 0);

        return accepted;
      },
      { requiresAuth: true }
    );

    // Stop: no more words of this answer arrive, and none of it is kept. What the model or a tool is doing at that
    // moment runs to its end; a command that was started is not undone.
    this.registerMethod('chat.abort', async (params: { runId?: string; sessionKey?: string; sessionId?: string }) => {
      const key = params.sessionKey ?? params.sessionId;
      const found = [...this.answering].filter(([id, run]) => (params.runId ? id === params.runId : !!key) && (!key || run.sessionKey === key));
      for (const [, run] of found) run.stop();
      return { aborted: found.length > 0, runId: params.runId ?? found[0]?.[0] };
    }, { requiresAuth: true });

    // Legacy agent method (also works)
    this.registerMethod(
      'agent',
      async (params: AgentRequest & { stream?: boolean }, conn) => {
        if (!this.agentHandler) throw new Error('Agent handler not configured');
        const result = await this.askCounted(this.shares.take(params.sessionId || params.conversationId || '', 60), params);
        this.broadcastEvent(GatewayEvents.AGENT, {
          sessionId: result.sessionId,
          connectionId: conn.id,
          finishReason: result.finishReason,
        });
        return result;
      },
      { requiresAuth: true }
    );

    // Chat session methods
    this.registerMethod('chat.session', async (params: { sessionId?: string; agentId?: string }) => {
      const sessionId = params.sessionId ?? `session_${randomUUID().slice(0, 8)}`;
      return this.getOrCreateSession(sessionId, params.agentId);
    }, { requiresAuth: true });

    this.registerMethod('chat.list', async () => {
      return Array.from(this.sessionStore.values()).map((s) => ({
        id: s.id, agentId: s.agentId, messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
        createdAt: s.createdAt, updatedAt: s.updatedAt,
        // What the person said first says best which one it is.
        label: label(s.messages),
      }));
    });

    this.registerMethod('chat.messages', async (params: { sessionId?: string; sessionKey?: string; limit?: number }) => {
      // chat.send answers with sessionKey, so accept it here too.
      const session = this.sessionStore.get(params.sessionId ?? params.sessionKey ?? '');
      if (!session) throw new Error('Session not found');
      let msgs = session.messages;
      if (params.limit) msgs = msgs.slice(-params.limit);
      return msgs;
    });

    this.registerMethod('chat.delete', async (params: { sessionId: string }) => {
      const session = this.sessionStore.get(params.sessionId);
      // A question that stood alone is no conversation, and is kept all the same.
      if (!session) return { deleted: dropTranscript(this.home(), params.sessionId) };
      cancelDeferredChat(params.sessionId);
      this.sessionStore.delete(params.sessionId);
      try {
        this.saveSessions();
      } catch (error) {
        this.sessionStore.set(params.sessionId, session);
        throw error;
      }
      dropTranscript(this.home(), params.sessionId);
      return { deleted: true };
    }, { requiresAuth: true });

    // Channel methods
    this.registerMethod('channels.list', async () => this.channelRegistry ? this.channelRegistry.getStatusList() : []);
    this.registerMethod('channels.send', async (params: SendMessageRequest) => {
      if (!this.channelRegistry) throw new Error('Channel registry not configured');
      await this.channelRegistry.sendMessage(params);
      return { sent: true };
    }, { requiresAuth: true });
    this.registerMethod('channels.connect', async (params: { type: string }) => {
      if (!this.channelRegistry) throw new Error('Channel registry not configured');
      await this.channelRegistry.connectChannel(params.type);
      return { connected: true };
    }, { requiresAuth: true });
    this.registerMethod('channels.disconnect', async (params: { type: string }) => {
      if (!this.channelRegistry) throw new Error('Channel registry not configured');
      await this.channelRegistry.disconnectChannel(params.type);
      return { disconnected: true };
    }, { requiresAuth: true });
    this.registerMethod('channels.probe', async (params: { type: string }) => {
      if (!this.channelRegistry) throw new Error('Channel registry not configured');
      return this.channelRegistry.probeChannel(params.type);
    });
    this.registerMethod('channels.configure', async (params: { type: string; config: Record<string, unknown> }) => {
      if (!this.channelRegistry) throw new Error('Channel registry not configured');
      await this.channelRegistry.configureChannel(params.type, params.config);
      // Persist channel tokens to ~/.openrappter/.env so they survive restarts
      await this.persistChannelConfig(params.type, params.config);
      return { configured: true };
    }, { requiresAuth: true });
    this.registerMethod('channels.getConfig', async (params: { type: string }) => {
      if (!this.channelRegistry) throw new Error('Channel registry not configured');
      return this.channelRegistry.getChannelConfig(params.type);
    });

    // Cron. With a scheduler every change goes to the jobs it runs; without one (tests, a bare server) to a plain list.
    const jobId = (params: { jobId?: unknown }) => {
      if (typeof params.jobId !== 'string' || !params.jobId) throw new InvalidParams('jobId required');
      return params.jobId;
    };
    const stored = (id: string) => this.cronStore.find(j => (j as { id: string }).id === id) as Record<string, unknown> | undefined;
    const known = <T>(job: T | undefined, id: string): T => { if (!job) throw new InvalidParams(`Job not found: ${id}`); return job; };
    const add = async (params: Record<string, unknown>) => {
      if (this.cronService) return this.cronService.add(params);
      const job = { id: `cron_${randomUUID().slice(0, 8)}`, ...params };
      this.cronStore.push(job);
      this.saveCronStore();
      return job;
    };
    const remove = async (params: { jobId: string }) => {
      const id = jobId(params);
      if (this.cronService) {
        if (!await this.cronService.remove(id)) throw new InvalidParams(`Job not found: ${id}`);
        return { removed: true };
      }
      this.cronStore = this.cronStore.filter(j => (j as { id: string }).id !== id);
      this.saveCronStore();
      return { removed: true };
    };
    const update = async (id: string, change: Record<string, unknown>) => {
      if (this.cronService) return known(await this.cronService.update(id, change), id);
      const job = Object.assign(known(stored(id), id), change);
      this.saveCronStore();
      return job;
    };
    const run = async (params: { jobId: string }) => {
      const id = jobId(params);
      const job = known(this.cronService ? this.cronService.get(id) : stored(id), id) as { name?: string; agentId?: string; payload?: { message?: string } };
      // Answered at once: a job can take minutes. How it went is in its run history.
      if (this.cronService) void this.cronService.run(id).catch(error => console.error(`Cron job ${id} failed:`, error));
      else if (this.agentHandler) {
        void this.agentHandler({ message: job.payload?.message || `Run cron job: ${job.name || id}`, agentId: job.agentId || undefined })
          .catch(error => console.error(`Cron job ${id} failed:`, error));
      } else throw new Error('No cron service or agent handler configured');
      return { triggered: true };
    };
    const runs = async (params: { jobId?: string }) => ({ runs: this.cronService?.runs(params.jobId) ?? [] });
    // The web page and the menu bar app have a name each for the same thing.
    this.registerMethod('cron.list', async () => this.cronService ? this.cronService.list() : this.cronStore);
    this.registerMethod('cron.get', async (params: { jobId: string }) => known(this.cronService ? this.cronService.get(jobId(params)) : stored(jobId(params)), params.jobId));
    for (const name of ['cron.runs', 'cron.logs']) this.registerMethod(name, runs);
    for (const name of ['cron.add', 'cron.create']) this.registerMethod(name, add, { requiresAuth: true });
    for (const name of ['cron.remove', 'cron.delete']) this.registerMethod(name, remove, { requiresAuth: true });
    for (const name of ['cron.run', 'cron.trigger']) this.registerMethod(name, run, { requiresAuth: true });
    this.registerMethod('cron.update', async ({ jobId: id, ...change }: Record<string, unknown>) => update(jobId({ jobId: id }), change), { requiresAuth: true });
    const enable = async (params: { jobId: string }, enabled: boolean) => { await update(jobId(params), { enabled }); return { enabled }; };
    this.registerMethod('cron.enable', (params: { jobId: string; enabled: boolean }) => enable(params, params.enabled), { requiresAuth: true });
    this.registerMethod('cron.pause', (params: { jobId: string }) => enable(params, false), { requiresAuth: true });
    this.registerMethod('cron.resume', (params: { jobId: string }) => enable(params, true), { requiresAuth: true });

    // Connection methods
    // What a client said of itself when it connected. Its own words, so short ones only.
    const says = (it: Record<string, unknown> = {}) => {
      const of = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 60) : undefined;
      return { id: of(it.clientId), name: of(it.clientDisplayName), platform: of(it.clientPlatform), version: of(it.clientVersion) };
    };
    this.registerMethod('connections.list', async () => {
      return this.getConnections().map((c) => ({
        id: c.id, connectedAt: c.connectedAt, authenticated: c.authenticated,
        subscriptions: Array.from(c.subscriptions), deviceId: c.deviceId, deviceType: c.deviceType, client: says(c.metadata),
      }));
    });
    this.registerMethod('connection.identify', async (params: { deviceId?: string; deviceType?: string; metadata?: Record<string, unknown> }, conn) => {
      conn.deviceId = params.deviceId;
      conn.deviceType = params.deviceType;
      // What it called itself at the door stays: nobody becomes the menu bar app afterwards.
      const later = Object.entries(params.metadata ?? {}).filter(([key]) => !key.startsWith('client'));
      conn.metadata = { ...conn.metadata, ...Object.fromEntries(later) };
      return { identified: true };
    });

    // Config methods
    this.registerMethod('config.get', async () => settingsView(this.dataDir), { requiresAuth: true });
    this.registerMethod('config.set', async () => settingsStay(), { requiresAuth: true });

    // Showcase methods
    registerShowcaseMethods(this);
    this.registerMethod('pack.status', packStatus, { requiresAuth: true });
    this.registerMethod('pack.find', packFind, { requiresAuth: true });

    // Auth profile methods (device-code login, switch, remove)
    registerAuthMethods(this, {
      onAuthTokenUpdate: (token: string) => this.onAuthTokenUpdate?.(token),
    });

    // Backup & restore methods
    registerBackupMethods(this);
    registerNeedsMethods(this);

    // Rappter multi-soul methods
    if (this.rappterManager) {
      registerRappterMethods(this, { rappterManager: this.rappterManager });
    }
  }

  private modelName: () => string = () => 'unknown';
  setModelName(name: () => string): void { this.modelName = name; }
  private agentNames() { return (this.agentList?.() ?? []).map(agent => agent.id); }
  hasChat(id: string) { return this.sessionStore.has(id); }
  private keep(session: Pick<ChatSession, 'id' | 'messages'>) { keepTranscript(this.home(), session, id => this.sessionStore.has(id)); }
  private home() { return process.env.OPENRAPPTER_HOME || HOME_DIR; }

  /**
   * One question, one answer, the way a Brainstem is asked: `{ user_input, conversation_history?, session_id? }` ->
   * `{ response, session_id, agent_logs, model, requested_model, voice_mode }`. The menu bar app and other local programs talk to this gateway so. A conversation with an
   * id is kept with the others, so every window shows it; without one the question stands alone.
   */
  private async answerChat(asked: unknown): Promise<Answer> {
    const key = (asked as { idempotency_key?: unknown } | null)?.idempotency_key;
    return typeof key === 'string' && key.trim() && key.length <= 200
      ? this.once.ask(key, JSON.stringify(asked), signal => this.think(asked, signal))
      : this.think(asked);
  }

  /** What a Brainstem answers beside a question: signing in, and calling off a question by its key. Anything else is a question. */
  private async answerPath(path: string | undefined, asked: unknown): Promise<Answer> {
    const call = (method: string, params: object) => this.methods.get(method)?.handler(params, {
      id: 'http', connectedAt: new Date().toISOString(), authenticated: true, subscriptions: new Set(), lastActivity: Date.now(), metadata: {},
    });
    if (path === '/chat/stop') return { status: 200, answer: { stopped: this.once.stop(String((asked as { key?: unknown } | null)?.key ?? '')) } };
    if (path === '/login') {
      try {
        // Two windows, one sign-in: the second is shown the code that is still open, or it would take the first one's away.
        if (this.signingIn && Date.now() < this.signingIn.until) return { status: 200, answer: { user_code: this.signingIn.shown, verification_uri: this.signingIn.page } };
        const begun = await (this.beginning ??= Promise.resolve(call('auth.login', {})).finally(() => { this.beginning = undefined; })) as { userCode: string; verificationUri: string; deviceCode: string; expiresIn?: number } | undefined;
        if (!begun) return { status: 503, answer: { error: 'This gateway cannot sign in' } };
        this.signingIn = { code: begun.deviceCode, page: begun.verificationUri, shown: begun.userCode, until: Date.now() + (begun.expiresIn ?? 900) * 1000 - 60_000 };
        return { status: 200, answer: { user_code: begun.userCode, verification_uri: begun.verificationUri } };
      } catch (error) {
        return { status: 200, answer: { error: error instanceof Error ? error.message : 'GitHub did not answer' } };
      }
    }
    if (path === '/login/poll') {
      const mine = this.signingIn;
      if (!mine) {
        // Another window saw the end of it.
        if (Date.now() - this.signedIn < 60_000) return { status: 200, answer: { status: 'ok' } };
        return { status: 200, answer: { status: 'expired', error: 'No login in progress. Please try again.' } };
      }
      const { status, error } = await call('auth.poll', { deviceCode: mine.code }) as { status: string; error?: string };
      if (status === 'success') this.signedIn = Date.now();
      if (status !== 'pending' && this.signingIn === mine) this.signingIn = undefined;
      return { status: 200, answer: { status: status === 'success' ? 'ok' : status, ...(error ? { error } : {}) } };
    }
    return this.answerChat(asked);
  }

  private async think(asked: unknown, signal?: AbortSignal): Promise<Answer> {
    const wrong = refused(asked);
    if (wrong) return { status: 400, answer: { error: wrong } };
    const read = chatQuestion.parse(asked), { session_id: id, hands, meanwhile } = read, told = read.conversation_history ?? [];
    const message = (read.user_input ?? read.message ?? read.query)!.trim();
    if (!this.agentHandler) return { status: 503, answer: { error: 'No assistant is running in this gateway yet' } };
    const ai = namedBy(this.home(), asked as object), shut = ai && closed(this.home(), ai);
    if (shut) return { status: 503, answer: { error: shut } };
    // More room than for the plain `agent` method: a person can sit behind a program that talks through here.
    // Questions that stand alone have no name to count by: they share one count.
    let giveBack: () => void;
    try {
      giveBack = this.shares.take(id ?? '', 120);
    } catch (error) {
      return { status: 429, answer: { error: (error as Error).message } };
    }
    const said: ChatMessage[] = [];
    const say = (role: 'user' | 'assistant', content: string, more: Pick<ChatMessage, 'agentLogs' | 'model'> = {}) => {
      const one: ChatMessage = { id: `msg_${randomUUID().slice(0, 8)}`, role, content, ...more, timestamp: new Date().toISOString() };
      said.push(one);
      if (id) this.appendMessage(id, one);
    };
    // Whoever keeps the conversation (a Brainstem's own page does) tells what was said before, or goes on from a question that stood alone.
    const goesOn = !!id && this.sessionStore.has(id);
    const file = id && !goesOn ? readTranscript(this.home(), id)?.turns : undefined;
    const earlier = goesOn ? [] : asMessages(file || (told.length ? told : meanwhile.flatMap(turnsOf)));
    if (!id) said.push(...earlier);
    else if (earlier.length) this.storeSession({ ...this.newSession(id), messages: earlier });
    // Handed back since, and answered there. Each is taken in once, however often it is told. Where the window's own history is what the talk goes on from, it is in there.
    const now = id && meanwhile.length ? this.sessionStore.get(id) : undefined, heard = (now?.metadata.heard ?? []) as string[];
    const missed = goesOn || file && !told.length ? meanwhile.filter(one => !heard.includes(one.id)).flatMap(turnsOf) : [];
    if (now) this.storeSession({ ...now, metadata: { ...now.metadata, heard: [...new Set([...heard, ...meanwhile.map(one => one.id)])].slice(-100) },
      messages: [...now.messages, ...asMessages(missed).map(m => ({ ...m, elsewhere: true as const }))] });
    const kept = id ? this.sessionStore.get(id)?.messages ?? [] : [];
    // As in a Brainstem, what a call brings is all that was said before, also when that is nothing. Only who asks by OpenRappter's own names
    // (`message`, or with what it answered `meanwhile`) and brings no history goes on from what is kept here.
    const exact = !!read.conversation_history || !(read.message ?? read.query) && !meanwhile.length;
    const history = (exact || !kept.length ? told : kept).flatMap(({ role, content }) =>
      // What an older gateway sent back instead of an answer is no part of a conversation. What a person wrote always is.
      (role === 'user' || role === 'assistant' || role === 'system') && typeof content === 'string' && content.trim() && !(role === 'assistant' && content.startsWith('Received: '))
        ? [{ role: role as 'system' | 'user' | 'assistant', content }] : []).slice(-40);
    const sessionId = id ?? `once_${randomUUID()}`;
    // Deleted while the answer was being made, also when another one goes by that name since: it is given, and not kept.
    let born: string | undefined;
    const deleted = () => !!id && this.sessionStore.get(id)?.createdAt !== born;
    try {
      say('user', message);
      born = !id ? undefined : this.sessionStore.get(id)?.createdAt;
      const { content, agentLogs, model = this.modelName() } = await this.askCounted(giveBack, { message, sessionId, history, exact, once: !id, ...(ai ? { ai } : {}), ...(hands.length ? { hands } : {}),
        ...(missed.length ? { missed } : {}), ...(signal ? { signal } : {}) });
      if (signal?.aborted) return { status: 499, answer: { error: 'It was called off.' } }; // No answer is kept. That it was asked stays in the talk.
      // Words to be spoken only when the answer brought some.
      const { text, voiceText } = parseVoiceDelimiter(content || ''), spoken = !!content?.includes(VOICE_DELIMITER);
      const ran = agentLogs?.join('\n') ?? '';
      if (!text) throw new Error('The assistant gave no answer');
      const gone = deleted();
      if (id && gone && putAside(text)) cancelDeferredChat(id, message); // Its question was put aside for later meanwhile.
      if (!gone) say('assistant', text, { agentLogs: ran, model });
      if (!id) this.keep({ id: sessionId, messages: said }); // Not among the conversations, but still kept to run again.
      return { status: 200, answer: { response: text, session_id: sessionId, agent_logs: ran, voice_mode: spoken, model, requested_model: this.modelName(),
        ...(spoken && voiceText ? { voice_response: voiceText } : {}) } };
    } catch (error) {
      if (error instanceof HandedBack) {
        // Not a word of it stays: it can turn out to be private there.
        const session = id && !deleted() ? this.sessionStore.get(id) : undefined;
        const rest = session?.messages.filter(m => !said.includes(m)) ?? [];
        if (rest.length) this.storeSession({ ...session!, messages: rest });
        else if (session) { this.sessionStore.delete(session.id); this.saveSessions(); }
        return { status: 200, answer: { handed_back: error.hand, response: '', session_id: sessionId, agent_logs: '' } };
      }
      return { status: 502, answer: { error: error instanceof Error ? error.message : 'The assistant could not answer' } };
    }
  }

  /** Asks for a program. Its question does not count when the AI was closed and nothing reached it. */
  private async askCounted(giveBack: () => void, request: AgentRequest): Promise<AgentResponse> {
    try {
      const result = await this.agentHandler!(request);
      if (putAside(result.content)) giveBack();
      return result;
    } catch (error) {
      if (modelUnavailable(error)) giveBack();
      throw error;
    }
  }

  // ── Agent Execution with Chat Events ─────────────────────────────────

  private async executeAgentWithEvents(sessionKey: string, runId: string, message: string, stream?: boolean): Promise<void> {
    if (!this.agentHandler) return;

    let pending = '';
    let finished = false;
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    const halt = new AbortController();
    this.answering.set(runId, { sessionKey, stop: () => {
      stopped = finished = true;
      halt.abort();
      clearTimeout(timer);
      pending = '';
      this.answering.delete(runId);
      this.broadcastEvent(GatewayEvents.CHAT, { runId, sessionKey, state: 'aborted' });
    } });
    const flush = () => {
      timer = undefined;
      if (!pending) return;
      this.broadcastEvent(GatewayEvents.CHAT, {
        runId, sessionKey, state: 'delta',
        message: { role: 'assistant', content: [{ type: 'text', text: pending }], timestamp: Date.now() },
      });
      pending = '';
    };
    let tail = '';
    const onStream: StreamCallback = ({ chunk }) => {
      if (finished || !chunk) return;
      const text = tail + chunk;
      const delimiter = text.indexOf(VOICE_DELIMITER);
      if (delimiter >= 0) {
        finished = true;
        pending += text.slice(0, delimiter);
      } else {
        // Hold back a possible voice delimiter split across chunks.
        let n = VOICE_DELIMITER.length - 1;
        while (n && !text.endsWith(VOICE_DELIMITER.slice(0, n))) n--;
        tail = text.slice(text.length - n);
        pending += text.slice(0, text.length - n);
      }
      // Instant replies need only a final frame unless streaming was explicitly requested.
      if (stream) flush();
      else timer ??= setTimeout(flush, 25);
    };
    try {
      const result = await this.agentHandler(
        { message, sessionId: sessionKey, signal: halt.signal },
        stream === false ? undefined : onStream,
      );

      if (!stopped && this.sessionStore.has(sessionKey)) this.deliverChat(sessionKey, runId, result.content || '', { agentLogs: result.agentLogs?.join('\n'), model: result.model });
    } catch (error) {
      if (stopped) return;
      this.broadcastEvent(GatewayEvents.CHAT, {
        runId, sessionKey,
        state: 'error',
        errorMessage: (error as Error).message,
      });
    } finally {
      finished = true;
      this.answering.delete(runId);
      clearTimeout(timer);
    }
  }

  deliverDeferredChat(sessionKey: string, runId: string, raw: string, question: string, at: string, ran?: string[]): void {
    // Legacy agent requests can queue a question without creating a chat session.
    if (!this.sessionStore.has(sessionKey)) {
      this.appendMessage(sessionKey, { id: `question_${runId}`, role: 'user', content: question, timestamp: at });
    }
    this.deliverChat(sessionKey, runId, raw, { agentLogs: ran?.join('\n'), answers: question });
  }

  deliverChat(sessionKey: string, runId: string, raw: string, more: Pick<ChatMessage, 'agentLogs' | 'model' | 'answers'> = {}): void {
    const { text: finalText, voiceText } = parseVoiceDelimiter(raw);
    const id = `msg_${runId}`;
    if (this.sessionStore.get(sessionKey)?.messages.some(message => message.id === id)) return;
    this.appendMessage(sessionKey, {
      id, role: 'assistant', content: finalText, ...more, timestamp: new Date().toISOString(),
    });
    this.broadcastEvent(GatewayEvents.CHAT, {
      runId, sessionKey,
      state: 'final',
      message: finalText ? { role: 'assistant', content: [{ type: 'text', text: finalText }], timestamp: Date.now() } : undefined,
      voiceText: voiceText || undefined,
    });
  }

  /** Map channel config keys to env var names */
  private static readonly CHANNEL_ENV_MAP: Record<string, Record<string, string>> = {
    telegram: { token: 'TELEGRAM_BOT_TOKEN' }, // Who may talk to it is kept by the channel.
    discord: { botToken: 'DISCORD_BOT_TOKEN' },
    slack: { botToken: 'SLACK_BOT_TOKEN', appToken: 'SLACK_APP_TOKEN' },
    whatsapp: { token: 'WHATSAPP_TOKEN' },
  };

  /** Persist channel config values to ~/.openrappter/.env */
  private async persistChannelConfig(channelType: string, config: Record<string, unknown>): Promise<void> {
    const mapping = GatewayServer.CHANNEL_ENV_MAP[channelType];
    if (!mapping) return;

    const said = Object.entries(mapping).flatMap(([key, name]) => { const value = config[key]; return typeof value === 'string' && value.trim() && !value.includes('•') ? [[name, value.trim()]] : []; });
    if (!said.length) return;
    Object.assign(process.env, Object.fromEntries(said));
    await changeEnv(Object.fromEntries(said));
  }

  private appendMessage(sessionId: string, message: ChatMessage) {
    const previous = this.sessionStore.get(sessionId);
    const session = previous ?? this.newSession(sessionId);
    const next = { ...session, messages: [...session.messages, message], updatedAt: message.timestamp };
    this.storeSession(next);
    if (message.role === 'assistant') this.keep(next);
  }

  private storeSession(session: ChatSession) {
    const previous = this.sessionStore.get(session.id);
    this.sessionStore.set(session.id, session);
    try {
      this.saveSessions();
    } catch (error) {
      if (previous) this.sessionStore.set(session.id, previous);
      else this.sessionStore.delete(session.id);
      throw error;
    }
  }

  private newSession(sessionId: string, agentId?: string): ChatSession {
    return {
      id: sessionId,
      agentId: agentId ?? 'default',
      messages: [],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  private getOrCreateSession(sessionId: string, agentId?: string): ChatSession {
    let session = this.sessionStore.get(sessionId);
    if (!session) {
      session = this.newSession(sessionId, agentId);
      this.storeSession(session);
    }
    return session;
  }
}

export function createGatewayServer(config?: Partial<GatewayConfig>): GatewayServer {
  return new GatewayServer(config);
}

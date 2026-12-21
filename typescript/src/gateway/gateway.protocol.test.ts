/**
 * Gateway protocol tests — openclaw-compatible connect handshake,
 * frame-based messaging, chat.send → agent wiring, and event broadcasting.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answer, listOpen } from '../needs/index.js';
import { RPC_ERROR } from './types.js';
import { chatReply, drainLater, offlineReply, saveForLater } from './later.js';
import { modelState } from './model-state.js';
import { WebSocket } from 'ws';
import { GatewayServer } from './server.js';
import type { AgentRequest, AgentResponse, StreamingResponse } from './types.js';

const TEST_PORT = 19789;
const TEST_TOKEN = 'test-token-abc123';

/** Helper: connect a raw WebSocket to the test server */
function connectWs(port = TEST_PORT): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

/** Helper: send a frame and wait for the response with matching id */
function rpc(ws: WebSocket, frame: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('rpc timeout')), 5000);
    const handler = (raw: Buffer | string) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id === frame.id) {
        ws.off('message', handler);
        clearTimeout(timeout);
        resolve(msg);
      }
    };
    ws.on('message', handler);
    ws.send(JSON.stringify(frame));
  });
}

/** Helper: collect broadcast events of a given type */
function collectEvents(ws: WebSocket, eventName: string, count: number): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const events: Array<Record<string, unknown>> = [];
    const timeout = setTimeout(() => reject(new Error(`event timeout: got ${events.length}/${count}`)), 8000);
    const handler = (raw: Buffer | string) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'event' && msg.event === eventName) {
        events.push(msg.payload);
        if (events.length >= count) {
          ws.off('message', handler);
          clearTimeout(timeout);
          resolve(events);
        }
      }
    };
    ws.on('message', handler);
  });
}

/** Helper: perform a full connect handshake */
async function connectHandshake(ws: WebSocket, opts?: { token?: string; id?: string }): Promise<Record<string, unknown>> {
  const res = await rpc(ws, {
    type: 'req',
    id: 'connect-1',
    method: 'connect',
    params: {
      minProtocol: 3,
      maxProtocol: 3,
      client: { id: opts?.id ?? 'cli', displayName: 'Test Client', version: '1.0.0', platform: 'test', mode: 'test' },
      ...(opts?.token ? { auth: { token: opts.token } } : {}),
    },
  });
  return res;
}

describe('Gateway Protocol (openclaw-compatible)', () => {
  let server: GatewayServer;
  let home: string;

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'gateway-'));
    vi.stubEnv('OPENRAPPTER_HOME', home);
    vi.stubEnv('OPENRAPPTER_NEEDS_DIR', join(home, 'needs'));
    server = new GatewayServer({
      port: TEST_PORT,
      bind: 'loopback',
      auth: { mode: 'token', tokens: [TEST_TOKEN] },
      heartbeatInterval: 60000, // slow heartbeat to avoid noise
    });

    // Wire a simple echo agent
    server.setAgentHandler(async (req: AgentRequest, stream?: (r: StreamingResponse) => void) => {
      const reply = `Echo: ${req.message}`;
      if (stream) {
        // Simulate streaming: send two chunks then done
        for (const word of reply.split(' ')) {
          stream({ id: 'stream', streaming: true, chunk: word + ' ' });
        }
        stream({ id: 'stream', streaming: true, done: true });
      }
      return {
        sessionId: req.sessionId ?? 'test-session',
        content: reply,
        finishReason: 'stop',
      } as AgentResponse;
    });

    await server.start();
  });

  afterAll(async () => {
    await server.stop();
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  async function handshake(id: string) {
    const ws = await connectWs();
    try {
      return await connectHandshake(ws, { id, token: TEST_TOKEN });
    } finally {
      ws.close();
    }
  }

  it.each(['cli', 'tui', 'openrappter-bar', 'openrappter-ui', 'webchat-ui'])('trusts %s', async id => {
    expect((await handshake(id)).ok).toBe(true);
  });

  it('delivers a deferred web chat to its session as a final event', async () => {
    const ws = await connectWs();
    try {
      await connectHandshake(ws, { token: TEST_TOKEN, id: 'openrappter-ui' });
      const sessionId = 'deferred';
      await rpc(ws, { type: 'req', id: 'session', method: 'chat.session', params: { sessionId } });
      saveForLater({ channel: 'webchat', conversationId: sessionId, sessionId, text: 'hello' });
      const events = collectEvents(ws, 'chat', 1);
      await drainLater({
        isAvailable: async () => true,
        getResponse: async () => ({ content: 'Back online', agentLogs: [] }),
      }, { getStatusList: () => [], sendMessage: vi.fn() }, server);
      expect(await events).toMatchObject([{ sessionKey: sessionId, state: 'final' }]);
      const history = await rpc(ws, { type: 'req', id: 'messages', method: 'chat.messages', params: { sessionId } });
      expect(JSON.stringify(history.payload)).toContain('Back online');
    } finally {
      ws.close();
    }
  });

  it('persists an offline reply after restart without requiring an open socket', async () => {
    const sessionId = 'restart';
    const question = { sessionId, conversationId: sessionId, channel: 'webchat', text: 'Remember me?' };
    const offline = await chatReply({
      getResponse: async () => { throw new Error('No GitHub token found'); },
    }, question);
    expect(offline).toBe(offlineReply);
    server.deliverChat(sessionId, 'offline', offline);
    const restarted = new GatewayServer({ port: 0 });
    const getResponse = vi.fn().mockResolvedValue({ content: 'Yes!|||VOICE|||Yes', agentLogs: [] });
    await drainLater({ isAvailable: async () => true, getResponse },
      { getStatusList: () => [], sendMessage: vi.fn() }, restarted);
    expect(getResponse).toHaveBeenCalledWith(question.text, undefined, undefined, sessionId);
    expect(modelState()).toBe(true);
    expect(await readFile(join(home, 'later.jsonl'), 'utf8')).toBe('');
    const sessions = JSON.parse(await readFile(join(home, 'sessions.json'), 'utf8'));
    expect(sessions).toContainEqual(expect.objectContaining({
      id: sessionId,
      messages: [expect.objectContaining({ content: offlineReply }), expect.objectContaining({ content: 'Yes!' })],
    }));
  });

  it('recovers a queued question with no prior history and does not duplicate a replay', async () => {
    const sessionId = 'legacy';
    saveForLater({ channel: 'webchat', conversationId: sessionId, sessionId, text: 'Still there?' });
    const queue = await readFile(join(home, 'later.jsonl'), 'utf8');
    const assistant = { isAvailable: async () => true, getResponse: async () => ({ content: 'Yes', agentLogs: [] }) };
    await drainLater(assistant, { getStatusList: () => [], sendMessage: vi.fn() }, new GatewayServer());
    const restarted = new GatewayServer();
    restarted.deliverChat(sessionId, JSON.parse(queue).id, 'Yes');
    const sessions = JSON.parse(await readFile(join(home, 'sessions.json'), 'utf8'));
    expect(sessions).toContainEqual(expect.objectContaining({
      id: sessionId, messages: [
        expect.objectContaining({ role: 'user', content: 'Still there?' }),
        expect.objectContaining({ role: 'assistant', content: 'Yes' }),
      ],
    }));
  });

  it('does not recreate a session deleted while the deferred answer is running', async () => {
    const ws = await connectWs();
    try {
      await connectHandshake(ws, { token: TEST_TOKEN });
      const sessionId = 'delete-during-retry';
      await rpc(ws, { type: 'req', id: 'init', method: 'chat.session', params: { sessionId } });
      saveForLater({ channel: 'webchat', conversationId: sessionId, sessionId, text: 'pending' });
      const getResponse = vi.fn(async () => {
        await rpc(ws, { type: 'req', id: 'delete', method: 'chat.delete', params: { sessionId } });
        return { content: 'too late', agentLogs: [] };
      });
      await drainLater({ isAvailable: async () => true, getResponse }, { getStatusList: () => [], sendMessage: vi.fn() }, server);
      expect(getResponse).toHaveBeenCalledOnce();
      expect(await readFile(join(home, 'later.jsonl'), 'utf8')).toBe('');
      const history = await rpc(ws, { type: 'req', id: 'deleted', method: 'chat.messages', params: { sessionId } });
      expect(history.ok).toBe(false);
    } finally {
      ws.close();
    }
  });

  it('preserves long UTF-8 messages split inside a character across parallel HTTP conversations', async () => {
    await Promise.all(['alpha', 'beta'].map(async sessionId => {
      const message = sessionId + '\u{1f30d}'.repeat(40_000);
      const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: sessionId, method: 'agent', params: { sessionId, message } }));
      const split = body.indexOf(0xf0) + 1;
      const response = await new Promise<string>((resolve, reject) => {
        const req = request(`http://127.0.0.1:${TEST_PORT}`, {
          method: 'POST', headers: { Authorization: `Bearer ${TEST_TOKEN}` },
        }, res => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve(data));
        });
        req.on('error', reject);
        req.write(body.subarray(0, split));
        req.end(body.subarray(split));
      });
      expect(JSON.parse(response).result).toMatchObject({ sessionId, content: `Echo: ${message}` });
    }));
  });

  /** POST raw bytes to the gateway; resolves with the status, or 'reset' if the connection dropped first. */
  function post(chunks: Buffer[], headers: Record<string, string | number>): Promise<number | 'reset'> {
    return new Promise(resolve => {
      const req = request(`http://127.0.0.1:${TEST_PORT}`, { method: 'POST', headers }, res => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', () => resolve('reset'));
      const send = (i: number) => {
        if (i === chunks.length) return req.end();
        if (req.destroyed) return;
        req.write(chunks[i], () => setImmediate(() => send(i + 1)));
      };
      send(0);
    });
  }

  it('refuses an oversized POST body with 413 and keeps serving', async () => {
    const auth = { Authorization: `Bearer ${TEST_TOKEN}` };
    // Declared too large: refused before any of it is read.
    expect(await post([Buffer.from('{}')], { ...auth, 'Content-Length': 5_000_001 })).toBe(413);
    // Streamed with no length: refused once the running total passes the cap.
    const megabyte = Buffer.alloc(1_000_000, 'a');
    const streamed = await post(Array(8).fill(megabyte), { ...auth, 'Transfer-Encoding': 'chunked' });
    expect([413, 'reset']).toContain(streamed);
    const health = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
    expect([200, 503]).toContain(health.status);
  });

  it('refuses an unauthenticated POST after at most 64 KB, echoing the id when it can', async () => {
    const megabyte = Buffer.alloc(1_000_000, 'a');
    // Refused at once and the connection dropped: the client sees the 401 or the reset, whichever lands first.
    expect([401, 'reset']).toContain(await post(Array(8).fill(megabyte), { 'Transfer-Encoding': 'chunked' }));
    const response = await fetch(`http://127.0.0.1:${TEST_PORT}`, {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'status' }),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ id: 1, error: { code: RPC_ERROR.UNAUTHORIZED } });
    expect(await post([Buffer.from('{}')], { 'Content-Length': 65_537 })).toBe(401);
  });

  it.each(['Allow once', 'Always', 'No'])('applies the %s decision on reconnect', async label => {
    const id = `external-${label}`;
    const responses = await Promise.all([handshake(id), handshake(id)]);
    const cards = (await listOpen()).filter(card => card.title === `${id} (test) wants to use OpenRappter`);
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card.ctx).toContain('1.0.0');
    expect(card.opts.map(option => option.label)).toEqual(['Allow once', 'Always', 'No']);
    for (const response of responses) {
      expect(response).toMatchObject({ ok: false, error: {
        code: RPC_ERROR.UNAUTHORIZED, message: `Waiting for your approval (card ${card.id})`,
      } });
    }
    await answer(card.id, card.opts.findIndex(option => option.label === label) + 1, 'cli');
    expect((await handshake(id)).ok).toBe(label !== 'No');
    expect((await handshake(id)).ok).toBe(label === 'Always');
    const log = await readFile(join(home, 'doors-decisions.jsonl'), 'utf8');
    expect(log.split('\n').filter(line => line.includes(id))).toHaveLength(1);
    if (label === 'Always') expect(JSON.parse(await readFile(join(home, 'doors-allow.json'), 'utf8'))).toContain(id);
    if (label === 'No') {
      expect((await listOpen()).some(c => c.title.startsWith(id))).toBe(false);
      vi.setSystemTime(Date.now() + 86_400_001);
      try {
        expect((await handshake(id)).ok).toBe(false);
        expect((await listOpen()).some(c => c.title.startsWith(id))).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    }
  });

  // ── Connect Handshake ──────────────────────────────────────────────────

  describe('connect handshake', () => {
    it('should accept a valid connect frame and return hello-ok', async () => {
      const ws = await connectWs();
      try {
        const res = await connectHandshake(ws, { token: TEST_TOKEN });
        expect(res.type).toBe('res');
        expect(res.ok).toBe(true);
        expect(res.payload).toBeDefined();
        const payload = res.payload as Record<string, unknown>;
        expect(payload.type).toBe('hello-ok');
        expect(payload.protocol).toBe(3);
        expect(payload.server).toBeDefined();
        expect(payload.features).toBeDefined();
        const features = payload.features as { methods: string[] };
        expect(features.methods.length).toBeGreaterThan(0);
      } finally {
        ws.close();
      }
    });

    it('should reject non-connect messages before handshake', async () => {
      const ws = await connectWs();
      try {
        const res = await rpc(ws, {
          type: 'req',
          id: 'bad-1',
          method: 'status',
          params: {},
        });
        expect(res.ok).toBe(false);
        expect(res.error).toBeDefined();
      } finally {
        ws.close();
      }
    });

    it('should reject connect with invalid auth token', async () => {
      const ws = await connectWs();
      try {
        const res = await connectHandshake(ws, { token: 'wrong-token' });
        expect(res.ok).toBe(false);
        expect(res.error).toBeDefined();
      } finally {
        ws.close();
      }
    });

    it('allows an unknown client without a token when auth and doors are disabled', async () => {
      const noAuthServer = new GatewayServer({
        doors: false,
        port: TEST_PORT + 1,
        bind: 'loopback',
        auth: { mode: 'none' },
        heartbeatInterval: 60000,
      });
      await noAuthServer.start();
      try {
        const ws = await connectWs(TEST_PORT + 1);
        const res = await connectHandshake(ws, { id: 'unlisted' });
        expect(res.ok).toBe(true);
        ws.close();
      } finally {
        await noAuthServer.stop();
      }
    });
  });

  // ── Frame Format ───────────────────────────────────────────────────────

  describe('frame-based messaging', () => {
    it('should respond with type:res frames', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });
      try {
        const res = await rpc(ws, { type: 'req', id: 'status-1', method: 'status', params: {} });
        expect(res.type).toBe('res');
        expect(res.id).toBe('status-1');
        expect(res.ok).toBe(true);
        expect(res.payload).toBeDefined();
        const payload = res.payload as { running: boolean; port: number };
        expect(payload.running).toBe(true);
        expect(payload.port).toBe(TEST_PORT);
      } finally {
        ws.close();
      }
    });

    it('should return error frame for unknown methods', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });
      try {
        const res = await rpc(ws, { type: 'req', id: 'nope-1', method: 'does.not.exist', params: {} });
        expect(res.type).toBe('res');
        expect(res.ok).toBe(false);
        expect(res.error).toBeDefined();
      } finally {
        ws.close();
      }
    });

    it('should accept legacy JSON-RPC frames (backward compat)', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });
      try {
        // Legacy format: { id, method, params } without type
        const res = await rpc(ws, { id: 'legacy-1', method: 'ping', params: {} });
        // Should still get a response (type:res for new protocol, or legacy)
        expect(res.id).toBe('legacy-1');
        expect(res.ok === true || res.result !== undefined).toBe(true);
      } finally {
        ws.close();
      }
    });
  });

  // ── Chat Send ──────────────────────────────────────────────────────────

  describe('chat.send → agent execution', () => {
    it('streams tagged chunks, then stores just the final reply in the requested session', async () => {
      const ws = await connectWs();
      try {
        await connectHandshake(ws, { token: TEST_TOKEN });
        const events = collectEvents(ws, 'chat', 4);
        const sessionId = 'streaming';
        const res = await rpc(ws, {
          type: 'req', id: 'streaming', method: 'chat.send',
          params: { sessionId, message: 'Hello world', stream: true },
        });
        const frames = await events;
        expect(frames.map(frame => frame.state)).toEqual(['delta', 'delta', 'delta', 'final']);
        for (const frame of frames) {
          expect(res.payload).toMatchObject({ runId: frame.runId, sessionKey: sessionId });
          expect(frame.sessionKey).toBe(sessionId);
        }
        expect(frames[0].message).toMatchObject({ content: [{ type: 'text', text: 'Echo: ' }] });
        const history = await rpc(ws, { type: 'req', id: 'history', method: 'chat.messages', params: { sessionId } });
        expect(history.payload).toMatchObject([
          { role: 'user', content: 'Hello world' }, { role: 'assistant', content: 'Echo: Hello world' },
        ]);
      } finally {
        ws.close();
      }
    });

    it.each(['   ', 42, {}])('reports invalid message %j as invalid params', async message => {
      const ws = await connectWs();
      try {
        await connectHandshake(ws, { token: TEST_TOKEN });
        const res = await rpc(ws, { type: 'req', id: 'bad', method: 'chat.send', params: { message } });
        expect(res).toMatchObject({
          ok: false, error: { code: RPC_ERROR.INVALID_PARAMS, message: expect.stringContaining('message') },
        });
      } finally {
        ws.close();
      }
    });

    it('should accept chat.send and broadcast chat events', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });

      // Start listening for events BEFORE sending (agent executes async)
      const eventsPromise = collectEvents(ws, 'chat', 1); // 1 final event (no streaming deltas)

      const res = await rpc(ws, {
        type: 'req',
        id: 'chat-1',
        method: 'chat.send',
        params: {
          sessionKey: 'test-session',
          message: 'Hello agent',
          idempotencyKey: 'idem-1',
        },
      });

      expect(res.type).toBe('res');
      expect(res.ok).toBe(true);

      try {
        const events = await eventsPromise;
        const finalEvent = events.find((e) => (e as Record<string, unknown>).state === 'final') as Record<string, unknown> | undefined;
        expect(finalEvent).toBeDefined();
        expect(finalEvent!.message).toBeDefined();
      } finally {
        ws.close();
      }
    });

    it('should reject chat.send with missing message', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });
      try {
        const res = await rpc(ws, {
          type: 'req',
          id: 'chat-bad',
          method: 'chat.send',
          params: { sessionKey: 'test-session', idempotencyKey: 'idem-2' },
        });
        expect(res.ok).toBe(false);
        expect(res.error).toBeDefined();
      } finally {
        ws.close();
      }
    });

    it('should send only final event (no streaming deltas)', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });

      // Collect final event only (no streaming deltas)
      const eventsPromise = collectEvents(ws, 'chat', 1);

      try {
        await rpc(ws, {
          type: 'req',
          id: 'chat-stream',
          method: 'chat.send',
          params: {
            sessionKey: 'test-session-2',
            message: 'Stream me',
            idempotencyKey: 'idem-3',
          },
        });

        const events = await eventsPromise;
        const finals = events.filter((e) => (e as Record<string, unknown>).state === 'final');
        expect(finals.length).toBe(1);
      } finally {
        ws.close();
      }
    });
  });

  // ── Event Broadcasting ─────────────────────────────────────────────────

  describe('event broadcasting', () => {
    it('should broadcast events in type:event frame format', async () => {
      const ws = await connectWs();
      await connectHandshake(ws, { token: TEST_TOKEN });

      try {
        // Trigger a chat.send which should broadcast events
        const eventsPromise = collectEvents(ws, 'chat', 1);
        await rpc(ws, {
          type: 'req',
          id: 'evt-1',
          method: 'chat.send',
          params: { sessionKey: 's1', message: 'test', idempotencyKey: 'idem-evt' },
        });
        const events = await eventsPromise;
        expect(events.length).toBeGreaterThanOrEqual(1);
      } finally {
        ws.close();
      }
    });
  });

  // ── Health / Status ────────────────────────────────────────────────────

  describe('HTTP endpoints', () => {
    it('should serve /health', async () => {
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
      expect(res.ok).toBe(true);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.status).toBe('ok');
    });

    it('should serve /status', async () => {
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/status`);
      expect(res.ok).toBe(true);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.running).toBe(true);
      expect(body.version).toBeDefined();
    });
  });
});

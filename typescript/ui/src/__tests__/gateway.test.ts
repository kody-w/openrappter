/**
 * Tests for the GatewayClient service.
 * Uses a mock WebSocket to test connect, call, events, streaming, and reconnect.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GatewayClient } from '../services/gateway.js';

// --- Mock WebSocket ---

let mockInstances: MockWebSocket[] = [];

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static CONNECTING = 0;

  readyState = MockWebSocket.CONNECTING;
  onopen: ((ev?: unknown) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;

  sent: string[] = [];

  constructor(_url: string) {
    mockInstances.push(this);
    // Auto-open on next microtask so handlers are set first
    Promise.resolve().then(() => {
      this.readyState = MockWebSocket.OPEN;
      this.onopen?.();
    });
  }

  send(data: string) {
    const { id, method } = JSON.parse(data);
    // The gateway greets first; the tests are about what comes after.
    if (method === 'connect') this.greeted = data, this.reply(id, { server: { connId: 'c1' } });
    else this.sent.push(data);
  }

  reply(id: string, payload: unknown) { this.simulateMessage({ type: 'res', id, ok: true, payload }); }
  greeted = '';

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  simulateMessage(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

const originalWebSocket = globalThis.WebSocket;

beforeEach(() => {
  mockInstances = [];
  (globalThis as any).WebSocket = MockWebSocket;
  // Copy static constants needed by GatewayClient
  (globalThis as any).WebSocket.OPEN = MockWebSocket.OPEN;
  (globalThis as any).WebSocket.CLOSED = MockWebSocket.CLOSED;
  (globalThis as any).WebSocket.CONNECTING = MockWebSocket.CONNECTING;
});

afterEach(() => {
  (globalThis as any).WebSocket = originalWebSocket;
});

function getMockWs(): MockWebSocket {
  return mockInstances[mockInstances.length - 1];
}

describe('GatewayClient', () => {
  it('connects and resolves', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    expect(client.isConnected).toBe(true);
  });

  it('sends RPC requests and receives responses', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    const ws = getMockWs();

    const promise = client.call<{ pong: number }>('ping');

    expect(ws.sent).toHaveLength(1);
    const req = JSON.parse(ws.sent[0]);
    expect(req.method).toBe('ping');

    ws.reply(req.id, { pong: 123 });

    const result = await promise;
    expect(result.pong).toBe(123);
  });

  it('rejects RPC on error response', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    const ws = getMockWs();

    const promise = client.call('bad.method');
    const req = JSON.parse(ws.sent[0]);
    ws.simulateMessage({
      type: 'res', ok: false, id: req.id,
      error: { code: -32601, message: 'Method not found' },
    });

    await expect(promise).rejects.toThrow('Method not found');
  });

  it('keeps what a page asks while the connection opens, and asks it after the greeting', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    const opening = client.connect(), asked = client.call<string>('cron.list');
    await opening; await Promise.resolve();
    const ws = getMockWs();
    expect(ws.sent.map(s => JSON.parse(s).method)).toEqual(['cron.list']);
    ws.reply(JSON.parse(ws.sent[0]).id, 'jobs');
    expect(await asked).toBe('jobs');
  });

  it('tells the pages about every connection, also after a drop', async () => {
    vi.useFakeTimers();
    try {
      const client = new GatewayClient({ url: 'ws://test:1234' }), up = vi.fn();
      client.on('connected', up);
      await client.connect();
      expect(up).toHaveBeenCalledTimes(1);
      getMockWs().close();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.isConnected).toBe(true); expect(up).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('gives up on a connection that gets no greeting', async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(MockWebSocket.prototype, 'send').mockImplementation(() => {});
    try {
      const client = new GatewayClient({ url: 'ws://test:1234' });
      client.connect().catch(() => {});
      const asked = expect(client.call('cron.list')).rejects.toThrow('does not answer');
      await vi.advanceTimersByTimeAsync(10_000);
      await asked;
      client.disconnect();
    } finally { send.mockRestore(); vi.useRealTimers(); }
  });

  it('rejects call when not connected', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await expect(client.call('test')).rejects.toThrow('Not connected');
  });

  it('dispatches events to listeners', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    const ws = getMockWs();

    const handler = vi.fn();
    client.on('heartbeat', handler);

    ws.simulateMessage({ type: 'event', event: 'heartbeat', payload: { uptime: 100 } });

    expect(handler).toHaveBeenCalledWith({ uptime: 100 });
  });

  it('dispatches wildcard events', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    const ws = getMockWs();

    const handler = vi.fn();
    client.on('*', handler);

    ws.simulateMessage({ type: 'event', event: 'chat.message', payload: { text: 'hi' } });

    expect(handler).toHaveBeenCalledWith({
      event: 'chat.message',
      payload: { text: 'hi' },
    });
  });

  it('removes event listeners with off()', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    const ws = getMockWs();

    const handler = vi.fn();
    client.on('heartbeat', handler);
    client.off('heartbeat', handler);

    ws.simulateMessage({ type: 'event', event: 'heartbeat', payload: {} });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([[{ password: 'secret' }], [{ token: 'tok_abc' }]])('signs in when it connects, with %o', async auth => {
    const client = new GatewayClient({ url: 'ws://test:1234', ...auth });
    await client.connect();
    expect(JSON.parse(getMockWs().greeted).params.auth).toEqual(auth);
    expect(client.connId).toBe('c1');
  });

  it('subscribes to events', async () => {
    const client = new GatewayClient({ url: 'ws://test:1234' });
    await client.connect();
    const ws = getMockWs();

    const promise = client.subscribe(['*']);
    const req = JSON.parse(ws.sent[0]);
    expect(req.method).toBe('subscribe');
    expect(req.params.events).toEqual(['*']);

    ws.reply(req.id, { subscribed: ['*'] });
    await promise;
  });

  it('flushes pending requests on disconnect', async () => {
    const client = new GatewayClient({
      url: 'ws://test:1234',
      maxReconnectAttempts: 0,
    });
    await client.connect();
    const ws = getMockWs();

    const promise = client.call('slow.method');

    // Simulate server dropping the connection
    ws.close();

    await expect(promise).rejects.toThrow('Connection closed');
  });

  it('disconnects cleanly', async () => {
    const client = new GatewayClient({
      url: 'ws://test:1234',
      maxReconnectAttempts: 0,
    });
    await client.connect();
    expect(client.isConnected).toBe(true);

    client.disconnect();
    expect(client.isConnected).toBe(false);
  });

  it('fires onStatusChange callback', async () => {
    const client = new GatewayClient({
      url: 'ws://test:1234',
      maxReconnectAttempts: 0,
    });
    const statusChanges: boolean[] = [];
    client.onStatusChange = (connected) => statusChanges.push(connected);

    await client.connect();
    expect(statusChanges).toEqual([true]);

    client.disconnect();
    expect(statusChanges).toEqual([true, false]);
  });
});

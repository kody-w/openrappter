/**
 * Tests for all controller services.
 * Uses a mock GatewayClient.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { GatewayClient } from '../services/gateway.js';

// --- Mock Client Factory ---

function createMockClient(responses: Record<string, unknown> = {}): GatewayClient {
  const client = {
    isConnected: true,
    isAuthenticated: false,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method in responses) {
        const val = responses[method];
        if (val instanceof Error) throw val;
        return val;
      }
      throw new Error(`Unmocked method: ${method}`);
    }),
    callStream: vi.fn(async (method: string, params?: Record<string, unknown>, onStream?: (r: any) => void) => {
      if (method in responses) {
        const val = responses[method];
        if (val instanceof Error) throw val;
        return val;
      }
      throw new Error(`Unmocked method: ${method}`);
    }),
    on: vi.fn(),
    off: vi.fn(),
    subscribe: vi.fn(async () => {}),
    unsubscribe: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(),
    authenticate: vi.fn(async () => true),
    authenticateWithToken: vi.fn(async () => true),
    onStatusChange: null,
  };
  return { ...client, request: client.call } as unknown as GatewayClient;
}

// ===== Chat Controller =====

import { loadChatHistory, loadSessions, deleteSession } from '../services/chat.js';

describe('Chat Controller', () => {
  const away = () => Object.assign(createMockClient(), { isConnected: false });

  it('loads what was said', async () => {
    const said = [{ id: 'm1', role: 'user', content: 'hi', timestamp: '2025-01-01' }];
    const client = createMockClient({ 'chat.messages': said });
    expect(await loadChatHistory(client, 'session-1')).toEqual(said);
    expect(client.request).toHaveBeenCalledWith('chat.messages', { sessionKey: 'session-1', limit: 200 });
    await expect(loadChatHistory(createMockClient({ 'chat.messages': new Error('fail') }), 's1')).rejects.toThrow('fail');
    expect(await loadChatHistory(away(), 's1')).toEqual([]);
  });

  it('lists and deletes conversations', async () => {
    const list = [{ id: 's1', agentId: 'assistant', messageCount: 5, createdAt: '2025-01-01', updatedAt: '2025-01-01' }];
    expect(await loadSessions(createMockClient({ 'chat.list': list }))).toEqual(list);
    expect(await loadSessions(away())).toEqual([]);
    expect(await deleteSession(createMockClient({ 'chat.delete': { deleted: true } }), 's1')).toBe(true);
    expect(await deleteSession(away(), 's1')).toBe(false);
  });
});

// ===== Config Controller =====

import { loadConfig } from '../services/config.js';

describe('Settings', () => {
  it('come by topic, and as the file they are', async () => {
    const raw = '{"callsign":"RAPPTER-9","lan":{"enabled":true}}';
    expect(await loadConfig(createMockClient({ 'config.get': { raw, format: 'json', path: '/x/config.json' } })))
      .toEqual({ raw, path: '/x/config.json', sections: [['callsign', 'RAPPTER-9'], ['lan', { enabled: true }]] });
    await expect(loadConfig(createMockClient({ 'config.get': new Error('denied') }))).rejects.toThrow('denied');
  });
});

// ===== Channels Controller =====

import {
  createChannelsState,
  loadChannels,
  sendChannelMessage,
} from '../services/channels.js';

describe('Channels Controller', () => {
  it('createChannelsState returns defaults', () => {
    const s = createChannelsState();
    expect(s.channels).toEqual([]);
    expect(s.loading).toBe(false);
  });

  it('loadChannels populates from gateway', async () => {
    const channels = [
      { id: 'discord', type: 'discord', connected: true },
      { id: 'slack', type: 'slack', connected: false },
    ];
    const client = createMockClient({ 'channels.list': channels });
    const state = createChannelsState();
    state.client = client;

    await loadChannels(state);
    expect(state.channels).toEqual(channels);
    expect(state.loading).toBe(false);
  });

  it('loadChannels handles error', async () => {
    const client = createMockClient({ 'channels.list': new Error('net err') });
    const state = createChannelsState();
    state.client = client;

    await loadChannels(state);
    expect(state.channels).toEqual([]);
    expect(state.error).toContain('net err');
  });

  it('sendChannelMessage returns sent status', async () => {
    const client = createMockClient({ 'channels.send': { sent: true } });
    const result = await sendChannelMessage(client, {
      channelId: 'discord',
      conversationId: 'c1',
      content: 'hello',
    });
    expect(result).toBe(true);
  });
});

// ===== Cron Controller =====

import {
  createCronState,
  loadCronJobs,
  toggleCronJob,
  runCronJob,
} from '../services/cron.js';

describe('Cron Controller', () => {
  it('createCronState returns defaults', () => {
    const s = createCronState();
    expect(s.jobs).toEqual([]);
  });

  it('loadCronJobs populates from gateway', async () => {
    const jobs = [{ id: 'j1', name: 'backup', schedule: '0 0 * * *', enabled: true }];
    const client = createMockClient({ 'cron.list': jobs });
    const state = createCronState();
    state.client = client;

    await loadCronJobs(state);
    expect(state.jobs).toEqual(jobs);
  });

  it('toggleCronJob updates local state', async () => {
    const client = createMockClient({ 'cron.enable': { enabled: false } });
    const state = createCronState();
    state.client = client;
    state.jobs = [{ id: 'j1', name: 'test', schedule: '* * * * *', enabled: true }];

    await toggleCronJob(state, 'j1', false);
    expect(state.jobs[0].enabled).toBe(false);
  });

  it('runCronJob returns triggered status', async () => {
    const client = createMockClient({ 'cron.run': { triggered: true } });
    expect(await runCronJob(client, 'j1')).toBe(true);
  });
});

// ===== Logs Controller =====

import {
  createLogsState,
  addLogEntry,
  clearLogs,
  toggleLevel,
  getFilteredLogs,
} from '../services/logs.js';

describe('Logs Controller', () => {
  it('createLogsState returns defaults with all levels', () => {
    const s = createLogsState();
    expect(s.logs).toEqual([]);
    expect(s.levelFilter.size).toBe(4);
    expect(s.levelFilter.has('debug')).toBe(true);
    expect(s.levelFilter.has('info')).toBe(true);
    expect(s.levelFilter.has('warn')).toBe(true);
    expect(s.levelFilter.has('error')).toBe(true);
  });

  it('addLogEntry appends and caps at maxEntries', () => {
    const state = createLogsState();
    state.maxEntries = 3;

    addLogEntry(state, { timestamp: '1', level: 'info', source: 'a', message: 'm1' });
    addLogEntry(state, { timestamp: '2', level: 'info', source: 'a', message: 'm2' });
    addLogEntry(state, { timestamp: '3', level: 'info', source: 'a', message: 'm3' });
    addLogEntry(state, { timestamp: '4', level: 'info', source: 'a', message: 'm4' });

    expect(state.logs).toHaveLength(3);
    expect(state.logs[0].message).toBe('m2');
    expect(state.logs[2].message).toBe('m4');
  });

  it('clearLogs empties the array', () => {
    const state = createLogsState();
    addLogEntry(state, { timestamp: '1', level: 'info', source: 'a', message: 'hi' });
    clearLogs(state);
    expect(state.logs).toEqual([]);
  });

  it('toggleLevel adds and removes levels', () => {
    const state = createLogsState();
    toggleLevel(state, 'debug');
    expect(state.levelFilter.has('debug')).toBe(false);
    toggleLevel(state, 'debug');
    expect(state.levelFilter.has('debug')).toBe(true);
  });

  it('getFilteredLogs returns only matching levels', () => {
    const state = createLogsState();
    addLogEntry(state, { timestamp: '1', level: 'info', source: 'a', message: 'info msg' });
    addLogEntry(state, { timestamp: '2', level: 'debug', source: 'a', message: 'debug msg' });
    addLogEntry(state, { timestamp: '3', level: 'error', source: 'a', message: 'error msg' });

    toggleLevel(state, 'debug'); // remove debug
    const filtered = getFilteredLogs(state);
    expect(filtered).toHaveLength(2);
    expect(filtered.map((l) => l.level)).toEqual(['info', 'error']);
  });
});

// ===== Presence Controller =====

import {
  createPresenceState,
  loadStatus,
  loadHealth,
  loadConnections,
} from '../services/presence.js';

describe('Presence Controller', () => {
  it('createPresenceState returns defaults', () => {
    const s = createPresenceState();
    expect(s.status).toBeNull();
    expect(s.health).toBeNull();
    expect(s.connections).toEqual([]);
  });

  it('loadStatus populates from gateway', async () => {
    const status = {
      running: true,
      port: 18790,
      connections: 2,
      uptime: 3600,
      version: '1.4.0',
      startedAt: '2025-01-01',
    };
    const client = createMockClient({ status });
    const state = createPresenceState();
    state.client = client;

    await loadStatus(state);
    expect(state.status).toEqual(status);
    expect(state.error).toBeNull();
  });

  it('loadHealth populates from gateway', async () => {
    const health = {
      status: 'ok',
      version: '1.4.0',
      uptime: 3600,
      timestamp: '2025-01-01',
      checks: { gateway: true },
    };
    const client = createMockClient({ health });
    const state = createPresenceState();
    state.client = client;

    await loadHealth(state);
    expect(state.health?.status).toBe('ok');
  });

  it('loadConnections populates from gateway', async () => {
    const conns = [
      { id: 'c1', connectedAt: '2025-01-01', authenticated: true },
    ];
    const client = createMockClient({ 'connections.list': conns });
    const state = createPresenceState();
    state.client = client;

    await loadConnections(state);
    expect(state.connections).toEqual(conns);
  });

  it('loadStatus handles error', async () => {
    const client = createMockClient({ status: new Error('fail') });
    const state = createPresenceState();
    state.client = client;

    await loadStatus(state);
    expect(state.error).toContain('fail');
  });
});

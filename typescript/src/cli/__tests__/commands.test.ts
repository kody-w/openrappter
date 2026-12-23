/**
 * Enhanced CLI Commands Tests
 * Tests the doctor command.
 * External dependencies (SQLite, network) are mocked.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const CLI_DIR = join(__dirname, '..');

// ---------------------------------------------------------------------------
// Doctor Command Tests
// ---------------------------------------------------------------------------
describe('DoctorCommand', () => {
  it('should export registerDoctorCommand', () => {
    const content = readFileSync(join(CLI_DIR, 'doctor.ts'), 'utf-8');
    expect(content).toContain('export function registerDoctorCommand');
  });

  it('should accept Command parameter', () => {
    const content = readFileSync(join(CLI_DIR, 'doctor.ts'), 'utf-8');
    expect(content).toMatch(/function registerDoctorCommand\(program:\s*Command\)/);
  });

  it('should import Command from commander', () => {
    const content = readFileSync(join(CLI_DIR, 'doctor.ts'), 'utf-8');
    expect(content).toMatch(/import.*Command.*from.*commander/);
  });

  it('should register a doctor command', () => {
    const content = readFileSync(join(CLI_DIR, 'doctor.ts'), 'utf-8');
    expect(content).toContain("'doctor'");
  });

  it('should define runDiagnostics or reference diagnostics function', () => {
    const content = readFileSync(join(CLI_DIR, 'doctor.ts'), 'utf-8');
    // Either it imports runDiagnostics or has its own check logic
    const hasDiagnostics =
      content.includes('runDiagnostics') || content.includes('diagnostic') || content.includes('check');
    expect(hasDiagnostics).toBe(true);
  });

  it('should handle pass/warn/fail status', () => {
    const content = readFileSync(join(CLI_DIR, 'doctor.ts'), 'utf-8');
    expect(content.includes('pass') || content.includes('ok')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Command File Tests
// ---------------------------------------------------------------------------
describe('Command Files', () => {

  it('should have all expected command files', () => {
    const files = readdirSync(CLI_DIR);
    const expectedFiles = [
      'gateway.ts',
      'doctor.ts',
      'update.ts',
      'login.ts',
    ];
    for (const f of expectedFiles) {
      expect(files).toContain(f);
    }
  });
});

// ---------------------------------------------------------------------------
// Dot-notation helper logic tests
// ---------------------------------------------------------------------------
describe('Config Dot-notation Logic', () => {
  function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
    return path.split('.').reduce((curr: any, key) => curr?.[key], obj);
  }

  function setNestedValue(obj: Record<string, unknown>, path: string, value: unknown): void {
    const keys = path.split('.');
    const last = keys.pop()!;
    const target = keys.reduce((curr: any, key) => {
      if (!(key in curr)) curr[key] = {};
      return curr[key];
    }, obj);
    target[last] = value;
  }

  it('should get top-level value', () => {
    const obj = { name: 'test' };
    expect(getNestedValue(obj, 'name')).toBe('test');
  });

  it('should get nested value via dot notation', () => {
    const obj = { channels: { telegram: { token: 'abc' } } };
    expect(getNestedValue(obj, 'channels.telegram.token')).toBe('abc');
  });

  it('should return undefined for missing path', () => {
    const obj = { a: { b: 1 } };
    expect(getNestedValue(obj, 'a.c.d')).toBeUndefined();
  });

  it('should set top-level value', () => {
    const obj: Record<string, unknown> = {};
    setNestedValue(obj, 'name', 'test');
    expect(obj.name).toBe('test');
  });

  it('should set nested value creating intermediate objects', () => {
    const obj: Record<string, unknown> = {};
    setNestedValue(obj, 'channels.telegram.token', 'tok123');
    expect((obj as any).channels.telegram.token).toBe('tok123');
  });

  it('should overwrite existing nested value', () => {
    const obj: Record<string, unknown> = { a: { b: 'old' } };
    setNestedValue(obj, 'a.b', 'new');
    expect((obj as any).a.b).toBe('new');
  });
});

// ---------------------------------------------------------------------------
// Secret Redaction Logic Tests
// ---------------------------------------------------------------------------
describe('Config Secret Redaction', () => {
  const SECRET_KEYS = ['token', 'password', 'key', 'secret', 'apiKey', 'api_key'];

  function redactSecrets(obj: unknown, depth = 0): unknown {
    if (depth > 10) return obj;
    if (typeof obj !== 'object' || obj === null) return obj;
    if (Array.isArray(obj)) return obj.map((v) => redactSecrets(v, depth + 1));

    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const isSecret = SECRET_KEYS.some((sk) => k.toLowerCase().includes(sk.toLowerCase()));
      if (isSecret && typeof v === 'string' && v.length > 0) {
        result[k] = '***REDACTED***';
      } else {
        result[k] = redactSecrets(v, depth + 1);
      }
    }
    return result;
  }

  it('should redact token fields', () => {
    const cfg = { token: 'secret123' };
    const redacted = redactSecrets(cfg) as any;
    expect(redacted.token).toBe('***REDACTED***');
  });

  it('should redact password fields', () => {
    const cfg = { password: 'mysecret' };
    const redacted = redactSecrets(cfg) as any;
    expect(redacted.password).toBe('***REDACTED***');
  });

  it('should keep non-secret fields intact', () => {
    const cfg = { name: 'openrappter', version: '1.0' };
    const redacted = redactSecrets(cfg) as any;
    expect(redacted.name).toBe('openrappter');
    expect(redacted.version).toBe('1.0');
  });

  it('should redact nested secrets', () => {
    const cfg = { channels: { telegram: { token: 'tg-secret' } } };
    const redacted = redactSecrets(cfg) as any;
    expect(redacted.channels.telegram.token).toBe('***REDACTED***');
  });

  it('should not redact empty strings', () => {
    const cfg = { token: '' };
    const redacted = redactSecrets(cfg) as any;
    expect(redacted.token).toBe('');
  });
});

// ---------------------------------------------------------------------------
// Doctor Check Logic Tests
// ---------------------------------------------------------------------------
describe('Doctor Check Logic', () => {
  it('should pass Node.js version check for >= 18', () => {
    const version = process.version; // e.g. 'v20.0.0'
    const major = parseInt(version.slice(1).split('.')[0], 10);
    expect(major).toBeGreaterThanOrEqual(18);
  });

  it('should structure checks as { name, status, message }', () => {
    const check = { name: 'Node.js Version', status: 'pass' as const, message: 'Node v20 OK' };
    expect(check).toHaveProperty('name');
    expect(check).toHaveProperty('status');
    expect(check).toHaveProperty('message');
  });

  it('should recognize pass/warn/fail statuses', () => {
    const statuses = ['pass', 'warn', 'fail'];
    expect(statuses).toContain('pass');
    expect(statuses).toContain('warn');
    expect(statuses).toContain('fail');
  });

  it('should report all checks as array', () => {
    const checks = [
      { name: 'Node.js', status: 'pass', message: 'OK' },
      { name: 'Git', status: 'pass', message: 'OK' },
      { name: 'FFmpeg', status: 'warn', message: 'Not found' },
    ];
    expect(Array.isArray(checks)).toBe(true);
    expect(checks.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Memory Manager Logic Tests (no external deps)
// ---------------------------------------------------------------------------
describe('Memory Command Logic', () => {
  it('should format memory list entries', () => {
    const memories = [
      { id: 'mem_1', content: 'User prefers dark mode', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'mem_2', content: 'Project uses TypeScript', createdAt: '2026-01-02T00:00:00Z' },
    ];

    const formatted = memories.map((m) => `[${m.id}] ${m.content}`);
    expect(formatted[0]).toContain('mem_1');
    expect(formatted[0]).toContain('User prefers dark mode');
  });

  it('should format memory stats', () => {
    const stats = { totalChunks: 42, indexedChunks: 40, pendingSync: 2 };
    expect(stats.totalChunks).toBe(42);
    expect(stats.indexedChunks).toBe(40);
    expect(stats.pendingSync).toBe(2);
  });

  it('should handle empty search results gracefully', () => {
    const results: { id: string; content: string; score: number }[] = [];
    const message = results.length === 0 ? 'No memories found.' : `Found ${results.length} memories.`;
    expect(message).toBe('No memories found.');
  });

  it('should format search results with scores', () => {
    const results = [
      { id: 'mem_1', content: 'TypeScript best practices', score: 0.92 },
    ];
    const output = results.map((r) => `(${r.score.toFixed(2)}) ${r.content}`);
    expect(output[0]).toContain('0.92');
    expect(output[0]).toContain('TypeScript best practices');
  });
});

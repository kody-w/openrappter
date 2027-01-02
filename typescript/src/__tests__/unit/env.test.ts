import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { changeEnv, keepModel, loadEnv, saveEnv, loadConfig, saveConfig, configFault, changeConfig } from '../../env.js';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'env-test-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('loadEnv', () => {
  it('should return empty object for non-existent file', async () => {
    const result = await loadEnv(path.join(tmpDir, 'nope'));
    expect(result).toEqual({});
  });

  it('should parse KEY="value" (double-quoted)', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, 'FOO="bar"\n');
    const result = await loadEnv(file);
    expect(result.FOO).toBe('bar');
  });

  it('should parse KEY=value (unquoted)', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, 'FOO=bar\n');
    const result = await loadEnv(file);
    expect(result.FOO).toBe('bar');
  });

  it("should parse KEY='value' (single-quoted)", async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, "FOO='bar'\n");
    const result = await loadEnv(file);
    expect(result.FOO).toBe('bar');
  });

  it('should skip comments', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, '# comment\nFOO=bar\n');
    const result = await loadEnv(file);
    expect(result).toEqual({ FOO: 'bar' });
  });

  it('should skip blank lines', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, '\n\nFOO=bar\n\n');
    const result = await loadEnv(file);
    expect(result).toEqual({ FOO: 'bar' });
  });

  it('should handle equals signs in values', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, 'FOO="a=b=c"\n');
    const result = await loadEnv(file);
    expect(result.FOO).toBe('a=b=c');
  });

  it('should return empty object for empty file', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, '');
    const result = await loadEnv(file);
    expect(result).toEqual({});
  });

  it('should parse multiple keys', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, 'A="1"\nB="2"\nC="3"\n');
    const result = await loadEnv(file);
    expect(result).toEqual({ A: '1', B: '2', C: '3' });
  });
});

describe('saveEnv', () => {
  it('should create parent directories', async () => {
    const file = path.join(tmpDir, 'sub', 'dir', '.env');
    await saveEnv({ FOO: 'bar' }, file);
    const stat = await fs.stat(file);
    expect(stat.isFile()).toBe(true);
  });

  it('should write correct format', async () => {
    const file = path.join(tmpDir, '.env');
    await saveEnv({ FOO: 'bar', BAZ: 'qux' }, file);
    const content = await fs.readFile(file, 'utf-8');
    expect(content).toContain('FOO="bar"');
    expect(content).toContain('BAZ="qux"');
    expect(content).toContain('# openrappter environment');
  });

  it('should round-trip with loadEnv', async () => {
    const file = path.join(tmpDir, '.env');
    const original = { GITHUB_TOKEN: 'gho_abc123', TELEGRAM_BOT_TOKEN: '123456:ABC-DEF' };
    await saveEnv(original, file);
    const loaded = await loadEnv(file);
    expect(loaded).toEqual(original);
  });

  it('should overwrite existing file', async () => {
    const file = path.join(tmpDir, '.env');
    await saveEnv({ OLD: 'value' }, file);
    await saveEnv({ NEW: 'value' }, file);
    const loaded = await loadEnv(file);
    expect(loaded).toEqual({ NEW: 'value' });
    expect(loaded.OLD).toBeUndefined();
  });

  it('should handle empty env object', async () => {
    const file = path.join(tmpDir, '.env');
    await saveEnv({}, file);
    const loaded = await loadEnv(file);
    expect(loaded).toEqual({});
  });

  it('should verify written content via read-back', async () => {
    const file = path.join(tmpDir, '.env');
    // Normal save should succeed (verification passes)
    await expect(saveEnv({ KEY: 'val' }, file)).resolves.toBeUndefined();
  });
});

describe('loadConfig', () => {
  it('should return empty object for non-existent file', async () => {
    const result = await loadConfig(path.join(tmpDir, 'nope.json'));
    expect(result).toEqual({});
  });

  it('should parse valid JSON', async () => {
    const file = path.join(tmpDir, 'config.json');
    await fs.writeFile(file, JSON.stringify({ setupComplete: true }));
    const result = await loadConfig(file);
    expect(result.setupComplete).toBe(true);
  });
});

describe('saveConfig', () => {
  it('should write JSON and round-trip', async () => {
    const file = path.join(tmpDir, 'config.json');
    const original = { setupComplete: true, onboardedAt: '2025-01-01' };
    await saveConfig(original, file);
    const loaded = await loadConfig(file);
    expect(loaded).toEqual(original);
  });

  it('leaves nothing half written beside it', async () => {
    const file = path.join(tmpDir, 'config.json');
    await Promise.all([1, 2, 3].map(n => saveConfig({ n }, file)));
    expect(await fs.readdir(tmpDir)).toEqual(['config.json']);
    expect([1, 2, 3]).toContain((await loadConfig(file)).n);
  });
});

describe('configFault', () => {
  it('tells settings that cannot be read from none', async () => {
    const file = path.join(tmpDir, 'config.json');
    expect(await configFault(file)).toBeUndefined();
    for (const [text, fault] of [['', 'it is empty'], ['{"a":1}', undefined], ['{"a":1', 'it is not valid JSON'], ['{"key":"hidden" // mine\n}', 'it is not valid JSON'], ['[]', 'it holds no settings'], ['null', 'it holds no settings']] as const) {
      await fs.writeFile(file, text);
      expect(await configFault(file), text).toBe(fault);
    }
  });

  it('changes one thing, begins anew in an empty file, and leaves what it cannot read', async () => {
    const file = path.join(tmpDir, 'config.json');
    await fs.writeFile(file, ' ');
    expect(await changeConfig(() => ({ a: 1 }), file)).toBeUndefined();
    expect(await changeConfig(now => ({ b: now.a }), file)).toBeUndefined();
    expect(await loadConfig(file)).toEqual({ a: 1, b: 1 });
    await fs.writeFile(file, '{ // mine\n}');
    expect(await changeConfig(() => ({ a: 1 }), file)).toBe('it is not valid JSON');
    expect(await fs.readFile(file, 'utf8')).toBe('{ // mine\n}');
    await fs.rm(file); await fs.mkdir(file); // It is there and cannot be read: a reason, never an error in the middle of setup.
    expect(await changeConfig(() => ({ a: 1 }), file)).toMatch(/^E[A-Z]+$/);
  });

  it.skipIf(process.platform === 'win32')('never makes a file look private that was not, or open that was', async () => {
    const { save } = await import('../../lan/peers.js');
    const file = path.join(tmpDir, 'config.json'), mode = async () => ((await fs.stat(file)).mode & 0o777).toString(8);
    await saveConfig({}, file); expect(await mode()).toBe('600');
    for (const m of [0o666, 0o644, 0o600]) {
      await fs.chmod(file, m);
      await saveConfig({ m }, file); expect(await mode()).toBe(m.toString(8));
      save(file, '{}'); expect(await mode()).toBe(m.toString(8));
    }
    const real = path.join(tmpDir, 'real.json'); // A link stays a link: a stand-in's command does not count from one.
    await fs.rename(file, real); await fs.symlink(real, file);
    save(file, '{"by":"save"}'); expect(await loadConfig(real)).toEqual({ by: 'save' });
    await saveConfig({ by: 'saveConfig' }, file); expect(await loadConfig(real)).toEqual({ by: 'saveConfig' });
    expect((await fs.lstat(file)).isSymbolicLink()).toBe(true);
    const other = path.join(tmpDir, 'peers.json');
    await fs.writeFile(other, '[]'); await fs.chmod(other, 0o644); save(other, '[]');
    expect((await fs.stat(other)).mode & 0o777).toBe(0o600);
  });
});

describe('changeEnv', () => {
  it('loses nothing when many change it at once, and keeps notes and other lines', async () => {
    const file = path.join(tmpDir, '.env');
    await fs.writeFile(file, '# mine\nGITHUB_TOKEN=abc\nOLD="x"\n');
    await Promise.all(Array.from({ length: 50 }, (_, i) => changeEnv({ [`K${i % 10}`]: String(i) }, file)));
    await changeEnv({ OLD: undefined, EMPTY: '' }, file);
    const text = await fs.readFile(file, 'utf-8');
    expect(text).toContain('# mine\nGITHUB_TOKEN=abc\n'); expect(text).not.toContain('OLD');
    expect(await loadEnv(file)).toEqual({ GITHUB_TOKEN: 'abc', EMPTY: '', ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`K${i}`, String(40 + i)])) });
    expect((await fs.stat(file)).mode & 0o777).toBe(process.platform === 'win32' ? 0o666 : 0o600);
    expect(await fs.readdir(tmpDir)).toEqual(['.env']);
  });

  it('writes nothing over a file it cannot read, and takes no value of two lines', async () => {
    const folder = path.join(tmpDir, 'dir'); await fs.mkdir(folder);
    await expect(changeEnv({ A: '1' }, folder)).rejects.toThrow();
    const file = path.join(tmpDir, '.env');
    await expect(changeEnv({ A: '1\nB=2' }, file)).rejects.toThrow('one line');
    await changeEnv({ A: '1' }, file); // One that failed holds up no other.
    expect(await loadEnv(file)).toEqual({ A: '1' });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('still saves where the folder takes no new file', async () => {
    const folder = path.join(tmpDir, 'closed'), file = path.join(folder, '.env');
    await fs.mkdir(folder); await fs.writeFile(file, 'A=1\n'); await fs.chmod(folder, 0o500);
    try { await changeEnv({ B: '2' }, file); expect(await loadEnv(file)).toEqual({ A: '1', B: '2' }); }
    finally { await fs.chmod(folder, 0o700); }
  });

  it('a chosen model counts at once for what starts outside the chat, also when another was chosen before', async () => {
    const file = path.join(tmpDir, '.env'); vi.stubEnv('OPENRAPPTER_MODEL', 'first');
    try {
      await keepModel('second', file);
      for (const [key, value] of Object.entries(await loadEnv(file))) process.env[key] ??= value; // As a rappter in a job reads it.
      expect(process.env.OPENRAPPTER_MODEL).toBe('second');
      expect(await loadEnv(file)).toEqual({ OPENRAPPTER_MODEL: 'second' });
    } finally { vi.unstubAllEnvs(); }
  });
});

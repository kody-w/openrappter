import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readWords, slip } from '../words.js';

const commands = ['bar', 'lan', 'pack', 'status', 'doctor', 'update', 'deck'];

describe('words after openrappter', () => {
  it('takes all of them, not only the first', () => {
    expect(readWords(['fix', 'my', 'notes'], commands)).toEqual({ message: 'fix my notes' });
    expect(readWords(['fix my notes'], commands)).toEqual({ message: 'fix my notes' });
    expect(readWords([], commands)).toEqual({});
    expect(readWords([''], commands)).toEqual({});
  });

  it('asks about a slip of the finger, and says how to say it anyway', () => {
    expect(readWords(['statu'], commands).problem).toContain('openrappter status\n');
    expect(readWords(['pakc', 'find'], commands).problem).toContain('openrappter pack find\n');
    expect(readWords(['statu'], commands).problem).toContain('--task "statu"');
  });

  it('leaves sentences and short words alone', () => {
    for (const words of [['back', 'up', 'my', 'files'], ['back up'], ['car'], ['hello'], ['hello', 'there'], ['constructor']]) {
      expect(readWords(words, commands).problem).toBeUndefined();
    }
  });

  it('says where a command of the docs went', () => {
    expect(readWords(['clawhub', 'install', 'someone/skill'], commands).problem).toContain('Python version');
    expect(readWords(['config', 'validate'], commands).problem).toContain('openrappter doctor');
    // Quoted, it is something to say.
    expect(readWords(['config of my router'], commands).problem).toBeUndefined();
  });

  it('knows one slip from two', () => {
    for (const [a, b] of [['statu', 'status'], ['statuss', 'status'], ['stotus', 'status'], ['sttaus', 'status']]) expect(slip(a, b)).toBe(true);
    for (const [a, b] of [['status', 'status'], ['stat', 'status'], ['tsatsu', 'status'], ['', 'ab']]) expect(slip(a, b)).toBe(false);
  });

  it('answers without an AI, and fails, so a script notices', () => {
    const home = mkdtempSync(join(tmpdir(), 'words-'));
    try {
      const { OPENRAPPTER_HOME: _, ...env } = process.env;
      const result = spawnSync(process.execPath, ['--no-deprecation', '--import', 'tsx', 'src/index.ts', 'statu'],
        { env: { ...env, HOME: home, USERPROFILE: home }, encoding: 'utf8', input: '' });
      expect(result.stderr).toContain('Did you mean: openrappter status');
      expect(result.stdout).toBe('');
      expect(result.status).toBe(1);
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 60_000);
});

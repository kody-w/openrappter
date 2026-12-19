import os from 'node:os';
import { describe, expect, it } from 'vitest';

describe('tests run in a throwaway home', () => {
  it('never points at a real user home', () => {
    expect(os.homedir()).toContain('openrappter-test-home-');
    expect(process.env.HOME).toBe(os.homedir());
  });
});

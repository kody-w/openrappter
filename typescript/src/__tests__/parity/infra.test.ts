import { describe, it, expect } from 'vitest';
import { validateUrlForSSRF } from '../../infra/ssrf.js';

describe('SSRF Validation', () => {
  it('should allow public URLs', () => {
    const result = validateUrlForSSRF('https://example.com');
    expect(result.safe).toBe(true);
  });

  it('should block localhost', () => {
    const result = validateUrlForSSRF('http://localhost:8080');
    expect(result.safe).toBe(false);
    expect(result.reason).toBeDefined();
  });

  it('should block private IPs', () => {
    const privateIPs = [
      'http://127.0.0.1',
      'http://10.0.0.1',
      'http://192.168.1.1',
      'http://172.16.0.1',
    ];

    for (const url of privateIPs) {
      const result = validateUrlForSSRF(url);
      expect(result.safe).toBe(false);
      expect(result.reason).toBeDefined();
    }
  });

  it('should block file:// protocol', () => {
    const result = validateUrlForSSRF('file:///etc/passwd');
    expect(result.safe).toBe(false);
    expect(result.reason).toBeDefined();
  });

  it('should block .local domains', () => {
    const result = validateUrlForSSRF('http://myhost.local');
    expect(result.safe).toBe(false);
    expect(result.reason).toBeDefined();
  });

  it('should return reason for blocked URLs', () => {
    const result = validateUrlForSSRF('http://localhost');
    expect(result.safe).toBe(false);
    expect(typeof result.reason).toBe('string');
    expect(result.reason!.length).toBeGreaterThan(0);
  });
});

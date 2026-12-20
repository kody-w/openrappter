import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time string comparison for secrets (tokens/passwords).
 * Hashes both inputs to fixed-length digests before comparing so that
 * neither the early-exit behavior nor the differing lengths of the raw
 * inputs can leak timing information about the secret.
 */
export function safeCompare(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a).digest();
  const digestB = createHash('sha256').update(b).digest();
  return timingSafeEqual(digestA, digestB);
}

import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { promisify } from 'node:util';

/**
 * Memory a program could still get. macOS keeps next to nothing "free": it fills memory with cached files and gives them
 * up when asked. Counted as free pages, a Mac with 6 GB to spare shows 1.5, and never once did a resting pass. What the
 * system itself calls its level (kern.memorystatus_level) is no use: it counts memory programs are using as well.
 */
const pages = ['hw.pagesize', 'vm.page_free_count', 'vm.page_pageable_external_count', 'vm.page_purgeable_count'];
export async function availableMemory(platform = process.platform, ask: () => string | Promise<string> = async () =>
  (await promisify(execFile)('/usr/sbin/sysctl', ['-n', ...pages], { timeout: 5000 })).stdout) {
  if (platform !== 'darwin') return freemem();
  try {
    const [size, ...counts] = (await ask()).trim().split(/\s+/).map(text => /^\d+$/.test(text) ? Number(text) : NaN);
    const bytes = size * counts.reduce((sum, n) => sum + n, 0);
    if (counts.length === pages.length - 1 && bytes <= totalmem()) return Math.max(freemem(), bytes);
  } catch { /* Then only what is free is sure. */ }
  return freemem();
}

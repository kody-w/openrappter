/**
 * Configuration file watcher - detects changes and reloads
 */

import { watchFile, unwatchFile } from 'node:fs';
import type { ConfigWatcherOptions } from './types.js';
import { loadConfig } from './loader.js';

export class ConfigWatcher {
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private watching = false;

  constructor(private options: ConfigWatcherOptions) {}

  async start(): Promise<void> {
    if (this.watching) return;

    // Follow the path across first creation and atomic replacement on every OS.
    watchFile(this.options.path, { interval: 250, persistent: false }, this.handleChange);
    this.watching = true;
  }

  stop(): void {
    this.watching = false;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    unwatchFile(this.options.path, this.handleChange);
  }

  private handleChange = () => {
    if (!this.watching) return;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.reload();
    }, this.options.debounceMs ?? 1000);
  };

  private reload(): void {
    try {
      if (this.options.onChange) return this.options.onChange();
      const config = loadConfig({ path: this.options.path });
      this.options.onReload?.(config);
    } catch (err) {
      this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  get isWatching(): boolean {
    return this.watching;
  }
}

#!/usr/bin/env node
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { spawn } from 'child_process';
import { existsSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Check if running from source or installed
const distPath = join(__dirname, '..', 'dist', 'index.js');
const srcPath = join(__dirname, '..', 'src', 'index.ts');

if (existsSync(distPath)) {
  // Production: run compiled JS (use file:// URL for Windows ESM compatibility)
  import(pathToFileURL(distPath).href);
} else if (existsSync(srcPath)) {
  // Resolve tsx here, but keep the caller's worktree as cwd.
  const tsx = spawn(process.execPath, [fileURLToPath(import.meta.resolve('tsx/cli')), srcPath, ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  tsx.on('exit', (code) => process.exit(code ?? 0));
} else {
  console.error('Error: Could not find openrappter source files');
  process.exit(1);
}

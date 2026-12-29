/**
 * ShellAgent - Shell command and file operations agent.
 *
 * The core "hands" of the assistant for interacting with the system.
 * Provides bash command execution, file reading/writing, and directory listing.
 *
 * Mirrors Python agents/shell_agent.py
 */

import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { BasicAgent } from './BasicAgent.js';
import type { AgentMetadata } from './types.js';
import { ExecSafety } from '../security/exec-safety.js';
import { gitEnv, gitPlace } from '../security/git-places.js';
import { shellWords } from '../security/git-safety.js';
import { inGitFolder, isProtectedFile } from '../security/protected-files.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export class ShellAgent extends BasicAgent {
  /** Enforces injection detection, safe-binary allowlisting, and approval tokens. */
  private execSafety: ExecSafety;

  constructor(execSafety?: ExecSafety) {
    const metadata: AgentMetadata = {
      name: 'Shell',
      description: 'Executes shell commands and file operations. Use this to run commands, read files, write files, or list directories.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The action to perform.',
            enum: ['bash', 'read', 'write', 'list'],
          },
          command: {
            type: 'string',
            description: "Shell command to execute (for 'bash' action).",
          },
          path: {
            type: 'string',
            description: 'File or directory path (for read/write/list actions).',
          },
          content: {
            type: 'string',
            description: "Content to write (for 'write' action).",
          },
          query: {
            type: 'string',
            description: 'Natural language query that may contain the command or path.',
          },
          approval_id: {
            type: 'string',
            description: 'Single-use approval token id obtained after a blocked command was reviewed and approved. Must match the exact command it was issued for.',
          },
        },
        required: [],
      },
    };
    super('Shell', metadata);
    this.execSafety = execSafety ?? new ExecSafety();
  }

  /** Access to the underlying safety engine, e.g. for reviewing/resolving approval tokens. */
  getExecSafety(): ExecSafety {
    return this.execSafety;
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    let action = kwargs.action as string | undefined;
    let command = kwargs.command as string | undefined;
    let filePath = kwargs.path as string | undefined;
    const content = kwargs.content as string | undefined;
    const query = kwargs.query as string | undefined;
    const approvalId = kwargs.approval_id as string | undefined;

    // Try to infer action from query if not specified
    if (!action && query) {
      const parsed = this.parseQuery(query);
      action = parsed.action;
      command = parsed.command || command;
      filePath = parsed.path || filePath;
    }

    if (action === 'bash' || (command && !action)) {
      return this.executeBash(command || query || '', approvalId);
    } else if (action === 'read') {
      return this.readFile(filePath || query || '');
    } else if (action === 'write') {
      return this.writeFile(filePath || '', content || '');
    } else if (action === 'list') {
      return this.listDirectory(filePath || '.');
    } else {
      // Default: try as bash command
      if (query) {
        return this.executeBash(query, approvalId);
      }
      return JSON.stringify({
        status: 'error',
        message: 'No action specified. Use: bash, read, write, or list',
      });
    }
  }

  private parseQuery(query: string): { action?: string; command?: string; path?: string } {
    const qLower = query.toLowerCase();

    // Detect bash commands
    for (const prefix of ['run ', 'execute ', '$ ']) {
      if (qLower.startsWith(prefix)) {
        return { action: 'bash', command: query.slice(prefix.length) };
      }
    }

    // Detect file read
    for (const prefix of ['read ', 'show ', 'cat ']) {
      if (qLower.startsWith(prefix)) {
        return { action: 'read', path: query.slice(prefix.length).trim() };
      }
    }

    // Detect directory listing
    if (qLower === 'ls' || qLower === 'dir') {
      return { action: 'list', path: '.' };
    }
    if (qLower.startsWith('list ')) {
      return { action: 'list', path: query.slice(5).trim() || '.' };
    }

    // Default to bash
    return { action: 'bash', command: query };
  }

  private async executeBash(command: string, approvalId?: string): Promise<string> {
    if (!command) {
      return JSON.stringify({ status: 'error', message: 'No command provided' });
    }

    const normalized = this.execSafety.normalizeCommand(command);
    const safety = this.execSafety.checkCommand(normalized);

    const git = safety.binary === 'git';
    const place = git && safety.safe && !safety.requiresApproval ? await gitPlace(command) : undefined;

    if (!safety.safe || safety.requiresApproval || place) {
      const reason = place ?? safety.reason ?? `Dual-use binary '${safety.binary}' requires explicit approval`;
      if (approvalId) {
        const consumed = this.execSafety.consumeApprovalToken(approvalId, normalized);
        if (!consumed.ok) {
          return JSON.stringify({
            status: 'error',
            message: `Command blocked: ${reason}. Approval rejected: ${consumed.reason}`,
            blocked: true,
            approval_id: approvalId,
          });
        }
        // Approval verified and consumed (single-use) — fall through to execution.
      } else {
        const token = this.execSafety.issueApprovalToken(normalized);
        return JSON.stringify({
          status: 'error',
          message: `Command blocked by safety policy: ${reason}. Request approval and retry with the same command plus approval_id.`,
          blocked: true,
          approval_required: true,
          approval_id: token.id,
        });
      }
    }

    try {
      const options = { timeout: 30000, cwd: process.cwd(), windowsHide: true };
      // An approved command runs as it was approved. A git command nobody was asked about runs from the words that were
      // checked, without a shell that could make others of them.
      const asked = !safety.safe || safety.requiresApproval || place;
      const running = git && !asked
        ? execFileAsync('git', shellWords(command)!.slice(1), { ...options, env: gitEnv(command) })
        : execAsync(command, options);
      if (git) running.child.stdin?.end(); // Some git commands read a list from there and would wait for it.
      const { stdout, stderr } = await running;

      const output = stdout || stderr;
      return JSON.stringify({
        status: 'success',
        command,
        output: output ? output.slice(0, 2000) : '(no output)',
        return_code: 0,
      });
    } catch (error) {
      const err = error as Error & { code?: number; killed?: boolean };
      if (err.killed) {
        return JSON.stringify({
          status: 'error',
          message: 'Command timed out after 30 seconds',
        });
      }
      return JSON.stringify({
        status: 'error',
        message: err.message,
      });
    }
  }

  private async readFile(filePath: string): Promise<string> {
    if (!filePath) {
      return JSON.stringify({ status: 'error', message: 'No file path provided' });
    }

    try {
      const resolvedPath = path.resolve(filePath.replace(/^~/, os.homedir()));
      const stats = await fs.stat(resolvedPath);

      if (stats.isDirectory()) {
        return this.listDirectory(filePath);
      }

      const content = await fs.readFile(resolvedPath, 'utf-8');
      const truncated = content.length > 5000;

      return JSON.stringify({
        status: 'success',
        path: resolvedPath,
        content: truncated ? content.slice(0, 5000) : content,
        truncated,
        size: content.length,
      });
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        return JSON.stringify({ status: 'error', message: `File not found: ${filePath}` });
      }
      return JSON.stringify({ status: 'error', message: err.message });
    }
  }

  private async writeFile(filePath: string, content: string): Promise<string> {
    if (!filePath) {
      return JSON.stringify({ status: 'error', message: 'No file path provided' });
    }
    if (!content) {
      return JSON.stringify({ status: 'error', message: 'No content provided to write' });
    }

    try {
      const resolvedPath = path.resolve(filePath.replace(/^~/, os.homedir()));
      if (await isProtectedFile(resolvedPath)) {
        return JSON.stringify({ status: 'error', blocked: true,
          message: inGitFolder(resolvedPath) ? `Not written: ${resolvedPath} is in a repository's own .git folder, where git keeps what it starts. Use git commands.`
            : `Not written: ${resolvedPath} belongs to OpenRappter itself (approvals, settings, sign-ins, code). Only its owner changes that; use the workspace folder.` });
      }
      await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
      await fs.writeFile(resolvedPath, content);

      return JSON.stringify({
        status: 'success',
        path: resolvedPath,
        bytes_written: content.length,
        message: `Wrote ${content.length} bytes to ${resolvedPath}`,
      });
    } catch (error) {
      return JSON.stringify({ status: 'error', message: (error as Error).message });
    }
  }

  private async listDirectory(dirPath: string = '.'): Promise<string> {
    try {
      const resolvedPath = path.resolve(dirPath.replace(/^~/, os.homedir()));
      const stats = await fs.stat(resolvedPath);

      if (!stats.isDirectory()) {
        return this.readFile(dirPath);
      }

      const entries = (await fs.readdir(resolvedPath, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      const items = await Promise.all(
        entries.slice(0, 50).map(async (entry) => {
          const entryPath = path.join(resolvedPath, entry.name);
          let size: number | null = null;
          if (entry.isFile()) {
            try {
              const entryStats = await fs.stat(entryPath);
              size = entryStats.size;
            } catch {
              // Ignore stat errors
            }
          }
          return {
            name: entry.name,
            type: entry.isDirectory() ? 'directory' : 'file',
            size,
          };
        })
      );

      return JSON.stringify({
        status: 'success',
        path: resolvedPath,
        items,
        count: items.length,
        ...(entries.length > items.length ? { total: entries.length } : {}), // Only the first ones are listed.
      });
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        return JSON.stringify({ status: 'error', message: `Directory not found: ${dirPath}` });
      }
      return JSON.stringify({ status: 'error', message: err.message });
    }
  }
}

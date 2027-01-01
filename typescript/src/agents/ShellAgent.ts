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
import { gitEnv, gitOnlyTells, gitPlace } from '../security/git-places.js';
import { shellWords } from '../security/git-safety.js';
import { put } from './taken-back.js';
import { ends, runAsked } from './asked-command.js';
import { page, replaced, search } from './files.js';
import { thereAgain } from './their-place.js';
import { inGitFolder, isProtectedFile } from '../security/protected-files.js';
import { approvalPolicy, asksHere, forMember } from '../security/ask-first.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

/** Settings that cannot be read ask nobody. */
const mayAsk = () => { try { return approvalPolicy() !== 'deny'; } catch { return false; } };
const asked = async (command: string, signal: AbortSignal) => {
  const shown = asksHere.getStore()?.prints?.(command);
  try {
    const { output, code, stopped } = await runAsked(command, { cwd: process.cwd(), signal, timeout: 600_000, heard: shown?.add }); // Tests and builds take their time.
    if (stopped) return JSON.stringify({ status: 'error', message: stopped === 'person' ? 'The person stopped it.' : 'Command timed out after 10 minutes', output });
    return JSON.stringify(code === 0 ? { status: 'success', command, output: output || '(no output)', return_code: 0 } : { status: 'error', message: `It ended with code ${code}.${output ? `\n${output}` : ''}`, return_code: code });
  } catch (error) { return JSON.stringify({ status: 'error', message: (error as Error).message }); } finally { shown?.end(); }
};

export class ShellAgent extends BasicAgent {
  /** Enforces injection detection, safe-binary allowlisting, and approval tokens. */
  private execSafety: ExecSafety;

  constructor(execSafety?: ExecSafety) {
    const metadata: AgentMetadata = {
      name: 'Shell',
      description: 'Executes shell commands and file operations. Use this to run commands, read, search, edit or write files, or list directories. To change a file that is there, use edit rather than write.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The action to perform.',
            enum: ['bash', 'read', 'write', 'list', 'edit', 'search'],
          },
          command: {
            type: 'string',
            description: "Shell command to execute (for 'bash' action).",
          },
          path: {
            type: 'string',
            description: 'File or directory path (for read/write/list/edit/search actions).',
          },
          content: {
            type: 'string',
            description: "Content to write (for 'write' action).",
          },
          offset: { type: 'number', description: "First line to read, counted from 1 (for 'read' action). A long file names the next one." },
          limit: { type: 'number', description: "How many lines to read (for 'read' action)." },
          old_text: { type: 'string', description: "The exact text to replace, with its spaces (for 'edit' action). It must stand there once." },
          new_text: { type: 'string', description: "What comes in its place (for 'edit' action)." },
          replace_all: { type: 'boolean', description: "Replace every place where old_text stands (for 'edit' action)." },
          pattern: { type: 'string', description: "Words to look for in the files under path (for 'search' action)." },
          names: { type: 'boolean', description: "Look in the names of files instead of what is in them (for 'search' action)." },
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
    thereAgain();
    const { action, command, path: filePath } = this.meant(kwargs);
    const content = kwargs.content as string | undefined;
    const query = kwargs.query as string | undefined;

    if (action === 'bash') {
      return this.executeBash(command || '', kwargs.approval_id as string | undefined);
    } else if (action === 'read') {
      return this.readFile(filePath || query || '', kwargs.offset as number | undefined, kwargs.limit as number | undefined);
    } else if (action === 'edit') {
      return this.editFile(filePath || '', String(kwargs.old_text ?? ''), String(kwargs.new_text ?? ''), kwargs.replace_all === true);
    } else if (action === 'search') {
      return this.searchFiles(filePath || '.', String(kwargs.pattern || query || ''), kwargs.names === true);
    } else if (action === 'write') {
      return this.writeFile(filePath || '', content || '');
    } else if (action === 'list') {
      return this.listDirectory(filePath || '.');
    } else {
      return JSON.stringify({
        status: 'error',
        message: 'No action specified. Use: bash, read, write, edit, search, or list',
      });
    }
  }

  /** What a call asks for. It is worked out here only, so that what is checked is what runs. */
  private meant(kwargs: Record<string, unknown>): { action?: string; command?: string; path?: string } {
    const query = kwargs.query as string | undefined;
    let action = kwargs.action as string | undefined, command = kwargs.command as string | undefined, path = kwargs.path as string | undefined;
    if (!action && query) {
      const parsed = this.parseQuery(query);
      action = parsed.action; command = parsed.command || command; path = parsed.path || path;
    }
    if (action === 'bash' || (command && !action)) return { action: 'bash', command: command || query };
    if (['read', 'edit', 'search', 'write', 'list'].includes(action as string)) return { action, path };
    return query ? { action: 'bash', command: query } : {}; // Not a word it knows: what is left is a command.
  }

  /** Whether this call changes nothing: reading, searching, and commands nobody has to be asked about that only tell something. */
  async onlyLooks(kwargs: Record<string, unknown>): Promise<boolean> {
    const { action, command: asked } = this.meant(kwargs);
    if (action === 'read' || action === 'list' || action === 'search') return true;
    if (action !== 'bash' || typeof asked !== 'string') return false;
    const command = this.execSafety.normalizeCommand(asked), { safe, requiresApproval, binary } = this.execSafety.checkCommand(command);
    return safe && !requiresApproval && (binary !== 'git' || (gitOnlyTells(command) && !await gitPlace(command)));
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
    command = normalized; // These words are checked, and these run.
    const safety = this.execSafety.checkCommand(normalized);

    const git = safety.binary === 'git';
    const place = git && safety.safe && !safety.requiresApproval ? await gitPlace(command) : undefined;

    if (!safety.safe || safety.requiresApproval || place) {
      const reason = place ?? safety.reason ?? `Dual-use binary '${safety.binary}' requires explicit approval`;
      // At the terminal the person is asked, and their yes is for these words, once.
      const here = approvalId || forMember() ? undefined : asksHere.getStore();
      if (here && mayAsk()) {
        const yes = await here.ask(command, reason);
        if (yes === false) return JSON.stringify({ status: 'error', message: 'The person at the terminal said no to this command, so it did not run. Do not try the same in another way: ask what to do instead.', said_no: true });
        if (yes) {
          const token = this.execSafety.issueApprovalToken(normalized); // It stands in the list of what was approved.
          this.execSafety.resolveApprovalToken(token.id, true); const used = this.execSafety.consumeApprovalToken(token.id, normalized);
          if (used.ok) return asked(command, here.signal);
        }
      }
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

    // Somebody who sits there sees it run, and can stop it. Nobody else could.
    const here = asksHere.getStore(), seconds = here ? 120 : 30;
    try {
      const options = { timeout: seconds * 1000, cwd: process.cwd(), windowsHide: true, maxBuffer: 2 ** 24, ...(here ? { signal: here.signal } : {}) };
      // An approved command runs as it was approved. A git command nobody was asked about runs from the words that were
      // checked, without a shell that could make others of them.
      const asked = !safety.safe || safety.requiresApproval || place;
      const running = git && !asked
        ? execFileAsync('git', shellWords(command)!.slice(1), { ...options, env: gitEnv(command) })
        // Windows looks in the folder before it looks where its programs are.
        : execAsync(command, process.platform === 'win32' && !asked ? { ...options, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } } : options);
      running.child.stdin?.on('error', () => {}).end(); // Nobody types there: what reads from it ends, instead of waiting for its time to run out.
      const { stdout, stderr } = await running;

      const output = stdout || stderr;
      return JSON.stringify({
        status: 'success',
        command,
        output: output ? ends(output) : '(no output)',
        return_code: 0,
      });
    } catch (error) {
      const err = error as Error & { code?: number | string; killed?: boolean; stdout?: string };
      const printed = err.stdout?.trim() ? { output: ends(err.stdout) } : {}; // Often it stands there what went wrong.
      const why = here?.signal.aborted ? 'The person stopped it.' : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'It printed too much, and was stopped. Ask for less of it.'
        : err.killed ? `Command timed out after ${seconds} seconds` : ends(err.message);
      return JSON.stringify({ status: 'error', message: why, ...printed });
    }
  }

  private async readFile(filePath: string, offset?: number, limit?: number): Promise<string> {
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
      if (Number(offset) > 0 || Number(limit) > 0) return JSON.stringify({ status: 'success', path: resolvedPath, ...page(content, Number(offset) || 1, Number(limit) || undefined), size: content.length });
      const truncated = content.length > 5000;

      return JSON.stringify({
        status: 'success',
        path: resolvedPath,
        content: truncated ? content.slice(0, 5000) : content,
        truncated,
        ...(truncated ? { message: `Only the beginning. Go on with offset ${content.slice(0, 5000).split('\n').length}.` } : {}),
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

  /** What must not be written, whichever way. */
  private async closed(resolvedPath: string): Promise<string | undefined> {
    if (!await isProtectedFile(resolvedPath)) return undefined;
    return JSON.stringify({ status: 'error', blocked: true,
      message: inGitFolder(resolvedPath) ? `Not written: ${resolvedPath} is in a repository's own .git folder, where git keeps what it starts. Use git commands.`
        : `Not written: ${resolvedPath} belongs to OpenRappter itself (approvals, settings, sign-ins, code). Only its owner changes that; use the workspace folder.` });
  }

  private async editFile(filePath: string, old: string, neu: string, all: boolean): Promise<string> {
    if (!filePath) return JSON.stringify({ status: 'error', message: 'No file path provided' });
    try {
      const resolvedPath = path.resolve(filePath.replace(/^~/, os.homedir()));
      const closed = await this.closed(resolvedPath);
      if (closed) return closed;
      const bytes = await fs.readFile(resolvedPath), text = bytes.toString('utf8');
      // Written back as text, every byte that is none would be lost.
      if (!Buffer.from(text, 'utf8').equals(bytes)) return JSON.stringify({ status: 'error', message: `${resolvedPath} is not UTF-8 text, so an edit would damage the rest of it. Nothing was changed.` });
      const done = replaced(text, old, neu, all);
      if ('problem' in done) return JSON.stringify({ status: 'error', message: done.problem });
      await put(resolvedPath, done.text);
      return JSON.stringify({ status: 'success', path: resolvedPath, message: `Changed ${done.count === 1 ? 'one place' : `${done.count} places`} in ${resolvedPath}`, places: done.count, line: done.line, column: done.column });
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      return JSON.stringify({ status: 'error', message: err.code === 'ENOENT' ? `File not found: ${filePath}` : err.message });
    }
  }

  private async searchFiles(dirPath: string, words: string, names: boolean): Promise<string> {
    if (!words) return JSON.stringify({ status: 'error', message: 'Say what to look for (pattern).' });
    try {
      const resolvedPath = path.resolve(dirPath.replace(/^~/, os.homedir()));
      const { all, found, ...rest } = await search(resolvedPath, words, { names });
      return JSON.stringify({ status: 'success', path: resolvedPath, output: found.join('\n') || 'Nothing found.', count: found.length, ...rest,
        ...(all ? {} : { message: 'There can be more: look in a smaller folder or for more exact words.' }) });
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      return JSON.stringify({ status: 'error', message: err.code === 'ENOENT' ? `Not found: ${dirPath}` : err.message });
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
      const closed = await this.closed(resolvedPath);
      if (closed) return closed;
      await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
      await put(resolvedPath, content);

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

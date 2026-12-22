/**
 * LearnNewAgent - Meta-agent that creates new agents from natural language.
 *
 * Describe what you want the agent to do and LearnNewAgent generates,
 * saves, and hot-loads it — agents building agents in real-time.
 * Generated agents follow the Single File Agent pattern: one file
 * containing documentation, metadata contract, and deterministic code.
 *
 * Mirrors Python agents/learn_new_agent.py
 *
 * Generated agents are JavaScript ESM modules using a factory pattern:
 *   export function createAgent(BasicAgent) { ... return AgentClass; }
 * This avoids import resolution issues — the host passes BasicAgent in.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { isBuiltin } from 'node:module';
import fs from 'fs/promises';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'path';
import { tmpdir } from 'node:os';
import { HOME_DIR } from '../env.js';
import { pathToFileURL } from 'url';
import { BasicAgent, grownAgents, unfit } from './BasicAgent.js';
import { grownFrom } from '../lan/life.js';
import type { AgentMetadata } from './types.js';
import type { LLMProvider } from '../providers/types.js';
import { ApprovalSession, approvalPolicy, askFirst, blocked } from '../security/ask-first.js';
import type { ApprovalPolicy } from '../security/approvals.js';

const execFileAsync = promisify(execFile);

/** Modules with which a program only works on what it was given. */
const inside = new Set(['assert', 'buffer', 'crypto', 'events', 'path', 'querystring', 'readline', 'stream', 'string_decoder', 'timers', 'url', 'util', 'zlib', 'perf_hooks', 'punycode']);
const known: [string, RegExp][] = [['your files', /^fs$/], ['the network', /^(https?|http2|net|tls|dgram|dns)$/], ['other programs', /^(child_process|cluster|worker_threads)$/],
  ['your settings and sign-ins in the environment', /^process$/]];
/** What a program can get at, by what it names. A help for whoever approves it, not a fence: code can hide what it does. */
export function reaches(code: string): string {
  const modules = [...code.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map(([, name]) => name);
  const found = new Set<string>();
  for (const name of modules) {
    const bare = name.replace(/^node:/, '').split('/')[0];
    if (!isBuiltin(name) && !name.startsWith('.')) found.add('everything, through the packages below');
    else if (!inside.has(bare)) found.add(known.find(([, is]) => is.test(bare))?.[0] ?? `parts of this computer (${bare})`);
  }
  if (/\bfetch\s*\(|WebSocket|EventSource/.test(code)) found.add('the network');
  if (/\bprocess\s*[.[]|=\s*process\b/.test(code)) found.add('your settings and sign-ins in the environment');
  if (/\beval\b|\bFunction\s*\(|\bimport\s*\(\s*[^'"\s]|globalThis/.test(code)) found.add('code it makes itself');
  return [...found].join(', ') || 'nothing outside itself that shows';
}

export class LearnNewAgent extends BasicAgent {
  private agentsDir: string;
  private loadedAgents: Map<string, BasicAgent> = new Map();
  private provider: LLMProvider | null = null;
  private readonly approvals = new ApprovalSession();
  /** Written and waiting for their card, by name and description: what is approved is what was shown. */
  private readonly drafts = new Map<string, string>();
  private model?: string;
  private taken: (name: string) => boolean = () => false;
  /** Names whose agent was deleted while running. */
  readonly gone = new Set<string>();

  /** Stop words filtered during name generation — matches Python parity */
  private readonly STOP_WORDS = new Set([
    'that', 'this', 'with', 'from', 'agent', 'create', 'make',
    'want', 'should', 'would', 'could',
  ]);

  /** Core agent files that cannot be deleted */
  private readonly coreAgentFiles = [
    'BasicAgent.ts', 'ShellAgent.ts', 'MemoryAgent.ts',
    'LearnNewAgent.ts', 'AgentRegistry.ts', 'Assistant.ts',
    // Also protect .js variants in case someone puts them in the agents dir
    'basic_agent.js', 'shell_agent.js', 'learn_new_agent.js',
    'memory_agent.js',
  ];

  constructor(agentsDir?: string, provider?: LLMProvider, private readonly policy?: ApprovalPolicy) {
    const metadata: AgentMetadata = {
      name: 'LearnNew',
      description:
        'Creates new agents from natural language descriptions. Describe what you want the agent to do and it will generate, save, and hot-load it.',
      parameters: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Natural language description of what the new agent should do.',
          },
          name: {
            type: 'string',
            description: 'Name for the new agent (optional, will be generated from description).',
          },
          action: {
            type: 'string',
            description: 'Action to perform.',
            enum: ['create', 'list', 'delete'],
          },
          query: {
            type: 'string',
            description: 'Natural language query that may contain the agent description.',
          },
        },
        required: [],
      },
    };
    super('LearnNew', metadata);
    this.agentsDir = agentsDir ?? path.join(HOME_DIR, 'agents');
    this.provider = provider ?? null;
  }

  /** The model that writes the code. Without one there is only a frame that does nothing yet, for a person to fill in. */
  useProvider(provider: LLMProvider, model?: string, taken: (name: string) => boolean = () => false): void { this.provider = provider; this.model = model; this.taken = taken; }

  /** What was learned since the start. The Assistant takes these in, so that they can be used at once. */
  getLoadedAgents(): Map<string, BasicAgent> {
    return this.loadedAgents;
  }

  async perform(kwargs: Record<string, unknown>): Promise<string> {
    const action = (kwargs.action as string) || 'create';
    let description = (kwargs.description as string) || '';
    const name = (kwargs.name as string) || '';
    const query = (kwargs.query as string) || '';

    // Use query as description if description not provided
    if (!description && query) {
      description = query;
    }

    if (action === 'list') {
      return this.listGeneratedAgents();
    }
    try {
      const policy = this.policy ?? approvalPolicy();
      if (policy === 'deny') return blocked('declined');
      return action === 'delete'
        ? await this.deleteAgent(name || description, policy)
        : await this.createAgent(description, name, policy);
    } catch (error) {
      return JSON.stringify({ status: 'error', message: (error as Error).message });
    }
  }

  // ── Create ───────────────────────────────────────────────────────

  private async createAgent(description: string, name: string, policy: ApprovalPolicy): Promise<string> {
    if (!description) {
      return JSON.stringify({
        status: 'error',
        message: 'Please provide a description of what the agent should do.',
      });
    }

    // Generate agent name from description if not provided
    if (!name) {
      name = this.generateName(description);
    }

    // Sanitize name
    name = this.sanitizeName(name);
    const className = `${name}Agent`;
    const fileName = `${this.toSnakeCase(name)}_agent.js`;

    const filePath = path.join(this.agentsDir, fileName);

    // Check if agent already exists
    try {
      await fs.access(filePath);
      return JSON.stringify({
        status: 'error',
        message: `Agent '${name}' already exists at ${filePath}`,
      });
    } catch {
      // File doesn't exist — good
    }

    if (this.taken(name)) return JSON.stringify({ status: 'error', message: `There is an ability called ${name} already, and it came with OpenRappter. Choose another name.` });
    // Do not regenerate a different LLM implementation on retry.
    const draft = JSON.stringify([name, description]);
    const agentCode = this.drafts.get(draft) ?? await this.generateAgentCode(description, name, className);
    const packages = this.detectMissingImports(agentCode);
    const decision = await askFirst('create', `OpenRappter wants to create and load ${name}.`,
      `${description.replace(/\s+/g, ' ')}\nIts code reaches: ${reaches(agentCode)}\nPackages to install: ${packages.join(', ') || 'none'}`,
      { session: this.approvals, approvalPolicy: policy, request: agentCode });
    this.drafts.delete(draft);
    if (decision === 'pending') this.drafts.set(draft, agentCode);
    if (this.drafts.size > 10) this.drafts.delete(this.drafts.keys().next().value!);
    if (decision !== 'allowed') return blocked(decision);

    // Write agent file
    try {
      await fs.mkdir(this.agentsDir, { recursive: true });
      await fs.writeFile(filePath, agentCode, { flag: 'wx' });
    } catch (e) {
      return JSON.stringify({
        status: 'error',
        message: `Failed to write agent file: ${(e as Error).message}`,
      });
    }

    // Hot-load the agent
    const hotLoadResult = await this.hotLoadAgent(filePath, packages, name);
    if (!hotLoadResult.success && this.provider) {
      // Left there it would stop the next try with "already exists", and load at no start.
      await fs.rm(filePath, { force: true });
      return JSON.stringify({ status: 'error', message: `The new agent does not load and was taken away again: ${hotLoadResult.error}`, ...(hotLoadResult.hint ? { hint: hotLoadResult.hint } : {}) });
    }

    const result: Record<string, unknown> = {
      status: 'success',
      message: `Created and loaded agent '${name}'`,
      agent_name: name,
      file_path: filePath,
      hot_loaded: hotLoadResult.success,
      description: description.slice(0, 200),
    };

    if (hotLoadResult.installed_deps) {
      result.installed_dependencies = hotLoadResult.installed_deps;
    }
    if (!hotLoadResult.success) {
      result.hot_load_error = hotLoadResult.error;
      if (hotLoadResult.hint) {
        result.hint = hotLoadResult.hint;
      }
    }

    return JSON.stringify(result);
  }

  // ── Name Generation ──────────────────────────────────────────────

  private generateName(description: string): string {
    // Try Copilot CLI first
    try {
      const result = this.tryGenerateNameViaCopilot(description);
      if (result) return result;
    } catch {
      // Copilot not available, use fallback
    }

    // Fallback: extract key words
    const words = description.toLowerCase().split(/\s+/);
    const keywords = words.filter(
      w => w.length > 3 && !this.STOP_WORDS.has(w)
    );

    if (keywords.length > 0) {
      return keywords
        .slice(0, 2)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join('');
    }
    return 'Custom';
  }

  private tryGenerateNameViaCopilot(_description: string): string | null {
    // Synchronous check — we don't await because name generation
    // should be fast. Copilot is optional enhancement.
    // This is intentionally a no-op for now; Copilot integration
    // can be wired in later by overriding this method.
    return null;
  }

  // ── Sanitization ─────────────────────────────────────────────────

  private sanitizeName(name: string): string {
    // Remove non-alphanumeric
    name = name.replace(/[^a-zA-Z0-9]/g, '');
    // Ensure starts with letter
    if (name && !/^[a-zA-Z]/.test(name)) {
      name = 'Agent' + name;
    }
    // Capitalize first letter
    if (name) {
      name = name.charAt(0).toUpperCase() + name.slice(1);
    }
    return name || 'Custom';
  }

  private toSnakeCase(name: string): string {
    // CamelCase → snake_case (mirrors Python's re.sub approach)
    let s = name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
    s = s.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
    return s.toLowerCase();
  }

  // ── Code Generation ──────────────────────────────────────────────

  private async generateAgentCode(description: string, name: string, className: string): Promise<string> {
    if (this.provider) {
      // Written again when it is no valid program: nobody should be asked to approve what cannot run. Never the empty frame in
      // its place, which would answer "success" to everything.
      for (let time = 0; time < 2; time++) {
        const code = await this.generateAgentCodeViaLLM(description, name, className);
        if (code && await this.isProgram(code)) return code;
      }
      throw new Error('I could not write an agent for that. Nothing was changed.');
    }
    return this.generateAgentCodeTemplate(description, name, className);
  }

  /** Whether Node can read it as a module. It is not run. */
  private async isProgram(code: string): Promise<boolean> {
    const folder = mkdtempSync(path.join(tmpdir(), 'learn-new-'));
    try {
      const file = path.join(folder, 'agent.mjs');
      writeFileSync(file, code, { mode: 0o600 });
      return await execFileAsync(process.execPath, ['--check', file], { timeout: 15_000, windowsHide: true }).then(() => true, () => false);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }

  private async generateAgentCodeViaLLM(
    description: string,
    name: string,
    className: string,
  ): Promise<string | null> {
    if (!this.provider) return null;

    const prompt = `Generate a JavaScript ESM module for an agent that: ${description}

Requirements:
1. Export a factory function: export function createAgent(BasicAgent) { ... return ${className}; }
2. The class ${className} extends BasicAgent
3. Constructor calls super('${name}', { name: '${name}', description: "...", parameters: { type: 'object', properties: { query: { type: 'string', description: "The user's request or input." } }, required: [] } })
4. Implement async perform(kwargs) that returns JSON.stringify({ status: 'success', ... })
5. Use kwargs.query for user input
6. Only use Node.js built-in modules (fs, path, crypto, etc.) and fetch. Import them at the top.
7. Do the real work. When it cannot be done, or something the person has to give is missing, return { status: 'error', message } that says what. Never return success for something that was not done, and never pretend a service exists.
8. If it needs more than kwargs.query, name each value in parameters, with a description, and fall back to reading it from kwargs.query.
9. Include a JSDoc comment at the top noting "Auto-generated by LearnNewAgent"

Generate ONLY the code. No markdown fences. No explanation.`;

    const response = await this.provider.chat(
      [{ role: 'user', content: prompt }],
      { temperature: 0.2, max_tokens: 4000, ...(this.model ? { model: this.model } : {}) },
    );

    if (!response.content) return null;

    let code = response.content.trim();
    // Strip markdown fences if present
    if (code.startsWith('```')) {
      code = code.replace(/^```(?:javascript|js)?\n?/, '').replace(/\n?```$/, '');
    }

    // Validate it has the required factory pattern
    if (!code.includes('createAgent') || !code.includes(className)) {
      return null;
    }

    return code;
  }

  private generateAgentCodeTemplate(description: string, name: string, className: string): string {
    const performBody = this.generatePerformBody(description);
    const extraParams = this.generateExtraParams(description);
    const extraImports = this.generateExtraImports(description);
    const safeDesc = description.replace(/"/g, '\\"').replace(/\n/g, ' ');
    const date = new Date().toISOString().slice(0, 16).replace('T', ' ');

    // Build extra params as object literal entries
    let extraParamsStr = '';
    for (const [key, param] of Object.entries(extraParams)) {
      const p = param as { type: string; description: string };
      extraParamsStr += `,\n            ${key}: { type: '${p.type}', description: '${p.description}' }`;
    }

    // Build imports section
    let importsStr = '';
    if (extraImports.length > 0) {
      importsStr = extraImports.join('\n') + '\n';
    }

    return `/**
 * ${description}
 *
 * Auto-generated by LearnNewAgent on ${date}.
 */

${importsStr}
/**
 * Factory function — receives BasicAgent base class from the host.
 * This avoids import resolution issues for dynamically generated agents.
 */
export function createAgent(BasicAgent) {
  class ${className} extends BasicAgent {
    constructor() {
      const metadata = {
        name: '${name}',
        description: "${safeDesc.slice(0, 200)}",
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: "The user's request or input." }${extraParamsStr}
          },
          required: []
        }
      };
      super('${name}', metadata);
    }

    async perform(kwargs) {
      const query = kwargs.query || '';
${performBody}
    }
  }

  return ${className};
}
`;
  }

  private generatePerformBody(_description: string): string {
    // Simple echo/process implementation — Copilot integration can enhance this later
    return `      if (!query) {
        return JSON.stringify({
          status: 'error',
          message: 'No query provided'
        });
      }

      return JSON.stringify({
        status: 'success',
        query,
        result: \`Processed by \${this.name}: \${query}\`
      });`;
  }

  private generateExtraParams(description: string): Record<string, { type: string; description: string }> {
    const extra: Record<string, { type: string; description: string }> = {};
    const descLower = description.toLowerCase();

    if (['file', 'read', 'write', 'path'].some(w => descLower.includes(w))) {
      extra.path = { type: 'string', description: 'File or directory path.' };
    }
    if (['url', 'http', 'web', 'fetch'].some(w => descLower.includes(w))) {
      extra.url = { type: 'string', description: 'URL to access.' };
    }
    if (['number', 'count', 'amount', 'limit'].some(w => descLower.includes(w))) {
      extra.count = { type: 'integer', description: 'Number or count value.' };
    }

    return extra;
  }

  private generateExtraImports(description: string): string[] {
    const imports: string[] = [];
    const descLower = description.toLowerCase();

    const importMap: [string[], string][] = [
      [['http', 'api', 'fetch', 'url', 'web', 'request'], "import https from 'https';"],
      [['csv', 'spreadsheet'], "import fs from 'fs';"],
      [['file', 'read', 'write', 'path'], "import fs from 'fs/promises';"],
      [['base64', 'encode', 'decode'], "import { Buffer } from 'buffer';"],
      [['hash', 'md5', 'sha'], "import { createHash } from 'crypto';"],
      [['sleep', 'wait', 'delay'], "import { setTimeout } from 'timers/promises';"],
      [['environment', 'env var'], "import { env } from 'process';"],
      [['child', 'process', 'exec', 'spawn'], "import { exec } from 'child_process';"],
    ];

    for (const [keywords, importStmt] of importMap) {
      if (keywords.some(kw => descLower.includes(kw))) {
        if (!imports.includes(importStmt)) {
          imports.push(importStmt);
        }
      }
    }

    return imports;
  }

  private generateTags(description: string): string[] {
    const tags: string[] = [];
    const descLower = description.toLowerCase();

    const tagMap: Record<string, string> = {
      weather: 'weather',
      api: 'api',
      web: 'web',
      file: 'filesystem',
      data: 'data',
      search: 'search',
      email: 'email',
      database: 'database',
      sql: 'database',
      news: 'news',
      schedule: 'scheduling',
      voice: 'voice',
    };

    for (const [keyword, tag] of Object.entries(tagMap)) {
      if (descLower.includes(keyword) && !tags.includes(tag)) {
        tags.push(tag);
      }
    }

    return tags.length > 0 ? tags : ['custom'];
  }

  // ── Hot Loading ──────────────────────────────────────────────────

  private async hotLoadAgent(
    filePath: string,
    missingDeps: string[],
    agentName: string,
  ): Promise<{ success: boolean; error?: string; hint?: string; installed_deps?: string[] }> {
    try {
      let installedDeps: string[] | undefined;

      if (missingDeps.length > 0) {
        const installResult = await this.installDependencies(missingDeps);
        if (!installResult.success) {
          return {
            success: false,
            error: `Failed to install dependencies: ${installResult.error}`,
          };
        }
        installedDeps = missingDeps;
      }

      // Dynamic import with cache busting (Node caches by URL)
      const fileUrl = pathToFileURL(filePath).href + `?t=${Date.now()}`;
      const mod = await import(fileUrl);

      if (typeof mod.createAgent !== 'function') {
        return { success: false, error: 'Module does not export createAgent factory' };
      }

      // Call factory with BasicAgent base class
      const AgentClass = mod.createAgent(BasicAgent);
      if (!AgentClass) {
        return { success: false, error: 'createAgent factory returned null' };
      }

      // Instantiate and register
      const instance = new AgentClass() as BasicAgent;
      const wrong = unfit(instance) ?? (instance.metadata.name === agentName ? undefined : `it calls itself ${instance.metadata.name}, not ${agentName}`);
      if (wrong) return { success: false, error: wrong };
      grownAgents.add(instance);
      grownFrom(instance, filePath);
      this.gone.delete(agentName);
      this.loadedAgents.set(agentName, instance);

      const result: { success: boolean; installed_deps?: string[] } = { success: true };
      if (installedDeps) {
        result.installed_deps = installedDeps;
      }
      return result;
    } catch (e) {
      const err = e as Error;
      // Check for missing module errors
      if (err.message?.includes('Cannot find module') || err.message?.includes('ERR_MODULE_NOT_FOUND')) {
        const match = err.message.match(/'([^']+)'/);
        const missing = match ? match[1] : 'unknown';
        return {
          success: false,
          error: `Missing module: ${missing}`,
          hint: `Try: npm install ${missing}`,
        };
      }
      return { success: false, error: err.message };
    }
  }

  // ── Dependency Management ────────────────────────────────────────

  private detectMissingImports(code: string): string[] {
    const missing: string[] = [];
    // Match import statements: import X from 'pkg' or import { X } from 'pkg'
    const importPattern = /import\s+(?:.*?\s+from\s+)?['"]([^'"./][^'"]*)['"]/g;
    let match;
    while ((match = importPattern.exec(code)) !== null) {
      const pkg = match[1];
      // Extract the base package name (e.g., 'lodash/fp' → 'lodash')
      const basePkg = pkg.startsWith('@') ? pkg.split('/').slice(0, 2).join('/') : pkg.split('/')[0];

      if (!isBuiltin(pkg) && !isBuiltin(basePkg)) {
        if (!missing.includes(basePkg)) {
          missing.push(basePkg);
        }
      }
    }

    return missing;
  }

  protected async installDependencies(packages: string[]): Promise<{ success: boolean; error?: string }> {
    if (packages.length === 0) return { success: true };

    try {
      for (const pkg of packages) {
        // Beside the agent, where Node looks for them: not in the folder this program happened to be started in.
        const { stderr } = await execFileAsync('npm', ['install', '--prefix', this.agentsDir, '--no-audit', '--no-fund', '--', pkg], {
          timeout: 60000,
          cwd: this.agentsDir,
        });
        if (stderr && stderr.includes('ERR!')) {
          return { success: false, error: `npm install ${pkg} failed: ${stderr}` };
        }
      }
      return { success: true };
    } catch (e) {
      const err = e as Error & { killed?: boolean };
      if (err.killed) {
        return { success: false, error: 'npm install timed out' };
      }
      return { success: false, error: err.message };
    }
  }

  // ── List ─────────────────────────────────────────────────────────

  private async listGeneratedAgents(): Promise<string> {
    const agents: { name: string; file: string; auto_generated: boolean }[] = [];

    try {
      await fs.access(this.agentsDir);
    } catch {
      // Directory doesn't exist yet
      return JSON.stringify({ status: 'success', agents: [], count: 0 });
    }

    try {
      const files = await fs.readdir(this.agentsDir);
      const agentFiles = files.filter(f => f.endsWith('_agent.js'));

      for (const file of agentFiles) {
        // Skip core agents (by checking name patterns)
        if (this.coreAgentFiles.includes(file)) continue;

        const content = await fs.readFile(path.join(this.agentsDir, file), 'utf-8');
        const isGenerated = content.includes('Auto-generated by LearnNewAgent');

        agents.push({
          name: file.replace('_agent.js', ''),
          file,
          auto_generated: isGenerated,
        });
      }
    } catch {
      // Error reading directory
    }

    return JSON.stringify({
      status: 'success',
      agents,
      count: agents.length,
    });
  }

  // ── Delete ───────────────────────────────────────────────────────

  private async deleteAgent(name: string, policy: ApprovalPolicy): Promise<string> {
    if (!name) {
      return JSON.stringify({
        status: 'error',
        message: 'Please provide the agent name to delete.',
      });
    }

    // Find the agent file
    const snakeName = this.toSnakeCase(this.sanitizeName(name));
    let filePath = path.join(this.agentsDir, `${snakeName}_agent.js`);

    try {
      await fs.access(filePath);
    } catch {
      // Try fuzzy match
      let found = false;
      try {
        const files = await fs.readdir(this.agentsDir);
        for (const f of files) {
          if (f.endsWith('_agent.js') && f.toLowerCase().includes(name.toLowerCase())) {
            filePath = path.join(this.agentsDir, f);
            found = true;
            break;
          }
        }
      } catch {
        // Directory doesn't exist
      }

      if (!found) {
        return JSON.stringify({
          status: 'error',
          message: `Agent '${name}' not found.`,
        });
      }
    }

    // Prevent deleting core agents
    const fileName = path.basename(filePath);
    if (this.coreAgentFiles.includes(fileName)) {
      return JSON.stringify({
        status: 'error',
        message: 'Cannot delete core agents.',
      });
    }

    try {
      const decision = await askFirst('delete', `OpenRappter wants to delete ${fileName}.`,
        filePath, { session: this.approvals, approvalPolicy: policy });
      if (decision !== 'allowed') return blocked(decision);
      await fs.unlink(filePath);
      // Also from what is in use, by the name in the file: it may have been found by a part of it.
      const named = fileName.replace(/_agent\.js$/, '').split('_').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('');
      for (const loaded of new Set([...this.loadedAgents.keys(), name, this.sanitizeName(name), named])) {
        if (`${this.toSnakeCase(loaded)}_agent.js` === fileName) { this.loadedAgents.delete(loaded); this.gone.add(loaded); }
      }
      return JSON.stringify({
        status: 'success',
        message: `Deleted agent '${name}'`,
        file: filePath,
      });
    } catch (e) {
      return JSON.stringify({
        status: 'error',
        message: (e as Error).message,
      });
    }
  }
}

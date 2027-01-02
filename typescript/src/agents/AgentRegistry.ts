/**
 * AgentRegistry - Dynamic agent discovery and management.
 *
 * Discovers agents from the agents directory by scanning for *Agent.ts files.
 * Mirrors the Python AgentRegistry in cli.py.
 */

import fs from 'fs/promises';
import { existsSync } from 'node:fs';
import path from 'path';
import { homeDir } from '../lan/peers.js';
import { hotAgents, log } from '../lan/fold.js';
import { activeVersion } from '../lan/holdings.js';
import { pathToFileURL } from 'url';
import { BasicAgent, grew } from './BasicAgent.js';
import { layBody } from './body.js';
import { takeInPython } from './python.js';
import type { AgentInfo } from './types.js';

export async function loadUserAgent(filePath: string) {
  const mod = await import(pathToFileURL(filePath).href + `?t=${Date.now()}`);
  if (typeof mod.createAgent !== 'function') throw new Error('Missing createAgent factory');
  const AgentClass = mod.createAgent(BasicAgent);
  const agent = new AgentClass() as BasicAgent;
  grew(agent, filePath); // From the home folder, also after a restart: it did not come with OpenRappter.
  return agent;
}

export class AgentRegistry {
  private agentsDir: string;
  private agents: Map<string, BasicAgent> = new Map();
  private folded = new Map<string, BasicAgent>();
  private loaded = false;
  private builtin = false;

  constructor(agentsDir: string) {
    this.agentsDir = agentsDir;
  }

  async discoverAgents(): Promise<void> {
    if (this.loaded) {
      this.refreshFolded();
      if (this.builtin) await takeInPython(this.agents);
      return;
    }

    let builtinFound = false;
    try {
      const files = await fs.readdir(this.agentsDir);
      builtinFound = true;
      const agentFiles = files.filter(
        f => (f.endsWith('Agent.js') || f.endsWith('Agent.ts')) && !f.startsWith('Basic') && !f.startsWith('_')
      );

      for (const file of agentFiles) {
        try {
          const modulePath = path.join(this.agentsDir, file);
          const mod = await import(pathToFileURL(modulePath).href);
          for (const exportName of Object.keys(mod)) {
            const ExportedClass = mod[exportName];
            if (
              typeof ExportedClass === 'function' &&
              ExportedClass.prototype instanceof BasicAgent
            ) {
              const instance = new ExportedClass() as BasicAgent;
              this.agents.set(instance.name, instance);
            }
          }
        } catch {
          // Skip agents that fail to load
        }
      }
    } catch {
      // Directory doesn't exist yet
    }

    // Also discover factory-based agents from ~/.openrappter/agents/
    // Only if the built-in agents dir was valid (skip in test contexts)
    if (builtinFound) {
      await this.discoverUserAgents();
    }

    this.loaded = true;
    this.refreshFolded();
    this.builtin = builtinFound;
    if (builtinFound) {
      try { layBody(homeDir()); } catch (error) { console.warn(`The agents that keep this computer well could not be laid down: ${(error as Error).message}`); }
      await takeInPython(this.agents);
      try { (await import('../estate/twin.js')).layTwin(homeDir()); } catch (error) { console.warn(`Your twin could not be made: ${(error as Error).message}`); }
    }
  }

  private refreshFolded() {
    for (const [file, agent] of this.folded) {
      if (!existsSync(file)) hotAgents.delete(file);
      if (hotAgents.get(file) === agent) continue;
      if (this.agents.get(agent.name) === agent) this.agents.delete(agent.name);
      this.folded.delete(file);
    }
    for (const [file, agent] of hotAgents) {
      if (path.dirname(file) !== path.join(homeDir(), 'agents') || this.agents.has(agent.name)) continue;
      this.agents.set(agent.name, agent);
      this.folded.set(file, agent);
    }
  }

  /** Load user-generated agents (LearnNew factory pattern) from ~/.openrappter/agents/ */
  private async discoverUserAgents(): Promise<void> {
    const userAgentsDir = path.join(homeDir(), 'agents');
    try {
      if (!(await fs.lstat(userAgentsDir)).isDirectory()) return;
      const files = await fs.readdir(userAgentsDir, { withFileTypes: true });
      const installed = new Set(log(homeDir()).filter(j => !j.restored).flatMap(j => j.files.map(f => f.path)));
      const agentFiles = files.filter(f => (f.isFile() && f.name.endsWith('.js') && !f.name.includes('.from-')) ||
        (f.isDirectory() && /\.js@[a-f0-9]{12}$/.test(f.name)));

      for (const file of agentFiles) {
        try {
          const name = file.name.replace(/@[a-f0-9]{12}$/, '');
          const active = activeVersion(homeDir(), 'agent', name);
          if (file.isDirectory() && active !== path.join(file.name, name)) continue;
          if (!file.isDirectory() && active !== name) continue;
          const filePath = path.join(userAgentsDir, active);
          if (active !== file.name) {
            const instance = await loadUserAgent(filePath);
            if (!this.agents.has(instance.name)) this.agents.set(instance.name, instance);
            continue;
          }
          if (installed.has(`agents/${file.name}`)) {
            if (!hotAgents.has(filePath)) hotAgents.set(filePath, await loadUserAgent(filePath));
            continue;
          }
          if (!file.name.endsWith('_agent.js')) continue;
          const instance = await loadUserAgent(filePath);
          if (!this.agents.has(instance.name)) this.agents.set(instance.name, instance);
        } catch {
          // Skip agents that fail to load
        }
      }
    } catch {
      // Directory doesn't exist yet
    }
  }

  async getAgent(name: string): Promise<BasicAgent | undefined> {
    await this.discoverAgents();
    return this.agents.get(name);
  }

  async getAllAgents(): Promise<Map<string, BasicAgent>> {
    await this.discoverAgents();
    return this.agents;
  }

  async listAgents(): Promise<AgentInfo[]> {
    await this.discoverAgents();
    return Array.from(this.agents.entries()).map(([name, agent]) => ({
      name,
      description: agent.metadata?.description ?? 'No description',
      parameters: agent.metadata?.parameters ?? { type: 'object' as const, properties: {}, required: [] },
      module: name,
      file: '',
    }));
  }
}
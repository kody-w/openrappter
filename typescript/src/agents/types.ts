/**
 * Shared types for the agent system.
 * These types mirror the Python agent metadata format (OpenAI tools format).
 *
 * Single File Agent Pattern:
 *   One file = one agent. Metadata, docs, and code all in a single .ts file.
 *   Use the native constructor: super('Name', { name, description, parameters })
 */

export interface AgentParameter {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description: string;
  enum?: string[];
  items?: { type: string };
}

export interface AgentParameters {
  type: 'object';
  properties: Record<string, AgentParameter>;
  required: string[];
}

export interface AgentMetadata {
  /** Of an agent file: actions that answer with a question and a code first. The owner is asked on a card, and only their yes sends the code. */
  asks_first?: string[];
  /** Of an agent file: how long it may take, when two minutes are not enough. */
  takes_seconds?: number;
  /** Of an agent file: the folder in the home of OpenRappter that all it tells before an answer comes from, with a .json for each thing. */
  tells_from?: string;
  /** Of an agent file: what it tells before an answer is for the owner of this computer, and for nobody else who asks here. */
  for_owner?: boolean;
  /** Of an agent file: the agent that came with OpenRappter whose place it takes, for as long as the file is there. */
  replaces?: string;
  name: string;
  description: string;
  parameters: AgentParameters;
}

export interface AgentContext {
  timestamp: string;
  temporal: TemporalContext;
  query_signals: QuerySignals;
  memory_echoes: MemoryEcho[];
  behavioral: BehavioralHints;
  priors: Record<string, Prior>;
  orientation: Orientation;
  upstream_slush?: Record<string, unknown>;
  breadcrumbs?: Breadcrumb[];
}

export interface TemporalContext {
  time_of_day: string;
  day_of_week: string;
  is_weekend: boolean;
  quarter: string;
  fiscal: string;
  likely_activity: string;
  is_urgent_period: boolean;
}

export interface QuerySignals {
  specificity: 'low' | 'medium' | 'high';
  hints: string[];
  word_count: number;
  is_question: boolean;
  has_id_pattern: boolean;
}

export interface MemoryEcho {
  message: string;
  theme: string;
  relevance: number;
}

export interface BehavioralHints {
  prefers_brief: boolean;
  technical_level: 'standard' | 'intermediate' | 'advanced';
  frequent_entities: string[];
}

export interface Prior {
  preferred: string;
  confidence: number;
}

export interface Orientation {
  confidence: 'low' | 'medium' | 'high';
  approach: 'direct' | 'use_preference' | 'contextual' | 'clarify';
  hints: string[];
  response_style: 'concise' | 'standard';
}

export interface AgentResult {
  status: 'success' | 'error' | 'info';
  message?: string;
  result?: unknown;
  [key: string]: unknown;
}

export interface AgentInfo {
  name: string;
  description: string;
  parameters: AgentParameters;
  module: string;
  file: string;
}

export type SignalCategory = 'temporal' | 'query_signals' | 'memory_echoes' | 'behavioral' | 'priors';

export interface SloshFilter {
  include?: SignalCategory[];
  exclude?: SignalCategory[];
}

export interface SloshPreferences {
  prioritize?: SignalCategory[];
  suppress?: SignalCategory[];
}

export interface Breadcrumb {
  query: string;
  timestamp: string;
  confidence: 'low' | 'medium' | 'high';
}

export interface SloshFeedback {
  useful_signals: string[];
  useless_signals: string[];
}

export interface SloshPrivacy {
  disabled?: boolean;
  redact?: string[];
  obfuscate?: string[];
}

export interface SloshDebugEvent {
  stage: 'post-slosh' | 'post-filter' | 'post-privacy' | 'post-perform';
  timestamp: string;
  context: AgentContext;
  meta?: Record<string, unknown>;
}

export type SloshDebugHandler = (event: SloshDebugEvent) => void;

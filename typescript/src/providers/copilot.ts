/**
 * GitHub Copilot provider — direct API integration, no CLI dependency.
 *
 * Uses the Copilot token exchange to get an API token, then hits
 * the OpenAI-compatible chat completions endpoint directly.
 *
 * Token flow:
 *   GITHUB_TOKEN → Copilot API token (cached) → OpenAI-compatible API
 */

import type { LLMProvider, Message, ChatOptions, ProviderResponse, Tool, ToolCall, StreamDelta } from './types.js';
import { readBorrowedBrainstemToken } from './borrowed-token.js';
import {
  compactMessagesToBudget,
  DEFAULT_PROVIDER_REQUEST_BYTES,
  isRequestTooLargeError,
  jsonByteLength,
  MINIMUM_REQUEST_BYTES,
  nextSmallerRequestBudget,
  utf8ByteLength,
  withoutPictures,
} from './messages.js';
import {
  resolveCopilotApiToken,
  clearCachedCopilotToken,
  type ResolvedCopilotToken,
} from './copilot-token.js';
import { ModelClosedError } from './model-closed.js';
import { noteClosed, noteOpen } from './closed-note.js';
import { ASK_CLOUD_AGAIN_MS, ASK_ONCE_MORE_WITHIN_MS, brokeOff, cloudIsOut, LocalModel, NO_SIGN_IN, type LocalModelOptions } from './local-model.js';
import { localSettings } from './local-settings.js';
import { chatClaude, claudeModel, readyClaude, streamClaude } from './claude-code.js';

export { ModelClosedError } from './model-closed.js';

// ── Default models ───────────────────────────────────────────────────────────

/**
 * Known Copilot models (hardcoded fallback).
 * The `models.available` RPC method also queries /v1/models at runtime
 * to discover any additional models your subscription has access to.
 *
 * Availability varies by plan tier (Free / Pro / Business / Enterprise).
 * Premium models consume monthly "premium request" allowances.
 */
export const COPILOT_DEFAULT_MODELS = [
  // GPT-4.1 family
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  // GPT-4o family
  'gpt-4o',
  'gpt-4o-mini',
  // Reasoning models
  'o1',
  'o1-mini',
  'o3',
  'o3-mini',
  'o4-mini',
  // Claude (Copilot Pro / Business / Enterprise)
  'claude-3.5-sonnet',
  'claude-3.7-sonnet',
  'claude-3.7-sonnet-thought',
  'claude-sonnet-4',
  // Gemini (Copilot Pro / Business / Enterprise)
  'gemini-2.0-flash',
  'gemini-2.5-pro',
] as const;

export const COPILOT_DEFAULT_MODEL = 'gpt-4.1';

// ── OpenAI-compatible request/response types ─────────────────────────────────

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
}

interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface OpenAITool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

interface OpenAIChatResponse {
  id: string;
  choices: Array<{
    message: {
      role: 'assistant';
      content: string | null;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

// ── SSE Stream Parser ────────────────────────────────────────────────────────

export async function* parseSSEStream(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) continue;
        if (trimmed === 'data: [DONE]') return;
        if (trimmed.startsWith('data: ')) {
          yield JSON.parse(trimmed.slice(6));
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ── 429 Retry Config ─────────────────────────────────────────────────────────

const RATE_LIMIT_MAX_RETRIES = 3;
const RATE_LIMIT_BASE_DELAY_MS = 2_000;
const RATE_LIMIT_MAX_DELAY_MS = 60_000;
/** Nobody waits longer than this before a silent screen: a longer limit is told, with its end. */
const RATE_LIMIT_LONGEST_WAIT_MS = 20_000;

/** Parse Retry-After header (seconds or HTTP-date) into ms to wait. */
function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (!Number.isNaN(seconds) && seconds > 0) return seconds * 1000;
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(date - Date.now(), 0);
  return null;
}

// ── Provider ─────────────────────────────────────────────────────────────────

interface CopilotOptions {
  githubToken?: string;
  maxRequestBytes?: number;
  minimumRequestBytes?: number;
  fetchImpl?: typeof fetch;
  /** The model on the person's own machines; as `raptr local` set it when left out, `null` for none. */
  local?: LocalModelOptions | null;
}

const UNSEEN = 'could not be shown to this model';

function toOpenAIMessage(message: Message): OpenAIMessage {
  return {
    role: message.role,
    content: message.images?.length ? [{ type: 'text', text: message.content }, ...message.images.map(one => ({ type: 'image_url' as const, image_url: { url: `data:${one.type};base64,${one.data}` } }))] : message.content,
    tool_calls: message.tool_calls?.map(({ id, type, function: fn }) => ({ id, type, function: fn })),
    tool_call_id: message.tool_call_id,
  };
}

function serializeRequest(messages: Message[], options: ChatOptions, stream: boolean, budget: number): string {
  const base = {
    model: options.model ?? COPILOT_DEFAULT_MODEL,
    ...(stream ? { stream: true } : {}),
    ...(options.temperature != null ? { temperature: options.temperature } : {}),
    ...(options.max_tokens != null ? { max_tokens: options.max_tokens } : {}),
  };
  const tools = options.tools?.map((t: Tool): OpenAITool => ({
    type: 'function',
    function: {
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    },
  })) ?? [];
  const body = (candidate: Message[], count: number) => ({
    ...base,
    messages: candidate.map(toOpenAIMessage),
    ...(count ? { tools: tools.slice(0, count) } : {}),
  });
  const full = JSON.stringify(body(messages, tools.length));
  if (utf8ByteLength(full) <= budget) return full;

  // Prefer intact history over optional schemas, then restore as many tools as fit.
  const compacted = compactMessagesToBudget(messages, budget, candidate => jsonByteLength(body(candidate, 0)));
  if (compacted.compactedBytes > budget) {
    throw new Error(`Copilot request cannot be compacted safely below ${budget} bytes`);
  }
  let low = 0;
  let high = tools.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (jsonByteLength(body(compacted.messages, middle)) <= budget) low = middle;
    else high = middle - 1;
  }
  return JSON.stringify(body(compacted.messages, low));
}

export class CopilotProvider implements LLMProvider {
  readonly id = 'copilot';
  readonly name = 'GitHub Copilot';

  private githubToken: string | null = null;
  private resolvedToken: ResolvedCopilotToken | null = null;
  private borrowed = false;
  private readonly maxRequestBytes: number;
  private readonly minimumRequestBytes: number;
  private readonly fetchImpl?: typeof fetch;

  constructor(options?: CopilotOptions) {
    this.githubToken = options?.githubToken ?? null;
    this.maxRequestBytes = Math.max(MINIMUM_REQUEST_BYTES, options?.maxRequestBytes ?? DEFAULT_PROVIDER_REQUEST_BYTES);
    this.minimumRequestBytes = Math.min(this.maxRequestBytes, Math.max(16 * 1024, options?.minimumRequestBytes ?? MINIMUM_REQUEST_BYTES));
    this.fetchImpl = options?.fetchImpl;
    this.localOption = options?.local;
  }

  private readonly localOption?: LocalModelOptions | null;
  private madeFrom?: string;
  private made?: LocalModel;
  /** Looked up anew for every question: `raptr local` takes effect without a restart. */
  private get local(): LocalModel | undefined {
    const set = this.localOption === undefined ? localSettings() : this.localOption;
    const from = set ? JSON.stringify([set.url, set.model, set.only]) : undefined;
    if (from !== this.madeFrom) {
      this.madeFrom = from;
      this.made = set ? new LocalModel({ fetchImpl: this.fetchImpl, ...set }) : undefined;
      this.out = null;
    }
    return this.made;
  }
  private out: { why: string; until: number; refusal: unknown } | null = null;

  /**
   * Update the GitHub token at runtime (e.g. after device-code login).
   * Clears the cached Copilot API token so the next call re-exchanges.
   */
  setGithubToken(token: string): void {
    if (token !== this.githubToken) this.closed.clear(); // The limits were the other account's.
    this.githubToken = token;
    this.resolvedToken = null;
    this.borrowed = token === readBorrowedBrainstemToken();
  }

  /** A borrowed brainstem token is refreshed by the brainstem; pick up its newest one. */
  private refreshBorrowedToken(): void {
    if (!this.borrowed) return;
    const latest = readBorrowedBrainstemToken();
    if (latest && latest !== this.githubToken) this.githubToken = latest;
  }

  /** Resolve the GitHub token from constructor, env, or gh CLI */
  private getGithubToken(): string | null {
    if (this.githubToken) return this.githubToken;

    // Check environment variables (same order as openclaw)
    return (
      process.env.COPILOT_GITHUB_TOKEN ??
      process.env.GH_TOKEN ??
      process.env.GITHUB_TOKEN ??
      this.borrowFallback()
    );
  }

  private borrowFallback(): string | null {
    const token = readBorrowedBrainstemToken();
    this.borrowed = token !== null;
    return token;
  }

  /** Invalidate the cached Copilot API token so the next call re-exchanges */
  invalidateToken(): void {
    this.resolvedToken = null;
    clearCachedCopilotToken();
  }

  /** Get a valid Copilot API token, exchanging if needed */
  private async ensureToken(): Promise<ResolvedCopilotToken> {
    // Return cached token if still valid
    if (this.resolvedToken && this.resolvedToken.expiresAt - Date.now() > 5 * 60 * 1000) {
      return this.resolvedToken;
    }

    const githubToken = this.getGithubToken();
    if (!githubToken) {
      throw new Error(
        'No GitHub token found. Set GITHUB_TOKEN, run `gh auth login`, or run `raptr onboard`.',
      );
    }

    const resolved = await resolveCopilotApiToken({ githubToken });
    if (this.getGithubToken() === githubToken) this.resolvedToken = resolved; // Another account was picked, or this one removed, meanwhile: not kept.
    return resolved;
  }

  /** Until when each model takes no questions. The limits are the service's, per kind of model. */
  private readonly closed = new Map<string, number>();

  /**
   * Fetch with automatic retry on 429 (rate-limit / quota exceeded).
   * Respects the Retry-After header when present; falls back to
   * exponential backoff with jitter.
   */
  private async fetchWithRateRetry(
    url: string,
    init: RequestInit,
    model: string,
  ): Promise<Response> {
    // Asking again before the time it named only makes a limit last.
    const until = this.closed.get(model);
    if (until !== undefined && until > Date.now()) throw new ModelClosedError(until);
    this.closed.delete(model);
    for (let attempt = 0; attempt <= RATE_LIMIT_MAX_RETRIES; attempt++) {
      const res = await (this.fetchImpl ?? fetch)(url, init);

      if (res.ok) noteOpen(this.getGithubToken(), model, this.borrowed || undefined);
      if (res.status !== 429) return res;

      const named = parseRetryAfter(res.headers.get('Retry-After'));
      if (named !== null && named > RATE_LIMIT_LONGEST_WAIT_MS) {
        await res.body?.cancel().catch(() => undefined);
        const end = Date.now() + named;
        this.closed.set(model, end);
        noteClosed(this.getGithubToken(), model, end, this.borrowed || undefined);
        throw new ModelClosedError(end);
      }

      // Last attempt — don't wait, just surface the error
      if (attempt === RATE_LIMIT_MAX_RETRIES) return res;

      const retryMs =
        named ??
        Math.min(
          RATE_LIMIT_BASE_DELAY_MS * Math.pow(2, attempt) + Math.random() * 1_000,
          RATE_LIMIT_MAX_DELAY_MS,
        );

      await new Promise((r) => setTimeout(r, retryMs));
    }

    // unreachable, but satisfies tsc
    throw new Error('Rate-limit retry loop exited unexpectedly');
  }

  /** Pictures a model's service refused, so that no later question fails for them again. */
  private readonly refused = new WeakMap<object, Set<string>>();
  private refuse(one: Message, model: string) { if (one.images) this.refused.set(one.images, (this.refused.get(one.images) ?? new Set()).add(model)); }
  private allowed(messages: Message[], model: string): Message[] { return withoutPictures(messages, UNSEEN, one => !this.refused.get(one.images!)?.has(model)); }
  /** After a refusal: without the earlier pictures, for some take only a few, and then without any, for not every model can see. */
  private fewer(messages: Message[], model: string, sure = true): Message[] | undefined {
    const all = messages.filter(one => one.images?.length), newest = all.at(-1);
    if (!newest) return undefined;
    if (!sure) return withoutPictures(messages, UNSEEN, one => all.length > 1 && one === newest); // It may only be starting up: the next question shows them again.
    for (const one of all.length > 1 ? all.slice(0, -1) : all) this.refuse(one, model);
    return this.allowed(messages, model);
  }

  /**
   * The cloud first; while it takes no questions, the model on the person's own machines, when there is one.
   * `take` reads the answer here, so that one which breaks off counts for whoever gave it.
   */
  private async request<T>(messages: Message[], options: ChatOptions = {}, stream: boolean, take: (res: Response) => Promise<T>): Promise<T> {
    const local = this.local;
    const ask = async (why?: string, asked = this.allowed(messages, 'local')): Promise<T> => {
      let less: Message[] | undefined;
      const res = await local!.request((model, bytes) => serializeRequest(asked, { ...options, model }, stream, Math.min(this.maxRequestBytes, bytes)), stream, options.signal).catch(error => { if (!options.signal?.aborted && /^HTTP [45]\d\d\b/.test((error as Error).message)) less = this.fewer(asked, 'local', !/^HTTP 5/.test((error as Error).message)); if (!less) throw error; return undefined; });
      if (!res) return ask(why, less);
      const answer = await take(res);
      options.answered?.({ model: local!.name ?? 'the local model', why });
      return answer;
    };
    if (local?.only) {
      return ask().catch(error => { throw options.signal?.aborted ? error : new Error(`The local model did not answer: ${error instanceof Error ? error.message : error}`); });
    }
    let out = local ? this.out : null;
    if (!out || out.until <= Date.now()) {
      try {
        const began = Date.now(), ask = async () => take(await this.requestCloud(messages, options, stream));
        // Nobody saw anything of an answer that broke off, so it is asked for once more. Not after a long wait: that would double it.
        const answer = await ask().catch(error => { if (options.signal?.aborted || !brokeOff(error) || Date.now() - began > ASK_ONCE_MORE_WITHIN_MS) throw error; return ask(); });
        if (out && this.out === out) { this.out = null; console.log('The cloud model answers again.'); }
        options.answered?.(null);
        return answer;
      } catch (error) {
        const why = local && !options.signal?.aborted && cloudIsOut(error);
        if (!why) throw error;
        // Who never signed in has only the local one, and need not hear it with each question.
        if (!out && why !== NO_SIGN_IN) console.warn(`The cloud model does not answer (${why}): asking the local model.`);
        this.out = out = { why, until: Date.now() + ASK_CLOUD_AGAIN_MS, refusal: error };
      }
    }
    try {
      return await ask(out.why);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      console.warn(`The local model did not answer either: ${error instanceof Error ? error.message : error}`);
      if (this.out === out) this.out = null; // Nobody answers: the next question asks the cloud first again.
      throw out.refusal; // As it was: whoever keeps the question for later reads from it when to ask again.
    }
  }

  private async requestCloud(messages: Message[], options: ChatOptions, stream: boolean): Promise<Response> {
    let budget = this.maxRequestBytes;
    let retriedAuth = options._isRetry;
    messages = this.allowed(messages, options.model ?? '');
    for (;;) {
      const { token, baseUrl } = await this.ensureToken();
      const body = serializeRequest(messages, options, stream, budget);
      const res = await this.fetchWithRateRetry(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'Accept': stream ? 'text/event-stream' : 'application/json',
          'Editor-Version': 'vscode/1.95.0',
          'User-Agent': 'GitHubCopilotChat/0.22.2024',
          'Copilot-Integration-Id': 'vscode-chat',
          // Only with a picture: these questions are counted apart. In a text its quotes would be escaped.
          ...(body.includes('{"type":"image_url"') ? { 'Copilot-Vision-Request': 'true' } : {}),
        },
        body,
      }, options.model ?? '');
      if (res.ok) return res;
      const errBody = await res.text().catch(() => '');
      if (isRequestTooLargeError(res.status, errBody)) {
        // The rejected payload may already be much smaller than our configured limit.
        const bytes = utf8ByteLength(body);
        budget = nextSmallerRequestBudget(bytes, this.minimumRequestBytes);
        if (budget >= bytes) throw new Error(`Copilot request too large at ${bytes} bytes`);
        continue;
      }
      const less = res.status === 400 && this.fewer(messages, options.model ?? '');
      if (less) { messages = less; continue; }
      if ((res.status === 401 || res.status === 403) && !retriedAuth) {
        retriedAuth = true;
        this.invalidateToken();
        this.refreshBorrowedToken();
        continue;
      }
      throw new Error(`Copilot API error: HTTP ${res.status}${errBody ? ` — ${errBody}` : ''}`);
    }
  }

  async chat(messages: Message[], options?: ChatOptions): Promise<ProviderResponse> {
    if (claudeModel(options?.model) && !this.local?.only) return chatClaude(messages, options);
    const data = await this.request(messages, options, false, async res => (await res.json()) as OpenAIChatResponse);
    const choice = data.choices?.[0];

    if (!choice) {
      throw new Error('Copilot API returned no choices');
    }

    // For a Claude model the service sends the words and each tool call as choices of their own, all parts of one answer.
    const parts = (data.choices ?? []).map(({ message }) => message);
    const calls = parts.flatMap(message => message.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      type: 'function' as const,
      function: { name: tc.function.name, arguments: tc.function.arguments },
    }));
    const toolCalls: ToolCall[] | null = calls.length ? calls : null;

    return {
      content: parts.find(message => message.content)?.content ?? choice.message.content ?? null,
      tool_calls: toolCalls,
      usage: data.usage
        ? { input_tokens: data.usage.prompt_tokens, output_tokens: data.usage.completion_tokens }
        : undefined,
    };
  }

  /** Before the question is there. Only Claude Code has something to start. */
  async getReady(model: string | undefined, told: () => Promise<[Message[], ChatOptions]>): Promise<void> { if (claudeModel(model) && !this.local?.only) await readyClaude(told); }

  async *chatStream(messages: Message[], options?: ChatOptions): AsyncGenerator<StreamDelta> {
    if (claudeModel(options?.model) && !this.local?.only) { yield* streamClaude(messages, options); return; }
    const res = await this.request(messages, options, true, async res => res);

    if (!res.body) {
      throw new Error('Copilot API returned no response body');
    }

    let lastFinishReason: string | undefined;

    for await (const event of parseSSEStream(res.body)) {
      const choices = event.choices as Array<{
        delta?: { content?: string; tool_calls?: Array<{ index: number; id?: string; type?: string; function?: { name?: string; arguments?: string } }> };
        finish_reason?: string;
      }> | undefined;

      const choice = choices?.[0];
      if (!choice) continue;

      if (choice.finish_reason) {
        lastFinishReason = choice.finish_reason;
      }

      const delta = choice.delta;
      if (!delta) continue;

      // Skip role-only deltas (first chunk is often just { role: 'assistant' })
      if (!delta.content && !delta.tool_calls) continue;

      yield {
        content: delta.content ?? undefined,
        tool_calls: delta.tool_calls?.map(tc => ({
          index: tc.index,
          id: tc.id,
          type: tc.type as 'function' | undefined,
          function: tc.function ? { name: tc.function.name, arguments: tc.function.arguments } : undefined,
        })),
        done: false,
      };
    }

    yield { done: true, finish_reason: lastFinishReason };
  }

  async isAvailable(): Promise<boolean> {
    const local = this.local;
    if (local && await local.models().then(list => list.length > 0, () => false)) return true;
    if (local?.only) return false;
    const token = this.getGithubToken();
    if (!token) return false;

    try {
      await this.ensureToken();
      return true;
    } catch {
      return false;
    }
  }
}

export function createCopilotProvider(options?: CopilotOptions): LLMProvider {
  return new CopilotProvider(options);
}

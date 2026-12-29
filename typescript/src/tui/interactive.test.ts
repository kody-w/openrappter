import { describe, it, expect, vi } from 'vitest';
import type { BasicAgent } from '../agents/BasicAgent.js';
import { ModelClosedError } from '../providers/model-closed.js';
import { handleCommand, whenNoAnswer } from './interactive.js';

// Minimal mock of Assistant with clearConversation
function makeMockAssistant() {
  return {
    clearConversation: vi.fn(),
    getResponseStreaming: vi.fn(),
  } as any;
}

describe('handleCommand', () => {
  it('/help returns help text', () => {
    const assistant = makeMockAssistant();
    const result = handleCommand('/help', assistant, 'test-key');
    expect(result).toContain('/help');
    expect(result).toContain('/new');
    expect(result).toContain('/quit');
  });

  it('/quit returns "quit"', () => {
    const assistant = makeMockAssistant();
    const result = handleCommand('/quit', assistant, 'test-key');
    expect(result).toBe('quit');
  });

  it('/exit returns "quit"', () => {
    const assistant = makeMockAssistant();
    const result = handleCommand('/exit', assistant, 'test-key');
    expect(result).toBe('quit');
  });

  it('/new calls clearConversation and returns message', () => {
    const assistant = makeMockAssistant();
    const result = handleCommand('/new', assistant, 'conv-123');
    expect(assistant.clearConversation).toHaveBeenCalledWith('conv-123');
    expect(result).toContain('New conversation');
  });

  it('/unknown returns unknown command message', () => {
    const assistant = makeMockAssistant();
    const result = handleCommand('/foobar', assistant, 'test-key');
    expect(result).toContain('Unknown command');
    expect(result).toContain('/foobar');
  });

  it('/reset clears conversation same as /new', () => {
    const assistant = makeMockAssistant();
    const result = handleCommand('/reset', assistant, 'conv-456');
    expect(assistant.clearConversation).toHaveBeenCalledWith('conv-456');
    expect(result).toContain('New conversation');
  });
});

describe('while no AI answers', () => {
  const closed = new ModelClosedError(Date.now() + 3_600_000);
  const agents = () => {
    const agent = (name: string, said: string) => [name, { name, metadata: { name, description: name, parameters: { type: 'object', properties: {}, required: [] } }, execute: vi.fn().mockResolvedValue(said) } as unknown as BasicAgent] as const;
    return new Map([agent('ThisComputer', JSON.stringify({ status: 'success', now: 'Tuesday, December 29, 2026 at 5:00 AM', time_zone: 'Europe/Paris' })), agent('Weather', '{"status":"success","sky":"clear"}')]);
  };

  it('still does what needs none', async () => {
    expect(await whenNoAnswer('what time is it?', closed, agents())).toBe('It is Tuesday, December 29, 2026 at 5:00 AM (Europe/Paris).');
    expect((await whenNoAnswer('weather in Oslo', closed, agents())).trim()).toBe('sky: clear');
    const reminder = { name: 'Reminder', metadata: { name: 'Reminder', description: '', parameters: { type: 'object', properties: {}, required: [] } }, execute: vi.fn().mockResolvedValue('{"status":"success","message":"I will remind you"}') } as unknown as BasicAgent;
    expect(await whenNoAnswer('remind me at 9 to call', closed, agents().set('Reminder', reminder))).toBe('I will remind you');
  });

  it('greets with sentences to type here, not with commands', async () => {
    const said = await whenNoAnswer('hello', closed, agents());
    expect(said).toMatch(/takes no more questions/);
    expect(said).toContain('\n  weather in Paris, France\n');
    expect(said).not.toContain('openrappter "');
  });

  it('says why, and what to ask, for all else', async () => {
    expect(await whenNoAnswer('write me a poem', closed, agents())).toMatch(/takes no more questions[^]*what can you do\?/);
  });

  it('does nothing of this when something else went wrong', async () => {
    const all = agents();
    expect(await whenNoAnswer('weather in Oslo', new Error('bad picture'), all)).toContain('Error: bad picture');
    expect(all.get('Weather')!.execute).not.toHaveBeenCalled();
  });
});

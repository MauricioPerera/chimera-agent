// ============================================
// Chimera Agent — Core Tests
// ============================================

import { describe, it, expect, vi } from 'vitest';
import { ToolRegistry } from '../src/tools/registry.js';
import { AgentLoop } from '../src/core/agent.js';
import type { LLMProvider, LLMResponse, Message, ToolDefinition, ChimeraConfig } from '../src/core/types.js';

// --- Mock LLM Provider ---

function createMockLLM(responses: LLMResponse[]): LLMProvider {
  let callIndex = 0;
  return {
    name: 'mock',
    model: 'mock-model',
    async chat(): Promise<LLMResponse> {
      const response = responses[callIndex] || responses[responses.length - 1];
      callIndex++;
      return response;
    },
  };
}

const mockConfig: ChimeraConfig = {
  llm: { provider: 'workers-ai', model: 'mock' },
  agent: { maxIterations: 10, systemPrompt: 'You are a test agent', dataDir: './data', logLevel: 'error' },
  gateway: {},
};

// --- Tests ---

describe('ToolRegistry', () => {
  it('registers and retrieves tools', () => {
    const registry = new ToolRegistry();
    const tool: ToolDefinition = {
      name: 'test_tool',
      description: 'A test tool',
      parameters: { type: 'object', properties: { msg: { type: 'string' } } },
      handler: async () => 'hello',
    };

    registry.register(tool);
    expect(registry.size).toBe(1);
    expect(registry.get('test_tool')).toBeDefined();
    expect(registry.list()).toContain('test_tool');
  });

  it('prevents duplicate registration', () => {
    const registry = new ToolRegistry();
    const tool: ToolDefinition = {
      name: 'dup',
      description: 'dup',
      parameters: { type: 'object', properties: {} },
      handler: async () => '',
    };

    registry.register(tool);
    expect(() => registry.register(tool)).toThrow('already registered');
  });

  it('executes tool calls', async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: 'greet',
      description: 'Greet',
      parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      handler: async (args) => `Hello, ${args.name}!`,
    });

    const result = await registry.execute({
      id: 'call_1',
      type: 'function',
      function: { name: 'greet', arguments: JSON.stringify({ name: 'World' }) },
    });

    expect(result).toBe('Hello, World!');
  });

  it('returns error for unknown tool', async () => {
    const registry = new ToolRegistry();
    const result = await registry.execute({
      id: 'call_1',
      type: 'function',
      function: { name: 'nonexistent', arguments: '{}' },
    });

    expect(result).toContain('Unknown tool');
  });

  it('separates safe and unsafe execution', async () => {
    const registry = new ToolRegistry();
    const executionOrder: string[] = [];

    registry.register({
      name: 'safe1',
      description: 'Safe 1',
      safe: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => { executionOrder.push('safe1'); return 'ok'; },
    });

    registry.register({
      name: 'unsafe1',
      description: 'Unsafe 1',
      safe: false,
      parameters: { type: 'object', properties: {} },
      handler: async () => { executionOrder.push('unsafe1'); return 'ok'; },
    });

    await registry.executeAll([
      { id: '1', type: 'function', function: { name: 'safe1', arguments: '{}' } },
      { id: '2', type: 'function', function: { name: 'unsafe1', arguments: '{}' } },
    ]);

    expect(executionOrder).toContain('safe1');
    expect(executionOrder).toContain('unsafe1');
  });
});

describe('AgentLoop', () => {
  it('returns direct response when no tool calls', async () => {
    const llm = createMockLLM([
      { content: 'Hello from the agent!', toolCalls: null, finishReason: 'stop' },
    ]);

    const tools = new ToolRegistry();
    const agent = new AgentLoop(llm, tools, mockConfig);

    const result = await agent.run('Hi', {
      sessionId: 'test',
      platform: 'cli',
      systemPrompt: 'test',
      history: [],
    });

    expect(result.response).toBe('Hello from the agent!');
    expect(result.iterations).toBe(0);
  });

  it('executes tool calls and returns final response', async () => {
    const llm = createMockLLM([
      // First call: tool call
      {
        content: null,
        toolCalls: [{
          id: 'call_1',
          type: 'function',
          function: { name: 'echo', arguments: JSON.stringify({ text: 'test' }) },
        }],
        finishReason: 'tool_calls',
      },
      // Second call: final response
      {
        content: 'The echo said: test',
        toolCalls: null,
        finishReason: 'stop',
      },
    ]);

    const tools = new ToolRegistry();
    tools.register({
      name: 'echo',
      description: 'Echo text',
      parameters: { type: 'object', properties: { text: { type: 'string' } } },
      handler: async (args) => `Echo: ${args.text}`,
    });

    const agent = new AgentLoop(llm, tools, mockConfig);

    const result = await agent.run('echo test', {
      sessionId: 'test',
      platform: 'cli',
      systemPrompt: 'test',
      history: [],
    });

    expect(result.response).toBe('The echo said: test');
    expect(result.iterations).toBe(1);
  });

  it('respects iteration budget', async () => {
    // LLM always returns tool calls — should hit budget
    const llm = createMockLLM([{
      content: null,
      toolCalls: [{
        id: 'call_loop',
        type: 'function',
        function: { name: 'noop', arguments: '{}' },
      }],
      finishReason: 'tool_calls',
    }]);

    const tools = new ToolRegistry();
    tools.register({
      name: 'noop',
      description: 'No-op',
      parameters: { type: 'object', properties: {} },
      handler: async () => 'ok',
    });

    const limitedConfig = { ...mockConfig, agent: { ...mockConfig.agent, maxIterations: 3 } };
    const agent = new AgentLoop(llm, tools, limitedConfig);

    const result = await agent.run('loop forever', {
      sessionId: 'test',
      platform: 'cli',
      systemPrompt: 'test',
      history: [],
    });

    expect(result.response).toContain('iteration limit');
    expect(result.iterations).toBe(3);
  });
});

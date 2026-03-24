// ============================================
// Chimera Agent — Message Format Utilities
// Normalizes between OpenAI-compatible formats
// ============================================

import type { Message, ToolCall, ToolDefinition } from '../core/types.js';

/**
 * Convert ToolDefinition[] to OpenAI-compatible tool format for API calls
 */
export function toOpenAITools(tools: ToolDefinition[]): OpenAITool[] {
  return tools
    .filter(t => t.enabled !== false)
    .map(tool => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: {
          type: 'object',
          properties: tool.parameters.properties,
          required: tool.parameters.required || [],
        },
      },
    }));
}

/**
 * Extract tool calls from a Workers AI / OpenAI response
 */
export function extractToolCalls(response: Record<string, unknown>): ToolCall[] | null {
  // OpenAI format
  const choices = response.choices as Array<{ message: { tool_calls?: RawToolCall[] } }> | undefined;
  if (choices?.[0]?.message?.tool_calls?.length) {
    return choices[0].message.tool_calls.map(tc => ({
      id: tc.id || generateToolCallId(),
      type: 'function' as const,
      function: {
        name: tc.function.name,
        arguments: typeof tc.function.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function.arguments),
      },
    }));
  }

  // Workers AI direct format (no choices wrapper)
  // Workers AI returns: { name: "tool", arguments: {...} } (flat, no `function` wrapper)
  const directToolCalls = (response as { tool_calls?: RawToolCall[] }).tool_calls;
  if (directToolCalls?.length) {
    return directToolCalls.map(tc => {
      // Workers AI flat format: { name, arguments }
      const name = tc.function?.name || (tc as unknown as { name: string }).name;
      const args = tc.function?.arguments || (tc as unknown as { arguments: unknown }).arguments;

      return {
        id: tc.id || generateToolCallId(),
        type: 'function' as const,
        function: {
          name,
          arguments: typeof args === 'string' ? args : JSON.stringify(args),
        },
      };
    });
  }

  return null;
}

/**
 * Extract text content from response
 */
export function extractContent(response: Record<string, unknown>): string | null {
  // OpenAI format
  const choices = response.choices as Array<{ message: { content?: string } }> | undefined;
  if (choices?.[0]?.message?.content) {
    return choices[0].message.content;
  }

  // Workers AI direct format
  if (typeof (response as { response?: string }).response === 'string') {
    return (response as { response: string }).response;
  }

  // Result wrapper
  const result = (response as { result?: Record<string, unknown> }).result;
  if (result) {
    return extractContent(result);
  }

  return null;
}

/**
 * Extract usage stats
 */
export function extractUsage(response: Record<string, unknown>): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} | undefined {
  const usage = (response as { usage?: Record<string, number> }).usage;
  if (!usage) return undefined;

  return {
    promptTokens: usage.prompt_tokens || 0,
    completionTokens: usage.completion_tokens || 0,
    totalTokens: usage.total_tokens || 0,
  };
}

/**
 * Build assistant message with tool calls for conversation history
 */
export function buildAssistantToolCallMessage(toolCalls: ToolCall[]): Message {
  return {
    role: 'assistant',
    content: null,
    tool_calls: toolCalls,
  };
}

/**
 * Build tool result message for conversation history
 */
export function buildToolResultMessage(toolCallId: string, result: string): Message {
  return {
    role: 'tool',
    content: result,
    tool_call_id: toolCallId,
  };
}

function generateToolCallId(): string {
  return `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// --- Internal types ---

interface OpenAITool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required: string[];
    };
  };
}

interface RawToolCall {
  id?: string;
  function: {
    name: string;
    arguments: string | Record<string, unknown>;
  };
}

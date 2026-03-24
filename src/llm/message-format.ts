// ============================================
// Chimera Agent — Message Format Utilities
// Normalizes between OpenAI-compatible formats
// Handles: OpenAI, Workers AI flat, and
// text-embedded <tool_call> tags (Granite/Hermes)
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
 * Regex to detect <tool_call>...</tool_call> in text responses
 * Some models (Granite, Hermes) emit tool calls as text tags
 */
const TOOL_CALL_TAG_RE = /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/g;
const TOOL_CALL_LOOSE_RE = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;

/**
 * Extract tool calls from text content (embedded <tool_call> tags)
 */
function extractToolCallsFromText(text: string): ToolCall[] | null {
  const calls: ToolCall[] = [];

  // Try strict JSON match first
  let match: RegExpExecArray | null;
  const re = new RegExp(TOOL_CALL_TAG_RE.source, 'g');

  while ((match = re.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed.name) {
        calls.push({
          id: generateToolCallId(),
          type: 'function',
          function: {
            name: parsed.name,
            arguments: typeof parsed.arguments === 'string'
              ? parsed.arguments
              : JSON.stringify(parsed.arguments || {}),
          },
        });
      }
    } catch {
      // Try loose parsing — some models output malformed JSON
      try {
        // Attempt to fix common issues: trailing commas, unquoted keys
        const cleaned = match[1]
          .replace(/,\s*}/g, '}')
          .replace(/,\s*]/g, ']');
        const parsed = JSON.parse(cleaned);
        if (parsed.name) {
          calls.push({
            id: generateToolCallId(),
            type: 'function',
            function: {
              name: parsed.name,
              arguments: typeof parsed.arguments === 'string'
                ? parsed.arguments
                : JSON.stringify(parsed.arguments || {}),
            },
          });
        }
      } catch {
        // Skip unparseable tool calls
      }
    }
  }

  return calls.length > 0 ? calls : null;
}

/**
 * Strip <tool_call>...</tool_call> tags from text content
 */
function stripToolCallTags(text: string): string {
  return text
    .replace(new RegExp(TOOL_CALL_LOOSE_RE.source, 'g'), '')
    .trim();
}

/**
 * Extract tool calls from a Workers AI / OpenAI response
 * Priority: structured tool_calls > text-embedded <tool_call> tags
 */
export function extractToolCalls(response: Record<string, unknown>): ToolCall[] | null {
  // 1. OpenAI format: choices[0].message.tool_calls
  const choices = response.choices as Array<{
    message: { tool_calls?: RawToolCall[]; content?: string }
  }> | undefined;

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

  // 2. Workers AI direct format: response.tool_calls (flat: { name, arguments })
  const directToolCalls = (response as { tool_calls?: Array<Record<string, unknown>> }).tool_calls;
  if (directToolCalls?.length) {
    return directToolCalls.map(tc => {
      // Handle both { function: { name, arguments } } and flat { name, arguments }
      const fn = tc.function as { name: string; arguments: unknown } | undefined;
      const name = fn?.name || (tc.name as string);
      const args = fn?.arguments || tc.arguments;

      return {
        id: (tc.id as string) || generateToolCallId(),
        type: 'function' as const,
        function: {
          name,
          arguments: typeof args === 'string' ? args : JSON.stringify(args || {}),
        },
      };
    });
  }

  // 3. Text-embedded tool calls: <tool_call>{"name":..., "arguments":...}</tool_call>
  //    Common with Granite, Hermes, and some other models
  const textContent = extractRawTextContent(response);
  if (textContent && textContent.includes('<tool_call>')) {
    return extractToolCallsFromText(textContent);
  }

  return null;
}

/**
 * Get raw text content without processing (for tool_call tag detection)
 */
function extractRawTextContent(response: Record<string, unknown>): string | null {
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
    return extractRawTextContent(result);
  }

  return null;
}

/**
 * Extract text content from response
 * Strips <tool_call> tags if present (those are handled by extractToolCalls)
 */
export function extractContent(response: Record<string, unknown>): string | null {
  const raw = extractRawTextContent(response);

  if (!raw) return null;

  // If text contains <tool_call> tags, strip them and return remaining text
  if (raw.includes('<tool_call>')) {
    const stripped = stripToolCallTags(raw);
    return stripped || null; // Return null if only tool_call tags (no real text)
  }

  return raw;
}

/**
 * Extract usage stats
 */
export function extractUsage(response: Record<string, unknown>): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} | undefined {
  // Direct usage
  let usage = (response as { usage?: Record<string, number> }).usage;

  // Workers AI wraps in result
  if (!usage) {
    const result = (response as { result?: Record<string, unknown> }).result;
    if (result) {
      usage = (result as { usage?: Record<string, number> }).usage;
    }
  }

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

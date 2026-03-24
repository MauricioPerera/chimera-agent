// ============================================
// Chimera Agent — OpenRouter Provider
// Supports 200+ models including Hermes-4
// ============================================

import type { LLMProvider, LLMResponse, LLMOptions, Message, ToolDefinition } from '../core/types.js';
import { toOpenAITools, extractToolCalls, extractContent, extractUsage } from './message-format.js';

export class OpenRouterProvider implements LLMProvider {
  readonly name = 'openrouter';
  private _model: string;
  private readonly apiKey: string;
  private readonly baseUrl = 'https://openrouter.ai/api/v1';

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this._model = model || 'nousresearch/hermes-4-405b';
  }

  get model(): string {
    return this._model;
  }

  setModel(model: string): void {
    this._model = model;
  }

  async chat(
    messages: Message[],
    tools?: ToolDefinition[],
    options?: LLMOptions
  ): Promise<LLMResponse> {
    const body: Record<string, unknown> = {
      model: this._model,
      messages: messages.map(m => ({
        role: m.role,
        content: m.content || '',
        ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}),
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      })),
      max_tokens: options?.maxTokens || 4096,
      temperature: options?.temperature ?? 0.7,
    };

    if (tools?.length) {
      body.tools = toOpenAITools(tools);
    }

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/chimera-agent',
        'X-Title': 'Chimera Agent',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenRouter API error (${response.status}): ${errorText}`);
    }

    const data = await response.json() as Record<string, unknown>;

    const toolCalls = extractToolCalls(data);
    const content = extractContent(data);
    const usage = extractUsage(data);

    return {
      content,
      toolCalls,
      finishReason: toolCalls ? 'tool_calls' : 'stop',
      usage,
      model: this._model,
      raw: data,
    };
  }

  async listModels(): Promise<string[]> {
    const response = await fetch(`${this.baseUrl}/models`, {
      headers: { 'Authorization': `Bearer ${this.apiKey}` },
    });

    if (!response.ok) return [];

    const data = await response.json() as { data?: Array<{ id: string }> };
    return (data.data || []).map(m => m.id);
  }
}

// ============================================
// Chimera Agent — Cloudflare Workers AI Provider
// ============================================

import type { LLMProvider, LLMResponse, LLMOptions, Message, ToolDefinition } from '../core/types.js';
import { toOpenAITools, extractToolCalls, extractContent, extractUsage } from './message-format.js';

export class WorkersAIProvider implements LLMProvider {
  readonly name = 'workers-ai';
  private _model: string;
  private readonly accountId: string;
  private readonly apiToken: string;

  constructor(accountId: string, apiToken: string, model?: string) {
    this.accountId = accountId;
    this.apiToken = apiToken;
    this._model = model || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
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
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/run/${this._model}`;

    const body: Record<string, unknown> = {
      messages: this.formatMessages(messages),
      max_tokens: options?.maxTokens || 4096,
      temperature: options?.temperature ?? 0.7,
    };

    // Add tools if provided and model supports them
    if (tools?.length) {
      body.tools = toOpenAITools(tools);
    }

    if (options?.topP !== undefined) {
      body.top_p = options.topP;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Workers AI API error (${response.status}): ${errorText}`);
    }

    const data = await response.json() as Record<string, unknown>;

    // Workers AI wraps response in { result: ... }
    const result = (data.result || data) as Record<string, unknown>;

    const toolCalls = extractToolCalls(result);
    const content = extractContent(result);
    const usage = extractUsage(result);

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
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/models/search`;

    const response = await fetch(url, {
      headers: { 'Authorization': `Bearer ${this.apiToken}` },
    });

    if (!response.ok) return [];

    const data = await response.json() as { result?: Array<{ name: string }> };
    return (data.result || [])
      .filter(m => m.name.includes('instruct') || m.name.includes('chat'))
      .map(m => m.name);
  }

  /**
   * Format messages for Workers AI (strips unsupported fields)
   */
  private formatMessages(messages: Message[]): Record<string, unknown>[] {
    return messages.map(msg => {
      const formatted: Record<string, unknown> = {
        role: msg.role,
        content: msg.content || '',
      };

      if (msg.tool_calls?.length) {
        formatted.tool_calls = msg.tool_calls;
      }

      if (msg.tool_call_id) {
        formatted.tool_call_id = msg.tool_call_id;
      }

      if (msg.name) {
        formatted.name = msg.name;
      }

      return formatted;
    });
  }
}

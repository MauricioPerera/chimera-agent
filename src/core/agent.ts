// ============================================
// Chimera Agent — Core Agent Loop
// Inspired by Hermes Agent's run_agent.py AIAgent
// ============================================

import type {
  LLMProvider,
  Message,
  AgentContext,
  AgentEvent,
  AgentEventHandler,
  ChimeraConfig,
  ToolCall,
} from './types.js';
import { ToolRegistry } from '../tools/registry.js';
import { buildAssistantToolCallMessage, buildToolResultMessage } from '../llm/message-format.js';

export interface AgentLoopOptions {
  maxIterations?: number;
  onEvent?: AgentEventHandler;
}

export class AgentLoop {
  private readonly llm: LLMProvider;
  private readonly tools: ToolRegistry;
  private readonly config: ChimeraConfig;
  private readonly onEvent: AgentEventHandler;

  constructor(
    llm: LLMProvider,
    tools: ToolRegistry,
    config: ChimeraConfig,
    onEvent?: AgentEventHandler
  ) {
    this.llm = llm;
    this.tools = tools;
    this.config = config;
    this.onEvent = onEvent || (() => {});
  }

  /**
   * Main agent loop — processes a user message through the tool-calling cycle
   *
   * Flow (inspired by Hermes Agent):
   * 1. Build context (system prompt + history + user message)
   * 2. Call LLM
   * 3. If tool_calls → execute → add results → goto 2
   * 4. If no tool_calls → return response
   * 5. Enforce iteration budget
   */
  async run(
    userMessage: string,
    context: AgentContext,
    options?: AgentLoopOptions
  ): Promise<{ response: string; messages: Message[]; iterations: number }> {
    const maxIterations = options?.maxIterations || this.config.agent.maxIterations;

    // Build conversation messages
    const messages: Message[] = [
      { role: 'system', content: context.systemPrompt },
      ...context.history,
      { role: 'user', content: userMessage },
    ];

    let iterations = 0;
    const enabledTools = this.tools.getEnabled();
    let lastToolCallSignature = '';
    let repeatCount = 0;
    const MAX_REPEATS = 2; // If same tool call repeats 2x, force a text response

    while (iterations < maxIterations) {
      this.onEvent({ type: 'iteration', current: iterations + 1, max: maxIterations });

      // If we've been looping on the same tool call, stop sending tools
      // to force the LLM to produce a text response
      const shouldSendTools = repeatCount < MAX_REPEATS;

      // Call LLM
      const response = await this.llm.chat(
        messages,
        shouldSendTools ? enabledTools : undefined
      );

      // No tool calls — we have the final response
      if (!response.toolCalls?.length) {
        const content = response.content || '(no response)';
        this.onEvent({ type: 'response', content });

        return {
          response: content,
          messages,
          iterations,
        };
      }

      // Anti-loop detection: check if the LLM is repeating the same tool
      // Compare by tool name only — args may vary slightly between loops
      const currentSignature = response.toolCalls
        .map(tc => tc.function.name)
        .sort()
        .join('|');

      if (currentSignature === lastToolCallSignature) {
        repeatCount++;
        if (repeatCount >= MAX_REPEATS) {
          // Force text response on next iteration by not sending tools
          this.onEvent({
            type: 'error',
            error: new Error(`Loop detected: ${response.toolCalls[0].function.name} called ${repeatCount + 1}x. Forcing text response.`),
          });
        }
      } else {
        repeatCount = 0;
        lastToolCallSignature = currentSignature;
      }

      // Tool calls — execute and continue the loop
      iterations++;

      // Add assistant message with tool calls to history
      messages.push(buildAssistantToolCallMessage(response.toolCalls));

      // Execute all tool calls
      const results = await this.executeToolCalls(response.toolCalls);

      // Add tool results to history
      for (const [toolCallId, result] of results) {
        messages.push(buildToolResultMessage(toolCallId, result));
      }
    }

    // Budget exhausted
    const budgetMsg = `[Agent reached iteration limit of ${maxIterations}. Last partial results have been preserved.]`;
    this.onEvent({ type: 'error', error: new Error(budgetMsg) });

    return {
      response: budgetMsg,
      messages,
      iterations,
    };
  }

  /**
   * Execute tool calls with parallel/sequential strategy
   */
  private async executeToolCalls(toolCalls: ToolCall[]): Promise<Map<string, string>> {
    // Emit events for each tool call
    for (const tc of toolCalls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments);
      } catch { /* ignore parse errors for event */ }

      this.onEvent({
        type: 'tool_call',
        toolName: tc.function.name,
        args,
      });
    }

    // Execute (parallel for safe, sequential for unsafe)
    const results = await this.tools.executeAll(toolCalls);

    // Emit results
    for (const tc of toolCalls) {
      const result = results.get(tc.id) || '(no result)';
      this.onEvent({
        type: 'tool_result',
        toolName: tc.function.name,
        result: result.length > 200 ? result.slice(0, 200) + '...' : result,
      });
    }

    return results;
  }

  /**
   * Get current LLM info
   */
  get providerInfo(): { name: string; model: string } {
    return { name: this.llm.name, model: this.llm.model };
  }
}

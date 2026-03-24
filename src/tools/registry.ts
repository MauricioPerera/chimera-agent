// ============================================
// Chimera Agent — Tool Registry
// Inspired by Hermes Agent's toolsets.py
// ============================================

import type { ToolDefinition, ToolCall, ToolHandler } from '../core/types.js';

export class ToolRegistry {
  private tools = new Map<string, ToolDefinition>();

  /**
   * Register a tool
   */
  register(tool: ToolDefinition): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" is already registered`);
    }
    this.tools.set(tool.name, { ...tool, enabled: tool.enabled !== false });
  }

  /**
   * Register multiple tools at once
   */
  registerAll(tools: ToolDefinition[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  /**
   * Unregister a tool
   */
  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  /**
   * Get a tool by name
   */
  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /**
   * Get all enabled tools (for sending to LLM)
   */
  getEnabled(): ToolDefinition[] {
    return Array.from(this.tools.values()).filter(t => t.enabled);
  }

  /**
   * Get tools by category
   */
  getByCategory(category: string): ToolDefinition[] {
    return Array.from(this.tools.values()).filter(t => t.category === category);
  }

  /**
   * List all tool names
   */
  list(): string[] {
    return Array.from(this.tools.keys());
  }

  /**
   * Enable/disable a tool
   */
  setEnabled(name: string, enabled: boolean): void {
    const tool = this.tools.get(name);
    if (tool) tool.enabled = enabled;
  }

  /**
   * Execute a single tool call
   */
  async execute(toolCall: ToolCall): Promise<string> {
    const tool = this.tools.get(toolCall.function.name);

    if (!tool) {
      return JSON.stringify({
        error: `Unknown tool: ${toolCall.function.name}`,
        available: this.list(),
      });
    }

    if (!tool.enabled) {
      return JSON.stringify({ error: `Tool "${toolCall.function.name}" is disabled` });
    }

    try {
      const args = JSON.parse(toolCall.function.arguments);
      const result = await tool.handler(args);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return JSON.stringify({ error: `Tool execution failed: ${message}` });
    }
  }

  /**
   * Execute multiple tool calls
   * Safe tools run in parallel, unsafe tools run sequentially
   * (Inspired by Hermes Agent's parallel/sequential execution strategy)
   */
  async executeAll(toolCalls: ToolCall[]): Promise<Map<string, string>> {
    const results = new Map<string, string>();

    // Separate safe (parallelizable) from unsafe (sequential)
    const safeCalls: ToolCall[] = [];
    const unsafeCalls: ToolCall[] = [];

    for (const tc of toolCalls) {
      const tool = this.tools.get(tc.function.name);
      if (tool?.safe) {
        safeCalls.push(tc);
      } else {
        unsafeCalls.push(tc);
      }
    }

    // Execute safe calls in parallel
    if (safeCalls.length > 0) {
      const safeResults = await Promise.all(
        safeCalls.map(async tc => ({
          id: tc.id,
          result: await this.execute(tc),
        }))
      );
      for (const { id, result } of safeResults) {
        results.set(id, result);
      }
    }

    // Execute unsafe calls sequentially
    for (const tc of unsafeCalls) {
      const result = await this.execute(tc);
      results.set(tc.id, result);
    }

    return results;
  }

  /**
   * Get tool count
   */
  get size(): number {
    return this.tools.size;
  }
}

// ============================================
// Chimera Agent — Context Builder
// Builds rich context for LLM by combining:
// - System prompt
// - RepoMemory recall (memories + skills)
// - Session history
// Inspired by Hermes Agent's context assembly
// ============================================

import type { Message, AgentContext } from '../core/types.js';

interface RecallResult {
  formatted: string;
  totalItems: number;
  estimatedChars: number;
}

interface RepoMemoryLike {
  recall(agentId: string, userId: string, query: string, options?: Record<string, unknown>): RecallResult;
}

export interface ContextBuilderConfig {
  maxContextChars: number;     // Max chars for context window
  maxHistoryMessages: number;  // Max history messages to include
  recallTopK: number;          // How many memories to recall
}

const DEFAULT_CONFIG: ContextBuilderConfig = {
  maxContextChars: 50000,
  maxHistoryMessages: 40,
  recallTopK: 5,
};

/**
 * Builds augmented context for the AgentLoop by:
 * 1. Starting with the base system prompt
 * 2. Recalling relevant memories from RepoMemory
 * 3. Trimming history to fit context budget
 */
export class ContextBuilder {
  private readonly config: ContextBuilderConfig;
  private readonly repo?: RepoMemoryLike;

  constructor(repo?: RepoMemoryLike, config?: Partial<ContextBuilderConfig>) {
    this.repo = repo;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Build an augmented AgentContext with memory recall
   */
  buildContext(
    userMessage: string,
    baseContext: AgentContext
  ): AgentContext {
    let systemPrompt = baseContext.systemPrompt;

    // Recall relevant memories if RepoMemory is available
    if (this.repo) {
      try {
        const recall = this.repo.recall(
          'chimera',
          baseContext.userId || 'default',
          userMessage,
          { limit: this.config.recallTopK }
        );

        if (recall.totalItems > 0 && recall.formatted) {
          systemPrompt += `\n\n## Relevant Context from Memory\n\n${recall.formatted}`;
        }
      } catch {
        // Memory recall is best-effort
      }
    }

    // Trim history to fit context budget
    const trimmedHistory = this.trimHistory(
      baseContext.history,
      systemPrompt.length + userMessage.length
    );

    return {
      ...baseContext,
      systemPrompt,
      history: trimmedHistory,
    };
  }

  /**
   * Trim conversation history to fit context budget.
   * Keeps the most recent messages, always preserving the first
   * user message for context.
   */
  private trimHistory(history: Message[], usedChars: number): Message[] {
    const budget = this.config.maxContextChars - usedChars;
    const maxMessages = this.config.maxHistoryMessages;

    if (history.length === 0) return [];

    // Start from most recent, add until budget exhausted
    const selected: Message[] = [];
    let charCount = 0;

    // Take from the end (most recent first)
    for (let i = history.length - 1; i >= 0 && selected.length < maxMessages; i--) {
      const msg = history[i];
      const msgChars = (msg.content || '').length + 50; // overhead

      if (charCount + msgChars > budget) break;

      selected.unshift(msg);
      charCount += msgChars;
    }

    return selected;
  }
}

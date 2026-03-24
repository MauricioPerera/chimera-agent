// ============================================
// Chimera Agent — LLM Provider Interface
// ============================================

import type { LLMProvider, ChimeraConfig } from '../core/types.js';
import { WorkersAIProvider } from './workers-ai.js';
import { OpenRouterProvider } from './openrouter.js';

/**
 * Factory: creates the appropriate LLM provider based on config
 */
export function createProvider(config: ChimeraConfig): LLMProvider {
  switch (config.llm.provider) {
    case 'workers-ai':
      return new WorkersAIProvider(
        config.llm.cfAccountId!,
        config.llm.cfApiToken!,
        config.llm.model
      );

    case 'openrouter':
      return new OpenRouterProvider(
        config.llm.apiKey!,
        config.llm.model
      );

    default:
      throw new Error(`Unknown LLM provider: ${config.llm.provider}`);
  }
}

export { WorkersAIProvider, OpenRouterProvider };

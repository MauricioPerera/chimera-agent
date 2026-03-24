// ============================================
// Chimera Agent — Configuration
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { existsSync, readFileSync } from 'fs';
import type { ChimeraConfig } from './types.js';

const DEFAULT_SYSTEM_PROMPT = `You are Chimera, an autonomous AI agent with persistent memory and tool execution capabilities.

You can:
- Execute shell commands and file operations via Agent-Shell
- Remember and recall information across sessions via RepoMemory
- Search the web for current information
- Learn new skills from experience and reuse them

When given a task:
1. Think step by step about what needs to be done
2. Use your tools to accomplish the task
3. If you learn something new, save it to memory for future use
4. Report results clearly to the user

Be concise, precise, and proactive. If you need clarification, ask.`;

export function loadConfig(envPath?: string): ChimeraConfig {
  // Load .env file
  loadEnv({ path: envPath || resolve(process.cwd(), '.env') });

  const provider = (process.env.CHIMERA_LLM_PROVIDER || 'workers-ai') as ChimeraConfig['llm']['provider'];

  // Load custom system prompt from file if specified
  let systemPrompt = DEFAULT_SYSTEM_PROMPT;
  const promptFile = process.env.CHIMERA_SYSTEM_PROMPT_FILE;
  if (promptFile && existsSync(promptFile)) {
    systemPrompt = readFileSync(promptFile, 'utf-8');
  }

  // Parse allowed Telegram users
  const telegramAllowed = process.env.TELEGRAM_ALLOWED_USERS
    ?.split(',')
    .map(u => u.trim())
    .filter(Boolean);

  const config: ChimeraConfig = {
    llm: {
      provider,
      model: getModelForProvider(provider),
      cfAccountId: process.env.CF_ACCOUNT_ID,
      cfApiToken: process.env.CF_API_TOKEN,
      apiKey: process.env.OPENROUTER_API_KEY,
      baseUrl: process.env.CHIMERA_LLM_BASE_URL,
    },
    agent: {
      maxIterations: parseInt(process.env.CHIMERA_MAX_ITERATIONS || '25', 10),
      systemPrompt,
      dataDir: resolve(process.env.CHIMERA_DATA_DIR || './data'),
      logLevel: (process.env.CHIMERA_LOG_LEVEL || 'info') as ChimeraConfig['agent']['logLevel'],
    },
    gateway: {
      telegram: process.env.TELEGRAM_BOT_TOKEN
        ? {
            token: process.env.TELEGRAM_BOT_TOKEN,
            allowedUsers: telegramAllowed,
          }
        : undefined,
    },
  };

  return config;
}

function getModelForProvider(provider: string): string {
  switch (provider) {
    case 'workers-ai':
      return process.env.CF_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    case 'openrouter':
      return process.env.OPENROUTER_MODEL || 'nousresearch/hermes-4-405b';
    default:
      return process.env.CHIMERA_MODEL || 'default';
  }
}

export function validateConfig(config: ChimeraConfig): string[] {
  const errors: string[] = [];

  if (config.llm.provider === 'workers-ai') {
    if (!config.llm.cfAccountId) errors.push('CF_ACCOUNT_ID is required for Workers AI');
    if (!config.llm.cfApiToken) errors.push('CF_API_TOKEN is required for Workers AI');
  }

  if (config.llm.provider === 'openrouter') {
    if (!config.llm.apiKey) errors.push('OPENROUTER_API_KEY is required for OpenRouter');
  }

  return errors;
}

export { DEFAULT_SYSTEM_PROMPT };

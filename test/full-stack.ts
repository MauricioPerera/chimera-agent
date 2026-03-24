#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — Full Stack Integration Test
// Tests ALL components together:
// Provider + Agent Loop + Shell + Memory + Learning
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { existsSync, mkdirSync, rmSync } from 'fs';
import chalk from 'chalk';
import { OpenRouterProvider } from '../src/llm/openrouter.js';
import { AgentLoop } from '../src/core/agent.js';
import { ToolRegistry } from '../src/tools/registry.js';
import { createFallbackShellBridge } from '../src/tools/shell-bridge.js';
import { createMemoryBridge } from '../src/tools/memory-bridge.js';
import { ContextBuilder } from '../src/memory/context-builder.js';
import { LearningLoop } from '../src/memory/learning-loop.js';
import type { ChimeraConfig, AgentContext } from '../src/core/types.js';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

async function main() {
  console.log(chalk.bold.magenta('\n  🔥 CHIMERA FULL STACK TEST\n'));

  // --- Setup ---
  const testDir = resolve(import.meta.dirname, '../data/full-stack-test');
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  mkdirSync(testDir, { recursive: true });

  // Load RepoMemory
  const repoPath = 'file:///' + resolve(import.meta.dirname, '../../repomemory-v2/dist/index.js').replace(/\\/g, '/');
  const { RepoMemory } = await import(repoPath);
  const repo = new RepoMemory({ dir: resolve(testDir, 'memory'), autoMine: false });

  // Provider
  // Use Granite for reliability in tool calling, fallback to OpenRouter
  const { WorkersAIProvider } = await import('../src/llm/workers-ai.js');
  const provider = (process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN)
    ? new WorkersAIProvider(process.env.CF_ACCOUNT_ID, process.env.CF_API_TOKEN, '@cf/ibm-granite/granite-4.0-h-micro')
    : new OpenRouterProvider(process.env.OPENROUTER_API_KEY!, 'openrouter/auto');
  console.log(chalk.dim(`  Provider: ${provider.name} | Model: ${provider.model}`));

  // Tools: Shell + Memory
  const tools = new ToolRegistry();
  tools.registerAll(createFallbackShellBridge());
  tools.registerAll(createMemoryBridge(repo, 'fullstack-user'));
  console.log(chalk.dim(`  Tools: ${tools.size}`));

  // Context Builder with real RepoMemory
  const contextBuilder = new ContextBuilder(repo);
  const learningLoop = new LearningLoop(repo, provider);

  const config: ChimeraConfig = {
    llm: { provider: 'openrouter', model: provider.model },
    agent: {
      maxIterations: 8,
      systemPrompt: `You are Chimera, an AI agent with persistent memory and shell access.
Use tools to accomplish tasks. Save important discoveries to memory.
Be concise.`,
      dataDir: testDir,
      logLevel: 'info',
    },
    gateway: {},
  };

  const events: string[] = [];
  const agent = new AgentLoop(provider, tools, config, (event) => {
    if (event.type === 'tool_call') {
      events.push(`🔧 ${event.toolName}`);
      console.log(chalk.cyan(`     🔧 ${event.toolName}(${JSON.stringify(event.args).slice(0, 80)})`));
    }
  });

  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  // --- Conversation 1: Do a task + save to memory ---
  console.log(chalk.yellow('\n  📝 Conversation 1: Task + Learn'));
  const ctx1: AgentContext = {
    sessionId: 'conv-1',
    userId: 'fullstack-user',
    platform: 'cli',
    systemPrompt: config.agent.systemPrompt,
    history: [],
  };

  const augmented1 = contextBuilder.buildContext(
    'List files here and remember how many files you found',
    ctx1
  );

  const r1 = await agent.run(
    'List the files in the current directory. Then remember how many files you found as a fact.',
    augmented1
  );
  console.log(chalk.green(`  ✅ ${r1.iterations} iterations, ${events.length} tool calls`));
  console.log(chalk.dim(`  Tools used: ${events.join(' → ')}`));
  console.log(chalk.dim(`  Response: "${r1.response.slice(0, 120)}..."`));

  // Learning loop
  const learning1 = await learningLoop.evaluate(r1.messages, 'conv-1', 'fullstack-user');
  console.log(chalk.dim(`  Learning: session=${learning1.sessionSaved}, mems=${learning1.memoriesExtracted}, skills=${learning1.skillsExtracted}`));

  history.push(
    { role: 'user', content: 'List files and remember the count' },
    { role: 'assistant', content: r1.response },
  );

  // --- Conversation 2: Recall from memory (new context) ---
  console.log(chalk.yellow('\n  🧠 Conversation 2: Recall (new session)'));
  events.length = 0;

  const ctx2: AgentContext = {
    sessionId: 'conv-2',
    userId: 'fullstack-user',
    platform: 'cli',
    systemPrompt: config.agent.systemPrompt,
    history: [], // Fresh session!
  };

  // Context builder should auto-recall relevant memories
  const augmented2 = contextBuilder.buildContext(
    'How many files were in the directory?',
    ctx2
  );

  // Check if context builder injected memories
  const hasMemoryContext = augmented2.systemPrompt.includes('Relevant Context');
  console.log(hasMemoryContext
    ? chalk.green('  ✅ Context Builder injected memories into system prompt')
    : chalk.yellow('  ⚠️  No memory context injected (may need more data)')
  );

  const r2 = await agent.run(
    'How many files did I find in the directory last time? Search your memory.',
    augmented2
  );
  console.log(chalk.green(`  ✅ ${r2.iterations} iterations`));
  console.log(chalk.dim(`  Tools used: ${events.join(' → ')}`));
  console.log(chalk.dim(`  Response: "${r2.response.slice(0, 120)}..."`));

  // --- Stats ---
  console.log(chalk.yellow('\n  📊 Final Stats'));
  const stats = repo.stats();
  console.log(chalk.dim(`  Memories: ${stats.memories}`));
  console.log(chalk.dim(`  Skills: ${stats.skills}`));
  console.log(chalk.dim(`  Sessions: ${stats.sessions}`));
  console.log(chalk.dim(`  Objects: ${stats.objects}`));

  // --- Cleanup ---
  repo.dispose?.();
  rmSync(testDir, { recursive: true, force: true });

  console.log(chalk.bold.green('\n  🔥 FULL STACK TEST COMPLETE\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  process.exit(1);
});

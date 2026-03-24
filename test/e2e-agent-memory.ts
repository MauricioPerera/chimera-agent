#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — E2E: Agent + Memory
// Tests the agent using recall/remember tools
// with real RepoMemory persistence
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { existsSync, mkdirSync, rmSync } from 'fs';
import chalk from 'chalk';
import { OpenRouterProvider } from '../src/llm/openrouter.js';
import { WorkersAIProvider } from '../src/llm/workers-ai.js';
import { AgentLoop } from '../src/core/agent.js';
import { ToolRegistry } from '../src/tools/registry.js';
import { createMemoryBridge } from '../src/tools/memory-bridge.js';
import type { ChimeraConfig, AgentContext } from '../src/core/types.js';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

async function main() {
  console.log(chalk.bold.magenta('\n  🧠 E2E: Agent + Memory (RepoMemory v2)\n'));

  // Load RepoMemory
  const repoPath = 'file:///' + resolve(import.meta.dirname, '../../repomemory-v2/dist/index.js').replace(/\\/g, '/');
  const { RepoMemory } = await import(repoPath);

  const testDir = resolve(import.meta.dirname, '../data/e2e-memory');
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  mkdirSync(testDir, { recursive: true });

  const repo = new RepoMemory({ dir: testDir, autoMine: false });

  // Provider
  const provider = process.env.OPENROUTER_API_KEY
    ? new OpenRouterProvider(process.env.OPENROUTER_API_KEY, 'openrouter/auto')
    : new WorkersAIProvider(process.env.CF_ACCOUNT_ID!, process.env.CF_API_TOKEN!, '@cf/ibm-granite/granite-4.0-h-micro');

  console.log(chalk.dim(`  Provider: ${provider.name} | Model: ${provider.model}`));

  // Tools
  const tools = new ToolRegistry();
  tools.registerAll(createMemoryBridge(repo, 'e2e-user'));
  console.log(chalk.dim(`  Tools: ${tools.size}\n`));

  const config: ChimeraConfig = {
    llm: { provider: 'openrouter', model: provider.model },
    agent: {
      maxIterations: 6,
      systemPrompt: `You are Chimera, an AI agent with persistent memory.
You MUST use the "remember" tool to save important facts.
You MUST use the "recall" tool to search for past information.
Be concise.`,
      dataDir: testDir,
      logLevel: 'info',
    },
    gateway: {},
  };

  const agent = new AgentLoop(provider, tools, config, (event) => {
    if (event.type === 'tool_call') {
      console.log(chalk.cyan(`     🔧 ${event.toolName}(${JSON.stringify(event.args).slice(0, 100)})`));
    }
    if (event.type === 'tool_result') {
      console.log(chalk.dim(`     → ${event.result.slice(0, 120)}`));
    }
  });

  const context: AgentContext = {
    sessionId: 'e2e-memory',
    platform: 'cli',
    systemPrompt: config.agent.systemPrompt,
    history: [],
  };

  // --- Step 1: Tell the agent something to remember ---
  console.log(chalk.yellow('  Step 1: "Remember that my favorite color is blue"'));
  const r1 = await agent.run(
    'Remember that my favorite color is blue and I prefer dark mode.',
    context
  );
  console.log(chalk.green(`  ✅ ${r1.iterations} iterations`));
  console.log(chalk.dim(`  Response: "${r1.response.slice(0, 120)}"\n`));

  // --- Step 2: Ask the agent to recall (new context = no history) ---
  console.log(chalk.yellow('  Step 2: "What is my favorite color?" (new session, no history)'));
  const r2 = await agent.run(
    'What is my favorite color? Search your memory to find out.',
    { ...context, history: [], sessionId: 'e2e-memory-2' }
  );
  console.log(chalk.green(`  ✅ ${r2.iterations} iterations`));
  console.log(chalk.dim(`  Response: "${r2.response.slice(0, 120)}"\n`));

  // Check if it recalled correctly
  const mentionsBlue = r2.response.toLowerCase().includes('blue');
  console.log(mentionsBlue
    ? chalk.green('  ✅ PASSED: Agent recalled "blue" from memory!')
    : chalk.red('  ❌ FAILED: Agent did not recall "blue"')
  );

  // --- Step 3: Stats ---
  console.log(chalk.yellow('\n  Step 3: "Show me memory stats"'));
  const r3 = await agent.run(
    'Show me the memory statistics.',
    { ...context, history: [], sessionId: 'e2e-memory-3' }
  );
  console.log(chalk.green(`  ✅ ${r3.iterations} iterations`));
  console.log(chalk.dim(`  Response: "${r3.response.slice(0, 150)}"\n`));

  // Cleanup
  repo.dispose?.();
  rmSync(testDir, { recursive: true, force: true });

  console.log(chalk.bold.green('  🧠 E2E MEMORY TEST COMPLETE\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  process.exit(1);
});

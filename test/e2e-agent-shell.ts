#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — E2E Test: Agent using shell tools
// Tests that the LLM can discover and use
// shell_exec, read_file, write_file, list_dir
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import chalk from 'chalk';
import { OpenRouterProvider } from '../src/llm/openrouter.js';
import { WorkersAIProvider } from '../src/llm/workers-ai.js';
import { AgentLoop } from '../src/core/agent.js';
import { ToolRegistry } from '../src/tools/registry.js';
import { createFallbackShellBridge } from '../src/tools/shell-bridge.js';
import type { ChimeraConfig, AgentContext } from '../src/core/types.js';
import { existsSync, unlinkSync, mkdirSync } from 'fs';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

async function main() {
  console.log(chalk.bold.magenta('\n  🤖 E2E: Agent + Shell Tools\n'));

  // Setup
  const tmpDir = resolve(import.meta.dirname, '../data/test-tmp');
  if (!existsSync(tmpDir)) mkdirSync(tmpDir, { recursive: true });
  const testFile = resolve(tmpDir, 'chimera-test.txt');
  if (existsSync(testFile)) unlinkSync(testFile);

  // Create provider (OpenRouter for speed)
  const provider = process.env.OPENROUTER_API_KEY
    ? new OpenRouterProvider(process.env.OPENROUTER_API_KEY, 'openrouter/auto')
    : new WorkersAIProvider(process.env.CF_ACCOUNT_ID!, process.env.CF_API_TOKEN!, '@cf/ibm-granite/granite-4.0-h-micro');

  console.log(chalk.dim(`  Provider: ${provider.name} | Model: ${provider.model}`));

  // Register shell tools (fallback mode)
  const tools = new ToolRegistry();
  const shellTools = createFallbackShellBridge();
  tools.registerAll(shellTools);

  console.log(chalk.dim(`  Tools: ${tools.size} (${shellTools.map(t => t.name).join(', ')})\n`));

  const config: ChimeraConfig = {
    llm: { provider: 'openrouter', model: provider.model },
    agent: { maxIterations: 8, systemPrompt: 'You are Chimera, an AI agent. Use your tools to accomplish tasks. Be concise.', dataDir: './data', logLevel: 'info' },
    gateway: {},
  };

  const agent = new AgentLoop(provider, tools, config, (event) => {
    if (event.type === 'tool_call') {
      console.log(chalk.cyan(`     🔧 ${event.toolName}(${JSON.stringify(event.args).slice(0, 80)})`));
    }
    if (event.type === 'tool_result') {
      console.log(chalk.dim(`     → ${event.result.slice(0, 100)}`));
    }
  });

  const context: AgentContext = {
    sessionId: 'test-e2e',
    platform: 'cli',
    systemPrompt: config.agent.systemPrompt,
    history: [],
  };

  // --- Test 1: List directory ---
  console.log(chalk.yellow('  Test 1: "List files in the current directory"'));
  const r1 = await agent.run('List the files in the current directory. Just show me the list.', context);
  console.log(chalk.green(`  ✅ ${r1.iterations} iterations`));
  console.log(chalk.dim(`  Response: "${r1.response.slice(0, 150)}..."\n`));

  // --- Test 2: Write and read ---
  console.log(chalk.yellow(`  Test 2: "Write a file and read it back"`));
  const r2 = await agent.run(
    `Write the text "Hello from Chimera Agent!" to the file ${testFile}, then read it back and tell me what it says.`,
    { ...context, history: [] }
  );
  console.log(chalk.green(`  ✅ ${r2.iterations} iterations`));
  console.log(chalk.dim(`  Response: "${r2.response.slice(0, 150)}..."\n`));

  // Verify file was actually created
  if (existsSync(testFile)) {
    console.log(chalk.green('  ✅ File was actually created on disk'));
    unlinkSync(testFile); // cleanup
  } else {
    console.log(chalk.red('  ❌ File was NOT created'));
  }

  // --- Test 3: Shell command ---
  console.log(chalk.yellow('\n  Test 3: "Run a shell command"'));
  const r3 = await agent.run(
    'Run the command "node --version" and tell me what Node.js version is installed.',
    { ...context, history: [] }
  );
  console.log(chalk.green(`  ✅ ${r3.iterations} iterations`));
  console.log(chalk.dim(`  Response: "${r3.response.slice(0, 150)}..."\n`));

  console.log(chalk.bold.green('  🤖 E2E TEST COMPLETE\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  process.exit(1);
});

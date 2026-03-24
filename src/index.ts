#!/usr/bin/env node
// ============================================
// Chimera Agent — Entry Point
// Self-improving AI agent
// ============================================

import { Command } from 'commander';
import chalk from 'chalk';
import { loadConfig, validateConfig } from './core/config.js';
import { AgentLoop } from './core/agent.js';
import { ToolRegistry } from './tools/registry.js';
import { createProvider } from './llm/provider.js';
import { CLIAdapter } from './gateway/cli-adapter.js';
import { SessionStore } from './memory/session-store.js';
import { builtinTools } from './tools/builtin/index.js';
import { resolve } from 'path';
import type { AgentContext, IncomingMessage } from './core/types.js';

const program = new Command();

program
  .name('chimera')
  .description('Chimera Agent — Self-improving AI assistant')
  .version('0.1.0');

// --- Main interactive mode ---
program
  .command('chat', { isDefault: true })
  .description('Start interactive chat session')
  .option('-m, --model <model>', 'Override LLM model')
  .option('-p, --provider <provider>', 'Override LLM provider')
  .action(async (opts) => {
    const config = loadConfig();

    // Apply overrides
    if (opts.model) config.llm.model = opts.model;
    if (opts.provider) config.llm.provider = opts.provider;

    const errors = validateConfig(config);
    if (errors.length > 0) {
      console.error(chalk.red('\n  Configuration errors:'));
      errors.forEach(e => console.error(chalk.red(`    • ${e}`)));
      console.error(chalk.dim('\n  Copy .env.example to .env and fill in your credentials.\n'));
      process.exit(1);
    }

    // Initialize components
    const llm = createProvider(config);
    const tools = new ToolRegistry();
    const sessionStore = new SessionStore(resolve(config.agent.dataDir, 'chimera.db'));
    const cliAdapter = new CLIAdapter();

    // Register builtin tools
    tools.registerAll(builtinTools);

    // Create agent loop
    const agent = new AgentLoop(llm, tools, config, (event) => {
      cliAdapter.handleEvent(event);
    });

    // Session management
    const sessionId = sessionStore.createSession('cli', llm.model);
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

    console.log(chalk.dim(`  Provider: ${llm.name} | Model: ${llm.model}`));
    console.log(chalk.dim(`  Tools: ${tools.list().join(', ')}`));
    console.log(chalk.dim(`  Session: ${sessionId.slice(0, 8)}...`));

    // Handle messages
    cliAdapter.onMessage(async (message: IncomingMessage) => {
      // Handle slash commands that need agent context
      if (message.text === '/tools') {
        const toolList = tools.getEnabled().map(t =>
          `  ${chalk.yellow(t.name)} — ${t.description}`
        ).join('\n');
        return `Available tools:\n${toolList}`;
      }

      if (message.text === '/model') {
        return `Provider: ${llm.name}\nModel: ${llm.model}`;
      }

      if (message.text === '/sessions') {
        const sessions = sessionStore.listSessions(5);
        return sessions.map(s =>
          `  ${s.id.slice(0, 8)} | ${s.title} | ${s.messageCount} msgs | ${s.updatedAt}`
        ).join('\n') || 'No sessions yet';
      }

      // Build context
      const context: AgentContext = {
        sessionId,
        userId: 'local',
        platform: 'cli',
        systemPrompt: config.agent.systemPrompt,
        history: history.map(h => ({ role: h.role, content: h.content })),
      };

      // Run agent loop
      const result = await agent.run(message.text, context);

      // Update history
      history.push(
        { role: 'user', content: message.text },
        { role: 'assistant', content: result.response }
      );

      // Persist to session store
      sessionStore.saveMessages(sessionId, [
        { role: 'user', content: message.text },
        { role: 'assistant', content: result.response },
      ]);

      // Auto-title from first message
      if (history.length === 2) {
        const title = message.text.slice(0, 60);
        sessionStore.updateTitle(sessionId, title);
      }

      return result.response;
    });

    // Start CLI
    await cliAdapter.start();
  });

// --- Model selection ---
program
  .command('model')
  .description('Show or change the LLM model')
  .argument('[model]', 'Model name to switch to')
  .action(async (model) => {
    const config = loadConfig();

    if (model) {
      console.log(chalk.green(`  Model set to: ${model}`));
      console.log(chalk.dim('  Note: Set CHIMERA_MODEL or provider-specific var in .env to persist'));
    } else {
      console.log(chalk.cyan('  Current config:'));
      console.log(chalk.dim(`  Provider: ${config.llm.provider}`));
      console.log(chalk.dim(`  Model: ${config.llm.model}`));
    }
  });

// --- Tool list ---
program
  .command('tools')
  .description('List available tools')
  .action(() => {
    const tools = new ToolRegistry();
    tools.registerAll(builtinTools);

    console.log(chalk.cyan('\n  Available tools:\n'));
    for (const tool of tools.getEnabled()) {
      console.log(`  ${chalk.yellow(tool.name)} ${chalk.dim(`[${tool.category || 'general'}]`)}`);
      console.log(`    ${chalk.dim(tool.description)}`);
    }
    console.log();
  });

// --- Search sessions ---
program
  .command('search')
  .description('Search past sessions')
  .argument('<query>', 'Search query')
  .action((query) => {
    const config = loadConfig();
    const sessionStore = new SessionStore(resolve(config.agent.dataDir, 'chimera.db'));

    const results = sessionStore.search(query);
    if (results.length === 0) {
      console.log(chalk.dim('  No results found'));
    } else {
      console.log(chalk.cyan(`\n  Found ${results.length} results:\n`));
      for (const r of results) {
        console.log(`  ${chalk.dim(r.sessionId.slice(0, 8))} ${r.content?.slice(0, 100)}`);
      }
    }
    console.log();
    sessionStore.close();
  });

program.parse();

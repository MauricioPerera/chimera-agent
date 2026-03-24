#!/usr/bin/env node
// ============================================
// Chimera Agent — Entry Point
// Self-improving AI agent powered by
// Agent-Shell + RepoMemory + Workers AI
// ============================================

import { Command } from 'commander';
import chalk from 'chalk';
import { loadConfig, validateConfig } from './core/config.js';
import { AgentLoop } from './core/agent.js';
import { ToolRegistry } from './tools/registry.js';
import { createProvider } from './llm/provider.js';
import { CLIAdapter } from './gateway/cli-adapter.js';
import { TelegramAdapter } from './gateway/telegram-adapter.js';
import { SessionStore } from './memory/session-store.js';
import { ContextBuilder } from './memory/context-builder.js';
import { LearningLoop } from './memory/learning-loop.js';
import { builtinTools } from './tools/builtin/index.js';
import { createShellBridge, createFallbackShellBridge, registerChimeraCommands } from './tools/shell-bridge.js';
import { createMemoryBridge, createFallbackMemoryBridge } from './tools/memory-bridge.js';
import { resolve } from 'path';
import type { AgentContext, IncomingMessage } from './core/types.js';

const program = new Command();

program
  .name('chimera')
  .description('Chimera Agent — Self-improving AI assistant')
  .version('0.1.0');

/**
 * Try to load Agent-Shell dynamically
 */
async function loadAgentShell(): Promise<{ tools: ReturnType<typeof createShellBridge>; loaded: boolean }> {
  // Try multiple paths to find Agent-Shell
  const searchPaths = [
    resolve(process.cwd(), '../agent-shell/dist/index.js'),
    resolve(process.cwd(), '../ashell/dist/index.js'),
    resolve(process.cwd(), '../../agent-shell/dist/index.js'),
  ];

  for (const ashellPath of searchPaths) {
    try {
      const importPath = 'file:///' + ashellPath.replace(/\\/g, '/');
      const mod = await import(importPath);
      const { Core, CommandRegistry, CommandBuilder } = mod;

      const registry = new CommandRegistry();

      // Register Chimera's own commands into Agent-Shell
      if (CommandBuilder) {
        registerChimeraCommands(registry, CommandBuilder);
      }

      // Register OpenSpec commands if available
      if (mod.getOpenSpecCommands) {
        const openSpecCmds = mod.getOpenSpecCommands();
        for (const cmd of openSpecCmds) {
          try { registry.register(cmd); } catch { /* skip duplicates */ }
        }
      }

      const core = new Core({ registry });
      return { tools: createShellBridge(core), loaded: true };
    } catch {
      continue;
    }
  }

  // Try npm package
  try {
    // @ts-ignore — optional dependency
    const mod = await import('agent-shell');
    const { Core, CommandRegistry, CommandBuilder } = mod;
    const registry = new CommandRegistry();
    if (CommandBuilder) {
      registerChimeraCommands(registry, CommandBuilder);
    }
    const core = new Core({ registry });
    return { tools: createShellBridge(core), loaded: true };
  } catch {
    return { tools: createFallbackShellBridge(), loaded: false };
  }
}

/**
 * Try to load RepoMemory dynamically
 */
async function loadRepoMemory(dataDir: string): Promise<{ repo: unknown; tools: ReturnType<typeof createMemoryBridge>; loaded: boolean }> {
  // Try multiple paths to find RepoMemory
  const searchPaths = [
    resolve(process.cwd(), '../repomemory-v2/dist/index.js'),
    resolve(process.cwd(), '../repomemory/dist/index.js'),
    resolve(process.cwd(), '../../repomemory-v2/dist/index.js'),
  ];

  for (const repoPath of searchPaths) {
    try {
      // Windows requires file:// URLs for ESM imports
      const importPath = 'file:///' + repoPath.replace(/\\/g, '/');
      const mod = await import(importPath);
      const { RepoMemory } = mod;

      const memoryDir = resolve(dataDir, 'memory');
      const repo = new RepoMemory({
        dir: memoryDir,
        autoMine: false, // We handle mining via LearningLoop
      });

      return { repo, tools: createMemoryBridge(repo), loaded: true };
    } catch {
      continue;
    }
  }

  // Try npm package
  try {
    // @ts-ignore — optional dependency
    const mod = await import('@rckflr/repomemory');
    const { RepoMemory } = mod;
    const repo = new RepoMemory({
      dir: resolve(dataDir, 'memory'),
      autoMine: false,
    });
    return { repo, tools: createMemoryBridge(repo as any), loaded: true };
  } catch {
    return { repo: null, tools: createFallbackMemoryBridge(), loaded: false };
  }
}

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

    // Initialize core components
    const llm = createProvider(config);
    const tools = new ToolRegistry();
    const sessionStore = new SessionStore(resolve(config.agent.dataDir, 'chimera.db'));
    const cliAdapter = new CLIAdapter();

    // Register builtin tools
    tools.registerAll(builtinTools);

    // Load Agent-Shell bridge (fallback mode until Core.get() Result unwrap is fixed)
    const shell = await loadAgentShell();
    tools.registerAll(shell.tools);

    // Load RepoMemory bridge
    const memory = await loadRepoMemory(config.agent.dataDir);
    tools.registerAll(memory.tools);

    // Initialize context builder and learning loop
    const contextBuilder = new ContextBuilder(
      memory.loaded ? memory.repo as Parameters<typeof ContextBuilder['prototype']['buildContext']>[1] extends AgentContext ? never : unknown as any : undefined
    );
    const learningLoop = new LearningLoop(
      memory.loaded ? memory.repo as any : undefined,
      llm
    );

    // Create agent loop
    const agent = new AgentLoop(llm, tools, config, (event) => {
      cliAdapter.handleEvent(event);
    });

    // Session management
    const sessionId = sessionStore.createSession('cli', llm.model);
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

    // Status line
    console.log(chalk.dim(`  Provider: ${llm.name} | Model: ${llm.model}`));
    console.log(chalk.dim(`  Tools: ${tools.size} registered`));
    console.log(
      chalk.dim('  Agent-Shell: ') +
      (shell.loaded ? chalk.green('connected') : chalk.yellow('fallback'))
    );
    console.log(
      chalk.dim('  RepoMemory: ') +
      (memory.loaded ? chalk.green('connected') : chalk.yellow('fallback'))
    );
    console.log(chalk.dim(`  Session: ${sessionId.slice(0, 8)}...`));

    // Handle messages
    cliAdapter.onMessage(async (message: IncomingMessage) => {
      // Handle slash commands that need agent context
      if (message.text === '/tools') {
        const toolsByCategory = new Map<string, typeof tools extends ToolRegistry ? ReturnType<ToolRegistry['getEnabled']> : never>();
        for (const tool of tools.getEnabled()) {
          const cat = tool.category || 'general';
          if (!toolsByCategory.has(cat)) toolsByCategory.set(cat, []);
          toolsByCategory.get(cat)!.push(tool);
        }
        let output = '';
        for (const [cat, catTools] of toolsByCategory) {
          output += `\n${chalk.cyan(cat.toUpperCase())}:\n`;
          for (const t of catTools) {
            output += `  ${chalk.yellow(t.name)} — ${t.description.slice(0, 70)}\n`;
          }
        }
        return output;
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

      // Build augmented context with memory recall
      const baseContext: AgentContext = {
        sessionId,
        userId: 'local',
        platform: 'cli',
        systemPrompt: config.agent.systemPrompt,
        history: history.map(h => ({ role: h.role, content: h.content })),
      };

      const context = contextBuilder.buildContext(message.text, baseContext);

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

      // Learning loop: evaluate for auto-extraction (async, non-blocking)
      if (result.iterations > 0) {
        learningLoop.evaluate(result.messages, sessionId).catch(() => {});
      }

      return result.response;
    });

    // Start CLI
    await cliAdapter.start();
  });

// --- Gateway mode (Telegram + CLI) ---
program
  .command('gateway')
  .description('Start the messaging gateway (Telegram)')
  .action(async () => {
    const config = loadConfig();

    const errors = validateConfig(config);
    if (errors.length > 0) {
      console.error(chalk.red('\n  Configuration errors:'));
      errors.forEach(e => console.error(chalk.red(`    • ${e}`)));
      process.exit(1);
    }

    if (!config.gateway.telegram?.token) {
      console.error(chalk.red('\n  TELEGRAM_BOT_TOKEN is required for gateway mode.'));
      console.error(chalk.dim('  Set it in your .env file.\n'));
      process.exit(1);
    }

    // Initialize
    const llm = createProvider(config);
    const tools = new ToolRegistry();
    tools.registerAll(builtinTools);

    const shell = await loadAgentShell();
    tools.registerAll(shell.tools);

    const memory = await loadRepoMemory(config.agent.dataDir);
    tools.registerAll(memory.tools);

    const sessionStore = new SessionStore(resolve(config.agent.dataDir, 'chimera.db'));
    const contextBuilder = new ContextBuilder(memory.loaded ? memory.repo as any : undefined);
    const learningLoop = new LearningLoop(memory.loaded ? memory.repo as any : undefined, llm);

    // Per-chat session tracking
    const chatSessions = new Map<string, { sessionId: string; history: Array<{ role: 'user' | 'assistant'; content: string }> }>();

    const agent = new AgentLoop(llm, tools, config);

    // Start Telegram
    const telegram = new TelegramAdapter(config.gateway.telegram);

    telegram.onMessage(async (message: IncomingMessage) => {
      // Get or create session for this chat
      if (!chatSessions.has(message.chatId)) {
        const sessionId = sessionStore.createSession('telegram', llm.model, message.userId);
        chatSessions.set(message.chatId, { sessionId, history: [] });
      }
      const session = chatSessions.get(message.chatId)!;

      const baseContext: AgentContext = {
        sessionId: session.sessionId,
        userId: message.userId,
        platform: 'telegram',
        systemPrompt: config.agent.systemPrompt,
        history: session.history.map(h => ({ role: h.role, content: h.content })),
      };

      const context = contextBuilder.buildContext(message.text, baseContext);
      const result = await agent.run(message.text, context);

      // Update history (keep last 20 exchanges)
      session.history.push(
        { role: 'user', content: message.text },
        { role: 'assistant', content: result.response }
      );
      if (session.history.length > 40) {
        session.history.splice(0, session.history.length - 40);
      }

      // Persist
      sessionStore.saveMessages(session.sessionId, [
        { role: 'user', content: message.text },
        { role: 'assistant', content: result.response },
      ]);

      // Learn
      if (result.iterations > 0) {
        learningLoop.evaluate(result.messages, session.sessionId, message.userId).catch(() => {});
      }

      return result.response;
    });

    console.log(chalk.bold.magenta('\n  🔥 Chimera Gateway starting...\n'));
    console.log(chalk.dim(`  Provider: ${llm.name} | Model: ${llm.model}`));
    console.log(chalk.dim(`  Tools: ${tools.size} registered`));

    await telegram.start();
    console.log(chalk.green('\n  Gateway is running. Press Ctrl+C to stop.\n'));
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
      console.log(chalk.dim('  Note: Set the model var in .env to persist'));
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
  .action(async () => {
    const config = loadConfig();
    const tools = new ToolRegistry();
    tools.registerAll(builtinTools);

    const shell = await loadAgentShell();
    tools.registerAll(shell.tools);

    const memory = await loadRepoMemory(config.agent.dataDir);
    tools.registerAll(memory.tools);

    console.log(chalk.cyan(`\n  Available tools (${tools.size}):\n`));
    const categories = new Map<string, string[]>();
    for (const tool of tools.getEnabled()) {
      const cat = tool.category || 'general';
      if (!categories.has(cat)) categories.set(cat, []);
      categories.get(cat)!.push(`${chalk.yellow(tool.name)} — ${tool.description.slice(0, 70)}`);
    }
    for (const [cat, items] of categories) {
      console.log(`  ${chalk.bold(cat.toUpperCase())}`);
      items.forEach(i => console.log(`    ${i}`));
      console.log();
    }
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

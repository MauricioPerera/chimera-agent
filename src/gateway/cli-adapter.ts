// ============================================
// Chimera Agent — CLI Gateway Adapter
// Interactive terminal interface
// ============================================

import { createInterface, type Interface as ReadlineInterface } from 'readline';
import chalk from 'chalk';
import { BaseAdapter } from './adapter.js';
import type { IncomingMessage, AgentEvent } from '../core/types.js';

export class CLIAdapter extends BaseAdapter {
  readonly platform = 'cli';
  private rl: ReadlineInterface | null = null;
  private running = false;

  async start(): Promise<void> {
    this.running = true;
    this.printBanner();

    this.rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    this.rl.on('close', () => {
      this.running = false;
    });

    await this.promptLoop();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.rl?.close();
  }

  async sendResponse(_chatId: string, content: string): Promise<void> {
    console.log();
    console.log(chalk.cyan('┃ ') + chalk.white(content.replace(/\n/g, '\n' + chalk.cyan('┃ '))));
    console.log();
  }

  /**
   * Handle agent events for live feedback
   */
  handleEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'tool_call':
        console.log(
          chalk.yellow('  ⚡ ') +
          chalk.dim(`calling ${event.toolName}(${JSON.stringify(event.args).slice(0, 80)})`)
        );
        break;
      case 'tool_result':
        console.log(
          chalk.green('  ✓ ') +
          chalk.dim(event.result.slice(0, 100))
        );
        break;
      case 'iteration':
        if (event.current > 1) {
          console.log(
            chalk.dim(`  ↻ iteration ${event.current}/${event.max}`)
          );
        }
        break;
      case 'error':
        console.log(chalk.red('  ✗ ') + chalk.red(event.error.message));
        break;
    }
  }

  private printBanner(): void {
    console.log();
    console.log(chalk.bold.magenta('  ╔═══════════════════════════════════╗'));
    console.log(chalk.bold.magenta('  ║') + chalk.bold.white('     🔥 Chimera Agent v0.1.0      ') + chalk.bold.magenta('║'));
    console.log(chalk.bold.magenta('  ║') + chalk.dim('   Self-improving AI assistant     ') + chalk.bold.magenta('║'));
    console.log(chalk.bold.magenta('  ╚═══════════════════════════════════╝'));
    console.log();
    console.log(chalk.dim('  Type your message and press Enter.'));
    console.log(chalk.dim('  Commands: /quit /model /tools /help'));
    console.log();
  }

  private async promptLoop(): Promise<void> {
    while (this.running) {
      const input = await this.prompt(chalk.green('you → '));

      if (!input.trim()) continue;

      // Handle slash commands
      if (input.startsWith('/')) {
        const handled = await this.handleCommand(input.trim());
        if (handled) continue;
      }

      // Process through agent
      const message: IncomingMessage = {
        id: `cli_${Date.now()}`,
        chatId: 'cli',
        userId: 'local',
        username: 'user',
        text: input,
        platform: 'cli',
        timestamp: new Date(),
      };

      await this.handleIncoming(message);
    }
  }

  private async handleCommand(input: string): Promise<boolean> {
    const [cmd, ...args] = input.split(' ');

    switch (cmd) {
      case '/quit':
      case '/exit':
      case '/q':
        console.log(chalk.dim('\n  Goodbye! 👋\n'));
        await this.stop();
        process.exit(0);
        return true;

      case '/help':
        console.log(chalk.cyan('\n  Available commands:'));
        console.log(chalk.dim('  /quit        Exit the agent'));
        console.log(chalk.dim('  /model       Show current LLM model'));
        console.log(chalk.dim('  /tools       List available tools'));
        console.log(chalk.dim('  /clear       Clear conversation'));
        console.log(chalk.dim('  /help        Show this help'));
        console.log();
        return true;

      case '/tools':
        // This will be handled by the main app which has access to registry
        return false;

      case '/model':
        // This will be handled by the main app
        return false;

      case '/clear':
        console.clear();
        this.printBanner();
        return true;

      default:
        return false;
    }
  }

  private prompt(prefix: string): Promise<string> {
    return new Promise((resolve) => {
      if (!this.rl || !this.running) {
        resolve('/quit');
        return;
      }
      this.rl.question(prefix, (answer) => {
        resolve(answer);
      });
    });
  }
}

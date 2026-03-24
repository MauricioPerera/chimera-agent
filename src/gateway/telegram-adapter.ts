// ============================================
// Chimera Agent — Telegram Gateway Adapter
// Multi-platform access via Telegraf
// Inspired by Hermes Agent's gateway architecture
// ============================================

import { BaseAdapter } from './adapter.js';
import type { IncomingMessage } from '../core/types.js';

// Telegraf types (dynamic import to avoid hard dependency)
interface TelegrafBot {
  launch(): Promise<void>;
  stop(signal?: string): void;
  on(event: string, handler: (ctx: TelegrafContext) => void): void;
  command(cmd: string, handler: (ctx: TelegrafContext) => void): void;
  telegram: {
    sendMessage(chatId: string | number, text: string, options?: Record<string, unknown>): Promise<unknown>;
  };
}

interface TelegrafContext {
  message?: {
    message_id: number;
    chat: { id: number };
    from?: { id: number; username?: string; first_name?: string };
    text?: string;
    date: number;
  };
  reply(text: string, options?: Record<string, unknown>): Promise<unknown>;
}

interface TelegramConfig {
  token: string;
  allowedUsers?: string[];
}

export class TelegramAdapter extends BaseAdapter {
  readonly platform = 'telegram';
  private bot: TelegrafBot | null = null;
  private readonly config: TelegramConfig;

  constructor(config: TelegramConfig) {
    super();
    this.config = config;
  }

  async start(): Promise<void> {
    try {
      // Dynamic import to avoid requiring telegraf if not used
      // @ts-ignore — dynamic import, telegraf is optional
      const telegrafModule = await import('telegraf');
      const Telegraf = telegrafModule.Telegraf || telegrafModule.default?.Telegraf;
      this.bot = new Telegraf(this.config.token) as unknown as TelegrafBot;
    } catch {
      throw new Error(
        'Telegraf is not installed. Run: npm install telegraf\n' +
        'Then set TELEGRAM_BOT_TOKEN in .env'
      );
    }

    // Command: /start
    this.bot.command('start', async (ctx: TelegrafContext) => {
      if (!this.isAllowed(ctx)) return;
      await ctx.reply(
        '🔥 Chimera Agent is ready!\n\n' +
        'Send me any message and I will help you.\n' +
        'Commands: /help /model /stats',
      );
    });

    // Command: /help
    this.bot.command('help', async (ctx: TelegrafContext) => {
      if (!this.isAllowed(ctx)) return;
      await ctx.reply(
        '🔥 Chimera Agent\n\n' +
        'Just send me a message with your task.\n\n' +
        'Commands:\n' +
        '/help — Show this help\n' +
        '/model — Current LLM model\n' +
        '/stats — Memory statistics\n' +
        '/clear — Clear conversation\n',
      );
    });

    // Handle text messages
    this.bot.on('text', async (ctx: TelegrafContext) => {
      if (!this.isAllowed(ctx)) return;
      if (!ctx.message?.text) return;

      // Skip commands (handled above)
      if (ctx.message.text.startsWith('/')) return;

      const message: IncomingMessage = {
        id: `tg_${ctx.message.message_id}`,
        chatId: String(ctx.message.chat.id),
        userId: String(ctx.message.from?.id || 'unknown'),
        username: ctx.message.from?.username || ctx.message.from?.first_name,
        text: ctx.message.text,
        platform: 'telegram',
        timestamp: new Date(ctx.message.date * 1000),
      };

      await this.handleIncoming(message);
    });

    // Launch bot
    await this.bot.launch();
    console.log('  📱 Telegram bot started');

    // Graceful shutdown
    process.once('SIGINT', () => this.bot?.stop('SIGINT'));
    process.once('SIGTERM', () => this.bot?.stop('SIGTERM'));
  }

  async stop(): Promise<void> {
    this.bot?.stop();
    this.bot = null;
  }

  async sendResponse(chatId: string, content: string): Promise<void> {
    if (!this.bot) return;

    // Telegram has a 4096 char limit per message
    const MAX_LENGTH = 4000;
    const chunks = this.splitMessage(content, MAX_LENGTH);

    for (const chunk of chunks) {
      try {
        await this.bot.telegram.sendMessage(chatId, chunk, {
          parse_mode: 'Markdown',
          disable_web_page_preview: true,
        });
      } catch {
        // Retry without Markdown if parsing fails
        try {
          await this.bot.telegram.sendMessage(chatId, chunk);
        } catch (e) {
          console.error(`[telegram] Failed to send message: ${e}`);
        }
      }
    }
  }

  /**
   * Check if user is allowed (if allowedUsers is configured)
   */
  private isAllowed(ctx: TelegrafContext): boolean {
    if (!this.config.allowedUsers?.length) return true;

    const username = ctx.message?.from?.username;
    const userId = String(ctx.message?.from?.id || '');

    return this.config.allowedUsers.includes(username || '') ||
           this.config.allowedUsers.includes(userId);
  }

  /**
   * Split long messages into chunks for Telegram's 4096 char limit
   */
  private splitMessage(text: string, maxLength: number): string[] {
    if (text.length <= maxLength) return [text];

    const chunks: string[] = [];
    let remaining = text;

    while (remaining.length > 0) {
      if (remaining.length <= maxLength) {
        chunks.push(remaining);
        break;
      }

      // Try to split at a newline
      let splitAt = remaining.lastIndexOf('\n', maxLength);
      if (splitAt < maxLength * 0.5) {
        // No good newline, split at space
        splitAt = remaining.lastIndexOf(' ', maxLength);
      }
      if (splitAt < maxLength * 0.3) {
        // No good space either, force split
        splitAt = maxLength;
      }

      chunks.push(remaining.slice(0, splitAt));
      remaining = remaining.slice(splitAt).trimStart();
    }

    return chunks;
  }
}

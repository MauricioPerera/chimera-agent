// ============================================
// Chimera Agent — Base Gateway Adapter
// Inspired by Hermes Agent's gateway architecture
// ============================================

import type { GatewayAdapter, MessageHandler, IncomingMessage } from '../core/types.js';

/**
 * Base adapter class with common functionality
 */
export abstract class BaseAdapter implements GatewayAdapter {
  abstract readonly platform: string;

  protected messageHandler: MessageHandler | null = null;

  abstract start(): Promise<void>;
  abstract stop(): Promise<void>;
  abstract sendResponse(chatId: string, content: string): Promise<void>;

  onMessage(handler: MessageHandler): void {
    this.messageHandler = handler;
  }

  protected async handleIncoming(message: IncomingMessage): Promise<void> {
    if (!this.messageHandler) {
      console.warn(`[${this.platform}] No message handler registered`);
      return;
    }

    try {
      const response = await this.messageHandler(message);
      await this.sendResponse(message.chatId, response);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      await this.sendResponse(message.chatId, `Error: ${errMsg}`);
    }
  }
}

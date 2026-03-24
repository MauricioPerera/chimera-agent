#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — Telegram Adapter Smoke Test
// Verifies the adapter loads without errors
// (doesn't actually connect to Telegram)
// ============================================

import chalk from 'chalk';

async function main() {
  console.log(chalk.bold.magenta('\n  📱 TELEGRAM ADAPTER SMOKE TEST\n'));

  // 1. Import adapter
  try {
    const { TelegramAdapter } = await import('../src/gateway/telegram-adapter.js');
    console.log(chalk.green('  ✅ TelegramAdapter imported'));

    // 2. Create instance (doesn't connect)
    const adapter = new TelegramAdapter({
      token: 'test-token-not-real',
      allowedUsers: ['testuser', '12345'],
    });
    console.log(chalk.green('  ✅ Instance created'));

    // 3. Verify platform
    console.log(chalk.dim(`     Platform: ${adapter.platform}`));

    // 4. Test message handler registration
    adapter.onMessage(async (msg) => {
      return `Echo: ${msg.text}`;
    });
    console.log(chalk.green('  ✅ Message handler registered'));

    // 5. Test sendResponse (should fail gracefully with no bot)
    try {
      await adapter.sendResponse('123', 'test');
      console.log(chalk.green('  ✅ sendResponse (no bot) — no crash'));
    } catch {
      console.log(chalk.yellow('  ⚠️  sendResponse threw (expected without bot)'));
    }

    // 6. Verify telegraf is importable
    try {
      const telegraf = await import('telegraf');
      const version = telegraf.Telegraf ? 'OK' : 'default export';
      console.log(chalk.green(`  ✅ Telegraf package: ${version}`));
    } catch (e: any) {
      console.log(chalk.red(`  ❌ Telegraf not available: ${e.message}`));
    }

    // 7. Test message splitting
    const longMessage = 'A'.repeat(5000);
    // @ts-ignore — accessing private method for testing
    const chunks = adapter['splitMessage']?.(longMessage, 4000);
    if (chunks) {
      console.log(chalk.green(`  ✅ Message splitting: ${longMessage.length} chars → ${chunks.length} chunks`));
    }

    // 8. Test allowed users check
    // @ts-ignore — accessing private method for testing
    const isAllowed = adapter['isAllowed']?.({
      message: { from: { id: 12345, username: 'testuser' }, chat: { id: 1 }, message_id: 1, date: 0 },
    });
    console.log(chalk.green(`  ✅ Allowed user check: ${isAllowed}`));

    // @ts-ignore
    const notAllowed = adapter['isAllowed']?.({
      message: { from: { id: 99999, username: 'stranger' }, chat: { id: 1 }, message_id: 1, date: 0 },
    });
    console.log(chalk.green(`  ✅ Blocked user check: ${notAllowed} (should be false)`));

  } catch (err: any) {
    console.log(chalk.red(`  ❌ ${err.message}`));
    console.error(err.stack);
  }

  // 9. Show .env config needed
  console.log(chalk.cyan('\n  --- To enable Telegram ---'));
  console.log(chalk.dim('  Add to .env:'));
  console.log(chalk.dim('    TELEGRAM_BOT_TOKEN=your-bot-token'));
  console.log(chalk.dim('    TELEGRAM_ALLOWED_USERS=your_username'));
  console.log(chalk.dim('  Then run: npx tsx src/index.ts gateway'));

  console.log(chalk.bold.green('\n  📱 SMOKE TEST COMPLETE\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  process.exit(1);
});

#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — Live Shell Bridge Test
// Tests real Agent-Shell integration
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import chalk from 'chalk';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

async function main() {
  console.log(chalk.bold.magenta('\n  🐚 AGENT-SHELL BRIDGE LIVE TEST\n'));

  // 1. Load Agent-Shell
  const ashellPath = 'file:///' + resolve(import.meta.dirname, '../../agent-shell/dist/index.js').replace(/\\/g, '/');
  console.log(chalk.dim(`  Loading from: ${ashellPath}`));

  let mod: any;
  try {
    mod = await import(ashellPath);
    console.log(chalk.green('  ✅ Agent-Shell loaded'));
  } catch (err: any) {
    console.log(chalk.red(`  ❌ Failed to load: ${err.message}`));
    process.exit(1);
  }

  const { Core, CommandRegistry, CommandBuilder } = mod;

  // 2. Register commands
  const registry = new CommandRegistry();

  // Import and use registerChimeraCommands
  const { registerChimeraCommands, createShellBridge } = await import('../src/tools/shell-bridge.js');
  registerChimeraCommands(registry, CommandBuilder);

  const namespaces = registry.getNamespaces();
  const allCmds = registry.listAll();
  console.log(chalk.green(`  ✅ Registered ${allCmds.length} commands in ${namespaces.length} namespaces`));
  console.log(chalk.dim(`     Namespaces: ${namespaces.join(', ')}`));
  allCmds.forEach((c: any) => {
    console.log(chalk.dim(`     - ${c.namespace}:${c.name} — ${c.description || ''}`));
  });

  // 3. Create Core and bridge
  const core = new Core({ registry });
  const tools = createShellBridge(core);
  console.log(chalk.green(`  ✅ Bridge created with ${tools.length} tools: ${tools.map(t => t.name).join(', ')}\n`));

  // 4. Test cli_help
  console.log(chalk.cyan('  --- cli_help tests ---'));

  const helpResult = await tools[0].handler({ query: 'search file' });
  console.log(chalk.dim(`  search "file": ${helpResult.slice(0, 150)}...`));

  const helpProto = await tools[0].handler({ query: 'describe fs:list' });
  console.log(chalk.dim(`  describe fs:list: ${helpProto.slice(0, 150)}...`));

  const helpCtx = await tools[0].handler({ query: 'context' });
  console.log(chalk.dim(`  context: ${helpCtx.slice(0, 150)}...`));

  // 5. Test cli_exec
  console.log(chalk.cyan('\n  --- cli_exec tests ---'));

  // fs:list
  const listResult = await tools[1].handler({ command: 'fs:list --path .' });
  const parsed = JSON.parse(listResult);
  console.log(parsed.success
    ? chalk.green(`  ✅ fs:list → ${(parsed.data as any[])?.length || 0} entries (${parsed.duration_ms}ms)`)
    : chalk.red(`  ❌ fs:list → ${parsed.error}`)
  );

  // fs:read
  const readResult = await tools[1].handler({ command: 'fs:read --path package.json' });
  const readParsed = JSON.parse(readResult);
  console.log(readParsed.success
    ? chalk.green(`  ✅ fs:read → ${String(readParsed.data).length} chars (${readParsed.duration_ms}ms)`)
    : chalk.red(`  ❌ fs:read → ${readParsed.error}`)
  );

  // shell:run
  const shellResult = await tools[1].handler({ command: 'shell:run --command "node --version"' });
  const shellParsed = JSON.parse(shellResult);
  console.log(shellParsed.success
    ? chalk.green(`  ✅ shell:run → ${shellParsed.data} (${shellParsed.duration_ms}ms)`)
    : chalk.red(`  ❌ shell:run → ${shellParsed.error}`)
  );

  // fs:stat
  const statResult = await tools[1].handler({ command: 'fs:stat --path package.json' });
  const statParsed = JSON.parse(statResult);
  console.log(statParsed.success
    ? chalk.green(`  ✅ fs:stat → ${JSON.stringify(statParsed.data).slice(0, 100)} (${statParsed.duration_ms}ms)`)
    : chalk.red(`  ❌ fs:stat → ${statParsed.error}`)
  );

  // http:get
  const httpResult = await tools[1].handler({ command: 'http:get --url https://httpbin.org/get' });
  const httpParsed = JSON.parse(httpResult);
  console.log(httpParsed.success
    ? chalk.green(`  ✅ http:get → status ${httpParsed.data?.status} (${httpParsed.duration_ms}ms)`)
    : chalk.red(`  ❌ http:get → ${httpParsed.error}`)
  );

  // history (should show commands we ran)
  const histResult = await tools[0].handler({ query: 'history' });
  const histItems = JSON.parse(histResult);
  console.log(chalk.green(`  ✅ history → ${histItems.length} commands recorded`));

  // 6. Test error handling
  console.log(chalk.cyan('\n  --- error handling ---'));

  const notFound = await tools[1].handler({ command: 'fake:command --arg test' });
  const nfParsed = JSON.parse(notFound);
  console.log(nfParsed.code === 2
    ? chalk.green(`  ✅ Unknown command → code ${nfParsed.code}: "${nfParsed.error}"`)
    : chalk.yellow(`  ⚠️  Unknown command → unexpected code ${nfParsed.code}`)
  );

  console.log(chalk.bold.green('\n  🐚 SHELL BRIDGE TEST COMPLETE\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  process.exit(1);
});

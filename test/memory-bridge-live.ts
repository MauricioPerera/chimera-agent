#!/usr/bin/env npx tsx
// ============================================
// Chimera Agent — Live RepoMemory Bridge Test
// ============================================

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { existsSync, mkdirSync, rmSync } from 'fs';
import chalk from 'chalk';

loadEnv({ path: resolve(import.meta.dirname, '../.env') });

async function main() {
  console.log(chalk.bold.magenta('\n  🧠 REPOMEMORY BRIDGE LIVE TEST\n'));

  // 1. Load RepoMemory
  const repoPath = 'file:///' + resolve(import.meta.dirname, '../../repomemory-v2/dist/index.js').replace(/\\/g, '/');
  console.log(chalk.dim(`  Loading from: ${repoPath}`));

  let mod: any;
  try {
    mod = await import(repoPath);
    console.log(chalk.green(`  ✅ RepoMemory loaded — exports: ${Object.keys(mod).filter(k => !k.startsWith('_')).join(', ')}`));
  } catch (err: any) {
    console.log(chalk.red(`  ❌ Failed: ${err.message}`));
    process.exit(1);
  }

  // 2. Create instance
  const testDir = resolve(import.meta.dirname, '../data/test-memory');
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  mkdirSync(testDir, { recursive: true });

  const { RepoMemory } = mod;
  const repo = new RepoMemory({ dir: testDir, autoMine: false });
  console.log(chalk.green(`  ✅ RepoMemory instance created at ${testDir}`));

  // 3. Import bridge
  const { createMemoryBridge, saveSessionToMemory } = await import('../src/tools/memory-bridge.js');
  const tools = createMemoryBridge(repo, 'test-user');
  console.log(chalk.green(`  ✅ Bridge created: ${tools.map(t => t.name).join(', ')}\n`));

  // 4. Test: remember
  console.log(chalk.cyan('  --- remember tests ---'));

  const r1 = await tools[1].handler({
    content: 'User prefers TypeScript over JavaScript',
    tags: 'preference,language,typescript',
    category: 'fact',
  });
  const r1p = JSON.parse(r1);
  console.log(r1p.saved
    ? chalk.green(`  ✅ remember → ${r1p.id}: "${r1p.message}"`)
    : chalk.red(`  ❌ remember → ${r1p.error}`)
  );

  const r2 = await tools[1].handler({
    content: 'The production database is PostgreSQL on port 5432',
    tags: 'infrastructure,database,postgresql',
    category: 'fact',
  });
  const r2p = JSON.parse(r2);
  console.log(r2p.saved
    ? chalk.green(`  ✅ remember → ${r2p.id}`)
    : chalk.red(`  ❌ remember → ${r2p.error}`)
  );

  const r3 = await tools[1].handler({
    content: 'User asked to switch from Llama to Granite 4.0 for better tool calling',
    tags: 'decision,model,granite',
    category: 'decision',
  });
  const r3p = JSON.parse(r3);
  console.log(r3p.saved
    ? chalk.green(`  ✅ remember → ${r3p.id} (decision)`)
    : chalk.red(`  ❌ remember → ${r3p.error}`)
  );

  // 5. Test: learn_skill
  console.log(chalk.cyan('\n  --- learn_skill tests ---'));

  const s1 = await tools[2].handler({
    content: 'To test Chimera multi-provider:\n1. Run npx tsx test/multi-provider.ts\n2. Check all providers pass\n3. Compare token usage and latency',
    tags: 'testing,chimera,multi-provider',
    category: 'procedure',
  });
  const s1p = JSON.parse(s1);
  console.log(s1p.saved
    ? chalk.green(`  ✅ learn_skill → ${s1p.id}`)
    : chalk.red(`  ❌ learn_skill → ${s1p.error}`)
  );

  // 6. Test: recall
  console.log(chalk.cyan('\n  --- recall tests ---'));

  const q1 = await tools[0].handler({ query: 'typescript preference' });
  const q1p = JSON.parse(q1);
  console.log(q1p.found
    ? chalk.green(`  ✅ recall "typescript preference" → ${q1p.totalItems} results`)
    : chalk.yellow(`  ⚠️  recall "typescript preference" → not found`)
  );
  if (q1p.memories?.length) {
    q1p.memories.forEach((m: any) => {
      console.log(chalk.dim(`     📌 [${m.relevance}] ${m.content.slice(0, 80)}`));
    });
  }

  const q2 = await tools[0].handler({ query: 'database connection' });
  const q2p = JSON.parse(q2);
  console.log(q2p.found
    ? chalk.green(`  ✅ recall "database connection" → ${q2p.totalItems} results`)
    : chalk.yellow(`  ⚠️  recall "database connection" → not found`)
  );

  const q3 = await tools[0].handler({ query: 'testing procedure chimera' });
  const q3p = JSON.parse(q3);
  console.log(q3p.found
    ? chalk.green(`  ✅ recall "testing procedure" → ${q3p.totalItems} results (skills: ${q3p.skills?.length || 0})`)
    : chalk.yellow(`  ⚠️  recall "testing procedure" → not found`)
  );

  // 7. Test: memory_stats
  console.log(chalk.cyan('\n  --- stats ---'));
  const stats = await tools[3].handler({});
  const statsParsed = JSON.parse(stats);
  console.log(chalk.green(`  ✅ stats → memories: ${statsParsed.memories || statsParsed.entities?.memory || '?'}, skills: ${statsParsed.skills || statsParsed.entities?.skill || '?'}`));
  console.log(chalk.dim(`     Full: ${JSON.stringify(statsParsed).slice(0, 200)}`));

  // 8. Test: saveSessionToMemory
  console.log(chalk.cyan('\n  --- session save ---'));
  saveSessionToMemory(repo, [
    { role: 'user', content: 'How do I deploy to production?' },
    { role: 'assistant', content: 'Run npm run build && npm run deploy' },
    { role: 'user', content: 'Thanks!' },
    { role: 'assistant', content: 'You are welcome!' },
  ], 'test-session-001', 'test-user');
  console.log(chalk.green('  ✅ Session saved'));

  // Verify session was saved
  const finalStats = await tools[3].handler({});
  const finalP = JSON.parse(finalStats);
  console.log(chalk.dim(`     Updated stats: ${JSON.stringify(finalP).slice(0, 200)}`));

  // Cleanup
  repo.dispose?.();
  rmSync(testDir, { recursive: true, force: true });

  console.log(chalk.bold.green('\n  🧠 REPOMEMORY BRIDGE TEST COMPLETE\n'));
}

main().catch(err => {
  console.error(chalk.red(`\n  Fatal: ${err.message}\n`));
  console.error(err.stack);
  process.exit(1);
});
